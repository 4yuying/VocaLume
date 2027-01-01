import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../reader/content.js', import.meta.url), 'utf8');
function part(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i);
  assert.ok(i >= 0 && j > i, start);
  return source.slice(i, j);
}
const settle = () => new Promise(resolve => setImmediate(resolve));

for (const stop of ['none','abort','inactive','disable','hidden','navigate','recycle','private','queued']) {
test('resume reviews after a long selection without scrolling / '+stop, async () => {
  const page = {active:true, mode:'bilingual', run:1, route:'local', pending:0, blocks:new Map()};
  const memo = new Map(), sent = [];
  const env = {page, memo, running:0, extensionOn:true, contextLost:false,
    settings:{desktop:true, review:true, glossary:[], target:'zh'}, location:{href:'local'},
    document:{visibilityState:'visible'}, CHATTER:'chat', getSelection:()=>null, readingRank:()=>0,
    T:{directionFor:()=>'en-zh'}, pageLang:()=>'en', automaticPageAllowed:el=>!el.private, blockSource:el=>el.source,
    chrome:{runtime:{async sendMessage({text}) { sent.push(text); return {text:''}; }}}};
  const api = vm.runInNewContext(part('const queue = [];','let laneConfirmations') +
    part('function pumpLanes()', '// Finish the original viewport') +
    part('function pump() {','async function request(') +
    part('const REVIEWS =','function updatePagePill(') +
    'lanes=4; ({looks, unread, pumpReviews, schedule, limit:REVIEWS})',env);
  for (let i=0; i<=api.limit; i++) {
    const key = 'Paragraph ' + i, output = {textContent:'old'};
    const el = {source:key, isConnected:true, closest:()=>null, querySelector:()=>output};
    page.blocks.set(el,{source:key,key,run:1,state:'done'});
    memo.set(key,Promise.resolve('old'));
    api.looks.set(key,{direction:'en-zh',run:1,parts:[{text:key,value:'old'}],joined:a=>a.join('')});
    api.unread.add(el);
  }
  api.pumpReviews();
  let release;
  const selection = api.schedule(()=>new Promise(resolve=>{release=resolve;}),true,null,12,false,null,'selection',true);
  await settle();
  assert.equal(sent.length,api.limit);
  assert.equal(api.unread.size,1);
  const last = [...page.blocks.keys()].at(-1);
  if (stop==='inactive') page.active = false;
  if (stop==='disable') env.settings.review = false;
  if (stop==='hidden') env.document.visibilityState = 'hidden';
  if (stop==='navigate') env.location.href = 'other';
  if (stop==='recycle') last.source = 'Changed';
  if (stop==='private') last.private = true;
  let releaseNext;
  const next = stop==='queued' && api.schedule(()=>new Promise(resolve=>{releaseNext=resolve;}), true, null, 12, false, null, 'second', true);
  release(stop==='abort' ? Promise.reject(new Error('cancelled')) : 'selected');
  if (stop==='abort') await assert.rejects(selection,/cancelled/);
  else await selection;
  if (next) {
    await settle();
    assert.equal(sent.length,api.limit);
    releaseNext('selected too');
    await next;
  }
  await settle();
  if (['none','queued','abort'].includes(stop)) assert.deepEqual(sent.slice().sort(),[...memo.keys()].sort());
  else assert.equal(sent.length,api.limit);
});
}

test('replies in one turn share a rescan but later work sees the new viewport', async () => {
  const page = {active:true, mode:'bilingual', run:1, route:'local', pending:0, blocks:new Map()};
  const memo = new Map(), replies = [], sent = [];
  const env = {page, memo, extensionOn:true, contextLost:false, running:0, selectionBusy:()=>false,
    parallel:()=>true, location:{href:'local'}, document:{visibilityState:'visible'},
    settings:{review:true, glossary:[], target:'zh'}, T:{directionFor:()=>'en-zh'}, pageLang:()=>'en',
    CHATTER:'chat', automaticPageAllowed:()=>true, blockSource:el=>el.source, getSelection:()=>null,
    readingRank:el=>{ el.reads++; return el.rank; },
    chrome:{runtime:{sendMessage({text}) {
      sent.push(text);
      return new Promise(resolve=>replies.push(()=>resolve({text:''})));
    }}}
  };
  const api = vm.runInNewContext(part('const REVIEWS =', 'function updatePagePill(') +
    '({looks,unread,pumpReviews,active:()=>reviewing})',env);
  const rows = Array.from({length:13}, (_,i) => {
    const key = String(i), node = {textContent:'old'};
    const el = {source:key, isConnected:true, reads:0, rank:i===12 ? 100 : 0,
      closest:()=>null, matches:()=>true, querySelector:()=>node};
    page.blocks.set(el,{source:key,key,run:1,state:'done'});
    memo.set(key,Promise.resolve('old'));
    api.looks.set(key,{direction:'en-zh',run:1,parts:[{text:key,value:'old'}],joined:a=>a.join('')});
    api.unread.add(el);
    return el;
  });
  api.pumpReviews();
  assert.equal(sent.length,6);
  replies.splice(0).forEach(reply=>reply());
  await settle();
  assert.equal(sent.length,12);
  assert.equal(rows[12].reads,2);
  rows[12].rank = 0;
  replies.splice(0).forEach(reply=>reply());
  await settle();
  assert.equal(sent.length,13);
  replies.splice(0).forEach(reply=>reply());
  await settle();
  assert.equal(api.active(),0);
  assert.equal(new Set(sent).size,13);
});

test('review measures once for dispatch and rechecks each copy after waits and reflow', async () => {
  const page = {active:true, mode:'bilingual', run:1, route:'first', pending:0, blocks:new Map()};
  const memo = new Map(), sends = [], writes = [], visits = [];
  let selected, resumeSelection, replyLate;
  const env = {
    page, memo, extensionOn:true, contextLost:false, running:0, innerHeight:100,
    selectionBusy:()=>false, parallel:()=>true, location:{href:'first'}, document:{visibilityState:'visible'},
    settings:{review:true, glossary:[], target:'zh'}, T:{directionFor:()=>'en-zh'}, pageLang:()=>'en',
    CHATTER:'chat', automaticPageAllowed:()=>true, blockSource:el=>el.source,
    getSelection:()=>selected && {isCollapsed:false, containsNode:el=>el===selected},
    chrome:{runtime:{sendMessage({type, text, pageRun}) {
      sends.push([type, text, pageRun]);
      if (text==='late') return new Promise(resolve=>{replyLate=resolve;});
      return Promise.resolve({text:text==='tail' ? '' : 'better'});
    }}},
    translate(_source, {owner, reviewed}) {
      visits.push(owner.name);
      if (owner===heading) return new Promise(resolve=>{resumeSelection=()=>resolve(reviewed.value);});
      return Promise.resolve(reviewed.value);
    },
    renderBlock(el, value) {
      writes.push([el.name, value]);
      el.output.textContent = value;
      if (el===copy) moved.top = 200; // Exactly rank 11 after its neighbour grows.
    }
  };
  const api = vm.runInNewContext(part('const REVIEWS =', 'function updatePagePill(') +
    part('function readingRank(', 'function reorderPending(') +
    '({looks, unread, pumpReviews, active:()=>reviewing})', env);
  function add(name, key, prose=true) {
    const el = {name, source:key, top:0, reads:0, isConnected:true, output:{textContent:'old'},
      closest:()=>null, matches:()=>prose, querySelector:()=>el.output,
      getBoundingClientRect() { this.reads++; return {top:this.top, bottom:this.top+10}; }};
    page.blocks.set(el, {key, source:key, run:1, state:'done'});
    api.unread.add(el);
    if (!memo.has(key)) {
      memo.set(key, Promise.resolve('old'));
      const parts = [{text:key, value:'old'}];
      if (key==='body') parts.push({text:'tail', value:'kept'});
      api.looks.set(key, {parts, run:1, direction:'en-zh', joined:values=>values.join('/')});
    }
    return el;
  }
  // The heading was registered first, but visible prose ranks ahead of it.
  const heading = add('heading','title',false), first = add('first','body');
  const copy = add('copy','body'), moved = add('moved','body'), late = add('late','late',false);
  const reads = () => [first,copy,moved,heading,late].map(el=>el.reads);
  api.pumpReviews();
  assert.deepEqual(reads(), [1,1,1,1,1]);
  const expected = ['body','tail','title','late'].map(text=>['reader-review',text,1]);
  assert.deepEqual(sends, expected);
  await settle();
  assert.deepEqual(writes, [['first','better/kept'],['copy','better/kept']]);
  assert.equal(api.active(), 2);
  selected = heading;
  resumeSelection();
  await settle();
  assert.equal(heading.output.textContent,'old');
  assert.equal(moved.output.textContent,'old');
  assert.deepEqual(reads(), [3,3,2,3,1]);
  page.run++;
  replyLate({text:'obsolete'});
  await settle();
  assert.equal(late.output.textContent,'old');
  assert.equal(late.reads,1);
  assert.equal(api.active(),0);
  assert.equal(writes.length,2);
  assert.deepEqual(visits.slice().sort(), ['copy','first','heading']);
  assert.deepEqual(sends, expected);
});
