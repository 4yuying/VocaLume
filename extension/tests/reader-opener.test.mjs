import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const reader = readFileSync(new URL('../reader/content.js', import.meta.url), 'utf8');
const start = reader.indexOf('const queue = [];'), end = reader.indexOf('async function request(', start);
assert(start > 0 && end > start);
function harness() {
  const make = (tag, value, top) => {
    const t = {nodeType: 3, nodeValue: value};
    const element = {
      tagName: tag.toUpperCase(), childNodes: [t], firstChild: t, isConnected: true, visible: true,
      matches(css) {return css.split(',').some(s => s.trim().split(' ').at(-1) === tag);},
      closest(css) { return css === '[lang]' ? {lang: this.lang || 'en'} : this.blocked ? {} : null; },
      checkVisibility() { return this.visible; },
      contains(el) { return el === this; },
      getBoundingClientRect() { return {left: 10, right: 310, top, bottom: top + 36}; }
    };
    return element;
  };
  const title = make('h1', 'Repairing an old brass clock', 10);
  const lead = make('p', 'I turned the clock over and opened the little brass cover on the back.', 70);
  title.nextElementSibling = lead;
  lead.previousElementSibling = title;
  const entry = {initial: true};
  const blocks = new Map([[title, {initial: true}], [lead, entry]]);
  for (let i = 0; i < 6; ++i) blocks.set({}, {initial: true});
  const page = {active: true, lead: false, run: 7, route: 'local', mode: 'bilingual', blocks,
    coldLead: {element: lead, entry, source: lead.firstChild.nodeValue, run: 7, generation: 0}};
  const document = {visibilityState: 'visible', elementFromPoint: (_, y) => y < 60 ? title : lead};
  const settings = {desktop: true, target: 'zh', glossary: []};
  const sandbox = vm.createContext({page, document, settings, setTimeout, location: {href: 'local'},
    extensionOn: true, innerWidth: 320, innerHeight: 480, scrollY: 0,
    readingRank: el => el.rank || 0, automaticPageAllowed: el => !el.denied,
    T: {articleAllowed: p => !p.private, directionFor: (text, to, from) => from + '-' + to}});
  document.documentElement = {scrollHeight: 2000};
  const reorder = reader.slice(reader.indexOf('function reorderPending()'), reader.indexOf('let scrollFrame'));
  return {...vm.runInContext(reader.slice(start, end) + reorder +
    ';({canStartBody,preferOpeningBody,openingPair,pump,reorderPending,activeSelections,urgent,queue,scroll(){jumped=true;},reset(){epoch++;}})', sandbox),
    title, lead, page, settings, document, sandbox, make};
}

test('a local opening uses two distinct jobs, never joined text', async () => {
  const m = harness();
  assert.equal(m.openingPair(m.title), true);
  assert.equal(m.openingPair(m.lead), true);
  const sent = [], shown = [], finish = [];
  for (const owner of [m.title, m.lead]) m.queue.push({
    owner, initial: true, wide: true, cost: 1,
    run(enabled) {
      assert.ok(enabled || owner === m.lead);
      sent.push(owner);
      return new Promise(resolve => finish.push(() => resolve(owner)));
    }, resolve: el => shown.push(el), reject: assert.fail
  });
  m.pump();
  assert.equal(sent[0], m.title);
  if (sent.length === 2) {
    finish[1]();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(shown, [m.lead]);
    finish[0]();
  } else {
    finish[0]();
    await new Promise(resolve => setImmediate(resolve));
    finish[1]();
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sent, [m.title, m.lead]);
  assert.equal(new Set(shown).size, 2);
  assert.equal(m.queue.length, 0);
});

for (const [name, change] of Object.entries({
  'missing paragraph': m => {m.page.coldLead = null;},
  'different element': m => {m.lead.previousElementSibling = null;},
  'text edited': m => {m.lead.firstChild.nodeValue += ' changed';},
  'heading link': m => {m.title.childNodes.push({nodeType: 1});},
  'child image': m => {m.lead.firstChild.nodeType = 1;},
  'form, chat, or private area': m => {m.title.blocked = true;},
  'restricted paragraph': m => {m.lead.private = true;},
  'excluded heading': m => {m.title.denied = true;},
  'hidden paragraph': m => {m.lead.visible = false;},
  'covered heading': m => {m.document.elementFromPoint = () => m.lead;},
  'off screen': m => {m.title.rank = 10;},
  'background tab': m => {m.document.visibilityState = 'hidden';},
  'narrow viewport without overlap': m => {m.sandbox.innerWidth = 8;},
  'disconnected': m => {m.lead.isConnected = false;},
  'recycled entry': m => {m.page.blocks.set(m.lead, {initial: true});},
  'inserted heading': m => {m.page.blocks.get(m.title).initial = false;},
  'different language': m => {m.title.lang = 'ja';},
  'other target': m => {m.settings.target = 'ko';},
  'short page': m => {m.page.blocks.delete([...m.page.blocks.keys()][3]);},
  'new session': m => {m.page.run++;},
  'other route': m => {m.sandbox.location.href = 'next';},
  'preferences changed': m => m.reset(),
  'disabled': m => {m.sandbox.extensionOn = false;},
  'page stopped': m => {m.page.active = false;},
  'already started': m => {m.page.lead = true;},
  'scroll jump': m => m.scroll(),
  'selection': m => m.activeSelections.add({}),
  'priority traffic': m => m.urgent.push({}),
  'replace': m => {m.page.mode = 'replace';},
  'non desktop': m => {m.settings.desktop = false;},
  'glossary': m => m.settings.glossary.push({source: 'brass'})
})) {
  test('no extra page slot on ' + name, () => {
    const m = harness();
    change(m);
    assert.equal(m.openingPair(m.lead), false);
    assert.equal(m.openingPair(m.title), false);
  });
}

test('a short lead can go first without a timeout or a second trip for the same title', async () => {
  const m = harness(), sent = [], finish = [], delivered = [];
  m.lead.firstChild.nodeValue = m.page.coldLead.source = 'The tide was higher than I had expected.';
  for (const owner of [m.lead, m.title]) m.queue.push({
    owner, wide: true, initial: true, cost: 1,
    run() { sent.push(owner); return new Promise(resolve => finish.push(() => resolve(owner))); },
    resolve: el => delivered.push(el), reject: assert.fail
  });
  m.pump();
  assert.deepEqual(sent, [m.lead]);
  finish[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(delivered, [m.lead]);
  assert.deepEqual(sent, [m.lead, m.title]);
  finish[1]();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(delivered, sent);
});


test('normal short articles keep their original body order',()=>{
  const m = harness();
  m.title.rank = 1;
  const h={owner:m.title,initial:true,wide:true};
  const p={owner:m.lead,initial:true,wide:true};
  m.queue.push(h,p);m.reorderPending();
  assert.equal(m.queue[0],p);
});

test('only long queued opening text is preferred to a group of navigation links',()=>{
  const m=harness(), p={owner:m.lead,initial:true,visible:true,wide:true,pack:{text:'word '.repeat(36)}};
  assert.equal(m.preferOpeningBody(p),true);
  assert.equal(m.preferOpeningBody({...p,visible:false,displaced:true}),true);
  for (const patch of [{owner:m.title},{initial:false},{visible:false},{wide:false},{pack:{text:'A short line.'}},{pack:undefined}]){
    assert.equal(!!m.preferOpeningBody({...p,...patch}),false);
  }
});

test('do not reorder across media, text, hidden headings, different sections or new pages',()=>{
  const m = harness(), parent = {}, next = {matches:x=>x==='p',parentElement:parent};
  const h2={nextSibling:next,nextElementSibling:next,parentElement:parent,matches:x=>x.split(',').includes('h2')};
  const head={owner:h2,initial:true,visible:true,wide:true};
  const body={owner:next,initial:true,visible:true,wide:true,pack:{text:'Visible text. '.repeat(16)}};
  assert.equal(m.canStartBody(head,body),true);
  assert.equal(m.canStartBody({...head,visible:false},body),false);
  assert.equal(m.canStartBody(head,{...body,initial:false}),false);
  assert.equal(m.canStartBody(head,{...body,owner:{...next,parentElement:{}}}),false);
  h2.nextSibling={nodeType:3,nodeValue:'a'};
  assert.equal(m.canStartBody(head,body),false);
  h2.nextSibling={nodeType:1};
  assert.equal(m.canStartBody(head,body),false);
});

for (const [label,change] of Object.entries({
  'plain adjacent text': null,
  'a new page': m=>{m.page.run++;},
  'a new route': m=>{m.sandbox.location.href='elsewhere';},
  'a stale queue': m=>m.reset(),
  'translation disabled': m=>{m.sandbox.extensionOn=false;},
  'the master switch off': m=>{m.page.active=false;},
  'waiting selection': m=>m.activeSelections.add({}),
  'a new target language': m=>{m.settings.target='fr';},
  'a custom glossary': m=>{m.settings.glossary.push({source:'star',target:'star'});},
  'a background page': m=>{m.document.visibilityState='hidden';},
  'a user scroll jump': m=>m.scroll(),
  'a paragraph moved away': m=>{m.p2.rank=11;},
  'a preceding block removed': m=>{m.p1.isConnected=false;},
  'an injected delimiter': m=>{m.p1.nextSibling={nodeType:3,nodeValue:'insert'};},
  'a substituted paragraph': m=>{m.p2.firstChild.nodeValue='A replacement';},
  'a paragraph not permitted to translate': m=>{m.p2.denied=true;},
  'a sensitive area': m=>{m.p2.private=true;},
  'a row outside the initial viewport': m=>{m.queue[0].initial=false;},
  'a newly replaced entry': m=>{m.page.blocks.set(m.p2,{state:'busy'});}
})) {
  test('a slot released by the title checks ' + label, async () => {
    const m=harness(), waiting=[], calls=[];
    m.lead.firstChild.nodeValue=m.page.coldLead.source='When the clock stopped we looked underneath the dial. '.repeat(4).trim();
    m.page.coldLead.entry.state='busy';
    const parent={};
    Object.assign(m.sandbox,{contextLost:false, pageLang:()=> 'en',blockSource:n=>n.firstChild.nodeValue.trim()});
    Object.assign(m.sandbox.T,{safeShortBody:n=>!n.private,lineBatch:()=>null});
    Object.assign(m,{p1:m.make('p','The inside of the brass case still carried the date of the previous repair.',125),
      p2:m.make('p','We brushed the dust off the dial and took photographs of both sides before going any further.',185)});
    const owners=[m.title,m.lead,m.p1,m.p2];
    for(const [idx,n] of owners.entries()){
      n.parentElement=parent;
      n.previousElementSibling=owners[idx-1];
      n.nextSibling=n.nextElementSibling=owners[idx+1];
      const text=n.firstChild.nodeValue;
      const entry={source:text,run:m.page.run,initial:true,state:'busy'};
      if(idx>=2)m.page.blocks.set(n,entry);
      m.queue.push({owner:n,initial:true,wide:true,visible:true,cost:1,
        pack:idx>=2?{text,entry,direction:'en-zh',run:m.page.run,generation:0}:undefined,
        run(){calls.push(idx);return new Promise(resolve=>waiting.push(resolve));},
        resolve(){},reject:assert.fail});
    }
    m.pump();
    assert.deepEqual(calls,[0,1,2]);
    if(change)change(m);
    waiting[0]();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,change?[0,1,2]:[0,1,2,3]);
    // The fixture ends here. Don't simulate a normal article drain.
    m.queue.length=0;
    for(const done of waiting.slice(1))done();
    await new Promise(resolve=>setImmediate(resolve));
  });
}

function waitingTitle() {
  const m = harness();
  m.sandbox.contextLost = false;
  m.page.blocks.get(m.title).state = 'busy';
  m.page.blocks.get(m.title).source = m.title.firstChild.nodeValue;
  const started = [], ok = [];
  const job = owner => ({owner, initial: true, visible: true, cost: 1, wide: true,
    run: () => { started.push(owner); return new Promise(resolve => ok.push(resolve)); },
    resolve() {}, reject: assert.fail});
  const title = job(m.title);
  m.queue.push(job(m.lead)); m.pump();
  m.queue.push(title);
  m.reorderPending();
  assert.equal(title.openingTitle, m.page.coldLead);
  m.queue.pop();
  return {...m, started, ok, titleJob: title, job, async finishLead() {
    m.page.coldLead.entry.state = 'done';
    m.page.lead = true;
    m.page.coldLead = null;
    ok.shift()();
    await new Promise(resolve => setImmediate(resolve));
    started.length = 0;
    for (let n=0; n<4; ++n) m.queue.push(job(m.make('p','More reading',140 + 30*n)));
    m.queue.push(title);
  }};
}

test('an extra visible article heading keeps the lead single and leaves selection priority available', async () => {
  const m = waitingTitle();
  assert.deepEqual(m.started, [m.lead]);
  await m.finishLead();
  m.pump();
  assert.equal(m.started.length, 5);
  assert.equal(m.started[4], m.title);
  const selected = {...m.job(undefined), selection: true, wide: false};
  m.urgent.push(selected);
  m.pump();
  assert.equal(m.started.length, 6);
  assert.equal(m.activeSelections.size, 1);
  m.ok.forEach(f => f());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(m.activeSelections.size, 0);
  assert.equal(m.queue.length, 0);
});

for (const [reason, alter] of Object.entries({
  'a finished lead is absent': m => {m.page.lead = false;},
  'selection': m => m.activeSelections.add({}),
  'source changed': m => {m.title.firstChild.nodeValue += ' changed';},
  'other page': m => {m.page.run++;},
  'new document': m => {m.sandbox.location.href = 'another';},
  'late task': m => m.reset(),
  'invalidated extension': m => {m.sandbox.contextLost = true;},
  'scroll': m => m.scroll(),
  'hidden': m => {m.title.visible = false;},
  'hidden tab': m => {m.document.visibilityState = 'hidden';},
  'offscreen': m => {m.title.rank = 15;},
  'off': m => {m.sandbox.extensionOn = false;},
  'non-local': m => {m.settings.desktop = false;},
  'glossary': m => m.settings.glossary.push('term'),
  'non-Chinese': m => {m.settings.target = 'en';},
  'replace': m => {m.page.mode = 'replace';},
  'removed': m => {m.title.isConnected = false;},
  'denied': m => {m.title.denied = true;},
  'overlay': m => {m.document.elementFromPoint = () => null;},
  'no owner': m => {m.titleJob.owner = undefined;},
  'another request': m => {m.titleJob.openingTitle = undefined;},
  'disconnected lead': m => {m.lead.isConnected = false;}
})) test('the extra heading slot does not take ' + reason, async () => {
  const m = waitingTitle();
  await m.finishLead();
  alter(m);
  m.pump();
  assert.ok(!m.started.includes(m.title));
  assert.ok(m.queue.includes(m.titleJob));
  m.queue.length = 0;
  m.ok.forEach(f => f());
});

test('a paragraph tracks its parent font after initial paint and reuses the translation', () => {
  const values = new Map();
  let child;
  const p = {
    matches: () => false,
    querySelector: () => child,
    hasAttribute: () => false,
    append(el) { assert.equal(child, undefined); child = el; el.parentNode = p; }
  };
  const start = reader.indexOf('function renderBlock(');
  const end = reader.indexOf('async function recoverVisibleLead(', start);
  const ctx = vm.createContext({
    page: {blocks: new Map([[p, {source: 'A short paragraph about tomorrow.'}]])},
    settings: {target: 'zh'},
    document: {createElement: () => ({
      style: {setProperty: (k,v) => values.set(k,v)},
      hasAttribute: key => key === 'data-vlr',
      setAttribute() {},
      toggleAttribute() {}
    })},
    getComputedStyle: () => ({display:'block', webkitLineClamp:'none', fontSize:'17px'})
  });
  vm.runInContext(reader.slice(start, end),ctx);
  ctx.renderBlock(p,'關於明天…');
  assert.equal(values.get('--vlr-size'),'1em');
  ctx.renderBlock(p,'關於明天的一段短文。');
  assert.equal(child.textContent,'關於明天的一段短文。');
  assert.equal(child.lang,'zh-Hant');
  assert.equal(values.get('--vlr-size'),'1em');
  child.textContent='Updated by the site';
  ctx.renderBlock(p,'遲到的譯文');
  assert.equal(child.textContent,'Updated by the site');
});

test('a wide article starts its short lead alone and still translates the heading', async () => {
  const m = harness(), sent = [], finish = [], delivered = [];
  m.sandbox.innerWidth = 1024;
  const order = [m.lead,m.title];
  for (const owner of order) m.queue.push({
    owner, initial: true, wide: true, cost: 1,
    run(enabled) {assert.equal(enabled, owner === m.title);sent.push(owner);return new Promise(resolve => finish.push(() => resolve(owner)));},
    resolve: el => delivered.push(el), reject: assert.fail
  });
  m.pump();
  assert.deepEqual(sent,[m.lead]);
  finish[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(delivered,[m.lead]);
  assert.deepEqual(sent,order);
  finish[1]();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(delivered,order);
  assert.equal(m.queue.length,0);
});

for (const [name,change] of Object.entries({
  navigation: m => { m.sandbox.location.href = 'next'; },
  selection: m => { m.activeSelections.add({}); },
  disabled: m => { m.sandbox.extensionOn = false; },
  narrow: m => { m.sandbox.innerWidth = 390; },
  hidden: m => { m.title.visible = false; },
  newHeader: m => { m.lead.previousElementSibling = m.make('h1', 'Other article heading', 10); },
  dictionary: m => { m.settings.glossary = [{source:'desk',target:'桌'}]; },
  changed: m => { m.lead.firstChild.nodeValue += ' changed'; }
})) test('a wide opening cannot bypass an outstanding short lead after '+name+' before admitting the second job', () => {
  const m = harness(), sent = [];
  m.sandbox.innerWidth = 1024;
  for (const owner of [m.lead,m.title]) {
    m.queue.push({owner, initial:true, wide:true, cost:1,
      run() {sent.push(owner); return new Promise(()=>{});},
      resolve(){}, reject: assert.fail});
    m.pump();
    if (sent.length === 1) change(m);
  }
  assert.deepEqual(sent,[m.lead]);
});


test('scan markers precede layout reads and ignore already tracked and duplicate blocks', () => {
  const events = [], a = {}, b = {}, known = {};
  for (const [el, label, top] of [[a,'a',-5],[b,'b',610]]) {
    el.setAttribute = (name,value) => {
      assert.equal(name,'data-vlr-block'); assert.equal(value,''); events.push('mark '+label);
    };
    el.getBoundingClientRect = () => {
      events.push('read '+label); return {top,bottom:top+20};
    };
  }
  const page = {blocks:new Map([[known,{state:'done'}]]), scanned:false,
    observer:{observe: el => events.push(el === a ? 'observe a' : 'observe b')}};
  const ctx = vm.createContext({page, innerHeight:600, throttledPill:()=>events.push('ui')});
  vm.runInContext(reader.slice(reader.indexOf('function registerBlocks('),reader.indexOf('function scanPage(')),ctx);
  ctx.registerBlocks([known,a,b,a]);
  assert.deepEqual(events,['mark a','mark b','read a','observe a','read b','observe b','ui']);
  assert.equal(page.blocks.size,3);
  assert.equal(page.blocks.get(known).state,'done');
  assert.equal(page.blocks.get(a).initial,true);
  assert.equal(page.blocks.get(b).initial,false);
});

test('a rescan registers new blocks once without rereading their initial positions', () => {
  const seen = [], page = {blocks:new Map(), scanned:true, manual:true, gaps:[],
    observer:{observe: el => seen.push(el)}};
  let reads = 0, marks = 0;
  const rows = Array.from({length:64}, () => ({
    setAttribute(name) { assert.equal(name,'data-vlr-block'); marks++; },
    getBoundingClientRect() { reads++; return {top:10,bottom:30,right:100,left:0}; }
  }));
  const ctx = vm.createContext({page, top:true, innerHeight:600, innerWidth:800, scrollY:0, throttledPill() {}});
  vm.runInContext(reader.slice(reader.indexOf('function registerBlocks('),reader.indexOf('function scanPage(')),ctx);
  ctx.registerBlocks([...rows,...rows]);
  ctx.registerBlocks(rows);
  assert.equal(reads,0);
  assert.equal(marks,64);
  assert.deepEqual(seen,rows);
  assert.equal(page.gaps.length,0);
  for (const el of rows) assert.equal(page.blocks.get(el).initial,false);
});

function queuedParagraph() {
  const m = harness();
  m.page.lead = true;
  m.sandbox.contextLost = false;
  m.sandbox.blockSource = n => n.firstChild.nodeValue;
  m.sandbox.T.articleAllowed = n => !n.private;
  const started = [], releases = [];
  const make = owner => ({owner, wide:true, initial:true, visible:true, cost:1,
    run(){started.push(owner);return new Promise(resolve => releases.push(resolve));},
    resolve(){},reject:assert.fail});
  for(let i=0;i<4;i++)m.queue.push(make(m.make('p','short paragraph '+i,40*i)));
  m.pump();
  assert.equal(started.length,4);
  const text='The astronomer added notes about the tower, then returned to a seat by the window. '.repeat(3).trim();
  const el=m.make('p',text,880),job=make(el);
  const entry={state:'busy',source:text,run:7};
  m.page.blocks.set(el,entry);
  job.pack={text,direction:'en-zh',run:7,entry,generation:0};
  m.queue.push(job);
  return {...m,started,el,job,releases,make};
}

test('a long queued paragraph keeps its own slot and leaves room for an urgent selection',async()=>{
  const m=queuedParagraph();
  m.pump();
  assert.equal(m.started.length,5);
  assert.equal(m.started[4],m.el);
  const urgent={...m.make(undefined),wide:false,selection:true};
  m.urgent.push(urgent);m.pump();
  assert.equal(m.started.length,6);
  assert.equal(m.started[5],undefined);
  for(const finish of m.releases)finish();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(m.activeSelections.size,0);
});

for (const [condition,alter] of Object.entries({
  notAnArticle: m=>{m.el.private=true;},
  sensitive: m=>{m.el.blocked=true;},
  altered: m=>{m.el.firstChild.nodeValue+=' different';},
  glossary: m=>{m.settings.glossary=[{}];},
  selection: m=>{m.activeSelections.add({});},
  context: m=>{m.sandbox.contextLost=true;},
  stopped: m=>{m.sandbox.extensionOn=false;},
  moved: m=>{m.sandbox.location.href='other';},
  reused: m=>{m.page.blocks.set(m.el,{...m.job.pack.entry});},
  hidden: m=>{m.el.visible=false;},
  background: m=>{m.document.visibilityState='hidden';},
  changedLanguage: m=>{m.el.lang='ja';},
  disconnected: m=>{m.el.isConnected=false;},
  interleaved: m=>{m.el.childNodes.push({nodeType:1});},
  interrupted: m=>m.scroll(),
  replace: m=>{m.page.mode='replace';},
  noLead: m=>{m.page.lead=false;},
  stale: m=>m.reset(),
  run: m=>{m.page.run++;},
  short: m=>{m.job.pack.text=m.job.pack.entry.source=m.el.firstChild.nodeValue='A short note.';},
  nonDesktop: m=>{m.settings.desktop=false;}
})) test('the spare slot stays free for '+condition,()=>{
  const m=queuedParagraph();alter(m);m.pump();
  assert.equal(m.started.length,4);assert.equal(m.queue[0],m.job);
});
