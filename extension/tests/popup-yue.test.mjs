import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {translateUiText} from '../ui-language.mjs';
import {captureStatus} from '../capture-status.mjs';

const read = name => fs.readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const popup = read('popup.js').replace(/^import .*;\n/gm, '');
const fonts = read('caption-fonts.js');
const settle = () => new Promise(resolve => setImmediate(resolve));

// Model only popup events and in-memory storage. Never connect to a tab or desktop app.
async function view(initial = {}, health = {}, duringHealth) {
  const saved = {captionStyleV34: true, ...structuredClone(initial)};
  const nodes = new Map(), sent = [], writes = [];
  class Field {
    options = []; listeners = {}; attrs = {}; style = {}; dataset = {};
    value = ''; checked = false;
    add(item) { this.options.push(item); }
    setAttribute(key, value) { this.attrs[key] = value; }
    before(el) { nodes.set('#' + el.id, el); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    async emit(type, value) {
      if (value !== undefined) this.value = value;
      for (const fn of this.listeners[type] || []) fn({target: this});
      await settle();
    }
  }
  function get(key) {
    if (!nodes.has(key)) nodes.set(key, new Field());
    return nodes.get(key);
  }
  const swap = get('[data-swap="speech"]');
  swap.dataset.swap = 'speech';
  for (const [id, values] of [['engineMode',['desktop','browser']],['captionInput',['auto','audio','player','youtube']]]) {
    get('#' + id).options = values.map(value => ({value}));
  }
  let notify;
  const local = {
    get: async keys => Object.fromEntries([].concat(keys).filter(k => k in saved).map(k => [k, structuredClone(saved[k])])),
    set: async edit => { writes.push(structuredClone(edit)); Object.assign(saved, structuredClone(edit)); }
  };
  const context = {
    document: {documentElement: {lang: 'zh-TW'}, createElement: () => new Field(), querySelector: get,
      querySelectorAll: selector => selector === '[data-swap]' ? [swap] : []},
    Option: class { constructor(label, value) { this.label = label; this.value = value; } },
    chrome: {storage: {local, onChanged: {addListener: fn => { notify = fn; }}},
      tabs: {query: async () => [{id: 1, url: 'https://example.test/'}]},
      runtime: {getManifest: () => ({version: 'test'}), sendMessage(message, reply) {
        sent.push(message);
        if (message.type === 'health' && duringHealth) {
          const changes = {};
          for (const [key, newValue] of Object.entries(duringHealth)) {
            changes[key] = {oldValue: saved[key], newValue};
            saved[key] = newValue;
          }
          duringHealth = undefined;
          notify(changes, 'local');
        }
        reply({ok: true, text: message.type === 'health' ? health : ''});
      }}},
    API_PROVIDERS: [], apiProfile: () => ({}), selectedApi: () => 'auto',
    captureStatus, translateUiText, URL, setInterval() {}, setTimeout() {}
  };
  vm.runInNewContext(fonts, context);
  vm.runInNewContext(popup, context);
  await settle();
  assert.equal(get('main').attrs['aria-busy'], 'false');
  assert.equal(get('#controls').disabled, false);
  return {get, saved, writes, sent, swap, local, notify: changes => notify(changes, 'local'),
    disabled: (id, code) => get('#' + id).options.find(o => o.value === code).disabled,
    change: (id, value) => get('#' + id).emit(id === 'captionInput' ? 'input' : 'change', value)};
}

test('only the spoken source names Mandarin instead of the output script', async () => {
  const v = await view();
  const label = id => v.get('#' + id).options.find(o => o.value === 'zh').label;
  const locales = ['zh-TW', 'zh-CN', 'en', 'ja', 'ko'];
  assert.deepEqual(locales.map(locale => translateUiText(label('speechSource'), locale)),
    ['國語', '普通话', 'Mandarin', '中国語（標準語）', '표준 중국어']);
  for (const id of ['speechTarget', 'readSource', 'readTarget', 'typeSource', 'typeTarget']) {
    assert.equal(label(id), '繁體中文');
  }
});

test('Korean explains the Whisper fallback and CC hides the unused profile without resetting it', async () => {
  const v = await view({speechMode: 'browser', languageSettings: {speechSource: 'ko', speechTarget: 'zh'},
    browserSpeechProfile: 'small-fp16'});
  const hint = v.get('#speechCompatibility');
  assert.equal(v.get('#browserSpeechOptions').hidden, false);
  const notes = ['zh-TW', 'zh-CN', 'en', 'ja', 'ko'].map(locale => translateUiText(hint.textContent, locale));
  assert.equal(new Set(notes).size, 5);
  for (const note of notes) assert.match(note, /Zipformer.*Whisper/);
  await v.change('captionInput', 'youtube');
  assert.equal(v.get('#browserSpeechOptions').hidden, true);
  assert.equal(hint.hidden, true);
  await v.change('captionInput', 'audio');
  assert.equal(v.get('#browserSpeechOptions').hidden, false);
  assert.equal(v.saved.browserSpeechProfile, 'small-fp16');
  await v.change('speechSource', 'en');
  assert.equal(hint.hidden, true);
});

const pair = {speechSource: 'yue', speechTarget: 'en'};
test('browser defaults and CC restrict both Cantonese options without changing preferences', async () => {
  const v = await view();
  assert.equal(v.get('#engineMode').value, 'browser');
  assert.equal(v.get('#captionInput').value, 'auto');
  assert.equal(v.writes.length, 0);
  for (const id of ['speechSource','speechTarget']) assert.equal(v.disabled(id, 'yue'), true);
  for (const id of ['readSource','readTarget','typeSource','typeTarget'])
    assert.equal(v.get('#' + id).options.some(o => o.value === 'yue'), false);
  await v.change('engineMode', 'desktop');
  assert.equal(v.disabled('speechSource', 'yue'), false);
  await v.change('captionInput', 'youtube');
  assert.equal(v.disabled('speechSource', 'yue'), true);
  assert.equal(v.disabled('speechTarget', 'yue'), true);
  assert.equal(v.get('#start').disabled, false);
});

for (const input of ['auto','audio','player']) test('desktop Cantonese accepts ' + input + ' in both directions', async () => {
  const v = await view({speechMode: 'desktop', languageSettings: pair, subtitleSettings: {captionInput: input}, translationEnabled: false});
  assert.equal(v.get('#start').disabled, false);
  assert.equal(v.disabled('engineMode', 'browser'), true);
  assert.equal(v.disabled('captionInput', 'youtube'), true);
  await v.swap.emit('click');
  assert.equal(v.saved.languageSettings.speechTarget, 'yue');
  assert.equal(v.saved.languageSettings.speechSource, 'en');
  assert.equal(v.saved.translationEnabled, false);
  assert.equal(v.saved.subtitleSettings.captionInput, input);
  assert.equal(v.get('#start').disabled, false);
  assert.equal(v.sent.some(m => m.type === 'subtitle-control' || m.type === 'prepare-text'), false);
  await v.change('speechTarget', 'ja');
  assert.equal(v.disabled('engineMode', 'browser'), false);
  assert.equal(v.disabled('captionInput', 'youtube'), false);
});

test('a route change during opening health updates the controls before Start becomes available', async () => {
  const v = await view({speechMode: 'desktop', translationEnabled: false}, {},
    {speechMode: 'browser', languageSettings: pair});
  assert.equal(v.get('#engineMode').value, 'browser');
  assert.equal(v.get('#speechSource').value, 'yue');
  assert.equal(v.get('#speechTarget').value, 'en');
  assert.equal(v.get('#desktopSettings').hidden, true);
  assert.equal(v.get('#start').disabled, true);
  await v.get('#start').emit('click');
  assert.equal(v.sent.some(m => m.type === 'subtitle-control'), false);
  assert.equal(v.writes.length, 0);
});

test('caption input changes during opening health update the Cantonese restriction', async () => {
  const v = await view({speechMode: 'desktop', languageSettings: pair, translationEnabled: false}, {},
    {subtitleSettings: {captionInput: 'youtube'}});
  assert.equal(v.get('#captionInput').attrs['aria-invalid'], 'true');
  assert.match(v.get('#speechCompatibility').textContent, /YouTube CC/);
  assert.equal(v.get('#start').disabled, true);
});

test('legacy conflicts block synthetic start and save only after both fixes', async () => {
  const v = await view({languageSettings: pair, speechMode: 'browser', subtitleSettings: {captionInput: 'youtube', fontSize: 24}});
  assert.equal(v.get('#start').disabled, true);
  assert.equal(v.get('#speechSource').value, 'yue');
  assert.equal(v.get('#speechSource').attrs['aria-invalid'], 'true');
  assert.match(v.get('#speechCompatibility').textContent, /YouTube CC/);
  await v.get('#start').emit('click');
  assert.equal(v.sent.some(m => m.type === 'subtitle-control'), false);
  await v.change('engineMode', 'desktop');
  assert.equal(v.writes.length, 0);
  await v.change('captionInput', 'auto');
  assert.deepEqual(v.writes, [{speechMode: 'desktop', subtitleSettings: {captionInput: 'auto', fontSize: 24}}]);
  assert.equal(v.get('#start').disabled, false);
  assert.deepEqual(v.saved.languageSettings, pair);
});

test('stale browser preference allows leaving Cantonese and blocks re-selection', async () => {
  const v = await view({languageSettings: pair});
  await v.swap.emit('click');
  assert.equal(v.writes.length, 0);
  assert.equal(v.disabled('speechSource', 'yue'), true);
  await v.change('speechTarget', 'zh');
  assert.equal(v.disabled('speechTarget', 'yue'), true);
  assert.equal(v.get('#start').disabled, false);
  assert.equal(v.saved.languageSettings.speechTarget, 'zh');
});

test('CC conflict does not block stopping an existing session or silently change engines', async () => {
  const v = await view({speechMode: 'desktop', languageSettings: pair}, {running: true});
  v.notify({subtitleSettings: {newValue: {captionInput: 'youtube'}}});
  assert.equal(v.get('#captionInput').attrs['aria-invalid'], 'true');
  assert.equal(v.get('#stop').disabled, false);
  await v.get('#stop').emit('click');
  assert.deepEqual(v.sent.filter(m => m.type === 'subtitle-control').map(m => m.action), ['stop']);
  assert.equal(v.writes.length, 0);
});

test('an unsaved correction cannot start a different stored direction', async () => {
  const v = await view({speechMode: 'desktop'});
  v.local.set = async () => { throw new Error('storage'); };
  await v.change('speechSource', 'yue');
  assert.equal(v.get('#start').disabled, true);
  assert.match(v.get('#speechCompatibility').textContent, /未儲存/);
  await v.get('#start').emit('click');
  assert.equal(v.sent.some(m => m.type === 'subtitle-control'), false);
});

test('localized advice never suggests browser fallback for Cantonese transcription', async () => {
  const v = await view({speechMode: 'desktop', languageSettings: pair, translationEnabled: false},
    {lastError: '請更新桌面 App 或改用瀏覽器語音辨識。'});
  const status = v.get('#status').textContent;
  assert.doesNotMatch(status, /瀏覽器/);
  assert.match(status, /VocaLume/);
  const advice = status.replace(/^提示：/, '');
  for (const message of [advice, v.get('#speechCompatibility').textContent]) {
    const versions = ['zh-TW','zh-CN','en','ja','ko'].map(locale => translateUiText(message, locale));
    assert.equal(new Set(versions).size, 5);
  }
});

test('changing another panel cannot persist a pending speech swap', async () => {
  const v = await view({speechMode: 'browser', languageSettings: pair});
  await v.swap.emit('click');
  await v.change('readSource', 'en');
  assert.equal(v.saved.languageSettings.readSource, 'en');
  assert.equal(v.saved.languageSettings.speechSource, 'yue');
  assert.equal(v.saved.languageSettings.speechTarget, 'en');
  assert.equal(v.get('#start').disabled, true);
});

test('storage changes and a late incompatible edit cannot enable a stale start', async () => {
  const v = await view({speechMode: 'desktop'});
  v.saved.speechMode = 'browser';
  await v.change('speechTarget', 'yue');
  assert.equal(v.writes.length, 0);
  assert.equal(v.get('#start').disabled, true);
  v.notify({speechMode: {newValue: 'browser'}});
  assert.equal(v.get('#engineMode').attrs['aria-invalid'], 'true');
  await v.change('engineMode', 'desktop');
  assert.equal(v.saved.languageSettings.speechTarget, 'yue');
  assert.equal(v.get('#start').disabled, false);
});

test('equal directions stay blocked until corrected, including with translation off', async () => {
  const v = await view({speechMode: 'desktop', languageSettings: pair, translationEnabled: false});
  await v.change('speechTarget', 'yue');
  assert.equal(v.writes.length, 0);
  assert.equal(v.get('#start').disabled, true);
  await v.change('speechTarget', 'zh');
  assert.equal(v.get('#start').disabled, false);
  assert.equal(v.saved.translationEnabled, false);
});
