import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import {MAX_LETTERS, MAX_TEXTS, PageMemory} from '../page-memory.mjs';
import {NativeClient} from '../native-client.mjs';
import {matchingYoutubeGlossary} from '../youtube-glossary.mjs';
import {protectNames, TranslationMemo} from '../translation-policy.mjs';
import {installReaderTools} from '../reader-background.mjs';

const flush = () => new Promise(resolve => setImmediate(resolve));
const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const between = (text, from, to) => { const start = text.indexOf(from), end = text.indexOf(to, start); assert.ok(start >= 0 && end > start, from); return text.slice(start, end); };

/** The browser's session storage, with writes under the test's control. */
function store() {
  const area = {saved: {}, writes: 0, get: async key => structuredClone({[key]: area.saved[key]}), set: async value => { area.writes++; Object.assign(area.saved, structuredClone(value)); }};
  const waiting = [];
  return {area, open: () => new PageMemory(area, run => waiting.push(run)), save: async () => { for (const run of waiting.splice(0)) run(); await flush(); }};
}
const owner = name => { const ask = async () => { ask.asked++; return name; }; ask.asked = 0; return ask; };

test('a finished text answers only for the same App, model and terms, and asks nobody about unknown texts', async () => {
  const memory = store().open(), now = owner('one');
  assert.equal(await memory.find('a', now), undefined);
  assert.equal(now.asked, 0);
  await memory.keep('a', '甲', now);
  assert.equal(await memory.find('a', now), '甲');
  // An App that does not say what it translates with, or that cannot be reached, gets no old text.
  assert.equal(await memory.find('a', owner('')), undefined);
  assert.equal(await memory.find('a', now), '甲');
  assert.equal(await memory.find('a', owner('two')), undefined);
  assert.equal(await memory.find('a', now), undefined);
  await memory.keep('b', '乙', owner(''));
  assert.equal(await memory.find('b', now), undefined);
});

test('the next background script goes on with the kept texts, written once for a burst', async () => {
  const s = store(), first = s.open(), now = owner('one');
  await Promise.all(Array.from({length: 40}, (_, i) => first.keep('k' + i, '譯文' + i, now)));
  await s.save();
  assert.equal(s.area.writes, 1);
  assert.equal(await s.open().find('k39', now), '譯文39');
  const later = s.open();
  await later.keep('new', '新', owner('two'));
  await s.save();
  assert.deepEqual(s.area.saved.pageMemory, {owner: 'two', texts: [['new', '新']]});
  later.clear(); await s.save();
  assert.deepEqual(s.area.saved.pageMemory, {owner: '', texts: []});
});

test('the oldest unused texts leave first, by count and by size', async () => {
  const memory = store().open(), now = owner('one');
  for (let i = 0; i < MAX_TEXTS; i++) await memory.keep('k' + i, '譯', now);
  assert.equal(await memory.find('k0', now), '譯');
  await memory.keep('one more', '譯', now);
  assert.equal(memory.texts.size, MAX_TEXTS);
  assert.equal(await memory.find('k0', now), '譯');
  assert.equal(await memory.find('k1', now), undefined);
  for (let i = 0; i < 9; i++) await memory.keep('long' + i, '長'.repeat(MAX_LETTERS / 8), now);
  assert.ok(memory.letters <= MAX_LETTERS && memory.texts.size < 9);
  assert.equal([...memory.texts].reduce((sum, [key, text]) => sum + key.length + text.length, 0), memory.letters);
});

test('a browser without this storage, or with a full one, only forgets sooner', async () => {
  const now = owner('one'), failing = {get: async () => { throw Error('gone'); }, set: async () => { throw Error('quota'); }};
  for (const area of [undefined, failing]) {
    const waiting = [], memory = new PageMemory(area, run => waiting.push(run));
    await memory.keep('a', '甲', now);
    for (const run of waiting) run();
    await flush();
    assert.equal(await memory.find('a', now), '甲');
  }
});

test('the App identity belongs to one connection and to its present settings', async () => {
  const ports = [], runtime = {connectNative: () => { const port = {sent: [], onMessage: {addListener: fn => { port.say = fn; }}, onDisconnect: {addListener: fn => { port.drop = fn; }}, postMessage: m => port.sent.push(m), disconnect() {}}; ports.push(port); return port; }};
  const native = new NativeClient(runtime), ask = async texts => { const job = native.request('prepare-text', {launch: false}); await flush(); const port = ports.at(-1); port.say({id: port.sent.at(-1).id, ok: true, result: {accepted: true, lanes: 8, ...(texts && {texts})}}); await job; };
  assert.equal(native.texts, '');
  await ask('one'); assert.equal(native.texts, 'one');
  ports[0].say({event: 'translator-changed'}); assert.equal(native.texts, '');
  await ask('two'); assert.equal(native.texts, 'two');
  native.close(); assert.equal(native.texts, '');
  await ask(); assert.equal(native.texts, '');
  await ask('three'); ports.at(-1).drop(); assert.equal(native.texts, '');
});

const background = read('background.js');
/** The production page translation over a scripted App. A new one is a restarted background script. */
function browser(area, app = {texts: 'one', reply: '原來的視頻。', better: ''}) {
  const calls = [], waiting = [];
  const box = {matchingYoutubeGlossary, protectNames, TranslationMemo, settings: async () => ({writingQuality: 'fast', speechMode: 'desktop'}), localTranslationMemo: new TranslationMemo(), textMemo: null, translationCache: null,
    running: false, drainingSession: null, selectedApi: () => 'auto', powerReady: Promise.resolve(), chrome: {storage: {session: area}},
    PageMemory: class extends PageMemory { constructor(session) { super(session, run => waiting.push(run)); } },
    checkedTranslation: value => value, taiwanProviderOutput: (_text, _direction, output) => output?.replace('視頻', '影片'),
    desktop: {lanes: 8, texts: '', request: async (op, fields) => {
      calls.push(op === 'translate' ? fields.text : op);
      if (op === 'prepare-text') { if (!app.texts) throw Error('not running'); box.desktop.texts = app.texts; return {}; }
      return {text: app.reply};
    }, review: async () => app.better}};
  const body = between(background, 'let translationEnabled=true', 'const publicTranslations=new Map') + between(background, 'async function localTranslation(', 'async function makeDraft(') +
    between(background, "function resetDesktopTranslations(", "function desktopEvent(") + between(background, "const readerReview=", "const regionReady=");
  const api = vm.runInNewContext(body + ';({localTranslation,readerReview,resetDesktopTranslations,privateReader})', box);
  const page = (text, run = 'doc:1') => api.localTranslation(text, 'en-zh', 60000, [], false, false, undefined, run, undefined, true);
  return {app, api, box, calls, page, save: async () => { await flush(); for (const run of waiting.splice(0)) run(); await flush(); }};
}

test('a page opened again shows its texts without a new translation, also after the connection and the script ended', async () => {
  const {area} = store(), b = browser(area);
  assert.equal(await b.page('The clip.'), '原來的影片。');
  await b.save();
  // The idle connection closed: its caches are gone, and so is what is known about the App.
  b.api.resetDesktopTranslations(); b.box.desktop.texts = '';
  assert.equal(await b.page('The clip.', 'reload:2'), '原來的影片。');
  assert.deepEqual(b.calls, ['The clip.', 'prepare-text', 'prepare-text']);
  const next = browser(area);
  assert.equal(await next.page('The clip.', 'other:1'), '原來的影片。');
  assert.deepEqual(next.calls, ['prepare-text']);
  // Several texts ask about the App once.
  const many = browser(area);
  await Promise.all([many.page('The clip.', 'x:1'), many.page('The clip.', 'x:1'), many.page('Another clip.', 'x:1')]);
  assert.deepEqual(many.calls.filter(call => call === 'prepare-text').length, 1);
});

test('another model or other terms, a paused translation and an App that is not there never show an old text', async () => {
  const {area} = store(), b = browser(area);
  await b.page('The clip.'); await b.save();
  const other = browser(area, {texts: 'two', reply: '新的視頻。'});
  assert.equal(await other.page('The clip.'), '新的影片。');
  await other.save();
  other.api.resetDesktopTranslations(true); other.box.desktop.texts = ''; other.app.texts = 'three'; other.app.reply = '更新的視頻。';
  assert.equal(await other.page('The clip.'), '更新的影片。');
  await other.save();
  const absent = browser(area, {texts: '', reply: '別的視頻。'});
  assert.equal(await absent.page('The clip.'), '別的影片。');
  // Terms that change while a text is being translated leave it out of the memory.
  const changing = browser(store().area), request = changing.box.desktop.request;
  changing.box.desktop.request = async (op, fields) => { if (op === 'translate') changing.api.resetDesktopTranslations(true); return request(op, fields); };
  await changing.page('The clip.'); await flush();
  assert.deepEqual(changing.calls, ['The clip.']);
});

test('a disconnect during delivery cannot save the old reply under the next glossary', async () => {
  const {area} = store(), b = browser(area);
  const request = b.box.desktop.request;
  b.box.desktop.texts = 'one';
  b.box.desktop.request = async (op, fields) => {
    const reply = await request(op, fields);
    if (op === 'translate') {
      // Sending the next queued text can disconnect the port before this reply settles.
      b.api.resetDesktopTranslations();
      b.box.desktop.texts = '';
      b.app.texts = 'two';
      b.app.reply = '新的影片。';
      b.box.desktop.request = request;
    }
    return reply;
  };
  assert.equal(await b.page('The clip.', 'first:1'), '原來的影片。');
  await b.save();
  assert.deepEqual(b.calls, ['The clip.']);
  assert.equal(await b.page('The clip.', 'second:1'), '新的影片。');
  await b.save();
  assert.equal(b.calls.filter(call => call === 'The clip.').length, 2);
  assert.equal(await browser(area, {texts: 'two', reply: '未使用。'}).page('The clip.'), '新的影片。');
});

test('the better text is the one that is kept, and a private window leaves nothing behind', async () => {
  const {area} = store(), b = browser(area, {texts: 'one', reply: '原來的視頻。', better: '更好的視頻。'});
  await b.page('The clip.');
  assert.equal(await b.api.readerReview('The clip.', 'en-zh', 'doc:1'), '更好的影片。');
  await b.save();
  assert.equal(await browser(area).page('The clip.'), '更好的影片。');
  const hidden = store(), p = browser(hidden.area);
  const hiddenReader = p.api.privateReader(1, "private", 0);
  await p.api.localTranslation("My diary.", "en-zh", 60000, [], false, false, undefined, "private:1", undefined, true, false, hiddenReader.scope); await p.save();
  assert.deepEqual(hidden.area.saved, {});
  // A selection, a caption and text outside a page are not kept either.
  await p.api.localTranslation('A selection.', 'en-zh', 60000, [], false, true, undefined, 'doc:2', undefined, true);
  await p.api.localTranslation('Outside.', 'en-zh'); await p.save();
  assert.deepEqual(hidden.area.saved, {});
});

test('the reader tells the background about private windows before their texts are translated', async () => {
  let listener; const order = [], inert = {addListener() {}};
  installReaderTools({chrome: {contextMenus: {onClicked: inert}, storage: {onChanged: inert}, runtime: {id: 'test', onMessage: {addListener: fn => { listener = fn; }}}},
    privateReader: (id, doc) => ({translate:async (...args) => { assert.equal(id, 1); assert.equal(doc, "a"); order.push("private " + args[6]); order.push("translate"); return "譯文"; }}),
    translate: async () => { order.push("translate"); return "譯文"; }});
  const ask = (incognito, message = {}) => new Promise(reply => listener({type: 'reader-translate', text: 'Hello there.', direction: 'en-zh', pageRun: 3, ...message}, {id: 'test', documentId: 'a', frameId: 0, tab: {id: 1, active: true, incognito}}, reply));
  await ask(false); await ask(true); await ask(true, {type: 'reader-local-lines', text: 'One.\nTwo.'});
  assert.deepEqual(order, ['translate', 'private a:3', 'translate', 'private a:3', 'translate']);
});
