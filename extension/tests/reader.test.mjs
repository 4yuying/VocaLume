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
  assert.deepEqual(calls, [['原文', 'ja-zh', [{source: 'A', target: 'B'}], true]]);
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
