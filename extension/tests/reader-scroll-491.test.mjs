import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const scripts = ['text-tools.js', 'content.js'].map(file => new vm.Script(
  readFileSync(new URL('../reader/' + file, import.meta.url), 'utf8'), {filename: file}));
const settle = () => new Promise(resolve => setImmediate(resolve));
const repeated = 'The garden gate is open.';

// Run the reader and its real queue in a frame without the top-level toolbar.
// Deliver intersections only on a range change or a new observation.
async function fixture(text = repeated) {
  const calls = [], frames = [], timers = new Set(), scroll = [], visibility = new Set();
  let receive, change;
  class Observer {
    targets = new Map();
    constructor(callback, options) {
      this.callback = callback;
      this.margin = options?.rootMargin?.split(' ').map(parseFloat);
    }
    observe(el) { if (!this.targets.has(el)) this.targets.set(el, null); }
    unobserve(el) { this.targets.delete(el); }
    disconnect() { this.targets.clear(); }
    deliver() {
      const entries = [];
      for (const [target, previous] of this.targets) {
        const {top, bottom} = target.getBoundingClientRect();
        const isIntersecting = bottom >= -this.margin[0] && top <= env.innerHeight + this.margin[2];
        if (isIntersecting !== previous) entries.push({target, isIntersecting});
        this.targets.set(target, isIntersecting);
      }
      if (entries.length) this.callback(entries, this);
    }
  }
  function paragraph(value, y) {
    const firstChild = {nodeType: 3, nodeValue: value}, attributes = new Set();
    return {
      nodeType: 1, tagName: 'P', firstChild, childNodes: [firstChild], children: [], isConnected: true,
      matches: css => css.split(',').includes('p'),
      closest(css) {
        if (css === '[data-vlr-block]' && attributes.has('data-vlr-block')) return this;
        return this.private && css.includes('[data-private]') ? this : null;
      },
      hasAttribute: key => attributes.has(key), setAttribute: key => attributes.add(key),
      removeAttribute: key => attributes.delete(key), querySelectorAll: () => [],
      querySelector(css) { return css.includes('.vlr-tr') ? this.output : null; },
      getClientRects: () => [{}],
      getBoundingClientRect: () => ({top: y - env.scrollY, bottom: y + 40 - env.scrollY}),
      append(output) {
        this.output = output;
        output.parentNode = this;
        output.remove = () => { this.output = output.parentNode = null; };
      }
    };
  }
  const rows = ['A day in spring.', 'The birds sing.', text, text, text]
    .map((value, i) => paragraph(value, [30, 100, 2500, 2600, 2700][i]));
  const [, , owner, a, b] = rows;
  const document = {
    visibilityState: 'visible', body: {nodeType: 1, closest: () => null},
    documentElement: {lang: 'en', scrollHeight: 5600, classList: {add() {}, remove() {}}},
    addEventListener(type, fn) { if (type === 'visibilitychange') visibility.add(fn); },
    removeEventListener(type, fn) { if (type === 'visibilitychange') visibility.delete(fn); },
    querySelectorAll: () => [],
    createTreeWalker(root) {
      const it = rows.filter(row => row.isConnected).values();
      return {currentNode: root, nextNode: () => it.next().value};
    },
    createElement() {
      const attrs = new Set();
      return {style: {setProperty() {}}, setAttribute: key => attrs.add(key), hasAttribute: key => attrs.has(key),
        toggleAttribute(key, on = !attrs.has(key)) {
          if (on) attrs.add(key); else attrs.delete(key);
          return attrs.has(key);
        }};
    }
  };
  const env = vm.createContext({
    window: {}, document, innerHeight: 600, innerWidth: 800, scrollY: 0,
    location: {hostname: 'example.test', href: 'https://example.test/chapter'},
    VocaLumeReaderI18n: {t: key => key}, NodeFilter: {SHOW_ELEMENT: 1},
    getComputedStyle: () => ({visibility: 'visible', opacity: '1', webkitLineClamp: 'none'}),
    IntersectionObserver: Observer, MutationObserver: Observer,
    addEventListener(type, fn) { if (type === 'scroll') scroll.push(fn); },
    removeEventListener(type, fn) { if (type === 'scroll') scroll.splice(scroll.indexOf(fn), 1); },
    requestAnimationFrame(fn) { return frames.push(fn); },
    setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn), clearInterval() {},
    chrome: {
      runtime: {id: 'self', onMessage: {addListener(fn) { receive = fn; }},
        sendMessage: message => message.type === 'reader-lanes' ? Promise.resolve({lanes: 2})
          : new Promise(reply => calls.push({message, reply}))},
      storage: {local: {get: async () => ({speechMode: 'desktop'}), set: async () => {}},
        onChanged: {addListener(fn) { change = fn; }}}
    }
  });
  for (const script of scripts) script.runInContext(env);
  await settle();
  receive({type: 'reader-page', action: 'start'});
  await settle();
  const {page} = env.__vocalumeReaderInternals;
  function jump(y) {
    env.scrollY = y;
    for (const fn of scroll) fn({});
    for (const fn of frames.splice(0)) fn();
    page.observer.deliver();
  }
  function removeOwner() {
    owner.isConnected = false;
    page.mutations.callback([{type: 'childList', target: document.body, removedNodes: [owner], addedNodes: []}]);
  }
  jump(0); // Keep both ordinary slots occupied.
  jump(2300);
  assert.equal(calls.length, 2);
  assert.equal(page.pending, 5);
  assert.ok([owner, a, b].every(el => page.blocks.get(el).state === 'busy'));
  return {env, document, page, owner, a, b, calls, timers, visibility, jump, removeOwner, receive, change};
}

async function releaseSlots(f) {
  for (const call of f.calls.slice(0, 2)) call.reply({ok: true, text: '春天'});
  await settle();
}

for (const early of [false, true]) {
  test('a queued duplicate survives removal of the first copy, return before cancellation=' + early, async () => {
    const f = await fixture();
    const {jump, page, calls, a, b} = f;
    jump(5000);
    f.removeOwner();
    if (early) jump(2300);
    await releaseSlots(f);
    jump(early ? 2300 : 5000);
    if (early) assert.equal(calls.length, 3, 'the copies are already back in range');
    else assert.equal(calls.length, 2, 'no new work outside the reading range');
    jump(2300);
    jump(5000);
    jump(2300);
    assert.equal(calls.filter(c => c.message.text === repeated).length, 1, 'one request for both returning copies');
    assert.deepEqual([page.pending, page.failed], [2, 0]);
    calls[2].reply({ok: true, text: '花園的門開著。'});
    await settle();
    for (let i = 0; i < 3; i++) { jump(5000); jump(2300); }
    assert.equal(a.output?.textContent, '花園的門開著。');
    assert.equal(b.output?.textContent, a.output.textContent);
    assert.deepEqual([calls.length, page.done, page.pending, page.failed], [3, 4, 0, 0]);
    f.receive({type: 'reader-page', action: 'restore'});
    assert.ok(!a.output && !b.output && !page.blocks.size && !f.timers.size);
  });
}

test('a public copy hidden during cancellation can return with its visible sibling', async () => {
  const f = await fixture();
  f.jump(5000);
  f.removeOwner();
  // The document stays visible. Only one offscreen card temporarily hides.
  let visible = false;
  f.a.checkVisibility = () => visible;
  await releaseSlots(f);
  f.jump(5000);
  assert.equal(f.calls.length, 2);
  visible = true;
  f.jump(2300);
  assert.deepEqual(f.calls.slice(2).map(call => call.message.text), [repeated]);
  f.calls[2].reply({ok: true, text: '花園'});
  await settle();
  assert.deepEqual([f.a.output?.textContent, f.b.output?.textContent], ['花園', '花園']);
  assert.deepEqual([f.calls.length, f.page.pending, f.page.failed], [3, 0, 0]);
});

for (const state of ['restricted', 'changed', 'disabled', 'restore', 'navigation', 'still-hidden']) {
  test('recheck a previously invisible copy on re-entry / ' + state, async () => {
    const f = await fixture();
    f.jump(5000);
    f.removeOwner();
    let visible = false;
    f.a.checkVisibility = f.b.checkVisibility = () => visible;
    await releaseSlots(f);
    f.jump(5000);
    if (state === 'restricted') f.a.private = f.b.private = true;
    if (state === 'changed') f.a.firstChild.nodeValue = f.b.firstChild.nodeValue = 'Replacement.';
    if (state === 'disabled') f.change({translationEnabled: {newValue: false}}, 'local');
    if (state === 'restore') f.receive({type: 'reader-page', action: 'restore'});
    if (state === 'navigation') f.env.location.href += '/changed';
    visible = state !== 'still-hidden';
    f.jump(2300);
    await settle();
    assert.equal(f.calls.length, 2);
    assert.ok(!f.a.output && !f.b.output);
    assert.equal(f.page.pending, 0);
  });
}

test('a recycled original cannot supply text for the remaining copies', async () => {
  const f = await fixture();
  f.jump(5000);
  f.owner.firstChild.nodeValue = 'Recycled card.';
  f.page.mutations.callback([{type: 'characterData', target: {nodeType: 3, parentElement: f.owner}, removedNodes: []}]);
  assert.ok(!f.page.blocks.has(f.owner));
  await releaseSlots(f);
  f.jump(2300);
  assert.deepEqual(f.calls.slice(2).map(call => call.message.text), [repeated]);
  f.calls[2].reply({ok: true, text: '花園'});
  await settle();
  assert.ok(!f.owner.output);
  assert.deepEqual([f.a.output?.textContent, f.b.output?.textContent, f.page.failed], ['花園', '花園', 0]);
});

for (const reason of ['disabled', 'restore', 'navigation', 'edit', 'restricted', 'hidden']) {
  test('a cancelled copy must still be eligible on return / ' + reason, async () => {
    const f = await fixture();
    f.jump(5000);
    f.removeOwner();
    await releaseSlots(f);
    if (reason === 'disabled') f.change({translationEnabled: {newValue: false}}, 'local');
    if (reason === 'restore') f.receive({type: 'reader-page', action: 'restore'});
    if (reason === 'navigation') f.env.location.href += '/next';
    if (reason === 'edit') f.a.firstChild.nodeValue = f.b.firstChild.nodeValue = 'Another page.';
    if (reason === 'restricted') f.a.private = f.b.private = true;
    if (reason === 'hidden') f.document.visibilityState = 'hidden';
    f.jump(2300);
    await settle();
    assert.equal(f.calls.length, 2);
    assert.ok(!f.a.output && !f.b.output);
    assert.equal(f.page.pending, 0);
  });
}

for (const action of ['resume', 'restore']) {
  test('a hidden return needs no further scrolling / ' + action, async () => {
    const f = await fixture();
    f.jump(5000);
    f.removeOwner();
    await releaseSlots(f);
    f.document.visibilityState = 'hidden';
    f.jump(2300);
    assert.equal(f.calls.length, 2);
    if (action === 'restore') f.receive({type: 'reader-page', action: 'restore'});
    f.document.visibilityState = 'visible';
    for (const fn of [...f.visibility]) fn();
    f.page.observer.deliver();
    assert.equal(f.visibility.size, 0);
    assert.equal(f.calls.length, action === 'restore' ? 2 : 3);
    if (action === 'resume') {
      f.calls[2].reply({ok: true, text: '花園'});
      await settle();
      assert.deepEqual([f.a.output?.textContent, f.b.output?.textContent, f.page.pending], ['花園', '花園', 0]);
    }
  });
}

for (const action of ['navigation', 'restore', 'disable']) {
  test('a late preview and reply cannot repaint a returned copy / ' + action, async () => {
    const f = await fixture();
    f.jump(5000);
    f.removeOwner();
    await releaseSlots(f);
    f.jump(2300);
    assert.equal(f.calls.length, 3);
    const {message, reply} = f.calls[2];
    assert.equal(message.type, 'reader-translate');
    assert.ok(Number.isInteger(message.previewId));
    if (action === 'navigation') f.env.location.href += '/next';
    if (action === 'restore') f.receive({type: 'reader-page', action: 'restore'});
    if (action === 'disable') f.change({extensionEnabled: {newValue: false}}, 'local');
    f.receive({type: 'reader-preview', id: message.previewId, value: '舊預覽'});
    assert.ok(!f.a.output && !f.b.output);
    reply({ok: true, text: '舊翻譯'});
    await settle();
    assert.ok(!f.a.output && !f.b.output);
    assert.deepEqual([f.calls.length, f.page.pending, f.page.failed], [3, 0, 0]);
  });
}

for (const [error, returned] of [['cancelled', false], ['cancelled', true], ['translate timed out', false]]) {
  test('a provider failure cannot rearm on scroll / ' + error + ', returned=' + returned, async () => {
    const f = await fixture();
    if (returned) { f.jump(5000); f.removeOwner(); }
    await releaseSlots(f);
    f.jump(2300);
    assert.equal(f.calls.length, 3);
    f.jump(5000);
    if (!returned) f.removeOwner();
    f.calls[2].reply({ok: false, error});
    await settle();
    f.jump(2300);
    f.jump(5000);
    f.jump(2300);
    assert.deepEqual([f.calls.length, f.page.pending, f.page.failed, f.page.error], [3, 0, 2, error]);
  });
}

test('losing a later piece never replays an already sent prefix', async () => {
  const f = await fixture(repeated.repeat(22));
  f.calls[0].reply({ok: true, text: '春天'});
  await settle();
  assert.equal(f.calls.length, 3);
  assert.ok(f.calls[2].message.text.length < repeated.length * 22);
  f.jump(5000);
  f.removeOwner();
  f.calls[1].reply({ok: true, text: '鳥兒'});
  f.calls[2].reply({ok: true, text: '花園'});
  await settle();
  f.jump(2300);
  assert.deepEqual([f.calls.length, f.page.pending, f.page.failed], [3, 0, 2]);
});
