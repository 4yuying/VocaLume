import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const invalidated = () => { throw new Error('Extension context invalidated.'); };

/** A Chrome API whose extension was reloaded: every call throws, as Chrome's does. */
function reloadedChrome(calls) {
 return {
  runtime: {get id() { return undefined; }, getURL: path => { calls.push('getURL ' + path); return invalidated(); }},
  storage: {local: {
   get: keys => { calls.push('get'); return invalidated(keys); },
   set: values => { calls.push('set'); return invalidated(values); }
  }, onChanged: {addListener() {}}}
 };
}

function guard(chrome) {
 const context = {chrome};
 vm.runInNewContext(read('extension-context.js'), context);
 return context.VocaLumeExtension;
}

test('after the extension reloads, storage and URL calls resolve quietly without touching Chrome', async () => {
 // Arrange
 const calls = [];
 const extension = guard(reloadedChrome(calls));
 // Act + Assert
 assert.equal(extension.alive(), false);
 assert.deepEqual({...await extension.get(['subtitleSettings'])}, {});
 assert.equal(await extension.set({subtitleSettings: {}}), false);
 assert.equal(extension.url('reader/ocr.html'), undefined);
 assert.deepEqual(calls, [], 'no extension API is called once the context is gone');
});

test('a context that dies during a call, synchronously or later, still fails quietly', async () => {
 // Arrange: the id is still there, but the storage call itself throws or rejects.
 const throwing = guard({runtime: {id: 'x'}, storage: {local: {get: invalidated, set: invalidated}}});
 const rejecting = guard({runtime: {id: 'x'}, storage: {local: {get: async () => invalidated(), set: async () => invalidated()}}});
 // Act + Assert
 assert.deepEqual({...await throwing.get('k')}, {});
 assert.equal(await throwing.set({k: 1}), false);
 assert.deepEqual({...await rejecting.get('k')}, {});
 assert.equal(await rejecting.set({k: 1}), false);
});

test('reading the runtime id itself can throw; that counts as a lost extension', () => {
 const extension = guard({runtime: {get id() { return invalidated(); }}});
 assert.equal(extension.alive(), false);
 assert.equal(guard(undefined).alive(), false);
});

test('a live extension reads and writes storage normally', async () => {
 const stored = {subtitleSettings: {fontSize: 30}};
 const extension = guard({runtime: {id: 'x', getURL: path => 'chrome-extension://x/' + path}, storage: {local: {
  get: async () => stored, set: async values => { Object.assign(stored, values); }
 }}});
 assert.equal(extension.alive(), true);
 assert.deepEqual(await extension.get('subtitleSettings'), stored);
 assert.equal(await extension.set({captionStyleV34: true}), true);
 assert.equal(stored.captionStyleV34, true);
 assert.equal(extension.url('reader/ocr.html'), 'chrome-extension://x/reader/ocr.html');
});

for (const withGuard of [true, false]) {
 test(`a caption window built on a page left open after a reload does not throw (${withGuard ? 'with' : 'without'} extension-context.js)`, async () => {
  // Arrange: an old YouTube page creates its caption box and the viewer drags it.
  const calls = [], handlers = {}, errors = [];
  const node = () => ({classList: {add() {}, toggle() {}}, style: {setProperty() {}}, dataset: {}, append() {}, replaceChildren() {}});
  const root = {...node(), parentElement: {getBoundingClientRect: () => ({left: 0, top: 0, width: 1000, height: 600})},
   getBoundingClientRect: () => ({left: 100, top: 100, width: 500, height: 300}),
   addEventListener: (name, fn) => { handlers[name] = fn; }, removeEventListener: name => { delete handlers[name]; }, setPointerCapture() {}};
  const context = {window: {innerWidth: 1000, innerHeight: 600}, chrome: reloadedChrome(calls), document: {createElement: node}};
  const rejected = error => errors.push(error);
  process.on('unhandledRejection', rejected);
  try {
   if (withGuard) vm.runInNewContext(read('extension-context.js'), context);
   vm.runInNewContext(read('caption-window.js'), context);
   // Act
   const panel = new context.window.JtlCaptionWindow(root, 'rect');
   panel.useFrame('other-rect', false);
   panel.begin({button: 0, pointerId: 1, clientX: 100, clientY: 100, target: {dataset: {side: ''}}, preventDefault() {}, stopPropagation() {}});
   handlers.pointermove({clientX: 200, clientY: 200});
   handlers.pointerup();
   for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
  } finally {
   process.off('unhandledRejection', rejected);
  }
  // Assert
  assert.deepEqual(errors, [], 'no uncaught promise errors');
  if (withGuard) assert.deepEqual(calls, [], 'the guard skips Chrome entirely');
 });
}

test('every content script that calls Chrome extension APIs loads extension-context.js first', () => {
 const manifest = JSON.parse(read('manifest.json'));
 for (const script of manifest.content_scripts) {
  const usesChrome = script.js.some(file => /\bchrome\.(storage|runtime|i18n)\b/.test(read(file)));
  if (usesChrome) assert.equal(script.js[0], 'extension-context.js', script.js.join(', '));
 }
});
