import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import vm from 'node:vm';
import {cleanReaderGlossary, installReaderTools, readerLocale, readerPdfUrl} from '../reader-background.mjs';

const root = new URL('../', import.meta.url);
const load = file => {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(new URL(file, root), 'utf8'), context);
  return context;
};
const T = load('reader/text-tools.js').VocaLumeReaderText;

test('detects the language of a block from its script and the page language', () => {
  assert.equal(T.detectLanguage('今日はよく晴れています。'), 'ja');
  assert.equal(T.detectLanguage('東京大学', 'ja'), 'ja', 'kanji-only text on a Japanese page is Japanese');
  assert.equal(T.detectLanguage('今天天氣很好'), 'zh');
  assert.equal(T.detectLanguage('오늘은 날씨가 좋네요'), 'ko');
  assert.equal(T.detectLanguage('Night trains are back'), 'en');
  assert.equal(T.detectLanguage('Les trains de nuit reviennent', 'fr-FR'), 'fr');
  assert.equal(T.detectLanguage('Привет, мир'), 'ru');
  assert.equal(T.detectLanguage('12:30 · 2026'), '');
});

test('reads links and emphasis back from a translation, in translated order', () => {
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(T.parseTagged('根據<i2>一項新研究</i2>，<i1>大堡礁</i1>很大。', 2)),
    {gaps: ['根據', '，', '很大。'], tags: [{id: 2, text: '一項新研究'}, {id: 1, text: '大堡礁'}]});
  assert.deepEqual(plain(T.parseTagged('沒有標記', 0)), {gaps: ['沒有標記'], tags: []});
  for (const broken of ['<i1>少了一個</i1>', '<i1>a<i2>b</i2></i1>', '<i1>a</i1><i1>b</i1>', '<i1>a</i2><i2>b</i1>', '<i1>a</i1><i2>b', '<i1>a</i1><i3>b</i3>']) {
    assert.equal(T.parseTagged(broken, 2), null, broken);
  }
  assert.equal(T.stripTags('去<i1>這裡</i1>看<i2>'), '去這裡看');
});

test('skips text already in the reading language and text with nothing to translate', () => {
  assert.equal(T.directionFor('今日はいい天気', 'zh'), 'ja-zh');
  assert.equal(T.directionFor('今天天氣很好', 'zh'), '');
  assert.equal(T.directionFor('Hello there', 'ja'), 'en-ja');
  assert.equal(T.isTranslatable('https://example.com/a'), false);
  assert.equal(T.isTranslatable('— 42 —'), false);
  assert.equal(T.isTranslatable('猫'), true, 'a single CJK character is a word');
});

test('reads ruby base text and drops furigana and script', () => {
  const text = value => ({nodeType: 3, nodeValue: value});
  const element = (tagName, children = [], attributes = {}) => ({nodeType: 1, tagName, childNodes: children, hasAttribute: name => name in attributes});
  const paragraph = element('P', [
    element('RUBY', [text('異世界'), element('RP', [text('(')]), element('RT', [text('いせかい')]), element('RP', [text(')')])]),
    text('に転生した。'), element('BR'), text('  次の日。'),
    element('SPAN', [text('訳')], {'data-vlr': ''}),
    element('SCRIPT', [text('alert(1)')])
  ]);
  assert.equal(T.elementText(paragraph), '異世界に転生した。\n次の日。');
});

test('splits long text at sentence ends under the request limit', () => {
  const sentence = 'これは長い文章です。';
  const parts = T.splitLongText(sentence.repeat(300), 1200);
  assert.ok(parts.length >= 3);
  assert.ok(parts.every(part => part.length <= 1200));
  assert.ok(parts.slice(0, -1).every(part => part.endsWith('。')));
  assert.equal(parts.join(''), sentence.repeat(300));
});

test('parses a novel glossary and reports bad lines', () => {
  const {terms, invalid} = T.parseGlossary('リムル → 利姆路\nヴェルドラ->維爾德拉\n\n壊れた行\nA\tB');
  assert.deepEqual(JSON.parse(JSON.stringify(terms)), [{source: 'リムル', target: '利姆路'}, {source: 'ヴェルドラ', target: '維爾德拉'}, {source: 'A', target: 'B'}]);
  assert.deepEqual([...invalid], [4]);
  assert.equal(T.formatGlossary(terms.slice(0, 1)), 'リムル → 利姆路');
  assert.deepEqual(JSON.parse(JSON.stringify(T.matchingTerms('リムルが来た', terms))), [{source: 'リムル', target: '利姆路'}]);
});

const quad = (x, y, w, h) => [{x, y}, {x: x + w, y}, {x: x + w, y: y + h}, {x, y: y + h}];

test('groups vertical manga columns into one bubble, read right to left', () => {
  const regions = [
    // Bubble A: two vertical columns side by side.
    {text: 'いくぞ', quad: quad(200, 50, 30, 120), vertical: true, recognitionConfidence: 0.95},
    {text: 'みんな', quad: quad(236, 50, 30, 100), vertical: true, recognitionConfidence: 0.95},
    // Bubble B: far away on the left.
    {text: 'まって！', quad: quad(40, 60, 30, 130), vertical: true, recognitionConfidence: 0.9},
    // Low-confidence noise is ignored.
    {text: 'ゴゴゴ', quad: quad(400, 400, 20, 80), vertical: true, recognitionConfidence: 0.2}
  ];
  const blocks = T.groupOcrRegions(regions);
  assert.equal(blocks.length, 2);
  const a = blocks.find(block => block.text.includes('いくぞ'));
  assert.equal(a.text, 'みんないくぞ', 'right column first');
  assert.equal(a.vertical, true);
  assert.deepEqual(JSON.parse(JSON.stringify(a.box)), {x: 200, y: 50, w: 66, h: 120});
  assert.equal(blocks[0].text, 'みんないくぞ', 'rightmost bubble in the top row comes first');
});

test('groups horizontal lines of one caption and keeps separate captions apart', () => {
  const blocks = T.groupOcrRegions([
    {text: 'Welcome to', quad: quad(10, 10, 120, 20), recognitionConfidence: 0.9},
    {text: 'the night train', quad: quad(10, 34, 160, 20), recognitionConfidence: 0.9},
    {text: 'Exit', quad: quad(10, 300, 50, 20), recognitionConfidence: 0.9}
  ]);
  assert.deepEqual(Array.from(blocks, block => block.text), ['Welcome to the night train', 'Exit']);
});

test('groups a two-column PDF page into paragraphs per column', () => {
  const line = (str, x, y, w = 200) => ({str, x, y, w, h: 12});
  const blocks = T.groupPdfItems([
    line('Machine translation of web', 50, 100), line('pages is usually remote.', 50, 114),
    line('The extension runs the model', 320, 100), line('inside the browser tab.', 320, 114),
    line('A second paragraph starts', 50, 160), line('after a gap.', 50, 174),
    {str: '3', x: 300, y: 780, w: 6, h: 10}
  ]);
  assert.deepEqual(Array.from(blocks, block => block.text), [
    'Machine translation of web pages is usually remote.',
    'The extension runs the model inside the browser tab.',
    'A second paragraph starts after a gap.'
  ]);
  assert.equal(blocks[0].lines, 2);
});

test('joins hyphenated PDF lines and Japanese lines without spaces', () => {
  const blocks = T.groupPdfItems([
    {str: 'on-device trans-', x: 0, y: 0, w: 150, h: 12}, {str: 'lation works.', x: 0, y: 14, w: 120, h: 12},
    {str: '端末内で翻訳する', x: 0, y: 100, w: 120, h: 12}, {str: '拡張機能です。', x: 0, y: 114, w: 100, h: 12}
  ]);
  assert.deepEqual(Array.from(blocks, block => block.text), ['on-device translation works.', '端末内で翻訳する拡張機能です。']);
});

test('background cleans glossary terms from pages', () => {
  assert.deepEqual(cleanReaderGlossary([{source: ' リムル ', target: '利姆路'}, {source: '<b>', target: 'x'}, {source: 'a'}, 'bad']), [{source: 'リムル', target: '利姆路'}]);
  assert.equal(cleanReaderGlossary(Array.from({length: 40}, (_, i) => ({source: 's' + i, target: 't' + i}))).length, 12);
  assert.equal(readerLocale('ja', 'en-US'), 'ja');
  assert.equal(readerLocale('auto', 'zh-HK'), 'zh-TW');
  assert.equal(readerLocale(undefined, 'zh-CN'), 'zh-CN');
  assert.equal(readerPdfUrl({getURL: path => 'chrome-extension://id/' + path}, 'https://a.test/x y.pdf'), 'chrome-extension://id/reader/pdf.html?src=https%3A%2F%2Fa.test%2Fx%20y.pdf');
});

function fakeChrome() {
  const listeners = {message: [], click: [], command: []};
  const sent = [], created = [], captured = [];
  const event = name => ({addListener: fn => listeners[name]?.push(fn)});
  return {
    listeners, sent, created, captured,
    runtime: {id: 'self', getURL: path => 'chrome-extension://self/' + path, onMessage: event('message'), onInstalled: event('x'), onStartup: event('x')},
    storage: {local: {get: async () => ({})}, onChanged: event('x')},
    i18n: {getUILanguage: () => 'zh-TW'},
    contextMenus: {removeAll: done => done(), create: item => created.push(item), onClicked: event('click')},
    commands: {onCommand: event('command')},
    tabs: {
      sendMessage: async (tabId, message, options) => { sent.push({tabId, message, options}); },
      create: async options => { created.push(options); },
      query: async () => [{id: 9}],
      captureVisibleTab: async windowId => { captured.push(windowId); return 'data:image/png;base64,AAAA'; }
    }
  };
}
const call = (api, message, sender) => new Promise(resolve => {
  const keepOpen = api.listeners.message[0](message, sender, resolve);
  if (keepOpen !== true) resolve(undefined);
});

test('background routes reader translations through VocaLume\'s translator with clean glossary', async () => {
  const api = fakeChrome(), calls = [];
  installReaderTools({chrome: api, translate: async (...args) => { calls.push(args); return '譯文'; }});
  const reply = await call(api, {type: 'reader-translate', text: '原文', direction: 'ja-zh', priority: true, glossary: [{source: 'A', target: 'B'}, {bad: 1}]}, {id: 'self', tab: {id: 1}});
  assert.deepEqual(reply, {ok: true, text: '譯文'});
  assert.deepEqual(calls, [['原文', 'ja-zh', [{source: 'A', target: 'B'}], true, false]]);
  assert.equal(await call(api, {type: 'reader-translate', text: 'x'}, {id: 'someone-else'}), undefined, 'other extensions are ignored');
  const failed = await (async () => {
    const other = fakeChrome();
    installReaderTools({chrome: other, translate: async () => { throw new Error('不支援這組語言'); }});
    return call(other, {type: 'reader-translate', text: 'x', direction: 'xx'}, {id: 'self'});
  })();
  assert.deepEqual(failed, {ok: false, error: '不支援這組語言'});
});

test('screen capture is only for the sender\'s own visible tab', async () => {
  const api = fakeChrome();
  installReaderTools({chrome: api, translate: async () => ''});
  assert.deepEqual(await call(api, {type: 'reader-capture'}, {id: 'self', tab: {id: 3, windowId: 7, active: true}}), {ok: true, text: 'data:image/png;base64,AAAA'});
  assert.deepEqual(api.captured, [7]);
  assert.equal((await call(api, {type: 'reader-capture'}, {id: 'self', tab: {id: 4, windowId: 7, active: false}})).ok, false);
  assert.equal((await call(api, {type: 'reader-capture'}, {id: 'self'})).ok, false);
  assert.deepEqual(api.captured, [7]);
});

test('context menu and shortcuts reach the right frame', async () => {
  const api = fakeChrome();
  installReaderTools({chrome: api, translate: async () => ''});
  const [click] = api.listeners.click, [command] = api.listeners.command;
  click({menuItemId: 'vlr-selection', selectionText: '選択', frameId: 2}, {id: 5});
  click({menuItemId: 'vlr-image', srcUrl: 'https://a.test/p1.jpg', frameId: 0}, {id: 5});
  click({menuItemId: 'vlr-pdf', linkUrl: 'https://a.test/paper.pdf'}, {id: 5, index: 1});
  await command('reader-manga', {id: 6});
  assert.deepEqual(api.sent, [
    {tabId: 5, message: {type: 'reader-selection', text: '選択'}, options: {frameId: 2}},
    {tabId: 5, message: {type: 'reader-manga', srcUrl: 'https://a.test/p1.jpg', frame: false}, options: {frameId: 0}},
    {tabId: 6, message: {type: 'reader-manga'}, options: {frameId: 0}}
  ]);
  assert.deepEqual(api.created.at(-1), {url: 'chrome-extension://self/reader/pdf.html?src=https%3A%2F%2Fa.test%2Fpaper.pdf', index: 2});
});

test('manifest, package list and popup wire up every reading tool file', () => {
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'));
  assert.ok(manifest.permissions.includes('contextMenus'));
  const entry = manifest.content_scripts.find(script => script.js.includes('reader/content.js'));
  assert.deepEqual(entry.js, ['reader/text-tools.js', 'reader/messages.js', 'reader/content.js']);
  assert.equal(entry.all_frames, true);
  for (const file of [...entry.js, ...entry.css, 'reader/ocr.html', 'reader/pdf.html', 'reader/ocr-frame.mjs', 'reader/pdf-reader.mjs', 'reader/ocr-engine.mjs',
    'reader/vendor/ocr/sakutto-ocr.mjs', 'reader/vendor/ocr/pp-ocrv6-chars.txt', 'reader/vendor/ort/ort.wasm.min.mjs', 'reader/vendor/ort/ort-wasm-simd-threaded.wasm',
    'reader/vendor/pdfjs/pdf.min.mjs', 'reader/vendor/pdfjs/pdf.worker.min.mjs']) assert.ok(existsSync(new URL(file, root)), file);
  assert.deepEqual(manifest.web_accessible_resources, [{resources: ['reader/ocr.html'], matches: ['http://*/*', 'https://*/*', 'file:///*']}]);
  assert.deepEqual(Object.keys(manifest.commands), ['reader-page', 'reader-selection', 'reader-manga']);
  const workflow = readFileSync(new URL('../.github/workflows/beta.yml', root), 'utf8');
  assert.match(workflow, / reader reader-background\.mjs /);
  const popup = readFileSync(new URL('popup.html', root), 'utf8');
  const script = readFileSync(new URL('reader/popup.mjs', root), 'utf8');
  for (const [, id] of script.matchAll(/\$\('(\w+)'\)/g)) assert.match(popup, new RegExp(`id="${id}"`), id);
  const dictionary = readFileSync(new URL('reader/vendor/ocr/pp-ocrv6-chars.txt', root), 'utf8');
  assert.equal(dictionary.replace(/\n$/, '').split('\n').length, 18708);
});

test('the area translation notice and assigned shortcuts follow popup language changes', async () => {
  const reader = load('reader/messages.js').VocaLumeReaderI18n;
  const fields = new Map(), events = {};
  const field = id => {
    if (!fields.has(id)) fields.set(id, {
      dataset: {}, querySelector: () => ({}),
      addEventListener(type, fn) { this[type] = fn; }
    });
    return fields.get(id);
  };
  const document = {
    documentElement: {lang: 'en'}, getElementById: field,
    addEventListener(type, fn) { events[type] = fn; },
    querySelectorAll: selector => selector.includes('data-vlr-key')
      ? [...fields.values()].filter(el => el.dataset.vlrKey) : []
  };
  const chrome = {
    commands: { getAll: async () => [
      {name: 'reader-manga', shortcut: 'Alt+A'}, {name: 'reader-page', shortcut: 'Ctrl+Shift+Y'},
      {name: 'reader-selection', shortcut: ''}
    ] },
    storage: {onChanged: {addListener() {}}, local: {get: async () => ({})}},
    runtime: {sendMessage: async () => ({ok: false})},
    tabs: {query: async () => [{id: 1, url: 'https://example.invalid/'}], sendMessage: async () => ({})}
  };
  vm.runInNewContext(readFileSync(new URL('reader/popup.mjs', root), 'utf8'), {
    document, chrome, URL, VocaLumeReaderI18n: reader, VocaLumeReaderText: {formatGlossary: () => ''}
  });
  await new Promise(resolve => setImmediate(resolve));
  await field('readerRegion').click();
  for (const lang of ['en', 'ko', 'ja', 'zh-CN', 'zh-TW']) {
    document.documentElement.lang = lang;
    events['vocalume-popup-language']();
    const hint = field('readerShortcuts').textContent;
    assert.ok(hint.includes('Ctrl+Shift+Y') && hint.includes('Alt+A'));
    assert.ok(hint.includes(reader.forLocale(lang, '未指派')));
    assert.doesNotMatch(hint, /Alt\+[SM]|\{\w+\}/);
    assert.equal(field('readerStatus').textContent, reader.forLocale(lang, '請開啟翻譯，使用桌面模式及本機翻譯引擎。'));
  }
});

test('every reader message key has all four other languages', () => {
  const {messages, t} = load('reader/messages.js').VocaLumeReaderI18n;
  for (const [key, row] of Object.entries(messages)) {
    assert.equal(row.length, 4, key);
    const holes = key.match(/\{\w+\}/g) || [];
    for (const text of row) for (const hole of holes) assert.ok(text.includes(hole), `${key} → ${text} keeps ${hole}`);
  }
  assert.equal(t('翻譯中 {done}/{total}', {done: 2, total: 5}).replace(/\D+/g, ' ').trim(), '2 5');
});

test('keeps the two columns of a scanned page apart', () => {
  const line = (text, x, y, w = 300) => ({text, quad: quad(x, y, w, 14), recognitionConfidence: 0.95});
  const blocks = T.groupOcrRegions([
    line('Left column first line', 40, 100), line('left column second line', 40, 118),
    line('Right column first line', 360, 100), line('right column second line', 360, 118)
  ]);
  assert.deepEqual(Array.from(blocks, block => block.text).sort(), ['Left column first line left column second line', 'Right column first line right column second line']);
});

test('splits a scanned column into paragraphs at wider gaps', () => {
  const line = (text, y) => ({text, quad: quad(40, y, 300, 14), recognitionConfidence: 0.95});
  const blocks = T.groupOcrRegions([line('One a', 100), line('one b', 118), line('one c', 136), line('Two a', 170), line('two b', 188)]);
  assert.deepEqual(Array.from(blocks, block => block.text), ['One a one b one c', 'Two a two b']);
});

function bubbleImage({width = 220, height = 240, page = [150, 150, 150], fill = [255, 255, 255], outline = true} = {}) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const e = ((x - 110) / 70) ** 2 + ((y - 120) / 90) ** 2;
    const glyph = x >= 90 && x <= 130 && y >= 70 && y <= 170 && (x % 14 < 4 || y % 16 < 3);
    const color = e < 0.92 ? (glyph ? [0, 0, 0] : fill) : (outline && e < 1.05) ? [0, 0, 0] : page;
    data.set([...color, 255], (y * width + x) * 4);
  }
  return {width, height, data};
}

test('finds the speech bubble around manga text and covers the glyphs', () => {
  const bubble = T.findBubble(bubbleImage(), {x: 90, y: 70, w: 40, h: 100}, 14);
  assert.ok(bubble?.closed);
  assert.deepEqual(Array.from(bubble.color), [255, 255, 255]);
  // The bubble interior spans the ellipse, not just the text box.
  assert.ok(bubble.box.w > 120 && bubble.box.w < 145 && bubble.box.h > 160 && bubble.box.h < 185, JSON.stringify(bubble.box));
  // Glyph pixels inside are part of the mask, so painting it erases the original text.
  const at = (x, y) => bubble.mask[(y - bubble.box.y) * bubble.box.w + (x - bubble.box.x)];
  assert.equal(at(90, 70), 1);
  assert.equal(at(110, 120), 1);
  // The text area sits inside the ellipse and is larger than the original text box.
  const {text} = bubble;
  assert.ok(text.x > bubble.box.x && text.x + text.w < bubble.box.x + bubble.box.w && text.w > 40 && text.h > 100, JSON.stringify(text));
});

test('a bubble keeps its own colour and textured backgrounds are left alone', () => {
  const tinted = T.findBubble(bubbleImage({fill: [250, 236, 200]}), {x: 90, y: 70, w: 40, h: 100}, 14);
  assert.deepEqual(Array.from(tinted.color), [250, 236, 200]);
  // Without an outline the colour runs into the page; the bubble is reported as open.
  assert.equal(T.findBubble(bubbleImage({page: [255, 255, 255], outline: false}), {x: 90, y: 70, w: 40, h: 100}, 14).closed, false);
  const noisy = bubbleImage();
  for (let i = 0; i < noisy.data.length; i += 4) noisy.data[i] = noisy.data[i + 1] = noisy.data[i + 2] = (i * 2654435761 >>> 24);
  assert.equal(T.findBubble(noisy, {x: 90, y: 70, w: 40, h: 100}, 14), null);
});

async function readerContent({host = 'watch.example', mode = 'replace', fetchTranslation, initial = {}, beforeReady} = {}) {
  const queries = [];
  const captions = [];
  const videos = [];
  const makeNode = (tagName = 'DIV', selector = '') => {
    const classes = new Set();
    return {
      tagName, nodeType: 1, childNodes: [], parentNode: null, hidden: false, style: {},
      classList: {add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name)},
      closest: () => null,
      hasAttribute: () => false,
      matches: query => selector === query,
      getBoundingClientRect: () => ({left: 10, width: 300, top: 500, bottom: 540, height: 40}),
      setAttribute() {},
      replaceChildren(...children) { this.childNodes = children; },
      append(child) { child.remove(); this.childNodes.push(child); child.parentNode = this; },
      remove() { if (this.parentNode) this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1); this.parentNode = null; }
    };
  };
  const document = {
    documentElement: makeNode('HTML'),
    createElement: makeNode,
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll(query) {
      queries.push(query);
      return query === 'video' ? videos : captions.filter(caption => query.split(',').some(selector => caption.matches(selector)));
    }
  };
  const window = {addEventListener() {}};
  window.top = window;
  let timer, change, receive;
  const calls = [];
  const chrome = {
    storage: {
      local: {get: async () => {
        if (initial instanceof Error) throw initial;
        return {readerSubtitles: {enabled: true, mode}, ...initial};
      }},
      onChanged: {addListener: fn => { change = fn; }}
    },
    runtime: {
      id: 'reader',
      onMessage: {addListener(fn) { receive = fn; }},
      async sendMessage(request) {
        calls.push(request);
        return fetchTranslation?.(request) ?? {ok: true, text: '大家好'};
      }
    }
  };
  const context = vm.createContext({
    VocaLumeReaderText: T, VocaLumeReaderI18n: {t: key => key},
    document, window, location: {hostname: host}, chrome, innerWidth: 800, innerHeight: 600,
    setInterval: fn => { timer = fn; return 1; }, clearInterval: () => { timer = undefined; },
    addEventListener() {}
  });
  vm.runInContext(readFileSync(new URL('reader/content.js', root), 'utf8'), context);
  beforeReady?.(changes => change(changes, 'local'), receive);
  await new Promise(resolve => setImmediate(resolve));
  return {
    api: context.__vocalumeReaderInternals, queries, calls, document, makeNode, videos,
    caption(text, selector = '.player-timedtext-text-container') {
      const node = makeNode('DIV', selector);
      node.childNodes.push({nodeType: 3, nodeValue: text});
      captions.push(node);
      return node;
    },
    tick: () => timer?.(),
    disconnect: () => { delete chrome.runtime.id; },
    preview: (id, value) => receive({type:'reader-preview',id,value}),
    change: changes => change(changes, 'local'),
    overlay: parent => (parent || document.documentElement).childNodes.find(node => node.className === 'vlr-subtitle')
  };
}

test('subtitle power changes beat a stale startup read without changing the saved language', async () => {
  for (const key of ['translationEnabled', 'extensionEnabled']) {
    const reader = await readerContent({
      initial: {translationEnabled: true, extensionEnabled: true, languageSettings: {readTarget: 'en'}},
      beforeReady: change => change({[key]: {newValue: false}})
    });
    reader.caption('朝日がのぼります。');
    await reader.tick();
    assert.equal(reader.calls.length, 0);
    reader.change({[key]: {newValue: true}});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(reader.calls.map(m => m.direction), ['ja-en']);
    assert.ok(reader.overlay());
  }
});

test('subtitle power and language applied in one storage update issue exactly one fresh request', async () => {
  const reader = await readerContent({initial: {translationEnabled: false}});
  reader.caption('もうすぐ電車が来ます。');
  reader.change({
    translationEnabled: {newValue: true},
    languageSettings: {oldValue: {readTarget: 'zh'}, newValue: {readTarget: 'en'}},
    readerSubtitles: {newValue: {enabled: true, mode: 'bilingual'}}
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reader.calls.map(m => m.direction), ['ja-en']);
  assert.ok(reader.overlay()?.childNodes[0].textContent);
});

test('subtitle power resumes a new cue once, discards a late completion and leaves the original visible', async () => {
  const replies = [];
  const reader = await readerContent({mode:'bilingual', fetchTranslation:()=>new Promise(resolve=>replies.push(resolve))});
  const cue = reader.caption('今、入りました。');
  const first = reader.tick();
  reader.preview(reader.calls[0].previewId, '剛進來');
  assert.ok(reader.overlay());
  reader.change({translationEnabled:{newValue:false}});
  assert.equal(reader.overlay(), undefined);
  assert.ok(!cue.classList.contains('vlr-original-caption-hidden'));
  reader.change({translationEnabled:{newValue:true}});
  await reader.tick();
  assert.equal(reader.calls.length, 1, 'do not replay a stopped cue');
  cue.childNodes[0].nodeValue = '外で待ってください。';
  const next = reader.tick();
  assert.equal(reader.calls.length, 2);
  reader.preview(reader.calls[0].previewId, '過期');
  replies[0]({ok:true,text:'過期文字'});
  await first;
  assert.equal(reader.overlay(), undefined);
  replies[1]({ok:true,text:'請在外面等。'});
  await next;
  assert.equal(reader.overlay().childNodes[0].textContent, '請在外面等。');
});

test('a queued subtitle tick cannot inspect the page after translation is disabled', async () => {
  const reader = await readerContent();
  let queued;
  const video = reader.makeNode('VIDEO');
  video.textTracks = [{mode:'showing', activeCues:[], addEventListener:(_, fn) => { queued = fn; }, removeEventListener() {}}];
  reader.videos.push(video);
  reader.change({readerSubtitles:{newValue:{enabled:true,mode:'replace'}}});
  reader.change({translationEnabled:{newValue:false}});
  reader.caption('外は暗いです。');
  reader.queries.length = 0;
  await queued();
  assert.deepEqual(reader.queries, []);
  assert.equal(reader.calls.length, 0);
});

test('changing speech engines clears the old subtitle preview without replaying it on the new engine', async () => {
  const replies = [];
  const reader = await readerContent({mode:'bilingual', initial:{speechMode:'desktop'}, fetchTranslation:()=>new Promise(resolve=>replies.push(resolve))});
  const cue = reader.caption('この道を渡ります。');
  const first = reader.tick();
  reader.preview(reader.calls[0].previewId, '這裡過');
  assert.ok(reader.overlay());
  reader.change({speechMode:{oldValue:'desktop',newValue:'browser'}});
  assert.equal(reader.overlay(), undefined);
  await reader.tick();
  assert.equal(reader.calls.length, 1);
  cue.childNodes[0].nodeValue = '次の道は右です。';
  const second = reader.tick();
  assert.equal(reader.calls.length, 2);
  replies[1]({ok:true,text:'下一條路右轉。'});
  await second;
  replies[0]({ok:true,text:'舊內容'});
  await first;
  assert.equal(reader.overlay().childNodes[0].textContent, '下一條路右轉。');
});

test('subtitle startup merges two changes and never starts with a stale translation toggle', async () => {
  const reader = await readerContent({initial:{translationEnabled:false}, beforeReady: change => {
    change({translationEnabled:{newValue:true}, languageSettings:{newValue:{readTarget:'en'}}});
    change({readerSubtitles:{newValue:{enabled:true,mode:'bilingual'}}});
  }});
  reader.caption('この電車に乗ってください。');
  await reader.tick();
  assert.deepEqual(reader.calls.map(m=>m.direction), ['ja-en']);
});

test('subtitle power restores a replaced caption and allows an identical line after a real gap', async () => {
  const reader = await readerContent();
  const cue = reader.caption('そのまま待ちます。');
  await reader.tick();
  assert.ok(cue.classList.contains('vlr-original-caption-hidden'));
  reader.change({translationEnabled:{newValue:false}});
  assert.ok(!cue.classList.contains('vlr-original-caption-hidden'));
  reader.change({translationEnabled:{newValue:true}});
  await reader.tick();
  assert.equal(reader.calls.length, 1);
  cue.childNodes[0].nodeValue = '';
  await reader.tick();
  cue.childNodes[0].nodeValue = 'そのまま待ちます。';
  await reader.tick();
  assert.ok(cue.classList.contains('vlr-original-caption-hidden'));
  assert.equal(reader.calls.length, 2);
});

for(const kind of ['player','track']) for(const updated of [false,true]) {
 test('resuming with the same '+kind+' node, text changed during pause='+updated,async()=>{
  const reader=await readerContent(),old='左を見てください。',fresh='右を見てください。';
  assert.equal(old.length,fresh.length);
  const cue={text:old},video=reader.makeNode('VIDEO');
  let node;
  if(kind==='track'){
   video.textTracks=[{mode:'showing',language:'ja',activeCues:[cue],addEventListener(){},removeEventListener(){}}];
   reader.videos.push(video);
  }else node=reader.caption(old);
  await reader.tick();
  assert.equal(reader.calls.length,1);
  reader.change({translationEnabled:{newValue:false}});
  reader.queries.length=0;
  if(updated){if(node)node.childNodes[0].nodeValue=fresh;else cue.text=fresh;}
  await reader.tick();
  assert.deepEqual(reader.queries,[]);
  assert.equal(reader.calls.length,1);
  reader.change({translationEnabled:{newValue:true}});
  await new Promise(r=>setImmediate(r));await reader.tick();
  assert.deepEqual(reader.calls.map(c=>c.text),updated?[old,fresh]:[old]);
  assert.equal(Boolean(reader.overlay()),updated);
 });
}

test('subtitle access stays off after a failed settings read and an unrelated preference change', async () => {
  const reader = await readerContent({initial:new Error('unavailable')});
  reader.caption('今日は来ますか。');
  reader.change({readerSubtitles:{newValue:{enabled:true,mode:'replace'}}});
  reader.change({languageSettings:{newValue:{readTarget:'en'}}});
  await reader.tick();
  assert.equal(reader.calls.length, 0);
  reader.change({translationEnabled:{newValue:true},extensionEnabled:{newValue:true}});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reader.calls.map(m => m.direction), ['ja-en']);
});

test('an invalidated subtitle extension restores the original and retires its listeners', async () => {
  const reader = await readerContent();
  const cue = reader.caption('暑いですね。');
  await reader.tick();
  assert.ok(cue.classList.contains('vlr-original-caption-hidden'));
  reader.disconnect();
  await reader.tick();
  assert.equal(reader.overlay(), undefined);
  assert.ok(!cue.classList.contains('vlr-original-caption-hidden'));
  reader.queries.length = 0;
  await reader.tick();
  assert.deepEqual(reader.queries, []);
});

test('a different native cue is eligible after a stop even if the line text is identical', async () => {
  const reader = await readerContent();
  const video = reader.makeNode('VIDEO');
  const track = {mode:'showing',language:'ja-JP',activeCues:[{text:'絶対。'}],addEventListener(){},removeEventListener(){}};
  video.textTracks = [track];
  reader.videos.push(video);
  await reader.tick();
  reader.change({translationEnabled:{newValue:false}});
  assert.equal(track.mode, 'showing');
  track.activeCues = [{text:'絶対。'}];
  reader.change({translationEnabled:{newValue:true}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reader.calls.length, 2);
  assert.equal(track.mode, 'hidden');
});

test('subtitle language metadata identifies all-kanji Japanese without translating Chinese or guessing unlabelled text', async () => {
  const reader = await readerContent();
  const video = reader.makeNode('VIDEO');
  const track = {mode:'showing', activeCues:[{text:'出発。'}]};
  video.textTracks = [track];
  reader.videos.push(video);
  await reader.tick();
  assert.equal(reader.calls.length, 0);
  track.language = 'ja-JP';
  await reader.tick();
  assert.deepEqual(reader.calls.map(m=>m.direction), ['ja-zh']);
  assert.equal(track.mode,'hidden');
  track.language = 'zh-Hant';
  await reader.tick();
  assert.equal(track.mode,'showing');
  assert.equal(reader.overlay().hidden, true);
  assert.equal(reader.calls.length, 1);
  reader.document.documentElement.lang = 'ja';
  await reader.tick();
  assert.equal(reader.calls.length, 1);
});

test('a player caption language can override the page; a late translation must not cover the other language', async () => {
  let finish;
  const reader = await readerContent({fetchTranslation:()=>new Promise(resolve=>{finish=resolve;})});
  reader.document.documentElement.lang = 'zh-Hant';
  const cue = reader.caption('明日。');
  cue.closest = query => query === '[lang]' ? cue : null;
  cue.lang = 'ja';
  const pending = reader.tick();
  assert.deepEqual(reader.calls.map(m => m.direction), ['ja-zh']);
  cue.lang = 'zh-TW';
  finish({ok:true,text:'明天'});
  await pending;
  assert.equal(reader.overlay(), undefined);
  assert.ok(!cue.classList.contains('vlr-original-caption-hidden'));
});

test('a popup command waiting on startup cannot outlive a quick translation off/on switch', async () => {
  const replies = [];
  const reader = await readerContent({beforeReady:(change, receive)=>{
    const held = receive({type:'reader-manga-clear'}, null, value=>replies.push(value));
    assert.ok(held);
    change({translationEnabled:{newValue:false}});
    change({translationEnabled:{newValue:true}});
  }});
  assert.equal(replies.length, 1);
  assert.equal(replies[0].ok, false);
  assert.equal(reader.calls.length, 0);
  reader.caption('おはようございます。');
  await reader.tick();
  assert.equal(reader.calls.length, 1);
});

test('a popup command delivered during startup reads the current settings once', async () => {
  const replies = [];
  await readerContent({initial:{readerAutoSites:{}},beforeReady:(change, receive)=>{
    change({readerAutoSites:{newValue:{'watch.example':false}}});
    assert.equal(receive({type:'reader-state'}, null, value=>replies.push(value)), true);
    assert.equal(replies.length,0);
  }});
  assert.equal(replies.length, 1);
  assert.equal(replies[0].auto, false);
});

test('reader subtitles scan once and preserve player-specific selector precedence', async () => {
  const reader = await readerContent();
  reader.caption('より低い枠', '.vjs-text-track-cue');
  reader.caption('第一行');
  reader.caption('第二行');
  reader.queries.length = 0;
  assert.equal(reader.api.currentSubtitle().text, '第一行\n第二行');
  assert.equal(reader.queries.length, 1);
});

test('subtitle replacement keeps the original visible until translation succeeds, including on failure', async () => {
  let finish;
  const reader = await readerContent({fetchTranslation: () => new Promise(resolve => { finish = resolve; })});
  const original = reader.caption('こんばんは');
  const hidden = () => original.classList.contains('vlr-original-caption-hidden');
  const pending = reader.tick();
  assert.equal(hidden(), false);
  finish({ok: true, text: '晚安'});
  await pending;
  assert.equal(hidden(), true);
  assert.equal(reader.overlay().childNodes[0].textContent, '晚安');
  original.childNodes[0].nodeValue = 'おやすみなさい';
  const next = reader.tick();
  assert.equal(hidden(), false);
  assert.equal(reader.overlay().hidden, true);
  finish({ok: false, error: 'unavailable'});
  await next;
  assert.equal(hidden(), false);
});

test('subtitle replacement restores text tracks and keeps the overlay across player fullscreen changes', async () => {
  const reader = await readerContent();
  const video = reader.makeNode('VIDEO');
  const track = {mode: 'showing', activeCues: [{text: 'こんばんは'}]};
  video.textTracks = [track];
  reader.videos.push(video);
  await reader.tick();
  assert.equal(track.mode, 'hidden');
  const overlay = reader.overlay();
  const container = reader.makeNode();
  reader.document.fullscreenElement = container;
  await reader.tick();
  assert.equal(reader.overlay(container), overlay);
  assert.equal(overlay.childNodes[0].textContent, '大家好');
  reader.document.fullscreenElement = video;
  await reader.tick();
  assert.equal(overlay.hidden, true);
  assert.equal(track.mode, 'showing');
  reader.change({readerSubtitles: {newValue: {enabled: false, mode: 'replace'}}});
  assert.equal(reader.overlay(video), undefined);
});

test('changing the reading language refreshes the current subtitle and ignores a late reply', async () => {
  const finish = new Map();
  const reader = await readerContent({fetchTranslation: ({direction}) => new Promise(resolve => finish.set(direction, resolve))});
  reader.caption('こんばんは');
  const old = reader.tick();
  reader.change({languageSettings: {oldValue: {readTarget: 'zh'}, newValue: {readTarget: 'en'}}});
  finish.get('ja-en')({ok: true, text: 'Good evening'});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reader.overlay().childNodes[0].textContent, 'Good evening');
  finish.get('ja-zh')({ok: true, text: '晚安'});
  await old;
  assert.equal(reader.overlay().childNodes[0].textContent, 'Good evening');
});

test('streaming subtitle settings leave YouTube and privacy-enhanced YouTube alone', async () => {
  for (const host of ['www.youtube.com', 'www.youtube-nocookie.com']) {
    const reader = await readerContent({host});
    const original = reader.caption('こんばんは');
    assert.equal(await reader.tick(), undefined);
    assert.equal(reader.queries.length, 0);
    assert.equal(reader.calls.length, 0);
    assert.equal(original.classList.contains('vlr-original-caption-hidden'), false);
  }
});

test('a Japanese selection translated in chunks keeps word boundaries in English', async () => {
  const reader = await readerContent({fetchTranslation: () => ({ok: true, text: 'test phrase'})});
  reader.change({languageSettings: {newValue: {readTarget: 'en'}}});
  assert.equal(await reader.api.translate('こんにちは。'.repeat(300)), 'test phrase test phrase');
});

async function pdfReader(fetchTranslation) {
  const nodes = new Map(), frames = [];
  const element = () => ({
    firstChild: {}, style: {}, textContent: '', classList: {add() {}, remove() {}},
    addEventListener(name, fn) { this[name] = fn; },
    append() {}
  });
  const querySelector = selector => {
    if (!nodes.has(selector)) nodes.set(selector, element());
    return nodes.get(selector);
  };
  const context = vm.createContext({
    VocaLumeReaderText: T, VocaLumeReaderI18n: {t: (key, vars) => key.replace(/\{(\w+)\}/g, (_, name) => vars[name]), ready: Promise.resolve(), locale: () => 'zh-TW'},
    document: {querySelector, querySelectorAll: () => [], body: {dataset: {}}, documentElement: {}},
    chrome: {runtime: {sendMessage: fetchTranslation}, storage: {local: {get: async () => ({}), set: async () => {}}}},
    requestAnimationFrame: fn => frames.push(fn), addEventListener() {}, Option: function () {},
    URL, URLSearchParams, location: {search: ''}
  });
  const file = new URL('reader/pdf-reader.mjs', root);
  vm.runInContext(readFileSync(file, 'utf8').replaceAll('import.meta.url', JSON.stringify(file.href)), context);
  await new Promise(resolve => setImmediate(resolve));
  const state = vm.runInContext('state', context);
  const translateBlock = vm.runInContext('translateBlock', context);
  return {state, translateBlock, target: querySelector('#target'), status: querySelector('#status'), frames, element};
}

test('switching the PDF language discards stale work and late translations', async () => {
  const requests = [];
  const reader = await pdfReader(({direction, text}) => new Promise(resolve => requests.push({direction, text, resolve})));
  const block = {text: 'こんにちは。'.repeat(300), elements: [reader.element()]};
  Object.assign(reader.state, {pdf: {}, pages: [{blocks: [block]}], total: 1});
  const old = reader.translateBlock(block);
  reader.target.value = 'en';
  reader.target.change();
  assert.deepEqual(requests.map(request => request.direction), ['ja-zh', 'ja-en']);
  requests[1].resolve({ok: true, text: 'Good evening'});
  await new Promise(resolve => setImmediate(resolve));
  requests[2].resolve({ok: true, text: 'Good night'});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(block.elements[0].textContent, 'Good evening Good night');
  requests[0].resolve({ok: true, text: '晚安'});
  await old;
  assert.deepEqual(requests.map(request => request.direction), ['ja-zh', 'ja-en', 'ja-en']);
  assert.equal(block.elements[0].textContent, 'Good evening Good night');
  assert.equal(reader.state.done, 1);
});

test('PDF progress batches completed blocks into one status update', async () => {
  const reader = await pdfReader(async () => ({ok: true, text: '晚安'}));
  const blocks = Array.from({length: 20}, () => ({text: 'こんばんは', elements: [reader.element()]}));
  reader.state.total = blocks.length;
  await Promise.all(blocks.map(reader.translateBlock));
  assert.equal(reader.frames.length, 1);
  reader.frames.shift()();
  assert.equal(reader.status.textContent, '已翻譯 20 段');
});

test('reader text falls back to the general translator when an old service worker cannot answer', async () => {
  const sent = [];
  const runtime = {sendMessage: async message => {
    sent.push(message);
    if (message.type === 'reader-translate') throw new Error('The message port closed before a response was received.');
    return {ok: true, text: '譯文'};
  }};
  const reply = await T.requestTranslation(runtime, {text: '原文', direction: 'ja-zh', priority: true, glossary: []});
  assert.deepEqual(reply, {ok: true, text: '譯文'});
  assert.deepEqual(sent.map(message => message.type), ['reader-translate', 'translate']);
  assert.deepEqual({...sent[1]}, {type: 'translate', text: '原文', direction: 'ja-zh', priority: true});
  const other = {sendMessage: async () => { throw new Error('Extension context invalidated.'); }};
  await assert.rejects(T.requestTranslation(other, {text: '原文', direction: 'ja-zh'}), /context invalidated/u);
});

test('subtitle cleanup drops sound tags, decodes entities and keeps real speech', () => {
  assert.equal(T.cleanSubtitle('[Music]'), '');
  assert.equal(T.cleanSubtitle('♪ ♪'), '');
  assert.equal(T.cleanSubtitle('(拍手)\nありがとう'), 'ありがとう');
  assert.equal(T.cleanSubtitle('Tom &amp; Jerry&nbsp;&#39;s &#x41;'), "Tom & Jerry 's A");
  assert.equal(T.cleanSubtitle('Music is life'), 'Music is life');
  assert.equal(T.cleanSubtitle('&unknown; ok'), '&unknown; ok');
});

test('bilingual previews follow the active video cue and disappear on failure', async () => {
  const replies = [];
  const reader = await readerContent({mode:'bilingual',fetchTranslation:()=>new Promise(resolve=>replies.push(resolve))});
  const cue = reader.caption('最初の字幕です。');
  const first = reader.tick();
  reader.preview(reader.calls[0].previewId, '第一行字幕');
  assert.equal(reader.overlay().childNodes[0].textContent, '第一行字幕…');
  cue.childNodes[0].nodeValue = '二番目の字幕です。';
  const second = reader.tick();
  reader.preview(reader.calls[0].previewId, '過期預覽');
  assert.equal(reader.overlay().hidden, true);
  reader.preview(reader.calls[1].previewId, '新的預覽');
  replies[0]({ok:true,text:'過期譯文'});
  await first;
  assert.equal(reader.overlay().childNodes[0].textContent, '新的預覽…');
  replies[1]({ok:false,error:'unavailable'});
  await second;
  assert.equal(reader.overlay().hidden, true);
});

test('a TextTrack cuechange translates immediately and stops listening when disabled', async () => {
  const reader = await readerContent();
  const video = reader.makeNode('VIDEO');
  let listener;
  const track = {mode:'showing',activeCues:[], addEventListener:(type,fn)=>{ if(type==='cuechange') listener=fn; },
    removeEventListener:(_type,fn)=>{ if (listener===fn) listener=undefined; }};
  video.textTracks = [track];
  reader.videos.push(video);
  reader.change({readerSubtitles:{newValue:{enabled:true,mode:'bilingual'}}});
  track.activeCues=[{text:'今日も一緒に行こう。'}];
  await listener();
  assert.equal(reader.calls.length,1);
  reader.change({readerSubtitles:{newValue:{enabled:false}}});
  assert.equal(listener,undefined);
});

// Run the production translate function with a controllable queue. Only the
// selected glossary may leave this module, never the neighbouring paragraph.
for (const mode of ['valid','edited','edit while queued','private','new run','moved','different sibling','personal','replace','stale replacement']) {
 test('reading hints check the live neighbour: '+mode,async()=>{
  const code=readFileSync(new URL('reader/content.js',root),'utf8');
  const node=value=>({nodeType:1,childNodes:[{nodeType:3,nodeValue:value}],tagName:'P',isConnected:true,
   matches:q=>q==='p,h1,h2,h3,h4,blockquote',closest:()=>null,getBoundingClientRect:()=>({top:100,bottom:115})});
  const owner=node('返却期限を確認してください。'),near=node('図書館の貸出中の本です。');
  owner.parentElement=near.parentElement={};owner.previousElementSibling=near;
  const entry={source:T.elementText(near),run:7},calls=[],work=[];
  const page={run:7,route:'local',mode:'bilingual',lead:false,blocks:new Map([[near,entry]])};
  const settings={target:'zh',desktop:false,glossary:mode==='personal'?[{source:'返却期限',target:'歸還日'}]:[]};
  const env={T,page,settings,memo:new Map(),queue:[],lineOwners:new WeakMap(),lastLineOwner:0,lineRequest:()=>undefined,parallel:()=>false,
   location:{href:'local'},epoch:1,extensionOn:true,innerHeight:480,SKIP_SELECTOR:'button',blockSource:T.elementText,
   automaticPageAllowed:n=>!n.private,swapAlive:s=>s.live,schedule:fn=>new Promise((ok,fail)=>work.push(()=>fn(false).then(ok,fail))),
   request:async(text,dir,priority,local,terms,preview,prose,run,ref)=>{calls.push({text,terms,ref});return 'ok';}};
  const translate=vm.runInNewContext(code.slice(code.indexOf('function translate(text, {'),code.indexOf('let ui;'))+';translate',env);
  if(mode==='edited')near.childNodes[0].nodeValue='銀行のローンの説明です。';
  if(mode==='new run')entry.run=6;
  if(mode.includes('replace')){
   page.mode='replace';entry.rendered=near.childNodes[0].nodeValue='借出中的書。';entry.swaps=[{live:mode==='replace'}];
  }
  const send=()=>translate(T.elementText(owner),{owner,lang:'ja'});
  const task=send();
  if(mode==='edit while queued')near.childNodes[0].nodeValue='銀行のローンの説明です。';
  if(mode==='private')near.private=true;
  if(mode==='moved')owner.parentElement=near.parentElement={};
  if(mode==='different sibling')owner.previousElementSibling=node(entry.source);
  await work.shift()();await task;
  const expected=mode==='personal'?['歸還日']:['valid','replace'].includes(mode)?['還書期限']:[];
  assert.deepEqual(Array.from(calls[0].terms,t=>t.target),expected);
  assert.equal(calls[0].ref,'');
  assert.equal(JSON.stringify(calls).includes('図書館'),false);
  if(mode==='private'){
   near.private=false;const again=send();await work.shift()();await again;
   assert.equal(calls[1].terms[0].target,'還書期限');
  }
 });
}

test('ambiguous reading terms require a local domain and always defer to personal terms',()=>{
 const terms=(text,context,lang='ja',personal=[])=>Array.from(T.readingTerms(text,lang+'-zh',context,personal),x=>x.target);
 assert.deepEqual(terms('返却期日を確認してください。','貸出中の本は三冊です。'),['還書期限']);
 assert.deepEqual(terms('返却日をメモしました。','学校の図書室を利用しています。'),['還書日']);
 for(const context of ['','銀行のローンに関する注意','図書館の融資について'])assert.deepEqual(terms('返却期限を確認したい。',context),[]);
 assert.deepEqual(terms('端末の返却期限は来週です。','県立図書館で借りました。'),['歸還期限']);
 assert.deepEqual(terms('自転車の返却期日が近づいています。','レンタル手続き'),['歸還期限']);
 assert.deepEqual(terms('Use platform 6.','Trains leave hourly.','en'),['月台']);
 assert.deepEqual(terms('Use platform 6.','Online software for trains.','en'),[]);
 assert.deepEqual(terms('Proceed to gate 19.','Check your boarding pass.','en'),['登機門']);
 assert.deepEqual(terms('Proceed to gate 19.','The park faces the airport.','en'),[]);
 assert.deepEqual(terms('Proceed to gate 19.','Check your flight.','en',[{source:'gate',target:'閘口'}]),['閘口']);
});
test('reader preserves English sentence boundaries, decimal points and literal URLs',()=>{
 const intro='Dr. Rivera paid 2.50 dollars for the bag.';
 const link='https://www.example.org/a/b/c/d/e/f';
 const parts=T.readerParts(intro+' Here is the article '+link+' about that event.',52);
 assert.equal(parts[0],intro);
 assert.ok(parts.some(part=>part.includes(link)));
});

test('chart terms require quantitative figure evidence and respect explicit choices',()=>{
 const terms=(text,figure=true,custom=[])=>Array.from(T.readingTerms(text,'en-zh','',custom,figure),t=>t.target);
 const sample='Ridership by quarter. The upper band grows wider.';
 assert.deepEqual(terms(sample),['帶狀區域']);
 assert.deepEqual(terms(sample,false),[]);
 assert.deepEqual(terms(sample,true,[{source:'band',target:'區間'}]),['區間']);
 assert.deepEqual(terms('The shaded band follows the median.'),['帶狀區域']);
 for(const s of ['The jazz band will perform by the upper deck.','The band plays at a new festival by year end.','The darker radio band is plotted below.','A narrow age band is shown by month.','The confidence band is shaded.','The band will visit in spring.'])assert.deepEqual(terms(s),[]);
});

test('editorial display is neutral only for a single introduced person in Japanese prose', async () => {
  const api = fakeChrome();
  let result;
  installReaderTools({chrome: api, translate: async (source, direction, terms, priority, local, emit) => {
    emit?.(result);
    return result;
  }});
  const send = async (text, translation, options = {}) => {
    result = translation;
    const answer = await call(api, {type: 'reader-translate', direction: 'ja-zh', prose: true, previewId: 18, text, ...options},
      {id: 'self', tab: {id: 8}, documentId: 'news'});
    assert.equal(answer.ok, true);
    assert.equal(api.sent.at(-1).message.value, answer.text);
    return answer.text;
  };
  assert.equal(await send('研究員の浅野さんは資料を配った。', '研究員浅野さん 發了資料。'), '研究員浅野發了資料。');
  assert.equal(await send('講師の片岡さんに質問した。', '向讲师片岡さん提问了。'), '向讲师片岡提问了。');
  for (const text of [
    '森本さんが来た。','記者のみなさんは元気です。','教授の奥さんが来た。','教授のお母さんに質問した。',
    '館長の助手さんが書いた。','担当者の店員さんに尋ねよう。','講師のまほろさんは配信中だ。',
    '研究員の紺野ちゃんが来た。','講師の星街すいせいさんは来ます。','講師の南雲さんが動画を公開した。',
    '講師の星野さんはニックネームです。','講師の真白さんが投稿した。','講師のLunaさんは留守だ。',
    '監督の鈴原さんと村瀬さんに会う。','医師の林さんは休みだ。','担当者の花屋さんに聞いた。'
  ]) assert.equal(await send(text, text), text);
  const source = '校長の菊池さんが校庭に出た。', output = '校長菊池さん走到操場。';
  for (const options of [{prose: false}, {prose: undefined}, {direction: 'ja-en'}, {direction: 'ja-ko'}, {direction: 'en-zh'},
    {direction: 'zh-ja'}, {glossary: [{source: '菊池', target: '菊池'}]}, {glossary: [{source: '菊池さん', target: '小菊'}]}]) {
    assert.equal(await send(source, output, options), output);
  }
  for (const text of ['菊池さん和菊池さん','菊池先生','線上上課、人人都知道。','一一確認，常常見面。','看看大家，慢慢走。']) {
    assert.equal(await send(source, text), text);
  }
});
