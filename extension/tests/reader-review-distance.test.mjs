import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const code = readFileSync(new URL('../reader/content.js', import.meta.url), 'utf8');
function part(start, stop) {
  const i = code.indexOf(start), j = code.indexOf(stop, i);
  assert.ok(i >= 0 && j > i);
  return code.slice(i, j);
}

test('distant review rows skip role queries but stay eligible after reflow', async () => {
  const page = {active:true, mode:'bilingual', run:1, route:'local', pending:0, blocks:new Map()};
  const memo = new Map(), sent = [];
  const api = vm.runInNewContext(part('function readingRank(', 'function reorderPending(') +
    part('const REVIEWS =', 'function updatePagePill(') + '({looks,unread,pumpReviews,readingRank})', {
      page, memo, innerHeight:100, location:{href:'local'}, document:{visibilityState:'visible'},
      running:0, settings:{review:true, target:'zh', glossary:[]}, extensionOn:true, contextLost:false,
      selectionBusy:()=>false, parallel:()=>true, getSelection:()=>null, CHATTER:'chat',
      automaticPageAllowed:el=>!el.private, blockSource:el=>el.source, pageLang:()=>'en',
      T:{directionFor:()=>'en-zh'}, chrome:{runtime:{async sendMessage({text}) { sent.push(text); return {text:''}; }}}
    });
  function add(source, top, prose) {
    const output = {textContent:'初譯'};
    const el = {source, top, isConnected:true, reads:0, queries:0,
      getBoundingClientRect() { this.reads++; return {top:this.top, bottom:this.top+20}; },
      closest() { this.queries++; return null; }, matches() { this.queries++; return prose; },
      querySelector:()=>output};
    page.blocks.set(el,{key:source,source,run:1,state:'done'});
    memo.set(source,Promise.resolve(output.textContent));
    api.looks.set(source,{direction:'en-zh',run:1,parts:[{text:source,value:output.textContent}]});
    api.unread.add(el);
    return el;
  }
  const above = add('Above', -120, true), below = add('Below', 200, false);
  api.pumpReviews();
  api.pumpReviews();
  assert.deepEqual(sent,[]);
  assert.equal(api.unread.size,2);
  assert.deepEqual([above.reads,below.reads,above.queries,below.queries],[2,2,0,0]);
  assert.equal(api.readingRank(below),12); // Foreground ordering still includes the non-prose penalty.
  above.top = -119; // One pixel inside the review margin.
  below.top = 20;
  below.private = true;
  api.pumpReviews();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(sent,['Above']);
  assert.equal(api.unread.size,0);
});
