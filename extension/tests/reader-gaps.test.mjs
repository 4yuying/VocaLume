import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {installReaderTools} from '../reader-background.mjs';
import '../reader/text-tools.js';

const code = readFileSync(new URL('../reader/content.js', import.meta.url), 'utf8');
function section(from, to) {
  const start = code.indexOf(from), end = code.indexOf(to, start + 1);
  assert.ok(start >= 0 && end > start);
  return code.slice(start, end);
}

function fixture() {
  const calls = [], timers = [];
  const page = {active:true, manual:true, pending:0, entryY:500, generation:2, route:'article',
    blocks:new Map(), observer:{observe() {}}};
  const env = vm.createContext({page, top:true, extensionOn:true, contextLost:false, lanes:2,
    settings:{desktop:true, autoSites:{}}, host:'site', location:{href:'article'}, epoch:2,
    document:{visibilityState:'visible'}, innerWidth:800, innerHeight:600, scrollY:500,
    urgent:[], selectionBusy:()=>false, clearTimeout() {}, setTimeout(fn) { timers.push(fn); return 1; },
    blockSource:el=>el.text, throttledPill() {}, getComputedStyle:()=>({visibility:'visible',opacity:'1'}),
    translateBlock(el) { assert.equal(page.blocks.get(el).fill,true); calls.push(el.y); page.blocks.get(el).state='busy'; }
  });
  const api = vm.runInContext(section('const restrictedBlock =', 'function collectBlocks(') +
    section('function registerBlocks(', 'function scanPage(') +
    section('let gapTimer =', 'let pageIntent =') + 'resetGaps(); ({registerBlocks,queueGaps,gapAllowed})', env);
  function add(y) {
    const el = {y, text:'A paragraph about the garden.', isConnected:true, matches:()=>true,
      closest(q) { return q.startsWith('main,article') || (this.chat && q.includes('chat')) ? {} : null; },
      querySelector() { return this.liveChild ? {} : null; }, querySelectorAll:()=>[],
      checkVisibility() { return !this.hidden; }, setAttribute() {},
      getBoundingClientRect() {
        const bottom = this.y - env.scrollY;
        return {top:bottom-20,bottom,left:10,right:300,width:290,height:20};
      }};
    api.registerBlocks([el]);
    return el;
  }
  return {env,page,api,add,calls,timers,step() { api.queueGaps(); timers.shift()?.(); }};
}

test('a gap decision reads the live bounds once, then checks them again on a later pass', () => {
  const f=fixture(), el=f.add(1300);
  const read=el.getBoundingClientRect.bind(el);
  let reads=0;
  el.getBoundingClientRect=()=>{reads++;return read();};
  f.env.scrollY=1400;
  el.y=1600; // Pushed down after registration.
  f.step();
  assert.equal(reads,1);
  assert.deepEqual(f.calls,[]);
  f.env.scrollY=1700;
  f.step();
  assert.equal(reads,2);
  assert.deepEqual(f.calls,[1600]);
});

test('an end-of-page ranking reads each visible owner once and follows subsequent movement', () => {
  const {env,page} = fixture();
  let reads = 0;
  const row = y => ({
    isConnected:true, y, closest:()=>null, matches:()=>true,
    getBoundingClientRect(){reads++;return {top:this.y-20,bottom:this.y};}
  });
  const low=row(570), high=row(120), outside=row(900), gone=row(320);
  gone.isConnected=false;
  page.mode='bilingual';
  Object.assign(env,{queue:[high,outside,low,gone,low].map(owner=>({owner})),scrollY:1200,
    lastScrollTop:1200,jumped:false,parallel:()=>true,single:0});
  env.document.documentElement={scrollHeight:1800};
  vm.runInContext(section('function readingRank(', 'let scrollFrame'),env);
  env.reorderPending();
  assert.equal(reads,3);
  assert.deepEqual(env.queue.map(j=>j.owner),[low,low,high,outside,gone]);
  assert.equal(env.queue[0].rank,-570/600);
  assert.equal(env.queue[3].rank,10+280/600);
  assert.equal(env.readingRank(low),0);
  low.y=50;
  env.reorderPending();
  assert.equal(reads,7);
  assert.deepEqual(env.queue.map(j=>j.owner),[high,low,low,outside,gone]);
});

test('three jumps without observer notifications recover the crossed middle once, in visual order', () => {
  const f = fixture();
  f.add(400);
  for (const y of [1800,1200,1500,1900,2200,2600,2700,3500]) f.add(y);
  f.page.scanned = true;
  f.add(1300);
  for (const y of [1600,2100,3100]) { f.env.scrollY = y; f.api.queueGaps(); }
  f.step();
  assert.deepEqual(f.calls,[1200,1500,1800,1900]);
  f.step(); f.step();
  assert.deepEqual(f.calls,[1200,1500,1800,1900,2200,2600,2700]);
});

test('layout displacement defers a paragraph without blocking later crossed content', () => {
  const f = fixture();
  f.add(1300).y = 2500;
  f.add(1400);
  f.env.scrollY = 2000;
  f.step();
  assert.deepEqual(f.calls,[1400]);
  f.env.scrollY = 2600;
  f.step();
  assert.deepEqual(f.calls,[1400,2500]);
});

test('live safety checks exclude hidden, edited, detached, chat and nested live content', () => {
  const f = fixture();
  f.add(1300).hidden = true;
  f.add(1400).text = 'Verification code: １２３４５６';
  f.add(1500).isConnected = false;
  f.add(1600).chat = true;
  f.add(1700).liveChild = true;
  const safe = f.add(1800);
  f.env.scrollY = 2000;
  f.step();
  assert.deepEqual(f.calls,[1800]);
  safe.chat = true;
  assert.equal(f.api.gapAllowed(safe),false);
});

for (const [name,change] of Object.entries({
  automatic:e=>e.page.manual=false, site:e=>e.settings.autoSites.site=true, hidden:e=>e.document.visibilityState='hidden',
  frame:e=>e.top=false, cloud:e=>e.settings.desktop=false, disconnected:e=>e.lanes=0,
  navigation:e=>e.location.href='next', restore:e=>e.page.active=false, stale:e=>e.epoch++,
  busy:e=>e.page.pending=4, selection:e=>e.selectionBusy=()=>true, returned:e=>e.scrollY=500
})) test('queued gap respects '+name, () => {
  const f = fixture();
  f.add(1300);
  f.env.scrollY = 2000;
  f.api.queueGaps();
  assert.equal(f.timers.length,1);
  change(f.env);
  f.step();
  assert.deepEqual(f.calls,[]);
});

test('only a manual top-level page listens for crossed gaps when visibility returns', () => {
  const setup = section('page.observer = new IntersectionObserver(', 'page.mutations = new MutationObserver(');
  for (const top of [false,true]) for (const manual of [false,true]) {
    const {env, page, add} = fixture();
    env.top = top;
    page.manual = manual;
    const row = add(600);
    assert.equal(page.gaps.length,top && manual ? 1 : 0);
    assert.equal(page.blocks.get(row).initial,true);
    assert.equal(!!page.blocks.get(row).gap,top && manual);
    env.IntersectionObserver = class {};
    const listeners = [];
    env.document.addEventListener = (type,fn) => listeners.push([type,fn]);
    vm.runInContext(setup,env);
    assert.deepEqual(listeners,top && manual ? [['visibilitychange',env.queueGaps]] : []);
  }
});

test('restore during lane discovery cancels the pending start', async () => {
  let resume;
  const env = {ready:Promise.resolve(), epoch:1, location:{href:'article'}, extensionOn:true,
    page:{active:false}, restoreSelections() {}, askLanes:()=>new Promise(ok=>{resume=ok;})};
  const api = vm.runInNewContext(section('let pageIntent =','function readingRank(') +
    section('function stopPage(', '// ---------- selection') + '({startPage,stopPage})',env);
  const starting = api.startPage('bilingual',true);
  await new Promise(resolve=>setImmediate(resolve));
  api.stopPage(true);
  resume();
  await starting;
  assert.equal(env.page.active,false);
});

test('card follows a live range above the lower edge and closes when displaced offscreen', () => {
  const card = {style:{},isConnected:true,getBoundingClientRect:()=>({width:200,height:80})};
  const rect = {top:220,bottom:240,left:280,right:305};
  const anchor = {commonAncestorContainer:{isConnected:true},getBoundingClientRect:()=>rect};
  let closed = false;
  const place = vm.runInNewContext(section('function positionCard(', 'function selectionRect(') + 'positionCard',
    {bubble:card,innerWidth:320,innerHeight:260,closeBubble:()=>{closed=true;}});
  place(card,anchor);
  assert.equal(card.style.left,'108px');
  assert.equal(card.style.top,'132px');
  rect.top = 270; rect.bottom = 290;
  place(card,anchor);
  assert.equal(closed,true);
});

test('worker restricts fills to active top documents and forwards no heading or preview', async () => {
  let receive;
  const calls = [], privateRuns = [], noop = {addListener() {}};
  const chrome = {contextMenus:{onClicked:noop},storage:{onChanged:noop},
    runtime:{id:'self', onMessage:{addListener(fn) { receive=fn; }}}};
  installReaderTools({chrome,translate:()=>assert.fail('normal cache'),privateReader:(id,doc)=>({
    translate:async (...args)=>{
      privateRuns.push([id,doc,args[6]]);
      calls.push(args); return '譯文';
    }
  })});
  const send = (extra={},sender={})=>new Promise(resolve=>{
    const keep = receive({type:'reader-local-fill',pageRun:3,text:'The garden.',direction:'en-zh',...extra},
      {id:'self',tab:{id:2,active:true,incognito:true},documentId:'doc',frameId:0,...sender},resolve);
    if (!keep) resolve(undefined);
  });
  for (const fields of [{pageRun:0},{direction:'zh-ja'},{direction:'en-en'},{text:' '},
    {pageHeading:'Other paragraph'},{priority:true},{previewId:2}]) assert.equal((await send(fields)).ok,false);
  for (const sender of [{frameId:1},{documentId:''},{tab:{id:2,active:false}}])
    assert.equal((await send({},sender)).ok,false);
  assert.deepEqual(await send(),{ok:true,text:'譯文'});
  assert.deepEqual(privateRuns,[[2,'doc','doc:3']]);
  assert.deepEqual(calls,[['The garden.','en-zh',[],false,'local-fill',undefined,'doc:3']]);
});

for (const outcome of ['success','private','new route','restore','worker unavailable']) {
  test('dispatch uses only the local fill channel — '+outcome, async () => {
    const {env,page,add} = fixture();
    const owner = add(1350), entry = page.blocks.get(owner), sent = [];
    Object.assign(page,{run:5,mode:'bilingual',lead:true});
    Object.assign(entry,{source:owner.text,run:5,fill:true,state:'busy'});
    Object.assign(env.settings,{target:'zh',glossary:[]});
    env.scrollY = 2000;
    owner.matches = selector=>selector.startsWith('p,li,td');
    let dispatch;
    Object.assign(env,{
      memo:new Map(), parallel:()=>true,
      T:{directionFor:()=>'en-zh', isTranslatable:()=>true, matchingTerms:()=>[], readingTerms:()=>[],
        articlePieces:text=>[text], readerParts:text=>[text]},
      schedule:(run,priority,node,size,wide,pack)=>new Promise((resolve,reject)=>{
        assert.equal(pack,undefined);
        dispatch=()=>run().then(resolve,reject);
      }),
      chrome:{runtime:{sendMessage:async message=>{
        sent.push(message);
        if (outcome==='worker unavailable') throw new Error('offline');
        return {ok:true,text:'花園'};
      }}},
      request:()=>assert.fail('generic fallback'),
      lineRequest:()=>assert.fail('packed lines'),
      rememberLook:()=>assert.fail('review')
    });
    const translate = vm.runInContext(section('function translate(text, {','let ui;')+'translate',env);
    const task = translate(owner.text,{owner,lang:'en'});
    if (outcome==='private') owner.chat=true;
    if (outcome==='new route') env.location.href='other';
    if (outcome==='restore') page.blocks.clear();
    dispatch();
    if (outcome==='success') assert.equal(await task,'花園');
    else await assert.rejects(task,outcome==='worker unavailable' ? /offline/ : /cancelled/);
    assert.deepEqual(sent.map(m=>m.type),['success','worker unavailable'].includes(outcome) ? ['reader-local-fill'] : []);
    for (const message of sent) {
      assert.equal(message.text,owner.text);
      assert.equal(message.pageHeading,undefined);
      assert.equal(message.pageRun,5);
    }
  });
}

for (const scenario of ['resume','edited','private','visible won','cloud','route']) {
  test('crossed local gap interrupted while hidden: ' + scenario, async () => {
    const f = fixture(), el = f.add(1300);
    f.add(6500);
    const {env,page} = f;
    page.run = 1;
    page.mode = 'bilingual';
    page.observer.unobserve = () => {};
    env.scrollY = 5000;
    const replies = [];
    Object.assign(env, {
      pageLang: ()=>'en', pumpReviews() {},
      translate: () => new Promise(resolve => replies.push(resolve))
    });
    vm.runInContext(section('async function translateBlock(', '// ---------- a second look'), env);
    const interrupt = async () => {
      f.step();
      assert.equal(page.pending,1);
      assert.equal(replies.length,1);
      env.document.visibilityState = 'hidden';
      replies.shift()('花園');
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(page.pending,0);
      assert.equal(page.blocks.get(el).state,'waiting');
      assert.equal(f.timers.length,0);
    };
    await interrupt();
    assert.deepEqual(Array.from(page.gaps,g=>g.y),[6500,1300]);
    env.document.visibilityState = 'visible';
    if (scenario === 'resume') {
      page.pending = 4;
      f.step();
      assert.equal(replies.length,0);
      page.pending = 0;
      await interrupt();
      assert.deepEqual(Array.from(page.gaps,g=>g.y),[6500]);
      env.document.visibilityState = 'visible';
    } else if (scenario === 'edited') el.text = 'A different garden.';
    else if (scenario === 'private') el.chat = true;
    else if (scenario === 'visible won') page.blocks.get(el).state = 'done';
    else if (scenario === 'cloud') env.settings.desktop = false;
    else env.location.href = 'another';
    f.step();
    assert.equal(replies.length,0);
  });
}

test('a collapsed banner leaves stale coordinates beyond the last possible scroll', () => {
  const f = fixture();
  const a = f.add(7000), b = f.add(7200), c = f.add(7400), d = f.add(7600);
  f.env.scrollY = 5000;
  f.step(); // sort while the banner still exists
  a.y = 2600; b.y = 2800; c.y = 3000; d.y = 3200;
  b.hidden = true;
  c.chat = true;
  f.step();
  assert.deepEqual(f.calls,[]);
  f.page.atEnd = true;
  f.step();
  assert.deepEqual(f.calls,[2600,3200]);
  assert.equal(f.timers.length,0);
});

test('a tail sweep keeps offscreen rows reachable when the page grows again before work drains', () => {
  const f=fixture(), {env,page}=f;
  Object.assign(env,{lanes:4,queue:[],lastScrollTop:env.scrollY,jumped:false});
  env.document.documentElement={scrollHeight:16000};
  const reorder=vm.runInContext(section('function reorderPending()', 'let scrollFrame')+'reorderPending',env);
  const a=f.add(13200), b=f.add(13500);
  page.pending=4;
  env.scrollY=5000; env.document.documentElement.scrollHeight=5600;
  a.y=2800; b.y=3100;
  reorder(); f.step();
  assert.equal(page.atEnd,true);
  assert.equal(f.timers.length,0);
  env.document.documentElement.scrollHeight=11000;
  a.y=9300; b.y=8500;
  page.pending=0;
  reorder(); f.step();
  assert.deepEqual(f.calls,[]);
  assert.equal(page.endCursor,0);
  assert.equal(f.timers.length,0);
  env.scrollY=10400;
  reorder(); f.step(); f.step();
  assert.deepEqual(f.calls,[8500,9300]);
  assert.equal(f.timers.length,0);
});

for (const layout of ['reverse','mixed','shrink']) test('tail tickets after another reflow — '+layout, () => {
  const f=fixture(), {env,page}=f;
  Object.assign(env,{queue:[],lastScrollTop:env.scrollY,jumped:false});
  env.document.documentElement={scrollHeight:16000};
  const reorder=vm.runInContext(section('function reorderPending()', 'let scrollFrame')+'reorderPending',env);
  const rows=Array.from({length:layout==='shrink'?3:8},(_,i)=>f.add(13200+i*20));
  let moved=0, sorts=0;
  page.gaps.splice=function(i,n,...items) {
    moved+=this.length-i-n;
    return Array.prototype.splice.call(this,i,n,...items);
  };
  page.gaps.sort=function(fn) { sorts++; return Array.prototype.sort.call(this,fn); };
  function visit(y,height) {
    env.scrollY=y; env.document.documentElement.scrollHeight=height;
    reorder(); f.step();
    if (f.timers.length) f.step();
    assert.equal(f.timers.length,0);
  }
  page.pending=4;
  visit(5000,5600);
  rows.forEach((el,i)=>{el.y=layout==='mixed' && i>=4 ? 2200+i*10 : 9300-i*20;});
  page.pending=0;
  visit(5000,11000);
  assert.deepEqual(f.calls,layout==='mixed'?[2240,2250,2260,2270]:[]);
  assert.equal(page.endCursor,0);
  assert.ok(moved<=rows.length);
  if (layout==='shrink') {
    rows.forEach((el,i)=>{el.y=2900+i*100;});
    visit(6900,7500);
  } else {
    if (layout==='reverse') {
      visit(9180,11000);
      assert.deepEqual(f.calls,[9160,9180]);
    }
    visit(10400,11000);
  }
  assert.deepEqual(f.calls,rows.map(el=>el.y).sort((a,b)=>a-b));
  assert.ok(sorts<=2);
  assert.equal(page.gaps.length,0);
});

for (const growsAgain of [true,false]) test('a shrinking tail finishes the pending sweep, grows again='+growsAgain, () => {
  const f=fixture(), {env,page}=f;
  Object.assign(env,{queue:[],lastScrollTop:env.scrollY,jumped:false});
  env.document.documentElement={scrollHeight:18000};
  const reorder=vm.runInContext(section('function reorderPending()', 'let scrollFrame')+'reorderPending',env);
  const rows=Array.from({length:80},(_,i)=>f.add(13200+20*i));
  const last=f.add(16000);
  page.scanned=true;
  last.y=2100;
  function visit(y, grow) {
    env.scrollY=y;
    env.document.documentElement.scrollHeight=y+env.innerHeight;
    rows.forEach((el,i)=>{el.y=2300+20*i;});
    reorder();
    f.api.queueGaps();
    if (grow) {
      // Between the scroll frame and the timer the list moves below the reader.
      env.document.documentElement.scrollHeight=11000;
      rows.forEach((el,i)=>{el.y=9400-20*i;});
    }
    f.step();
  }
  visit(5000,true);
  assert.deepEqual(f.calls,[]);
  assert.equal(f.timers.length,1);
  visit(5100,growsAgain);
  if (growsAgain) {
    visit(5000,true);
    visit(5100,true);
    assert.deepEqual(f.calls,[last.y]);
  }
  for (let i=0;i<22 && f.timers.length;i++) f.step();
  assert.equal(f.timers.length,0);
  const expected=growsAgain?[last.y]:[last.y,...rows.map(el=>el.y)];
  assert.deepEqual(f.calls.slice().sort((a,b)=>a-b),expected);
});

test('a busy jump survives tail reflow and returning to the rows does not translate them twice', async () => {
  const f = fixture(), {env,page} = f;
  const rows = [8000,8200,8400].map(y=>f.add(y));
  Object.assign(page,{scanned:true,run:1,mode:'bilingual',lead:true,done:0,failed:0});
  f.add(2900); // Newly appended rows stay on the observer path.
  const painted = [];
  Object.assign(env,{queue:[],lastScrollTop:env.scrollY,jumped:false,pageLang:()=>'en',pumpReviews(){},
    translate(text,{owner}) { f.calls.push(owner.y); return '花園'; },
    renderBlock(el) { painted.push(el); }
  });
  const {reorderPending,enterReadingRange} = vm.runInContext(
    section('async function translateBlock(', '// ---------- a second look')+
    section('function enterReadingRange(', 'async function startPage(')+
    section('function reorderPending()', 'let scrollFrame')+'({reorderPending,enterReadingRange})',env);
  for (const row of rows) row.y -= 5400; // A large banner collapsed.
  env.document.documentElement = {scrollHeight:5600};
  env.scrollY = 5000;
  page.pending = 4;
  reorderPending(); f.step();
  assert.equal(f.timers.length,0);
  env.document.documentElement.scrollHeight += 800;
  reorderPending(); // Observer delivery after the visible translations grew taller.
  page.pending = 0;
  f.step();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(f.calls,[2600,2800,3000]);
  env.scrollY = 2200;
  reorderPending(); f.step();
  assert.equal(page.atEnd,false);
  rows.forEach(enterReadingRange);
  env.scrollY = 5800;
  reorderPending(); f.step();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(f.calls,[2600,2800,3000]);
  assert.deepEqual(painted,rows);
  assert.deepEqual([page.done,page.failed,page.pending],[3,0,0]);
  assert.equal(f.timers.length,0);
});

for (const shape of ['direct','staged','inline','icon','link','linked span','label']) test('recycled bilingual rows — '+shape, () => {
  const f=fixture(), {env,page}=f, list=f.add(7000);
  const entry=page.blocks.get(list), labels=['The train is late.','Read the timetable.'];
  const text=nodeValue=>({nodeType:3,nodeValue});
  const child=(tagName,childNodes=[])=>({nodeType:1,tagName,parentElement:list,childNodes,
    closest:q=>q==='[data-vlr-block]'?list:null,
    get firstChild(){return this.childNodes[0];},hasAttribute:()=>false,querySelectorAll:()=>[],querySelector:()=>null,
    matches:q=>q.startsWith('a,span,') && ['A','SPAN'].includes(tagName)});
  const rows=labels.map(()=>child('P'));
  if (shape==='link') rows[0]=child('A');
  if (shape==='linked span') rows[0]=child('SPAN');
  if (shape==='label') rows[0].childNodes=[text(' ')];
  const original=text(labels.join(''));
  const before=shape==='inline'?child('STRONG',[original]):shape==='label'?child('A',[original]):original;
  const busy=shape==='staged';
  Object.assign(page,{scanned:true,mode:'bilingual',done:Number(!busy),pending:Number(busy)});
  Object.assign(entry,{state:busy?'busy':'done',source:original.nodeValue});
  let marked=true;
  Object.assign(list,{nodeType:1,tagName:'DIV',childElementCount:rows.length,matches:()=>false,
    hasAttribute:key=>key==='data-vlr-block' && marked,
    closest:q=>q==='[data-vlr-block]' && marked ? list : null,
    removeAttribute:key=>{if(key==='data-vlr-block') marked=false;}});
  page.observer.unobserve=()=>{};
  Object.assign(env,{unread:new Set(),splitMoves:null,T:globalThis.VocaLumeReaderText});
  const update=vm.runInContext(section('const BLOCK_TAGS =','let splitMoves =')+
    section('const blockSource =','function renderBlock(')+
    section('function detachBlock(', 'function clearPage(')+'updateBlocks',env);
  const change=(target,addedNodes,removedNodes=[])=>({type:'childList',target,addedNodes,removedNodes});
  if (shape!=='direct') {
    list.childNodes=[before,...rows];
    list.children=list.childNodes.filter(node=>node.nodeType===1);
    list.firstChild=before;
    before.nextSibling=rows[0];
    update([change(list,rows)]);
    assert.equal(page.blocks.get(list),entry);
    assert.equal(f.timers.length,0);
  }
  rows.forEach((row,i)=>{row.childNodes=[text(labels[i])];});
  if (shape==='linked span') rows[0].childNodes=[child('A',rows[0].childNodes)];
  if (shape==='icon') rows.push(child('A'));
  list.children=rows; list.childElementCount=rows.length;
  list.childNodes=rows; list.firstChild=rows[0];
  update([change(list,shape==='direct'?rows:[],[before]),...rows.map(row=>change(row,row.childNodes))]);
  assert.equal(marked,false);
  assert.equal(page.blocks.has(list),false);
  assert.deepEqual([page.done,page.pending,f.timers.length],[0,0,1]);
});

test('a waiting placeholder releases its visible rows even with a hidden sibling', () => {
  const f = fixture(), {page,env} = f;
  const list = f.add(7000), ticket = page.blocks.get(list).gap;
  page.scanned = true;
  const observed = [], retired = [], marks = new Set(['data-vlr-block']);
  page.observer = {observe:el=>observed.push(el),unobserve:el=>retired.push(el)};
  const rows = [false,true,false].map((hidden,i)=>{
    const firstChild = {nodeType:3,nodeValue:'List row '+i};
    return {...list,nodeType:1,tagName:'LI',firstChild,childNodes:[firstChild],children:[],
      text:firstChild.nodeValue,hasAttribute:()=>false,matches:q=>hidden && q.includes('[hidden]'),
      getClientRects:()=>[{}]};
  });
  Object.assign(list,{
    nodeType:1, tagName:'UL', firstChild:rows[0], childNodes:rows, children:rows, childElementCount:rows.length,
    matches:()=>false,hasAttribute:key=>marks.has(key),
    closest:q=>q==='[data-vlr-block]' && marks.has('data-vlr-block') ? list : null,
    removeAttribute:key=>marks.delete(key)
  });
  Object.assign(env,{
    unread:new Set(),splitMoves:null,NodeFilter:{SHOW_ELEMENT:1,FILTER_ACCEPT:1,FILTER_REJECT:2},
    T:{elementText:el=>el.text,isTranslatable:()=>true},
    scanPage:()=>f.api.registerBlocks(env.collectBlocks(list))
  });
  env.document.createTreeWalker = (root,mask,filter)=>{
    const visible = rows.filter(row=>filter.acceptNode(row)===1);
    return {currentNode:root,nextNode:()=>visible.shift()};
  };
  const update = vm.runInContext(section('const BLOCK_TAGS =', 'let splitMoves =')+
    section('function collectBlocks(', 'function registerBlocks(')+
    section('function detachBlock(', 'function clearPage(')+'updateBlocks',env);
  update(rows.map(row=>({type:'childList',target:list,addedNodes:[row],removedNodes:[]})));
  assert.deepEqual(retired,[list]);
  assert.equal(ticket.element,null);
  assert.equal(marks.has('data-vlr-block'),false);
  assert.equal(f.timers.length,1);
  f.timers.shift()();
  assert.deepEqual(observed,[rows[0],rows[2]]);
  assert.deepEqual([...page.blocks.keys()],observed);
  assert.ok(observed.every(row=>!page.blocks.get(row).gap && !page.blocks.get(row).initial));
});

test('end checks yield at 80, preserve visible tickets and do not poll after completion', () => {
  const f = fixture();
  const visible = f.add(5100);
  for (let i=0; i<79; i++) f.add(5200+i);
  f.add(8500).y = 3000;
  f.env.scrollY = 5000;
  f.page.atEnd = true;
  f.step();
  assert.deepEqual(f.calls,[]);
  assert.equal(f.timers.length,1);
  f.step();
  assert.deepEqual(f.calls,[3000]);
  f.api.queueGaps();
  assert.equal(f.timers.length,0);
  f.page.atEnd = false;
  f.env.scrollY = 5150;
  f.step();
  assert.deepEqual(f.calls,[3000,visible.y]);
});

test('after 80 retired tickets a recycled owner cannot strand its unsent local duplicate',async()=>{
  const f=fixture(), {env,page}=f;
  Object.assign(page,{mode:'bilingual',run:1,lead:true,done:0,failed:0,skipped:0,error:''});
  Object.assign(env.settings,{target:'zh',glossary:[]});
  page.observer.unobserve=()=>{};
  let decline;
  const sends=[], paints=[], queue=[];
  function add(y,text) {
    const el=f.add(y);
    Object.assign(el,{text,nodeType:1,removeAttribute(){},hasAttribute:()=>false,matches:q=>q.startsWith('p,li,td')});
    return el;
  }
  const retired=Array.from({length:80},(_,i)=>add(900+i*20,'old row'));
  const bad=add(2600,'Permanent error'), other=add(2700,'Other row');
  const owner=add(2800,'Duplicate row'), survivor=add(2900,'Duplicate row'), last=add(3000,'Last row');
  page.scanned=true;
  const parent={nodeType:1,closest:()=>null};
  let fresh=0;
  Object.assign(env,{
    pageLang:()=> 'en',t:key=>key,pumpReviews(){},unread:new Set(),splitMoves:null,queue,
    lastScrollTop:5000,readingRank:()=>20,jumped:false,single:0,
    renderBlock:el=>paints.push(el.text),memo:new Map(),looks:new Map(),
    parallel:()=>false,CHATTER:'chat',lineRequest:()=>undefined,
    scanPage(){add(5700+20*fresh++,'Added later');},
    T:{directionFor:()=>'en-zh',isTranslatable:()=>true,matchingTerms:()=>[],readingTerms:()=>[],
      articlePieces:text=>[text],readerParts:text=>[text]},
    running:0,burst:0,extraInFlight:false,takeVisibleLabels:()=>null,takeLines:()=>null,
    request:async()=>{sends.push('ordinary');return '譯';},
    chrome:{runtime:{async sendMessage(message){
      sends.push([message.type,message.text]);
      if (message.text===bad.text) return new Promise(resolve=>{decline=resolve;});
      return {ok:true,text:'譯'};
    }}}
  });
  const update=vm.runInContext(
    section('function nextReadingJob()', 'function followsParagraph(')+
    section('function pump() {','async function request(')+
    section('function translate(text, {','let ui;')+
    section('async function translateBlock(', '// ---------- a second look')+
    section('function reorderPending()', 'let scrollFrame')+
    section('function detachBlock(', 'function clearPage(')+'updateBlocks',env);
  function recycle(removedNodes) {
    for(const el of removedNodes)el.isConnected=false;
    update([{type:'childList',target:parent,addedNodes:[],removedNodes}]);
  }
  recycle(retired.slice(0,40));
  recycle(retired.slice(40));
  f.timers.shift()();
  env.scrollY=5000;env.document.documentElement={scrollHeight:6500};
  f.api.queueGaps();
  f.timers.shift()(); // Spend the first 80 checks without dispatch.
  assert.deepEqual(sends,[]);
  assert.equal(f.timers.length,1);
  f.timers.shift()();
  assert.deepEqual([page.pending,env.running,queue.length],[4,2,1]);
  assert.ok(queue[0].shared.has(survivor));
  recycle([owner]); // Rows 83 and 84 share this unsent job.
  f.timers.pop()(); // The 75 ms rescan runs before the next gap timer.
  await new Promise(resolve=>setImmediate(resolve));
  for (let i=0;i<4 && f.timers.length;i++) {
    f.timers.shift()();
    await new Promise(resolve=>setImmediate(resolve));
  }
  assert.deepEqual([page.pending,page.done,f.timers.length],[1,3,0]);
  decline({ok:false,error:'permanent'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(fresh,2);
  assert.ok(!page.blocks.has(owner));
  assert.equal(page.blocks.get(bad).state,'failed');
  assert.equal(page.blocks.get(survivor).state,'done');
  assert.deepEqual(sends,[bad,other,survivor,last].map(el=>['reader-local-fill',el.text]));
  assert.deepEqual(paints,[other.text,survivor.text,last.text]);
  assert.deepEqual([page.pending,page.done,page.failed],[0,3,1]);
  assert.deepEqual([page.gaps.length,queue.length,env.running,f.timers.length],[0,0,0,0]);
});

test('a hidden interruption can resume after consuming the final stale end ticket',async()=>{
  const f=fixture(), el=f.add(8200);
  const {env,page}=f;
  Object.assign(page,{run:1,mode:'bilingual',atEnd:true});
  page.observer.unobserve=()=>{};
  env.scrollY=5000;
  el.y=2600;
  const replies=[];
  Object.assign(env,{pageLang:()=> 'en',pumpReviews(){},
    translate:()=>new Promise(resolve=>replies.push(resolve))});
  vm.runInContext(section('async function translateBlock(', '// ---------- a second look'),env);
  f.step();
  assert.equal(page.endCursor,0);
  assert.equal(replies.length,1);
  env.document.visibilityState='hidden';
  replies.shift()('花園');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(page.pending,0);
  env.document.visibilityState='visible';
  f.step();
  assert.equal(replies.length,1);
  assert.equal(page.gaps.length,0);
  page.blocks.clear();
  replies.shift()('花園');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.timers.length,0);
});

test('a failed local fill keeps its retry control while unavailable',()=>{
  const f=fixture(), el=f.add(1200), entry=f.page.blocks.get(el);
  Object.assign(f.page,{failed:1,error:'offline'});
  Object.assign(entry,{fill:true,state:'failed'});
  const retry=vm.runInContext(section('function retryFailed(', 'function setPageMode(')+'retryFailed', f.env);
  f.env.lanes=0;
  retry();
  assert.equal(entry.state,'failed');
  assert.equal(f.page.failed,1);
  assert.equal(f.page.error,'offline');
  assert.deepEqual(f.calls,[]);
  f.env.lanes=2;
  retry();
  assert.deepEqual(f.calls,[1200]);
  assert.equal(f.page.failed,0);
  assert.equal(f.page.error,'');
});

test('a closed page port cannot replay an invalidated block through the legacy path',async()=>{
  const env=vm.createContext({extensionOn:true,contextLost:false,epoch:1,previews:new Map(),noteLanes(){}});
  vm.runInContext(readFileSync(new URL('../reader/text-tools.js',import.meta.url),'utf8'),env);
  const send=vm.runInContext('const T=VocaLumeReaderText;'+section('async function request(', 'function translate(text, {')+'request',env);
  for (const live of [false,true]) {
    const sent=[];
    env.chrome={runtime:{sendMessage:async message=>{
      sent.push(message.type);
      if (sent.length===1) throw Error('port closed before a response');
      return {ok:true,text:'花園'};
    }}};
    const task=send('Garden','en-zh',false,false,[],undefined,false,2,'',false,()=>live);
    if(live) assert.equal(await task,'花園');
    else await assert.rejects(task,/cancelled/);
    assert.deepEqual(sent,live ? ['reader-translate','translate'] : ['reader-translate']);
  }
});

for (const via of ['button','observer','hidden','restricted','changed']) {
  test('a crossed local request declined by the worker stays recoverable — '+via, async()=>{
    const f=fixture(), el=f.add(1300), {env,page}=f, entry=page.blocks.get(el);
    Object.assign(page,{mode:'bilingual',run:1,lead:true,done:0,failed:0,skipped:0,error:''});
    Object.assign(env.settings,{target:'zh',glossary:[]});
    env.scrollY=5000;
    page.observer.unobserve=()=>{};
    el.matches=q=>q.startsWith('p,li,td');
    const sends=[], paints=[];
    let decline;
    Object.assign(env,{
      pageLang:()=> 'en',t:key=>key,pumpReviews(){},discardOutput(){},
      renderBlock:(el,text)=>paints.push(text),memo:new Map(),looks:new Map(),
      parallel:()=>true,CHATTER:'chat',lineRequest:()=>undefined,
      T:{directionFor:()=>'en-zh',isTranslatable:()=>true,matchingTerms:()=>[],readingTerms:()=>[],
        articlePieces:text=>[text],readerParts:text=>[text]},
      schedule:run=>run(),request:async()=>{ sends.push('ordinary'); return '花園'; },
      chrome:{runtime:{sendMessage(message){
        sends.push(message.type);
        return sends.length===1 ? new Promise(resolve=>{decline=resolve;}) : Promise.resolve({ok:true,text:'花園'});
      }}}
    });
    const {retryFailed,enterReadingRange}=vm.runInContext(
      section('function translate(text, {','let ui;')+
      section('async function translateBlock(', '// ---------- a second look')+
      section('function retryFailed(', 'function setPageMode(')+
      section('function enterReadingRange(', 'async function startPage(')+
      '({retryFailed,enterReadingRange})',env);
    f.step();
    assert.deepEqual(sends,['reader-local-fill']);
    if (via==='hidden') env.document.visibilityState='hidden';
    if (via==='restricted') el.chat=true;
    if (via==='changed') el.text='Different text.';
    decline({ok:false,error:'cancelled'});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(page.pending,0);
    assert.equal(f.timers.length,0);
    assert.deepEqual(sends,['reader-local-fill']);
    if (['hidden','restricted','changed'].includes(via)) {
      assert.equal(entry.state,'waiting');
      assert.equal(page.failed,0);
      assert.equal(page.gaps.length,via==='hidden'?1:0);
      return;
    }
    assert.equal(entry.state,'failed');
    assert.equal(page.failed,1);
    assert.equal(page.gaps.length,0);
    if (via==='button') {
      const original=el.text;
      el.text='Different text.';
      retryFailed();
      assert.equal(page.failed,1);
      assert.equal(sends.length,1);
      el.text=original;
      retryFailed();
    }
    else { env.scrollY=1000; enterReadingRange(el); }
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(sends,['reader-local-fill',via==='button'?'reader-local-fill':'ordinary']);
    assert.deepEqual(paints,['花園']);
    assert.deepEqual([page.pending,page.done,page.failed,page.error],[0,1,0,'']);
    enterReadingRange(el);
    assert.equal(sends.length,2);
  });
}

function returnFixture() {
  const f=fixture(), {env,page}=f, sends=[], paints=[], replies=[];
  const rows=[2600,2650,2700,2750].map((y,i)=>{
    const el=f.add(y);
    el.text='A paragraph about the garden '+i+'.';
    el.matches=q=>q.startsWith('p,li,td');
    return el;
  });
  Object.assign(page,{mode:'bilingual',run:1,lead:true,done:0,failed:0,skipped:0,error:'',scanned:true});
  page.observer.unobserve=()=>{};
  env.document.documentElement={scrollHeight:5600};
  Object.assign(env.settings,{target:'zh',glossary:[]});
  Object.assign(env,{
    queue:[],lastScrollTop:env.scrollY,jumped:false,pageLang:()=> 'en',pumpReviews(){},t:key=>key,
    renderBlock:el=>paints.push(el),memo:new Map(),looks:new Map(),
    lanes:4,running:0,urgentRunning:0,CHATTER:'chat',lineRequest:()=>undefined,
    T:{directionFor:()=>'en-zh',isTranslatable:()=>true,matchingTerms:()=>[],readingTerms:()=>[],
      articlePieces:text=>[text],readerParts:text=>[text]},
    chrome:{runtime:{sendMessage(message){
      sends.push(message.type);
      return new Promise(resolve=>replies.push(resolve));
    }}}
  });
  const reorder=vm.runInContext(
    section('const LOOKAHEAD =', 'let laneConfirmations')+
    section('function pumpLanes()', '// Finish the original viewport')+
    section('function pump() {','async function request(')+
    section('function translate(text, {','let ui;')+
    section('async function translateBlock(', '// ---------- a second look')+
    section('function reorderPending()', 'let scrollFrame')+'reorderPending',env);
  function jump(y) {
    env.scrollY=y;
    for (const el of rows) {
      const r=el.getBoundingClientRect();
      assert.ok(r.bottom < -800 || r.top > env.innerHeight+1200);
    }
    reorder(); f.step();
  }
  return {f,env,page,rows,sends,paints,replies,jump};
}

test('return after declined fills skips newly private rows and restore retires a late reply',async()=>{
  const {env,page,rows,sends,paints,replies,jump}=returnFixture();
  const [visible,ancestor,child,late]=rows;
  const source=rows.map(el=>el.text), ordinary=[], mounted=new Set();
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  let finish;
  env.unread=new Set();
  env.document.querySelectorAll=()=>[];
  for(const el of rows)el.removeAttribute=()=>{};
  env.request=async text=>{
    ordinary.push(text);
    if(text===late.text)return new Promise(resolve=>{finish=resolve;});
    return '花園';
  };
  // Give discardOutput a reader-owned node, keeping the original text separate.
  env.renderBlock=(el,text)=>{
    paints.push(el);
    const output={parentNode:el,textContent:text,hasAttribute:name=>name==='data-vlr',
      remove(){mounted.delete(this);this.parentNode=null;}};
    mounted.add(output);
    Object.assign(page.blocks.get(el),{output,outputText:text});
  };
  const {enterReadingRange,clearPage}=vm.runInContext(
    section('function enterReadingRange(', 'async function startPage(')+
    section('function detachBlock(', 'function updateBlocks(')+
    section('function clearPage(', 'function stopPage(')+'({enterReadingRange,clearPage})',env);

  jump(5000);
  for(const reply of replies.splice(0))reply({ok:false,error:'cancelled'});
  await settle();
  assert.deepEqual([page.failed,page.pending,paints.length],[4,0,0]);

  // Only privacy changes between the refusal and re-entry, not the source.
  const closest=ancestor.closest.bind(ancestor);
  ancestor.closest=q=>q.includes('[data-private]')?{}:closest(q);
  child.querySelectorAll=()=>[{closest:()=>null,matches:q=>q.includes('[data-private]')}];
  env.scrollY=2500;
  for(const el of rows)enterReadingRange(el);
  await settle();
  assert.deepEqual(ordinary.slice().sort(),[visible.text,late.text].sort());
  assert.deepEqual([page.failed,page.done,page.pending,mounted.size],[0,1,1,1]);
  assert.deepEqual(paints,[visible]);

  clearPage();
  assert.equal(mounted.size,0);
  finish('遲到的譯文');
  await settle();
  assert.deepEqual(sends,Array(4).fill('reader-local-fill'));
  assert.equal(ordinary.length,2);
  assert.deepEqual(paints,[visible]);
  assert.deepEqual(rows.map(el=>el.text),source);
  assert.deepEqual([page.blocks.size,page.gaps.length,page.pending,page.done,page.failed,mounted.size],[0,0,0,0,0,0]);
});

test('four crossed rows survive a worker cancellation after scrolling back beyond the observer',async()=>{
  const {f,page,sends,paints,replies,jump}=returnFixture();
  jump(5000);
  assert.equal(replies.length,4);
  jump(500);
  for (const reply of replies.splice(0)) reply({ok:false,error:'cancelled'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual([page.pending,page.failed,paints.length,f.timers.length],[0,0,0,0]);
  jump(5000);
  assert.equal(replies.length,4);
  for (const reply of replies.splice(0)) reply({ok:true,text:'花園'});
  await new Promise(resolve=>setImmediate(resolve));
  jump(500); jump(5000);
  assert.deepEqual(sends,Array(8).fill('reader-local-fill'));
  assert.equal(new Set(paints).size,4);
  assert.deepEqual([paints.length,page.done,page.pending,page.failed,f.timers.length],[4,4,0,0,0]);
});

test('returning farther up cannot poll a denied fill or stack tickets',async()=>{
  const {f,page,sends,paints,replies,jump}=returnFixture();
  for(let i=1; i<=3; i++){
    jump(5000);jump(5000);jump(500);
    assert.equal(replies.length,4);
    for(const reply of replies.splice(0).reverse())reply({ok:false,error:'cancelled'});
    await new Promise(resolve=>setImmediate(resolve));
    for(let n=0;n<8;n++)f.step();
    assert.equal(sends.length,4*i);
    assert.equal(page.gaps.length,4);
    assert.equal(new Set(page.gaps).size,4);
    assert.deepEqual([page.pending,page.failed,page.done,f.timers.length],[0,0,0,0]);
  }
  jump(5000);
  for(const reply of replies.splice(0))reply({ok:true,text:'完成'});
  await new Promise(resolve=>setImmediate(resolve));
  jump(500);jump(5000);
  assert.equal(new Set(paints).size,4);
  assert.deepEqual([paints.length,page.done,page.pending,page.failed,page.gaps.length,f.timers.length],[4,4,0,0,0,0]);
  assert.deepEqual(sends,Array(16).fill('reader-local-fill'));
});

for (const reason of ['disabled','route','edit','context','chat','hidden']) {
  test('restored gap cannot bypass local reader checks after '+reason,async()=>{
    const {f,env,page,rows,sends,paints,replies,jump}=returnFixture();
    jump(5000);jump(500);
    for (const reply of replies.splice(0)) reply({ok:false,error:'cancelled'});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(page.gaps.length,4);
    if(reason==='disabled')env.extensionOn=false;
    if(reason==='route')env.location.href='new';
    if(reason==='edit')for(const item of rows)item.text='Another article.';
    if(reason==='context')env.contextLost=true;
    if(reason==='chat')for(const item of rows)item.chat=true;
    if(reason==='hidden')env.document.visibilityState='hidden';
    jump(5000);jump(5000);
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(sends,Array(4).fill('reader-local-fill'));
    assert.deepEqual([replies.length,paints.length,page.done,page.pending,f.timers.length],[0,0,0,0,0]);
  });
}

for (const declined of [false,true]) {
  test('an unsent duplicate keeps its next crossing and one in-place retry, earlier return='+declined,async()=>{
    const {f,env,page,rows,sends,paints,replies,jump}=returnFixture();
    const [,,owner,survivor]=rows;
    survivor.text=owner.text;
    owner.removeAttribute=()=>{};
    Object.assign(env,{lanes:2,extraInFlight:false,single:0,burst:0,unread:new Set(),
      takeVisibleLabels:()=>null,takeLines:()=>null,discardOutput(){}});
    const detach=vm.runInContext(section('function nextReadingJob()', 'function followsParagraph(')+
      section('function readingRank(', 'function reorderPending()')+
      section('function detachBlock(', 'function discardOutput(')+'detachBlock',env);
    const settle=()=>new Promise(resolve=>setImmediate(resolve));
    if (declined) {
      jump(5000);
      jump(500);
      for (const reply of replies.splice(0)) reply({ok:false,error:'cancelled'});
      await settle();
      assert.equal(replies.length,1);
      replies.shift()({ok:false,error:'cancelled'});
      await settle();
      assert.equal(new Set(page.gaps).size,4);
    }
    jump(5000);
    assert.equal(replies.length,2);
    assert.equal(env.queue.length,1);
    assert.ok(env.queue[0].shared.has(survivor));
    if (!declined) jump(500);
    owner.isConnected=false;
    detach(owner,page.blocks.get(owner));
    for (const reply of replies.splice(0)) reply({ok:true,text:'完成'});
    await settle();
    assert.equal(page.gaps.length,1);
    assert.equal(page.gaps[0],page.blocks.get(survivor).gap);
    if (!declined) {
      f.step();
      assert.equal(replies.length,0);
    }
    jump(5000);
    assert.equal(replies.length,1);
    replies.shift()({ok:true,text:'完成'});
    await settle();
    jump(500);jump(5000);
    assert.deepEqual(sends,Array(declined?6:3).fill('reader-local-fill'));
    assert.equal(paints.filter(el=>el===survivor).length,1);
    assert.deepEqual([page.done,page.pending,page.failed,page.gaps.length,f.timers.length],[3,0,0,0,0]);
  });
}

for (const gapFirst of [false,true]) {
  test('a rearmed row is claimed once inside the observer margin, gap first='+gapFirst,async()=>{
    const {env,page,rows,sends,paints,replies,jump,f}=returnFixture();
    let ordinary=0;
    env.request=async()=>{ordinary++;return '完成';};
    env.IntersectionObserver=class {
      constructor(callback){this.callback=callback;}
      observe(){} unobserve(){}
    };
    env.document.addEventListener=(type,fn)=>{
      assert.equal(type,'visibilitychange');
      assert.equal(fn,env.queueGaps);
    };
    vm.runInContext(section('function readingRank(', 'function reorderPending()')+
      section('function queueReadingRange(', '// IntersectionObserver can miss')+
      section('function enterReadingRange(', 'async function startPage(')+
      section('page.observer = new IntersectionObserver(', 'page.mutations = new MutationObserver('),env);
    jump(5000);
    jump(500);
    for (const reply of replies.splice(0)) reply({ok:false,error:'cancelled'});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(new Set(page.gaps).size,4);
    env.scrollY=2800; // Crossed, yet still within the 800px top margin.
    if (gapFirst) f.step();
    page.observer.callback(rows.map(target=>({target,isIntersecting:true})),page.observer);
    f.step();
    for (const reply of replies.splice(0)) reply({ok:true,text:'完成'});
    await new Promise(resolve=>setImmediate(resolve));
    f.step();
    assert.deepEqual(sends,Array(gapFirst?8:4).fill('reader-local-fill'));
    assert.equal(ordinary,gapFirst?0:4);
    assert.deepEqual([paints.length,new Set(paints).size,page.done,page.pending,page.failed,page.gaps.length,f.timers.length],
      [4,4,4,0,0,0,0]);
  });
}

test('a rearmed row remains reachable after a second collapse below its stored bottom',async()=>{
  const {f,env,page,rows,sends,replies,jump}=returnFixture();
  function collapse() {
    env.document.documentElement.scrollHeight=3100;
    rows.forEach((el,i)=>el.y=1500+i*50);
    jump(2500);
  }
  collapse();
  assert.equal(replies.length,4);
  assert.equal(page.endCursor,0);
  env.document.documentElement.scrollHeight=5600;
  rows.forEach((el,i)=>el.y=2600+i*50);
  jump(500);
  for (const reply of replies.splice(0)) reply({ok:false,error:'cancelled'});
  await new Promise(resolve=>setImmediate(resolve));
  for (let i=0;i<3;i++) f.step();
  assert.deepEqual([page.gaps.length,sends.length,f.timers.length],[4,4,0]);
  collapse();
  assert.equal(replies.length,4);
  for (const reply of replies.splice(0)) reply({ok:true,text:'完成'});
  await new Promise(resolve=>setImmediate(resolve));
  collapse();
  assert.deepEqual(sends,Array(8).fill('reader-local-fill'));
  assert.deepEqual([page.gaps.length,page.pending,page.done,page.failed,f.timers.length],[0,0,4,0,0]);
});
