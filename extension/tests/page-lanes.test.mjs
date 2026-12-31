import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import {NativeClient} from '../native-client.mjs';
import {installReaderTools} from '../reader-background.mjs';

const script = readFileSync(new URL('../reader/content.js', import.meta.url), 'utf8');
const between = (from, to) => script.slice(script.indexOf(from), script.indexOf(to, script.indexOf(from)));
const flush = () => new Promise(resolve => setImmediate(resolve));

/** The production scheduler with jobs that finish when told to. */
function scheduler({lanes = 8, desktop = true} = {}) {
  const box = vm.createContext({page:{active:false}, settings: {desktop}, queue: [], urgent: [], activeSelections: new Set(), setTimeout, chrome: {runtime: {}}});
  vm.runInContext('let running = 0;' + between('let lanes = 0, urgentRunning = 0;', '// Finish the original viewport') +
    'function pump() { if (parallel()) pumpLanes(); }; this.api = {pump, noteLanes, get running() { return running; }};', box);
  const started = [], jobs = new Map();
  const add = (id, options = {}) => {
    const job = {id, resolve() { job.settled = true; }, reject(error) { job.failed = error; },
      run: () => { started.push(id); return new Promise((resolve, reject) => jobs.set(id, {resolve, reject})); }, ...options};
    (options.selection ? box.urgent : box.queue).push(job);
    box.api.pump();
    return job;
  };
  box.api.noteLanes(lanes);
  return {box, started, add, finish: async id => { jobs.get(id).resolve('ok'); await flush(); }, fail: async id => { jobs.get(id).reject(Error('no')); await flush(); }};
}

test('fills every lane plus a short look-ahead, then one text for each that finishes', async () => {
  const s = scheduler({lanes: 8});
  for (let i = 0; i < 20; i++) s.add(i);
  assert.deepEqual(s.started, [...Array(11).keys()]);
  await s.finish(4);
  assert.deepEqual(s.started.slice(11), [11]);
  await s.fail(0);
  assert.deepEqual(s.started.slice(11), [11, 12]);
});

test('a selection starts at once and takes no place from the page', async () => {
  const s = scheduler({lanes: 3});
  for (let i = 0; i < 10; i++) s.add(i);
  assert.equal(s.started.length, 6);
  const selection = s.add('selection', {selection: true});
  assert.equal(s.started.at(-1), 'selection');
  assert.equal(s.box.activeSelections.size, 1);
  await s.finish(1);
  assert.deepEqual(s.started.slice(-2), ['selection', 6]);
  await s.finish('selection');
  assert.equal(selection.settled, true);
  assert.equal(s.box.activeSelections.size, 0);
  assert.equal(s.started.length, 8);
});

test('stays with the ordinary queue for two lanes, another engine or an older App', () => {
  for (const options of [{lanes: 2}, {lanes: 1}, {lanes: 0}, {lanes: null}, {lanes: 8, desktop: false}]) {
    const s = scheduler(options);
    s.add(0);
    assert.deepEqual(s.started, []);
  }
});

/** Native messages with replies under the test's control. */
function client(lanes = 8) {
  const sent = [];
  let receive, disconnect;
  const port = {onMessage: {addListener: fn => { receive = fn; }}, onDisconnect: {addListener: fn => { disconnect = fn; }}, postMessage: m => sent.push(m), disconnect() {}};
  const native = new NativeClient({connectNative: () => port, lastError: undefined});
  native.lanes = lanes;
  return {native, sent, answer: (index, result = {text: 'ok'}) => receive({id: sent[index].id, ok: true, result}), disconnect: () => disconnect()};
}
const text = (n, extra = {}) => ({text: 'p' + n, pagePrompt: true, ...extra});

test('page texts from several tabs wait in order and never crowd out captions or selections', async () => {
  const c = client();
  const pages = Array.from({length: 25}, (_, i) => c.native.request('translate', text(i), 5000));
  await flush();
  assert.equal(c.sent.length, 20);
  const selection = c.native.request('translate', {text: 'selected', interactive: true}, 5000);
  const audio = c.native.request('decode', {audio: ''}, 5000);
  await flush();
  assert.deepEqual(c.sent.slice(20).map(m => m.text ?? m.op), ['selected', 'decode']);
  c.answer(20); c.answer(21);
  await Promise.all([selection, audio]);
  c.answer(3); c.answer(0);
  await flush();
  assert.deepEqual(c.sent.slice(22).map(m => m.text), ['p20', 'p21']);
  for (let i = 0; i < c.sent.length; i++) if (![3, 0, 20, 21].includes(i)) c.answer(i);
  await flush();
  for (let i = 24; i < c.sent.length; i++) c.answer(i);
  await Promise.all(pages);
  assert.equal(c.native.pending.size, 0);
});

test('switching translation off releases page texts that never left the browser', async () => {
  const c = client();
  const pages = Array.from({length: 22}, (_, i) => c.native.request('translate', text(i), 5000).catch(error => error.message));
  await flush();
  c.native.cancelTranslations();
  assert.deepEqual([...new Set(await Promise.all(pages))], ['TRANSLATION_DISABLED']);
  await flush();
  assert.deepEqual(c.sent.filter(m => m.op === 'translate').length, 20);
});

test('an App without lanes keeps twelve shared places, and its later page texts wait instead of failing', async () => {
  const c = client(0);
  const pages = Array.from({length: 14}, (_, i) => c.native.request('translate', text(i), 5000));
  await flush();
  assert.equal(c.sent.length, 12);
  const audio = c.native.request('decode', {audio: ''}, 5000);
  await flush();
  assert.equal(c.sent.at(-1).op, 'decode');
  c.answer(12); await audio;
  for (let i = 0; i < c.sent.length; i++) if (i !== 12) { c.answer(i); await flush(); }
  assert.deepEqual((await Promise.all(pages)).length, 14);
  assert.deepEqual(c.sent.filter(m => m.op === 'translate').map(m => m.text), Array.from({length: 14}, (_, i) => 'p' + i));
});

test('a restarted App answers every page text once, and its lanes are learned again', async () => {
  const fresh = client(0);
  const ready = fresh.native.request('prepare-text', {}, 5000);
  await flush();
  fresh.answer(0, {accepted: true, lanes: 8});
  await ready;
  assert.equal(fresh.native.lanes, 8);
  const pages = Array.from({length: 23}, (_, i) => fresh.native.request('translate', text(i), 5000));
  await flush();
  assert.equal(fresh.sent.length, 21);
  fresh.disconnect();
  assert.equal(fresh.native.lanes, 0);
  await new Promise(resolve => setTimeout(resolve, 260));
  assert.equal(fresh.sent.length, 33);
  for (let i = 21; i < fresh.sent.length; i++) { fresh.answer(i, {text: fresh.sent[i].text, lanes: 8}); await flush(); }
  assert.deepEqual((await Promise.all(pages)).map(r => r.text), Array.from({length: 23}, (_, i) => 'p' + i));
  assert.equal(fresh.native.lanes, 8);
});

test('reaching for the selection button warms the model once; selecting text alone does not', async () => {
  for (const [desktop, asked] of [[true, 1], [false, 0]]) {
    const sent = [], listeners = {}, buttons = [], translated = [];
    const element = () => { const on = {}; const el = {style: {}, on, addEventListener: (type, run, options) => { on[type] = options?.once ? event => { delete on[type]; run(event); } : run; }}; buttons.push(el); return el; };
    const box = vm.createContext({epoch:1, location:{href:'first'}, page:{active:false}, settings: {desktop, selectionButton: true, target: 'zh'}, queue: [], urgent: [], activeSelections: new Set(), setTimeout: run => run(), innerWidth: 900, innerHeight: 600, extensionOn: true, ui: null, fab: null,
      document: {addEventListener: (type, run) => { listeners[type] = run; }, createElement: element}, T: {directionFor: () => 'en-zh'}, pageLang: () => 'en', selectedText: () => 'A trail.', selectionRect: () => ({}), selectionIconBox: () => ({left: 1, top: 1}),
      removeSelectionUi() {}, t: value => value, uiRoot: () => ({shadow: {append() {}}}), translateSelection(value) {translated.push(value);}, chrome: {runtime: {sendMessage: async message => { sent.push(message.type); return {lanes: 8}; }}}});
    vm.runInContext('let running = 0;' + between('let lanes = 0, urgentRunning = 0;', '// Finish the original viewport') + 'function pump() {}' +
      between("document.addEventListener('mouseup', event => {", "document.addEventListener('mousedown', event => {") + ';this.known = () => lanes;', box);
    listeners.mouseup({button: 0, composedPath: () => []});
    await flush();
    assert.equal(buttons.length, 1);
    assert.deepEqual(sent, []);
    buttons[0].on.pointerenter({}); buttons[0].on.pointerenter?.({});
    await flush();
    assert.deepEqual(sent, Array(asked).fill('reader-lanes'));
    assert.equal(box.known(), asked ? 8 : 0);
    box.location.href = 'next';
    buttons[0].on.click();
    assert.deepEqual(translated, []);
    listeners.mouseup({button: 0, composedPath: () => []});
    buttons[1].on.click();
    assert.deepEqual(translated, ['A trail.']);
  }
});

test('a site that is always translated wakes the model while its page still loads', async () => {
  let updated, asked = 0, translated = 0;
  const inert = {addListener() {}};
  installReaderTools({translate: async () => { translated++; return ''; }, lanes: {known: () => 0, ask: async () => { asked++; throw Error('App closed'); }},
    chrome: {contextMenus: {onClicked: inert}, runtime: {id: 'test', onMessage: inert}, tabs: {onUpdated: {addListener: run => { updated = run; }}},
      storage: {onChanged: inert, local: {get: async () => ({readerAutoSites: {'news.example.test': true, 'off.example.test': false}})}}}});
  const visit = async (change, tab) => { updated(7, change, tab); await flush(); };
  await visit({status: 'loading', url: 'https://news.example.test/today'});
  assert.equal(asked, 1);
  // A reload names no address of its own.
  await visit({status: 'loading'}, {url: 'https://news.example.test/today'});
  assert.equal(asked, 2);
  for (const [change, tab] of [[{status: 'complete'}, {url: 'https://news.example.test/today'}], [{title: 'x'}, {url: 'https://news.example.test/today'}],
    [{status: 'loading', url: 'https://off.example.test/'}], [{status: 'loading', url: 'https://other.example.test/'}], [{status: 'loading', url: 'about:blank'}], [{status: 'loading'}, {}]])
    await visit(change, tab);
  assert.equal(asked, 2);
  assert.equal(translated, 0);
});

test('a pending probe cannot clear a newer capacity confirmation, including the same count', async () => {
  for (const lanes of [0, 8]) {
    const {box, add, started} = scheduler({lanes});
    box.epoch = 1;
    let reply;
    box.chrome.runtime.sendMessage = () => new Promise(resolve => { reply = resolve; });
    const pending = vm.runInContext('requestLanes()', box);
    await flush();
    box.api.noteLanes(8);
    reply({lanes: 0});
    await pending;
    for (let i = 0; i < 12; i++) add(i);
    assert.deepEqual(started, [...Array(11).keys()]);
  }
});

test('a fresh zero still resets capacity and a previous translator cannot restore it', async () => {
  const {box} = scheduler();
  box.epoch = 1;
  const replies = [];
  box.chrome.runtime.sendMessage = () => new Promise(resolve => replies.push(resolve));
  const old = vm.runInContext('requestLanes()', box);
  const current = vm.runInContext('requestLanes()', box);
  await flush();
  replies[1]({lanes: 0});
  await current;
  assert.equal(vm.runInContext('lanes', box), 0);
  box.epoch++;
  replies[0]({lanes: 8});
  await old;
  assert.equal(vm.runInContext('lanes', box), 0);
  box.api.noteLanes(1);
  assert.equal(vm.runInContext('lanes', box), 1);
});

test('lane discovery drops its timeout on a fast reply or a disconnected host', async () => {
  for (const failed of [false, true]) {
    const {box} = scheduler({lanes: 0});
    const timers = new Set();
    box.epoch = 1;
    box.setTimeout = (fn, ms) => { assert.equal(ms, 40); timers.add(fn); return fn; };
    box.clearTimeout = id => timers.delete(id);
    box.chrome.runtime.sendMessage = async () => {
      if (failed) throw new Error('host disconnected');
      return {lanes: 4};
    };
    await vm.runInContext('askLanes()', box);
    assert.equal(vm.runInContext('lanes', box), failed ? 0 : 4);
    assert.equal(timers.size, 0);
  }
});

test('lane discovery still releases the page on timeout and accepts a late capacity reply', async () => {
  const {box} = scheduler({lanes: 0});
  box.epoch = 1;
  let expire, reply, started = false;
  box.setTimeout = (fn, ms) => { assert.equal(ms, 40); expire = fn; return fn; };
  box.clearTimeout = id => assert.equal(id, expire);
  box.chrome.runtime.sendMessage = () => new Promise(resolve => { reply = resolve; });
  const start = vm.runInContext('askLanes()', box).then(() => { started = true; });
  await flush();
  assert.equal(started, false);
  expire();
  await start;
  assert.equal(vm.runInContext('lanes', box), 0);
  reply({lanes: 4});
  await flush();
  assert.equal(vm.runInContext('lanes', box), 4);
});
