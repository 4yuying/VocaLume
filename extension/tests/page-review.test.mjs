import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import {NativeClient} from '../native-client.mjs';
import {matchingYoutubeGlossary} from '../youtube-glossary.mjs';
import {protectNames, TranslationMemo} from '../translation-policy.mjs';
import {installReaderTools} from '../reader-background.mjs';

const flush = () => new Promise(resolve => setImmediate(resolve));
const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const between = (text, from, to) => { const start = text.indexOf(from), end = text.indexOf(to, start); assert.ok(start >= 0 && end > start, from); return text.slice(start, end); };

/** Native messages with replies under the test's control. */
function client(lanes = 8, connected = true) {
  const sent = []; let receive;
  const port = {onMessage: {addListener: fn => { receive = fn; }}, onDisconnect: {addListener() {}}, postMessage: m => sent.push(m), disconnect() {}};
  const native = new NativeClient({connectNative: () => port, lastError: undefined});
  if (connected) native.connect();
  native.lanes = lanes;
  return {native, sent, answer: (index, message) => receive({id: sent[index].id, ok: true, result: {text: ''}, ...message})};
}

test('a review uses only an open connection to a parallel App, and any failure keeps the text', async () => {
  for (const c of [client(8, false), client(2), client(0)]) {
    assert.equal(await c.native.review({text: 'a'}), '');
    assert.equal(c.sent.length, 0);
  }
  const c = client();
  const first = c.native.review({text: 'a', pagePrompt: true}), second = c.native.review({text: 'b'}), third = c.native.review({text: 'c'}, 20);
  await flush();
  assert.deepEqual(c.sent.map(m => [m.op, m.text]), [['review', 'a'], ['review', 'b'], ['review', 'c']]);
  c.answer(0, {result: {text: ' 更好 '}});
  c.answer(1, {ok: false, error: 'Unsupported operation'});
  assert.deepEqual(await Promise.all([first, second, third]), ['更好', '', '']);
});

test('reviews have places of their own and end with the translations', async () => {
  const c = client();
  const reviews = Array.from({length: 10}, (_, i) => c.native.review({text: 'r' + i}));
  await flush();
  assert.equal(c.sent.length, 8);
  assert.deepEqual(await Promise.all(reviews.slice(8)), ['', '']);
  // Twelve other texts and twenty page texts still fit beside them.
  const others = [...Array.from({length: 12}, (_, i) => c.native.request('translate', {text: 't' + i})), ...Array.from({length: 20}, (_, i) => c.native.request('translate', {text: 'p' + i, pagePrompt: true}))];
  await flush();
  assert.equal(c.sent.length, 40);
  others.forEach(job => job.catch(() => {}));
  void c.native.cancelTranslations();
  assert.deepEqual(await Promise.all(reviews), Array(10).fill(''));
});

const background = read('background.js');
function translator() {
  const calls = [], reviews = [];
  const box = {matchingYoutubeGlossary, protectNames, settings: async () => ({writingQuality: 'fast', speechMode: 'desktop'}), localTranslationMemo: new TranslationMemo(), running: false, drainingSession: null,
    selectedApi: () => 'auto', powerReady: Promise.resolve(),
    checkedTranslation: value => { if (!/\p{Script=Han}/u.test(value)) throw Error('翻譯服務未回傳繁體中文，請重試'); return value; },
    taiwanProviderOutput: (_text, _direction, output) => output?.replace('視頻', '影片'),
    desktop: {lanes: 8, request: (_op, fields) => { calls.push(fields); return Promise.resolve({text: '原來的視頻。'}); },
      review: fields => { reviews.push(fields); return Promise.resolve(box.better); }}, better: ''};
  const body = between(background, 'let translationEnabled=true', 'const publicTranslations=new Map') + between(background, 'async function localTranslation(', 'async function makeDraft(') +
    between(background, 'const readerReview=', "if(typeof installReaderTools==='function')");
  const api = vm.runInNewContext(body + ';({localTranslation,readerReview,off:()=>{translationEnabled=false;translationEpoch++}})', box);
  const page = (text, run = 'doc:1', heading) => api.localTranslation(text, 'en-zh', 60000, [], false, false, undefined, run, heading, true, true);
  return {box, api, page, calls, reviews};
}

test('a better text passes the same finishing steps and replaces the cached one', async () => {
  const t = translator();
  assert.equal(await t.api.readerReview('The clip.', 'en-zh', 'doc:1'), '');
  assert.equal(await t.page('The clip.'), '原來的影片。');
  assert.equal(await t.api.readerReview('The clip.', 'en-zh', 'doc:1'), '');
  t.box.better = 'The clip.';
  assert.equal(await t.api.readerReview('The clip.', 'en-zh', 'doc:1'), '');
  assert.equal(await t.page('The clip.'), '原來的影片。');
  t.box.better = '更好的視頻。';
  assert.equal(await t.api.readerReview('The clip.', 'en-zh', 'doc:2'), '更好的影片。');
  assert.equal(await t.page('The clip.', 'new:9'), '更好的影片。');
  assert.equal(t.calls.length, 1);
  // The App is asked the way it was asked for the translation, apart from the order of the page.
  const {opening, ...asked} = t.calls[0];
  assert.equal(opening, true);
  assert.deepEqual({...t.reviews.at(-1)}, {...asked});
  // Another reference has nothing to review, and neither a running capture nor paused translation asks.
  assert.equal(await t.api.readerReview('The clip.', 'en-zh', 'doc:1', 'A heading before it.'), '');
  t.box.running = true;
  assert.equal(await t.api.readerReview('The clip.', 'en-zh', 'doc:1'), '');
  t.box.running = false; t.api.off();
  await assert.rejects(t.api.readerReview('The clip.', 'en-zh', 'doc:1'), /TRANSLATION_DISABLED/);
});

test('the background knows the lanes of the connected App and reviews never open a connection', async () => {
  const made = [], box = {chrome: {runtime: {}}, desktopEvent() {}, desktopDisconnected() {}, idle: 0, scheduleNativeIdle: () => { box.idle++; },
    NativeClient: class { constructor() { made.push(this); this.lanes = 0; } async request() { this.lanes = 8; return {text: '譯文'}; } async review(fields) { return '更好 ' + fields.text; } }};
  const desktop = vm.runInNewContext(between(background, 'let desktopClient;', 'const DESKTOP_INIT_MS') + ';desktop', box);
  assert.equal(desktop.lanes, 0);
  assert.equal(await desktop.review({text: 'a'}), '');
  assert.equal(made.length, 0);
  await desktop.request('translate', {text: 'a'});
  assert.equal(desktop.lanes, 8);
  assert.equal(await desktop.review({text: 'a'}), '更好 a');
  assert.equal(made.length, 1);
  assert.equal(box.idle, 2);
});

test('only a page of this extension can ask, and it always gets an answer', async () => {
  let listener; const calls = [], inert = {addListener() {}};
  installReaderTools({chrome: {contextMenus: {onClicked: inert}, storage: {onChanged: inert}, runtime: {id: 'test', onMessage: {addListener: fn => { listener = fn; }}}}, translate: async () => '',
    review: async (...args) => { calls.push(args); if (args[0] === 'bad') throw Error('no'); return '更好'; }});
  const ask = (message, sender = {id: 'test', documentId: 'a', tab: {id: 2, active: true}}) => new Promise(reply => listener({type: 'reader-review', text: 'Hello there.', direction: 'en-zh', pageRun: 1, ...message}, sender, reply));
  assert.deepEqual({...await ask({})}, {ok: true, text: '更好'});
  assert.deepEqual({...await ask({text: 'bad'})}, {ok: true, text: ''});
  assert.deepEqual({...await ask({pageRun: 'x'})}, {ok: true, text: ''});
  assert.deepEqual({...await ask({}, {id: 'test'})}, {ok: true, text: ''});
  assert.deepEqual(calls.map(args => args.slice(0, 3)), [['Hello there.', 'en-zh', 'a:1'], ['bad', 'en-zh', 'a:1']]);
});

const script = read('reader/content.js');
const pageKey = source => JSON.stringify(['en-zh',false,source,[],false,'']);
/** The production review queue and display path around a small page. */
function reader(count = 9) {
  const sent = [], shown = new Map(), blocks = new Map(), memo = new Map();
  const box = vm.createContext({settings: {review: true, desktop:true, target:'zh', glossary:[]}, extensionOn: true, contextLost: false, running: 0, memo, location: {href: 'current'}, selectionBusy: () => false,
    CHATTER:'chat', automaticPageAllowed:() => true, epoch:1, lineRequest:() => undefined,
    T: {directionFor: () => 'en-zh', isTranslatable:() => true, matchingTerms:() => [], readingTerms:() => []},
    page: {active: true, route:'current', mode: 'bilingual', run: 1, blocks},
    document: {visibilityState: 'visible'}, parallel: () => box.lanes > 2, lanes: 8, readingRank: el => el.rank, pageLang: () => 'en', blockSource: el => el.source,
    getSelection: () => box.selection, selection: null, renderBlock: (el, text) => { el.output.textContent = text; shown.set(el, text); },
    chrome: {runtime: {sendMessage: message => new Promise((resolve, reject) => sent.push({message, resolve, reject}))}}});
  vm.runInContext(between(script, 'function translate(text, {', 'let ui;') +
    between(script, 'const REVIEWS = 6;', 'function updatePagePill()') + ';this.api = {rememberLook, pumpReviews, looks, unread, get reviewing() { return reviewing; }}', box);
  const add = (source, rank = 0, parts = [source]) => {
    const el = {source, rank, matches:() => false, output: {textContent: '初稿 ' + source}, closest: () => null, querySelector: () => el.output, isConnected: true};
    blocks.set(el, {state: 'done', run:1, source, key: pageKey(source)});
    memo.set(pageKey(source), Promise.resolve(el.output.textContent));
    if (!box.api.looks.has(pageKey(source))) box.api.rememberLook(pageKey(source), {direction: 'en-zh', run: 1, joined: values => values.join(''), parts: parts.map(text => ({text, value: '初稿 ' + text}))});
    box.api.unread.add(el);
    return el;
  };
  return {box, sent, shown, add, blocks, answer: async (index, text) => { sent[index].resolve({ok: true, text}); await flush(); }, texts: () => sent.map(s => s.message.text)};
}

test('finished paragraphs are read again only while no text is waiting, the visible ones first', async () => {
  const r = reader();
  for (let i = 0; i < 9; i++) r.add('p' + i, 8 - i);
  r.add('far', 14); r.box.running = 1;
  r.box.api.pumpReviews();
  assert.equal(r.sent.length, 0);
  r.box.running = 0; r.box.api.pumpReviews();
  assert.deepEqual(r.texts(), ['p8', 'p7', 'p6', 'p5', 'p4', 'p3']);
  await r.answer(0, '');
  assert.deepEqual(r.texts().slice(6), ['p2']);
  // A new text on the page goes first.
  r.box.running = 2;
  await r.answer(1, '更好 p7');
  assert.equal(r.sent.length, 7);
  assert.deepEqual([...r.shown.values()], ['更好 p7']);
  r.box.running = 0; r.box.api.pumpReviews();
  assert.deepEqual(r.texts().slice(7), ['p1']);
  for (let i = 2; i < 9; i++) await r.answer(i, '');
  assert.equal(r.texts()[8], 'p0');
  assert.equal(r.box.api.reviewing, 0);
  assert.equal(r.box.api.unread.size, 1);
  for (const change of [{lanes: 2}, {extensionOn: false}, {settings: {review: false}}, {document: {visibilityState: 'hidden'}}]) {
    const p = reader(); p.add('a'); Object.assign(p.box, change); p.box.api.pumpReviews();
    assert.equal(p.sent.length, 0);
  }
});

test('the same words change together, a long paragraph keeps its other parts, and a selection keeps its text', async () => {
  const r = reader();
  const one = r.add('same'), two = r.add('same'), long = r.add('long', 1, ['First.', 'Second.']), held = r.add('held', 2);
  r.box.api.pumpReviews();
  assert.deepEqual(r.texts(), ['same', 'First.', 'Second.', 'held']);
  await r.answer(0, '更好');
  assert.deepEqual([r.shown.get(one), r.shown.get(two)], ['更好', '更好']);
  await r.answer(1, ''); assert.equal(r.shown.has(long), false);
  await r.answer(2, '第二句更好');
  assert.equal(r.shown.get(long), '初稿 First.第二句更好');
  r.box.selection = {isCollapsed: false, containsNode: node => node === held || node === held.output};
  // Only the background cache serves the next visit. The page keeps its first
  // promise, including when the reader selected this block during review.
  const background = translator();
  assert.equal(await background.page('held'), '原來的影片。');
  background.box.better = '更好';
  await r.answer(3, await background.api.readerReview('held', 'en-zh', 'doc:1'));
  assert.equal(r.shown.has(held), false);
  assert.equal(held.output.textContent, '初稿 held');
  assert.equal(await r.box.memo.get(pageKey('held')), '初稿 held');
  assert.deepEqual([...background.box.localTranslationMemo.cache.values()], ['更好']);
  assert.equal(await background.page('held', 'next:1'), '更好');
  assert.equal(background.calls.length, 1);
});

test('a duplicate block must pass its own live checks before receiving a shared revision', async () => {
  for (const change of [
    (r, el) => { el.output.textContent = '網站改寫'; },
    (r, el) => { el.isConnected = false; },
    (r, el) => { el.rank = 15; },
    (r, el) => { r.blocks.get(el).run++; },
    (r, el) => { r.blocks.get(el).key = 'other'; },
    (r, el) => { r.box.automaticPageAllowed = node => node !== el; },
    (r, el) => { r.box.selection = {isCollapsed:false, containsNode: node => node === el}; }
  ]) {
    const r = reader(), first = r.add('same'), second = r.add('same');
    r.box.api.pumpReviews();
    assert.deepEqual(r.texts(), ['same']);
    change(r, second);
    await r.answer(0, '更好');
    assert.equal(r.shown.get(first), '更好');
    assert.equal(r.shown.has(second), false);
    assert.equal(await r.box.memo.get(pageKey('same')), '初稿 same');
  }
});

test('a late answer never changes a page that moved on', async () => {
  for (const change of [r => r.box.memo.clear(), r => { r.box.page.mode = 'replace'; }, r => { r.box.page.active = false; }, (r, el) => { el.source = 'edited'; }, (r, el) => { r.blocks.get(el).state = 'busy'; }, (r, el) => { r.blocks.delete(el); }]) {
    const r = reader(), el = r.add('a');
    r.box.api.pumpReviews();
    change(r, el);
    await r.answer(0, '更好');
    assert.equal(r.shown.size, 0);
    assert.equal(r.box.api.reviewing, 0);
  }
  const r = reader(); r.add('a'); r.box.api.pumpReviews();
  r.sent[0].reject(Error('Extension context invalidated.')); await flush();
  assert.equal(r.box.api.reviewing, 0);
  assert.equal(r.box.contextLost, true);
});
