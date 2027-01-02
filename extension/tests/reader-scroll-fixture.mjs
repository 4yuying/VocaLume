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

export {fixture, releaseSlots, repeated, settle};
