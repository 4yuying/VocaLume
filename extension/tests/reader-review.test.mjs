import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {installReaderTools} from '../reader-background.mjs';

const code = readFileSync(new URL('../reader/content.js', import.meta.url), 'utf8');
function slice(from, to) {
  const start = code.indexOf(from), end = code.indexOf(to, start);
  assert.ok(start >= 0 && end > start);
  return code.slice(start, end);
}

function fixture() {
  const source = 'A garden in spring.', direction = 'en-zh', original = '春季花園';
  const key = JSON.stringify([direction,false,source,[],false,'']);
  const output = {textContent:original};
  const element = {isConnected:true,closest:()=>null,matches:()=>false,querySelector:()=>output};
  const entry = {source,key,run:8,state:'done'};
  const page = {active:true,run:8,route:'local',mode:'bilingual',blocks:new Map([[element,entry]])};
  const task = Promise.resolve(original), memo = new Map([[key,task]]);
  const sent = [], painted = [], extra = [];
  let finish;
  const env = vm.createContext({
    memo, page, location:{href:'local'},document:{visibilityState:'visible'}, extensionOn:true,contextLost:false,
    settings:{review:true,desktop:true,target:'zh',glossary:[]},epoch:3,parallel:()=>true,running:0,
    CHATTER:'chat',selectionBusy:()=>false,getSelection:()=>null,pageLang:()=>'en',
    automaticPageAllowed:()=>true,blockSource:()=>source,readingRank:()=>0,lineRequest:()=>undefined,
    T:{directionFor:()=>direction,isTranslatable:()=>true,readingTerms:()=>[],matchingTerms:()=>[],
      articleHeading:()=>'',readerParts:text=>[text],articlePieces:text=>[text]},
    renderBlock:(el,value)=>painted.push([el,value]),
    schedule:()=>{extra.push('schedule');return Promise.resolve('unexpected');},
    chrome:{runtime:{sendMessage:message=>new Promise(resolve=>{sent.push(message);finish=resolve;})}}
  });
  const api = vm.runInContext(slice('function translate(text, {','let ui;') +
    slice('const REVIEWS =','function updatePagePill()') + '({looks,unread,pumpReviews})',env);
  const look = {direction,run:8,parts:[{text:source,value:original}],joined:parts=>parts.join('')};
  api.looks.set(key,look);
  api.unread.add(element);
  return {env,api,element,entry,key,task,output,sent,painted,extra,look,async reply(value='春天的花園') {
    finish({ok:true,text:value});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(memo.get(key),task);
    assert.equal(entry.key,key);
    assert.deepEqual(extra,[]);
  }};
}

test('a second reading changes only the live output and keeps the first translation in cache', async () => {
  const f = fixture();
  f.env.page.pending = 1;
  f.api.pumpReviews();
  assert.equal(f.sent.length,0);
  f.env.page.pending = 0;
  f.api.pumpReviews();
  assert.equal(f.sent[0].type,'reader-review');
  await f.reply();
  assert.deepEqual(f.painted,[[f.element,'春天的花園']]);
  assert.equal(await f.task,'春季花園');
});

test('an unchanged review avoids a second formatting pass and layout read', async () => {
  const f = fixture();
  let visits = 0, joined = 0;
  f.env.readingRank = () => { visits++; return 0; };
  f.look.joined = parts => { joined++; return parts.join(''); };
  f.api.pumpReviews();
  assert.equal(f.sent.length,1);
  const before = visits;
  await f.reply(f.look.parts[0].value);
  assert.equal(joined,0);
  assert.equal(visits,before);
  assert.deepEqual(f.painted,[]);
});

test('changed part survives an unchanged sibling and an empty answer', async () => {
  const f = fixture();
  f.look.parts = [{text:'A',value:'春季'}, {text:'B',value:'花'}, {text:'C',value:'園'}];
  const responses = ['春天的','花',''];
  f.env.chrome.runtime.sendMessage = async () => ({ok:true,text:responses.shift()});
  f.api.pumpReviews();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(responses,[]);
  assert.deepEqual(f.painted,[[f.element,'春天的花園']]);
});

const invalidations = {
  route:f=>f.env.location.href='next',
  restored:f=>f.env.page.active=false,
  reopened:f=>f.env.page.run++,
  hidden:f=>f.env.document.visibilityState='hidden',
  private:f=>f.env.automaticPageAllowed=()=>false,
  edited:f=>f.env.blockSource=()=>'Another paragraph.',
  glossary:f=>f.env.settings.glossary.push({source:'spring',target:'春天'}),
  disabled:f=>f.env.settings.review=false,
  detached:f=>f.element.isConnected=false,
  selection:f=>f.env.getSelection=()=>({isCollapsed:false,containsNode:()=>true}),
  scrolled:f=>f.env.readingRank=()=>15,
  staleHeading:f=>f.look.parts[0].heading='Previous sentence.'
};
for (const [name,change] of Object.entries(invalidations)) {
  test('review skips stale work before sending and after reply — '+name, async () => {
    const before = fixture();
    change(before);
    before.api.pumpReviews();
    assert.deepEqual(before.sent,[]);
    const after = fixture();
    after.api.pumpReviews();
    change(after);
    await after.reply();
    assert.deepEqual(after.painted,[]);
  });
}

test('context drift cannot enqueue a fresh translation or replace a changed output', async () => {
  for (const change of [f=>f.env.T.readingTerms=()=>[{source:'spring',target:'春天'}],
    f=>f.output.textContent='網站更新', f=>f.api.looks.clear()]) {
    const f = fixture();
    f.api.pumpReviews();
    change(f);
    await f.reply();
    assert.deepEqual(f.painted,[]);
  }
});

test('identical or untranslated second readings produce no DOM write', async () => {
  for (const value of ['','春季花園','A garden in spring.']) {
    const f = fixture();
    f.api.pumpReviews();
    await f.reply(value);
    assert.deepEqual(f.painted,[]);
  }
});

test('worker isolates document runs, rejects background tabs and marks private runs', async () => {
  const calls = [], privateRuns = [], noop = {addListener() {}};
  let receive;
  const chrome = {contextMenus:{onClicked:noop},storage:{onChanged:noop},
    runtime:{id:'self',onMessage:{addListener(fn) { receive=fn; }}}};
  installReaderTools({chrome,review:async (text,direction,run)=>{calls.push(run);return '譯文';},
    privateReader:(id,doc)=>({review:async (text,direction,run)=>{
      calls.push(run); privateRuns.push([id,doc,run]); return '譯文';
    }})});
  function send(documentId,tab,pageRun=8) {
    return new Promise(resolve=>{
      const keep = receive({type:'reader-review',pageRun,direction:'en-zh',text:'A garden in spring.'},
        {id:'self',documentId,tab},resolve);
      if (!keep) resolve(undefined);
    });
  }
  const active = {id:1,active:true};
  assert.equal((await send('one',{...active,active:false})).text,'');
  assert.equal((await send('',active)).text,'');
  assert.equal((await send('one',active,0)).text,'');
  assert.equal((await send('one',active)).text,'譯文');
  assert.equal((await send('two',{id:2,active:true,incognito:true})).text,'譯文');
  assert.deepEqual(calls,['one:8','two:8']);
  assert.deepEqual(privateRuns,[[2,'two','two:8']]);
});
