// Alt+A on a page whose top frame has no live reader script (tab opened before the extension
// was installed or reloaded) used to do nothing at all: the message went to a dead or missing
// listener, the error was swallowed, and nothing on screen said the key had arrived.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {installReaderTools, READER_SCRIPTS} from '../reader-background.mjs';

const root = new URL('../', import.meta.url);
const NO_RECEIVER = 'Could not establish connection. Receiving end does not exist.';

function fakeChrome({replies = [], inject = async () => [{}], uiLanguage = 'zh-TW'} = {}) {
  const listeners = {message: [], click: [], command: []};
  const sent = [], injected = [], css = [], badges = [], titles = [];
  const event = name => ({addListener: fn => listeners[name]?.push(fn)});
  return {
    listeners, sent, injected, css, badges, titles,
    runtime: {id: 'self', getURL: path => 'chrome-extension://self/' + path, onMessage: event('message'), onInstalled: event('x'), onStartup: event('x')},
    storage: {local: {get: async () => ({'vocalume.uiLanguage': uiLanguage})}, onChanged: event('x')},
    i18n: {getUILanguage: () => uiLanguage},
    contextMenus: {removeAll: done => done(), create() {}, onClicked: event('click')},
    commands: {onCommand: event('command')},
    action: {
      setBadgeText: async ({tabId, text}) => { badges.push({tabId, text}); },
      setBadgeBackgroundColor: async () => {},
      setTitle: async ({tabId, title}) => { titles.push({tabId, title}); }
    },
    scripting: {
      executeScript: async details => { injected.push(details); return inject(details); },
      insertCSS: async details => { css.push(details); }
    },
    tabs: {
      sendMessage: async (tabId, message, options) => {
        sent.push({tabId, message, options});
        const next = replies.shift();
        if (next instanceof Error) throw next;
        return next;
      },
      query: async () => [{id: 9}]
    }
  };
}

test('the reader scripts injected on demand are the manifest content scripts, in order', () => {
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'));
  const entry = manifest.content_scripts.find(script => script.js.includes('reader/content.js'));
  assert.deepEqual(READER_SCRIPTS, entry.js);
  assert.ok(manifest.permissions.includes('scripting'), 'injecting into an old tab needs the scripting permission');
});

test('Alt+A on a tab whose top frame has no reader injects it and starts the page', async () => {
  // Only an ad iframe answers (with nothing), which is what a Narou tab opened before the
  // extension loaded does in Chromium: sendMessage resolves undefined.
  const api = fakeChrome({replies: [undefined, {ok: true, active: true, mode: 'bilingual'}]});
  installReaderTools({chrome: api, translate: async () => ''});
  const [command] = api.listeners.command;
  await command('reader-page', {id: 7});
  assert.deepEqual(api.injected, [{target: {tabId: 7, frameIds: [0]}, files: READER_SCRIPTS}]);
  assert.deepEqual(api.css, [{target: {tabId: 7, frameIds: [0]}, files: ['reader/content.css']}]);
  assert.deepEqual(api.sent.map(({message, options}) => [message, options]), [
    [{type: 'reader-page', action: 'toggle'}, undefined],
    // The retry goes to the top frame only, so iframes that already started are not toggled off.
    [{type: 'reader-page', action: 'start'}, {frameId: 0}]
  ]);
  assert.equal(api.badges.at(0).text, '…', 'the toolbar shows the key arrived');
  assert.equal(api.badges.at(-1).text, '', 'and clears once the page took over');
});

test('Alt+A where nothing can run shows a visible failure instead of doing nothing', async () => {
  const api = fakeChrome({
    replies: [new Error(NO_RECEIVER)],
    inject: async () => { throw new Error('Cannot access contents of url "opera://startpage". Extension manifest must request permission to access this host.'); }
  });
  installReaderTools({chrome: api, translate: async () => ''});
  await api.listeners.command[0]('reader-page', {id: 4});
  assert.equal(api.badges.at(-1).text, '!');
  assert.match(api.titles.at(-1).title, /VocaLume/u);
  assert.match(api.titles.at(-1).title, /重新整理/u, 'the tooltip says what to do');
  assert.equal(api.sent.length, 1, 'no retry after a failed injection');
});

test('a top frame that answers is left alone and its failure is shown', async () => {
  const ok = fakeChrome({replies: [{ok: true, active: false, mode: 'bilingual'}]});
  installReaderTools({chrome: ok, translate: async () => ''});
  await ok.listeners.command[0]('reader-page', {id: 3});
  assert.deepEqual(ok.injected, []);
  assert.deepEqual(ok.badges.map(badge => badge.text), ['…', '']);

  const failed = fakeChrome({replies: [{ok: false}], uiLanguage: 'en'});
  installReaderTools({chrome: failed, translate: async () => ''});
  await failed.listeners.command[0]('reader-page', {id: 3});
  assert.deepEqual(failed.injected, []);
  assert.equal(failed.badges.at(-1).text, '!');
  assert.match(failed.titles.at(-1).title, /could not start/iu);
});

test('the context menu takes the same path as the shortcut', async () => {
  const api = fakeChrome({replies: [new Error(NO_RECEIVER), {ok: true, active: true}]});
  installReaderTools({chrome: api, translate: async () => ''});
  await api.listeners.click[0]({menuItemId: 'vlr-page'}, {id: 8});
  assert.equal(api.injected.length, 1);
  assert.equal(api.badges.at(-1).text, '');
});

test('a shortcut with no tab passed still finds the focused tab', async () => {
  const api = fakeChrome({replies: [{ok: true, active: true}]});
  installReaderTools({chrome: api, translate: async () => ''});
  await api.listeners.command[0]('reader-page', undefined);
  assert.equal(api.sent[0].tabId, 9);
});

function loadContent(window) {
  const listeners = [];
  const T = vm.runInContext(readFileSync(new URL('reader/text-tools.js', root), 'utf8') + ';VocaLumeReaderText', vm.createContext({}));
  const chrome = {
    runtime: {id: 'new', onMessage: {addListener: fn => listeners.push(fn)}, sendMessage: async () => ({ok: true, text: ''})},
    storage: {local: {get: async () => ({})}, onChanged: {addListener() {}}}
  };
  const document = {documentElement: {lang: 'ja', classList: {add() {}, remove() {}}}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}};
  const context = vm.createContext({VocaLumeReaderText: T, VocaLumeReaderI18n: {t: key => key}, window, document, location: {hostname: 'ncode.syosetu.com'}, chrome, addEventListener() {}, setInterval: () => 1, clearInterval() {}});
  vm.runInContext(readFileSync(new URL('reader/content.js', root), 'utf8'), context);
  return listeners;
}

test('a reader left behind by an extension reload does not block the new one', () => {
  const orphan = {};
  orphan.top = orphan;
  orphan.__vocalumeReader = true; // what the 4.6.8 reader leaves on the page
  assert.equal(loadContent(orphan).length, 1, 'the injected reader listens for Alt+A');
  assert.equal(loadContent(orphan).length, 0, 'but a second copy next to a live one does not');
});

test('page status says when nothing was found, when the engine is slow, and why it failed', () => {
  const {pageStatus} = vm.runInContext(readFileSync(new URL('reader/text-tools.js', root), 'utf8') + ';VocaLumeReaderText', vm.createContext({}));
  const at = (state, now = 0) => pageStatus({total: 0, done: 0, pending: 0, failed: 0, skipped: 0, scanned: true, startedAt: 0, error: '', ...state}, now);
  assert.equal(at({scanned: false}).key, '已收到，正在找要翻譯的文字…');
  assert.equal(at({}).key, '這頁沒有找到要翻譯的文字。');
  assert.equal(at({total: 5, pending: 3}, 1000).key, '翻譯中 {done}/{total}');
  assert.equal(at({total: 5, pending: 3}, 6000).key, '翻譯中 {done}/{total}，等待翻譯引擎回應…');
  assert.equal(at({total: 5, done: 2, pending: 3}, 6000).key, '翻譯中 {done}/{total}', 'once text arrives the wait note goes away');
  assert.equal(at({total: 4, done: 4, skipped: 4}).key, '這頁已經是閱讀語言，沒有要翻譯的文字。');
  assert.equal(at({total: 58, done: 27, skipped: 27}).key, '已翻譯 {done}/{total} 段，其餘捲動到時翻譯');
  assert.deepEqual(JSON.parse(JSON.stringify(at({total: 4, done: 1, failed: 3, error: 'VocaLume desktop app is not reachable'}))),
    {key: '已翻譯 {done} 段（失敗原因：{error}）', values: {done: 1, total: 4, error: 'VocaLume desktop app is not reachable'}});
  assert.equal(at({total: 4, done: 4}).key, '已翻譯 {done} 段');
  assert.equal(at({total: 58, done: 27}).key, '已翻譯 {done}/{total} 段，其餘捲動到時翻譯', 'blocks below the fold are still to come');
  assert.equal(at({total: 2, done: 0, failed: 2, error: 'x'.repeat(300)}).values.error.length, 80, 'long errors are cut short');
});

test('provisional text only reaches the initiating document, never another page in the same tab', async () => {
  const chrome = fakeChrome();
  installReaderTools({chrome, translate: async (_text, _dir, _terms, _priority, _local, progress) => {
    progress?.('顯示一段');
    return '完整的翻譯';
  }});
  const ask = documentId => new Promise(reply => chrome.listeners.message[0](
    {type:'reader-translate',text:'一部の文字です。',direction:'ja-zh',previewId:87},
    {id:'self', tab:{id:91}, documentId}, reply));
  assert.deepEqual(await ask('doc-A'), {ok:true,text:'完整的翻譯'});
  assert.deepEqual(await ask(undefined), {ok:true,text:'完整的翻譯'});
  assert.deepEqual(chrome.sent, [{tabId:91,message:{type:'reader-preview',id:87,value:'顯示一段'},options:{documentId:'doc-A'}}]);
});
