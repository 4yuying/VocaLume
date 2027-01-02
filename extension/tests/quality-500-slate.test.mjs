import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Only the extraction helper and the proposed root guard. No browser, network or page data.
const code = name => readFileSync(new URL('../reader/' + name, import.meta.url), 'utf8');
const sandbox = vm.createContext({});
vm.runInContext(code('text-tools.js'), sandbox);
const { elementText } = sandbox.VocaLumeReaderText;
const content = code('content.js');
const guard = content.match(/const restrictedBlock = [^;]+;/u)?.[0];
const boundary = content.match(/const deniedPageArea = [\s\S]+?(?=  function automaticPageAllowed)/u)?.[0];
assert.ok(guard && boundary, 'Apply the proposed boundary patch to an isolated copy first');
const denied = vm.runInNewContext(guard + '\n' + boundary + '\ndeniedPageRoot');

// Simulate closest() returning an ancestor with the requested marker.
// Browser selector semantics and CSS visibility require separate DOM integration tests.
const fixture = (marker, props = {}) => ({
  nodeType: 1, tagName: 'P', isContentEditable: false, ownerDocument: { designMode: 'off' },
  closest(selector) {
    return marker && selector.split(',').some(part => part === marker ||
      (part.endsWith(' i]') && part.slice(0,-3).toLowerCase()+']' === marker.toLowerCase())) ? this : null;
  },
  matches() { return false; },
  hasAttribute(name) { return name === 'data-slate-node'; },
  childNodes: [{ nodeType: 3, get nodeValue() { assert.fail('read protected text'); } }],
  ...props
});

test('read-only leaves with no opt-out remain extractable, without making a request', () => {
  const leaf = fixture(null, { tagName: 'SPAN', childNodes: [{ nodeType: 3, nodeValue: '風が吹く。' }] });
  const p = fixture(null, { childNodes: [leaf] });
  assert.equal(denied(p), false);
  assert.equal(elementText(p), '風が吹く。');
});

for (const marker of ['[translate="no" i]', '.notranslate', '[hidden]', '[inert]', '[aria-hidden="true" i]',
  '[data-private]', '[data-sensitive]', '[data-personal]', '[data-secret]', 'form', 'input', 'textarea',
  '[role="textbox"]', '[role="TEXTBOX"]', '[autocomplete]']) {
  test('starting a scan below ' + marker + ' must not read a text node', () => {
    const p = fixture(marker);
    assert.equal(denied(p), true);
    assert.equal(elementText(p), '');
  });
}

test('reject inherited editing and design mode before extraction', () => {
  for (const props of [{ isContentEditable: true }, { ownerDocument: { designMode: 'on' } }]) {
    const p = fixture(null, props);
    assert.equal(denied(p), true);
    assert.equal(elementText(p), '');
  }
});

test('ignore private, password and editable descendants before reading their contents', () => {
  const p = fixture(null, { childNodes: [
    fixture(null, { matches: selector => selector.includes('[data-private]') }),
    fixture(null, { tagName: 'INPUT' }),
    fixture(null, { isContentEditable: true })
  ] });
  assert.equal(elementText(p), '');
});

test('a protected descendant added after registration vetoes replacement dispatch', () => {
  const from = content.indexOf('const restrictedBlock =');
  const to = content.indexOf('function collectBlocks(', from);
  const blocks = new Map();
  const allowed = vm.runInNewContext(content.slice(from,to) + 'automaticPageAllowed', {
    page: {mode:'replace',blocks}, blockSource: el => blocks.get(el).source,
    getComputedStyle: () => ({visibility:'visible',opacity:'1'})
  });
  for (const attr of ['[translate="no" i]','form','[autocomplete]','[role="dialog" i]','[role="textbox" i]']) {
    const child = fixture(null, {matches: selector => selector.split(',').includes(attr)});
    const parent = fixture(null, {isConnected:true, querySelectorAll:()=>[child]});
    blocks.set(parent,{state:'busy',source:'Public paragraph.'});
    assert.equal(allowed(parent,'Public paragraph.'), false, attr);
    parent.querySelectorAll=()=>[];
    assert.equal(allowed(parent,'Public paragraph.'), true, attr);
  }
});
