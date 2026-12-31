import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import '../reader/text-tools.js';

const source = readFileSync(new URL('../reader/content.js', import.meta.url),'utf8');
function part(start, stop) {
  const i=source.indexOf(start), j=source.indexOf(stop,i);
  assert.ok(i>=0 && j>i, start);
  return source.slice(i,j);
}
const settle = () => new Promise(resolve=>setImmediate(resolve));

// Use the real memo, queue admission checks, preview assembly, group cancellation
// and block accounting. Only the scheduler, transport and DOM writes are scripted.
function fixture(mode='bilingual',max=true) {
  const queue=[], calls=[], paints=[], observed=[], writes=[], restored=[];
  const page={active:true, mode, route:'first', run:1, lead:true, blocks:new Map(),
    pending:0,done:0,failed:0,skipped:0, observer:{unobserve(){},observe:el=>observed.push(el)}};
  const env=vm.createContext({
    page,queue,memo:new Map(),looks:new Map(),unread:new Set(),location:{href:'first'},scrollY:0,
    document:{visibilityState:'visible'},innerWidth:960,innerHeight:600,
    extensionOn:true,contextLost:false,epoch:1,settings:{desktop:true,target:'zh',glossary:[]},
    T:{directionFor:()=> 'en-zh', isTranslatable:()=>true, matchingTerms:()=>[],readingTerms:()=>[],readerParts:t=>[t],articlePieces:t=>[t]},
    pageLang:()=> 'en',parallel:()=>max,automaticPageAllowed:el=>el.isConnected && !el.denied,blockSource:el=>el.source,
    CHATTER:'chat',followsParagraph:()=>false,
    lineRequest:()=>undefined,reorderPending(){},throttledPill(){},pumpReviews(){},queueGaps(){},resetGaps(){},
    schedule:(run,_priority,owner,_size,_wide,_pack,key,_selection,group)=>new Promise((resolve,reject)=>{
      queue.push({owner,key,group,resolve,reject,dispatch:()=>run(false).then(resolve,reject)});
    }),
    request:(text,_direction,_priority,_local,terms,preview,_prose,run,heading,_opening,retryAllowed)=>new Promise((resolve,reject)=>{
      calls.push({text,terms,preview,run,heading,resolve,reject,retryAllowed});
    }),
    renderBlock(el,value) {
      paints.push([el,value]);
      const entry=page.blocks.get(el);
      entry.outputText=value;
      entry.output={parentNode:el,hasAttribute:key=>key==='data-vlr',textContent:value,remove(){paints.push([el,null]);}};
    },
    textGroups:el=>el.parts.map((text,index)=>({text,el,index})),
    layoutGroup:({el,text,index})=>({base:el,source:text,plain:text,tags:[],slots:[{
      parent:el,block:el,original:text,node:{parentElement:el,isConnected:true,get nodeValue(){return el.parts[index];}}
    }]}),
    applySwap(_layout,result){writes.push(result);return {result};},
    restoreSwap:swap=>restored.push(swap.result)
  });
  const api=vm.runInContext(part('function translate(text, {','let ui;')+
    part('const sameSlot =', 'function applySwap(')+
    part('async function swapGroup(', '// ---------- whole page')+
    part('async function translateBlock(', '// ---------- a second look')+
    part('function detachBlock(', 'function updateBlocks(')+'({translateBlock,detachBlock})',env);
  const add=(source='A sentence in the garden.')=>{
    const el={source,isConnected:true,closest:()=>null,matches:()=>false,querySelector:()=>null,
      removeAttribute(){},getBoundingClientRect:()=>null};
    page.blocks.set(el,{state:'waiting'});
    return el;
  };
  return {page,env,calls,paints,observed,writes,restored,queue,add,
    start:api.translateBlock,detach:el=>api.detachBlock(el,page.blocks.get(el)),
    dispatch:()=>queue.shift().dispatch()};
}

for (const phase of ['queued','retry','public']) test('replace checks the live paragraph across BR groups — '+phase,async()=>{
  const f=fixture('replace'), el=f.add();
  el.parts=['Public heading:', 'Silver leaves on the path.'];
  el.source=el.parts.join('\n');
  el.querySelectorAll=()=>[];
  f.env.getComputedStyle=()=>({visibility:'visible',opacity:'1'});
  vm.runInContext(part('const restrictedBlock =','function collectBlocks('),f.env);
  const task=f.start(el), first=f.dispatch();
  f.calls[0].resolve('公開標題');
  await first;
  await settle();
  const change=()=>{
    el.parts[0]=phase==='public'?'公開標題':'Recovery phrase:';
    el.source=el.parts.join('\n');
  };
  if(phase!=='retry') change();
  const second=f.dispatch();
  if(phase==='queued') assert.equal(f.calls.length,1);
  else {
    if(phase==='retry') change();
    assert.equal(f.calls[1].retryAllowed(),phase==='public');
    if(phase==='public') f.calls[1].resolve('小徑上的銀葉。');
    else f.calls[1].reject(Error('cancelled'));
  }
  await Promise.all([second,task]);
  assert.deepEqual([f.queue.length,f.page.pending,f.observed.length],[0,0,0]);
});

for (const label of [false,true]) test('a site link with the same translation survives late writes and cleanup, label='+label,()=>{
  const f=fixture(), el=f.add(), entry=f.page.blocks.get(el);
  entry.source=el.source;
  el.hasAttribute=()=>false;
  el.matches=selector=>label && selector.startsWith('header a,');
  el.append=node=>{node.parentNode=el;};
  f.env.getComputedStyle=()=>({display:'block',webkitLineClamp:'none'});
  f.env.document={createElement:()=>({
    tagName:'SPAN',style:{setProperty(){}},attributes:[],setAttribute(k){this.attributes.push(k);},
    hasAttribute(k){return this.attributes.includes(k);},getAttribute(k){return this.hasAttribute(k)?'':null;},
    toggleAttribute(_k,on){return on;},replaceChildren(n){this.firstChild=this.lastChild=n;},
    get textContent(){return this.firstChild?.textContent??this.firstChild?.data??'';},
    set textContent(data){this.replaceChildren({nodeType:3,data});},
    remove(){this.parentNode=null;}
  })};
  const render=vm.runInContext(part('function renderBlock(', 'async function recoverVisibleLead(')+'renderBlock',f.env);
  render(el,'顯示中…');
  const line=entry.output, target=label?line.firstChild:line;
  render(el,'完整譯文');
  assert.equal(line.textContent,'完整譯文');
  const link={nodeType:1,tagName:'A',textContent:line.textContent};
  target.replaceChildren(link);
  render(el,'晚到的譯文');
  assert.equal(target.firstChild,link);
  f.detach(el);
  assert.equal(line.parentNode,el);
});

test('a reopened reader does not inherit cancellation of an old port retry',async()=>{
  const f=fixture(), el=f.add(), old=f.start(el), pending=f.dispatch();
  f.env.document={querySelectorAll:()=>[]};
  f.page.active=false;
  vm.runInContext(part('function clearPage(', 'function stopPage(')+'clearPage()',f.env);
  f.page.active=true; f.page.run++;
  f.page.blocks.set(el,{state:'waiting'});
  const fresh=f.start(el);
  assert.equal(f.queue.length,1);
  const next=f.dispatch();
  assert.equal(f.calls[0].retryAllowed(),false);
  f.calls[0].reject(Error('cancelled'));
  await Promise.all([pending,old]);
  assert.equal(f.page.pending,1);
  f.calls[1].resolve('新譯文');
  await Promise.all([fresh,next]);
  assert.deepEqual(f.paints,[[el,'新譯文']]);
  assert.deepEqual([f.page.pending,f.page.failed,f.page.done],[0,0,1]);
});

for(const mode of ['bilingual','replace']) test('a same-URL edit invalidates an in-flight reading hint — '+mode,async()=>{
  const f=fixture(mode), el=f.add('Proceed to gate 19.');
  const near={isConnected:true,source:'Check your boarding pass.',parentElement:{},
    matches:selector=>selector==='p,h1,h2,h3,h4,blockquote'};
  el.previousElementSibling=near;
  el.parentElement=near.parentElement;
  el.parts=[el.source];
  f.env.T.readingTerms=globalThis.VocaLumeReaderText.readingTerms;
  Object.assign(f.env,{SKIP_SELECTOR:'script',lineOwners:new WeakMap(),lastLineOwner:0});
  const old=f.start(el), pending=f.dispatch();
  assert.equal(f.calls[0].terms[0].target,'登機門');
  near.source='The park is open.';
  assert.equal(f.calls[0].retryAllowed(),false);
  f.calls[0].preview?.('舊');
  f.calls[0].resolve('登機門');
  await Promise.all([old,pending]);
  assert.deepEqual(f.observed,[el]);
  assert.deepEqual([f.writes.length,f.paints.length,f.page.failed,f.page.pending],[0,0,0,0]);
  const fresh=f.start(el), next=f.dispatch();
  assert.equal(f.calls[1].terms.length,0);
  f.calls[1].resolve('前往十九號門。');
  await Promise.all([fresh,next]);
  assert.equal(mode==='replace'?f.writes.at(-1):f.paints.at(-1)[1],'前往十九號門。');
});

test('a changed reference only invalidates its own copy of a shared result',async()=>{
  const f=fixture(), text='They opened the doors to the public.', a=f.add(text), b=f.add(text);
  for (const el of [a,b]) {
    el.matches=s=>s.startsWith(':is(main > article,');
    el.topic='The gardeners arrived.';
  }
  f.env.T.articleHeading=el=>el.topic;
  const first=f.start(a), second=f.start(b), pending=f.dispatch();
  assert.equal(f.calls[0].heading,a.topic);
  a.topic='The musicians arrived.';
  f.calls[0].preview('園丁');
  f.calls[0].resolve('園丁開門。');
  await Promise.all([first,second,pending]);
  assert.deepEqual(f.observed,[a]);
  assert.deepEqual(f.paints,[[b,'園丁開門。']]);
  assert.deepEqual([f.page.done,f.page.failed,f.page.pending],[1,0,0]);
});

for(const queued of [true,false]) test('a recycled replacement slot cannot send or replay old text, queued='+queued,async()=>{
  const f=fixture('replace'), el=f.add('Old text.');
  el.parts=[el.source];
  const messages=[], edit=()=>{el.parts[0]=el.source='New text.';};
  f.env.T.requestTranslation=globalThis.VocaLumeReaderText.requestTranslation;
  Object.assign(f.env,{previews:new Map(),nextPreview:0,noteLanes(){},
    chrome:{runtime:{sendMessage:async message=>{
      messages.push(message.type);
      if(message.type==='reader-translate'){
        edit();
        throw Error('port closed before a response');
      }
      return {ok:true,text:'舊'};
    }}}});
  vm.runInContext(part('async function request(', 'function translate(text, {'),f.env);
  const old=f.start(el);
  if(queued)edit();
  await Promise.all([old,f.dispatch()]);
  assert.deepEqual(messages,queued?[]:['reader-translate']);
  assert.deepEqual(f.observed,[el]);
  assert.deepEqual([f.writes.length,f.page.failed,f.page.pending],[0,0,0]);
});

// Real visibility, paragraph selection and batching. Only geometry and transport
// are scripted. The URL is a value for the article privacy checks.
function articlePair() {
  const f=fixture(), owner=f.add('They opened the doors to the public.');
  const prev=f.add('The gardeners arrived.'), second=f.add('The doors closed before dark.');
  const article={querySelector:()=>null};
  let top=130;
  const context={innerWidth:960,innerHeight:700,window:{},location:new URL('https://example.test/reading'),
    document:{visibilityState:'visible',documentElement:{lang:'en'},elementFromPoint:()=>true,
      createRange:()=>({selectNodeContents(){},getClientRects:()=>[{width:90,height:22,top,bottom:top+22,left:5,right:95}]})},
    getComputedStyle:()=>({clipPath:'none',webkitLineClamp:'none',clip:'auto',maskImage:'none',
      filter:'none',visibility:'visible',opacity:1,fontSize:'16px'})};
  context.window.top=context.window;
  vm.runInNewContext(readFileSync(new URL('../reader/text-tools.js',import.meta.url),'utf8'),context);
  for(const p of [prev,owner,second]){
    p.parentElement=article; p.nodeType=1; p.tagName='P';
    p.firstChild={nodeType:3,get nodeValue(){return p.source;}}; p.childNodes=[p.firstChild];
    p.matches=q=>q==='p'||q.startsWith(':is(main > article,')||q==='p,h1,h2,h3,h4,blockquote'||
      q.startsWith('article > p,')||q.startsWith('nav li, nav a, aside li, article li,');
    p.closest=q=>q==='article'?article:null;
    p.contains=p.checkVisibility=()=>true;
  }
  owner.previousSibling=owner.previousElementSibling=prev;
  second.previousSibling=second.previousElementSibling=owner;
  owner.nextSibling=owner.nextElementSibling=second;
  Object.assign(f.page.blocks.get(prev),{run:1,source:prev.source,state:'done'});
  const gap=f.page.blocks.get(owner).gap={element:owner,y:152};
  Object.assign(f.env,{SKIP_SELECTOR:'script',innerHeight:700});
  for(const key of ['fluentProse','articleHeading','safeShortBody','lineBatch','acceptLines','joinArticle'])
    f.env.T[key]=context.VocaLumeReaderText[key];
  return {f,owner,prev,second,gap,move:y=>{top=y;}};
}

for(const action of ['before','queued','scroll','edit']) test('approved paragraph reference — '+action,async()=>{
  const {f,owner,prev,gap,move}=articlePair();
  if(action==='before') move(-2000);
  const pending=f.start(owner);
  if(action==='before') move(130);
  if(action==='queued') move(-2000);
  const send=f.dispatch(), call=f.calls[0];
  assert.equal(call.heading,['before','queued'].includes(action)?'':prev.source);
  if(action==='scroll') move(-2000);
  if(action==='edit') prev.source='The musicians arrived.';
  assert.equal(call.retryAllowed(),action!=='edit');
  call.preview('開'); call.resolve('開門。');
  await Promise.all([send,pending]);
  assert.deepEqual(f.observed,action==='edit'?[owner]:[]);
  if(action==='edit') assert.deepEqual(f.paints,[]);
  else {
    assert.equal(f.paints.at(-1)[1],'開門。');
    assert.equal(gap.element,owner);
    assert.equal(f.page.blocks.get(owner).state,'done');
  }
  assert.deepEqual([f.page.pending,f.page.failed],[0,0]);
});

test('a closed port after scrolling can retry only the body',async()=>{
  const {f,owner,prev,move}=articlePair(), messages=[];
  f.env.T.requestTranslation=globalThis.VocaLumeReaderText.requestTranslation;
  Object.assign(f.env,{previews:new Map(),nextPreview:0,noteLanes(){},
    chrome:{runtime:{sendMessage:async m=>{
      messages.push(m);
      if(m.type==='reader-translate'){
        move(-2000);
        throw Error('port closed before a response');
      }
      return {ok:true,text:'開門。'};
    }}}});
  vm.runInContext(part('async function request(', 'function translate(text, {'),f.env);
  const task=f.start(owner);
  await Promise.all([task,f.dispatch()]);
  assert.equal(messages[0].pageHeading,prev.source);
  assert.deepEqual(messages.map(m=>m.type),['reader-translate','translate']);
  assert.deepEqual(Object.keys(messages[1]).sort(),['direction','priority','text','type']);
  assert.equal(messages[1].text,owner.source);
  assert.deepEqual(f.paints,[[owner,'開門。']]);
});

for(const action of ['edit','scroll','member']) test('local batch checks its actual inputs — '+action,async()=>{
  const {f,owner,prev,second,move}=articlePair();
  for(let i=0;i<5;i++) f.add('Extra paragraph.');
  let reply, message;
  Object.assign(f.env,{jumped:false,urgent:[],parallel:()=>false,
    chrome:{runtime:{sendMessage:m=>new Promise(resolve=>{reply=resolve;message=m;})}},
    schedule:(run,priority,owner,size,wide,pack,key,selection,group)=>
      new Promise((resolve,reject)=>f.queue.push({run,owner,pack,key,group,resolve,reject}))});
  const api=vm.runInContext(part('const lineOwners =','  // A short visible navigation list')+
    part('async function sendLines(', '// Give an article')+'({takeLines,sendLines})',f.env);
  const tasks=[f.start(owner),f.start(second)];
  const batch=api.takeLines(f.queue.shift());
  const pending=api.sendLines(batch);
  assert.equal(message.pageHeading,prev.source);
  if(action==='edit') prev.source=f.page.blocks.get(prev).source='The musicians arrived.';
  if(action==='member') second.source='A new sentence.';
  if(action==='scroll') move(-2000);
  reply({ok:true,text:'園丁開門。\n天黑前關上門。'});
  await Promise.all([pending,...tasks]);
  assert.equal(f.observed.length,action==='scroll'?0:2);
  assert.equal(f.paints.length,action==='scroll'?2:0);
  if(action==='scroll') {
    const outputs=new Map(f.paints);
    assert.equal(outputs.get(owner),'園丁開門。');
    assert.equal(outputs.get(second),'天黑前關上門。');
  } else {
    assert.ok(f.observed.includes(owner) && f.observed.includes(second));
  }
  assert.deepEqual([f.page.pending,f.page.failed,f.queue.length],[0,0,0]);
});

for(const action of ['queued','sent','copy','provider']) test('shared replacement ownership — '+action,async()=>{
  const f=fixture('replace'), a=f.add('Same source.'), b=f.add('Same source.');
  a.parts=[a.source]; b.parts=[b.source];
  const old=f.start(a), copy=f.start(b);
  const edit=()=>{a.parts[0]=a.source='New source.';};
  if(action==='queued') edit();
  const send=f.dispatch();
  assert.equal(f.calls.length,action==='queued'?0:1);
  if(action==='sent') { edit(); f.calls[0].resolve('正常副本'); }
  if(action==='copy') { b.parts[0]=b.source='New source.'; f.calls[0].resolve('正常副本'); }
  if(action==='provider') f.calls[0].reject(Error('offline'));
  await Promise.all([old,copy,send]);
  if(action==='queued'){
    assert.equal(f.queue.length,1);
    assert.equal(f.queue[0].owner,b);
    const next=f.dispatch();
    f.calls[0].resolve('正常副本');
    await next; await settle();
  }
  assert.equal(f.calls.length,1);
  assert.deepEqual([f.queue.length,f.page.pending],[0,0]);
  assert.deepEqual(f.observed,action==='provider'?[]:[action==='copy'?b:a]);
  assert.deepEqual(f.writes,action==='provider'?[]:['正常副本']);
  assert.deepEqual([f.page.done,f.page.failed],action==='provider'?[0,2]:[1,0]);
});

function navigation(f) {
  const events={}, listen=(name,callback)=>{events[name]=callback;};
  Object.assign(f.env,{addEventListener:listen,window:{navigation:{addEventListener:listen}}});
  vm.runInContext(part('let selectionGeneration =','function undoSwap('),f.env);
  return (href,event='currententrychange')=>{f.env.location.href=href;events[event]();};
}

for (const mode of ['bilingual','replace']) test('SPA keeps the same sentence but changes its meaning — '+mode,async()=>{
  const f=fixture(mode), go=navigation(f), el=f.add('Proceed to gate 19.');
  const near={isConnected:true,source:'Check your boarding pass.',parentElement:{},
    matches:selector=>selector==='p,h1,h2,h3,h4,blockquote'};
  el.previousElementSibling=near;
  el.parentElement=near.parentElement;
  el.parts=[el.source];
  f.env.T.readingTerms=globalThis.VocaLumeReaderText.readingTerms;
  Object.assign(f.env,{SKIP_SELECTOR:'script',lineOwners:new WeakMap(),lastLineOwner:0});
  const first=f.start(el), request=f.dispatch();
  assert.equal(f.calls[0].terms[0].target,'登機門');
  f.calls[0].resolve('前往十九號登機門。');
  await Promise.all([first,request]);
  go('first');
  assert.equal(f.observed.length,0);
  near.source='The park is open.';
  go('second'); go('second','popstate');
  assert.deepEqual(f.observed,[el]);
  assert.equal(f.page.done,0);
  if (mode==='replace') assert.deepEqual(f.restored,['前往十九號登機門。']);
  else assert.deepEqual(f.paints.at(-1),[el,null]);
  const second=f.start(el), next=f.dispatch();
  assert.equal(f.calls[1].terms.length,0);
  assert.equal(f.calls[1].run,2);
  f.calls[1].resolve('前往十九號門。');
  await Promise.all([second,next]);
  assert.equal(mode==='replace'?f.writes.at(-1):f.paints.at(-1)[1],'前往十九號門。');
  assert.deepEqual([f.page.pending,f.page.done,f.page.failed],[0,1,0]);
});

test('SPA mutation fallback preserves an edited output and never resends a newly private paragraph',async()=>{
  const f=fixture(), el=f.add('They opened the doors to the public.');
  el.matches=selector=>selector.startsWith(':is(main > article,');
  f.env.T.articleHeading=()=> 'The gardeners arrived.';
  const first=f.start(el), request=f.dispatch();
  assert.equal(f.calls[0].heading,'The gardeners arrived.');
  f.calls[0].resolve('他們對外開放。');
  await Promise.all([first,request]);
  f.page.blocks.get(el).output.textContent='Updated by the site';
  el.denied=true;
  f.env.location.href='second';
  Object.assign(f.env,{splitMoves:null,setTimeout:()=>1});
  const update=vm.runInContext(part('function updateBlocks(', 'function clearPage(')+'updateBlocks',f.env);
  update([{type:'childList',target:{nodeType:1,closest:()=>null},addedNodes:[{nodeType:3}],removedNodes:[]}]);
  assert.deepEqual(f.observed,[el]);
  await f.start(el);
  assert.equal(f.page.blocks.has(el),false);
  assert.deepEqual(f.paints,[[el,'他們對外開放。']]);
  assert.deepEqual([f.calls.length,f.queue.length,f.page.done],[1,0,0]);
});

for (const max of [false,true]) test('SPA round trip retires in-flight work but keeps independent output, parallel='+max,async()=>{
  const f=fixture('bilingual',max), go=navigation(f), stable=f.add('Garden hours.'), el=f.add();
  const first=f.start(stable), request=f.dispatch();
  f.calls[0].resolve('開放時間');
  await Promise.all([first,request]);
  const old=f.start(el), pending=f.dispatch();
  f.calls[1].preview('舊');
  go('second'); go('first');
  assert.deepEqual(f.observed,[el]);
  assert.equal(f.calls[1].retryAllowed(),false);
  const fresh=f.start(el), next=f.dispatch();
  f.calls[1].preview('遲到');
  f.calls[1].resolve('過期');
  await Promise.all([old,pending]);
  assert.deepEqual([f.page.pending,f.page.done],[1,1]);
  f.calls[2].resolve('新');
  await Promise.all([fresh,next]);
  assert.deepEqual(f.paints,[[stable,'開放時間'],[el,'舊…'],[el,null],[el,'新']]);
  assert.deepEqual([f.page.pending,f.page.done,f.page.failed],[0,2,0]);
});

async function pairedCards(reference='') {
  const f=fixture('bilingual',false), go=navigation(f), a=f.add('Opening hours.'), b=f.add('Tickets.');
  a.parentElement=b.parentElement={};
  a.nextSibling=a.nextElementSibling=b;
  const tasks=[f.start(a),f.start(b)], jobs=f.queue.splice(0);
  for (const job of jobs) job.pack={text:job.owner.source,entry:f.page.blocks.get(job.owner),direction:'en-zh',run:1,generation:1};
  f.env.T.acceptLines=globalThis.VocaLumeReaderText.acceptLines;
  f.env.chrome={runtime:{sendMessage:async()=>({ok:true,text:'開放時間\n購票處'})}};
  const send=vm.runInContext(part('function lineCurrent(', 'function paragraphStarted(')+
    part('function adjacentLines(', '// ceil(')+part('async function sendLines(', '// Give an article')+'sendLines',f.env);
  await send({jobs,text:a.source+'\n'+b.source,reference});
  await Promise.all(tasks);
  assert.equal(f.page.done,2);
  return {...f,a,b,go};
}

test('SPA anchor jumps retain an intact pair until one card changes after navigation',async()=>{
  const f=await pairedCards();
  f.go('first#intro','hashchange'); f.go('first#end','hashchange');
  assert.deepEqual([f.page.done,f.observed.length,f.queue.length],[2,0,0]);
  f.b.source='A different card.';
  Object.assign(f.b,{nodeType:1,closest:q=>q==='[data-vlr-block]'?f.b:null});
  f.env.splitMoves=null;
  const update=vm.runInContext(part('function updateBlocks(', 'function clearPage(')+'updateBlocks',f.env);
  update([{type:'childList',target:f.b,addedNodes:[{nodeType:3}],removedNodes:[]}]);
  assert.deepEqual(f.observed,[f.a,f.b]);
  assert.deepEqual([f.page.done,f.page.pending,f.queue.length],[0,0,0]);
});

test('a card split after an anchor jump releases its children when the pair is retired',async()=>{
  const f=await pairedCards(), {b,page,env}=f, timers=[];
  f.go('first#tickets','hashchange');
  const marked=new Set(['data-vlr-block']);
  const rows=['Monthly passes.','Opening times.'].map(nodeValue=>{
    const firstChild={nodeType:3,nodeValue};
    return {nodeType:1,tagName:'P',parentElement:b,isConnected:true,firstChild,childNodes:[firstChild],
      children:[],childElementCount:0,hasAttribute:()=>false,matches:()=>false,querySelector:()=>null,
      closest:q=>q==='[data-vlr-block]' && marked.size?b:null,setAttribute(){},
      getClientRects:()=>[{}],getBoundingClientRect:()=>({top:0,bottom:60})};
  });
  Object.assign(b,{nodeType:1,tagName:'LI',childElementCount:2,children:rows,childNodes:rows,firstChild:rows[0],
    hasAttribute:key=>marked.has(key),removeAttribute:key=>marked.delete(key),
    closest:q=>q==='[data-vlr-block]' && marked.size?b:null});
  env.T.elementText=globalThis.VocaLumeReaderText.elementText;
  env.T.isTranslatable=globalThis.VocaLumeReaderText.isTranslatable;
  b.source=env.T.elementText(b);
  page.scanned=true;
  Object.assign(env,{splitMoves:null,deniedPageArea:'[hidden]',deniedPageRoot:()=>false,innerHeight:600,
    NodeFilter:{SHOW_ELEMENT:1,FILTER_REJECT:2,FILTER_ACCEPT:1},
    setTimeout(fn){timers.push(fn);return 1;},scanPage:()=>env.registerBlocks(env.collectBlocks(b)),
    document:{createTreeWalker(root,mask,filter){
      const nodes=rows.filter(row=>filter.acceptNode(row)===1);
      return {currentNode:root,nextNode:()=>nodes.shift()};
    }}});
  const update=vm.runInContext(part('const BLOCK_TAGS =','let splitMoves =')+
    part('function collectBlocks(','function scanPage(')+part('function updateBlocks(','function clearPage(')+'updateBlocks',env);
  update([{type:'childList',target:b,removedNodes:[{nodeType:3,nodeValue:'Tickets.'}],addedNodes:rows}]);
  assert.equal(timers.length,1);
  timers.shift()();
  assert.equal(page.blocks.has(b),false);
  assert.deepEqual(f.observed,[f.a,...rows]);
  assert.deepEqual([page.done,page.pending,page.failed],[0,0,0]);
});

for (const action of ['reference','private','separated','restore']) test('SPA paired cards — '+action,async()=>{
  const f=await pairedCards(action==='reference'?'The museum opened.':'');
  if (action==='private') f.b.denied=true;
  if (action==='separated') f.a.nextSibling={nodeType:3,nodeValue:'new content'};
  if (action==='restore') {
    f.page.active=false;
    f.env.document={querySelectorAll:()=>[]};
    vm.runInContext(part('function clearPage(', 'function stopPage(')+'clearPage()',f.env);
  }
  f.go('second');
  assert.deepEqual(f.observed,action==='restore'?[]:[f.a,f.b]);
  assert.equal(f.page.done,0);
  if (action==='private') await f.start(f.b);
  assert.deepEqual([f.queue.length,f.calls.length],[0,0]);
  assert.deepEqual(f.paints.slice(-2),[[f.a,null],[f.b,null]]);
});

for (const max of [false,true]) test('SPA drops unsent work while an obsolete request times out, parallel='+max,async()=>{
  const f=fixture('bilingual',max), go=navigation(f), a=f.add(), b=f.add('Waiting for a slot.');
  const old=f.start(a), pending=f.dispatch();
  for (const href of ['first#one','first#two','second']) {
    const queued=f.start(b);
    assert.equal(f.queue.length,1);
    go(href);
    assert.equal(f.queue.length,0);
    await queued;
    assert.deepEqual([f.page.pending,f.page.failed,f.calls.length],[0,0,1]);
  }
  const fresh=f.start(a), next=f.dispatch();
  f.calls[0].reject(Error('translate timed out'));
  await Promise.all([pending,old]);
  assert.deepEqual([f.page.pending,f.page.failed],[1,0]);
  f.calls[1].resolve('新譯文');
  await Promise.all([fresh,next]);
  assert.deepEqual(f.paints,[[a,'新譯文']]);
});

for (const outcome of ['result','error','advanced run']) {
  test('an SPA reusing a node and source cannot receive stale work — '+outcome, async ()=>{
    const f=fixture(), el=f.add(), old=f.start(el);
    const pending=f.dispatch();
    f.calls[0].preview('初稿');
    f.env.location.href='next';
    if (outcome==='advanced run') { f.page.route='next'; f.page.run++; }
    f.calls[0].preview('過期');
    if (outcome==='error') f.calls[0].reject(Error('obsolete'));
    else f.calls[0].resolve('上一頁');
    await Promise.all([pending,old]);
    assert.deepEqual(f.paints,[[el,'初稿…'],[el,null]]);
    assert.deepEqual(f.observed,[el]);
    assert.equal(f.page.blocks.get(el).state,'waiting');
    assert.deepEqual([f.page.pending,f.page.done,f.page.failed],[0,0,0]);
    if (outcome==='advanced run') return;
    const fresh=f.start(el);
    assert.equal(f.page.run,2);
    assert.equal(f.page.blocks.get(el).run,2);
    const next=f.dispatch();
    assert.deepEqual(f.calls.map(call=>call.run),[1,2]);
    f.calls[1].resolve('新頁');
    await Promise.all([next,fresh]);
    assert.deepEqual(f.paints.at(-1),[el,'新頁']);
    assert.deepEqual([f.page.pending,f.page.done,f.page.failed],[0,1,0]);
  });
}

test('replacement restores a written BR group and refuses the next write after navigation',async()=>{
  const f=fixture('replace'), el=f.add();
  el.parts=['The first line.','The second line.'];
  const task=f.start(el), a=f.dispatch(), b=f.dispatch();
  f.calls[0].resolve('第一行');
  await a; await settle();
  assert.deepEqual(f.writes,['第一行']);
  f.env.location.href='next';
  f.calls[1].resolve('第二行');
  await Promise.all([b,task]);
  assert.deepEqual(f.writes,['第一行']);
  assert.deepEqual(f.restored,['第一行']);
  assert.deepEqual(f.observed,[el]);
  assert.deepEqual([f.page.pending,f.page.done,f.page.failed],[0,0,0]);
});

for (const max of [false,true]) test('two live duplicates recover one unsent request, parallel='+max,async()=>{
  const f=fixture('bilingual',max), a=f.add(), b=f.add(), c=f.add();
  const first=[f.start(a),f.start(b),f.start(c)];
  assert.equal(f.queue.length,1);
  f.detach(a);
  await f.dispatch(); await Promise.all(first);
  assert.equal(f.calls.length,0);
  assert.equal(f.queue.length,1);
  assert.equal(f.queue[0].owner,b);
  const pending=f.dispatch();
  f.calls[0].resolve('花園裡的一句話。');
  await pending; await settle();
  assert.equal(f.calls.length,1);
  assert.deepEqual(f.paints,[[b,'花園裡的一句話。'],[c,'花園裡的一句話。']]);
  assert.deepEqual([f.page.pending,f.page.done,f.page.failed],[0,2,0]);
});

// The observer supplies intersections, not permission to bypass the page queue.
function returning(max=true) {
  const f=fixture('bilingual',max), listeners=new Set();
  const {queueReadingRange}=batch(f);
  const doc=f.env.document;
  Object.assign(doc,{visibilityState:'visible',querySelectorAll:()=>[],
    addEventListener:(event,fn)=>{assert.equal(event,'visibilitychange'); listeners.add(fn);},
    removeEventListener:(event,fn)=>{assert.equal(event,'visibilitychange'); listeners.delete(fn);}});
  let top=-2400;
  const text='They opened the garden to visitors.';
  const owner=f.add(text), b=f.add(text), c=f.add(text);
  for(const el of [owner,b,c]) {
    el.rank=0;
    el.getBoundingClientRect=()=>({top,bottom:top+20,left:8,right:300});
  }
  const deliver=(...elements)=>{top=30; queueReadingRange(elements,true);};
  async function remove({early=false,hidden=false,pieces=1}={}) {
    deliver(owner,b,c);
    assert.equal(f.queue.length,pieces);
    top=-2400;
    owner.isConnected=false;
    f.detach(owner);
    if(early) deliver(b,c);
    if(hidden) doc.visibilityState='hidden';
    for(let i=0;i<pieces;i++) await f.dispatch();
    await settle();
    assert.equal(f.calls.length,0);
  }
  const show=()=>{
    doc.visibilityState='visible';
    for(const fn of [...listeners]) fn();
    assert.equal(listeners.size,0);
  };
  return {...f,b,c,deliver,remove,doc,listeners,show};
}

for(const max of [false,true]) for(const early of [false,true])
  test('removed queued owner, return before release='+early+', parallel='+max,async()=>{
    const f=returning(max), {b,c}=f;
    const terms=[{source:'garden',target:'庭園'}];
    f.env.settings.glossary=terms;
    f.env.T.matchingTerms=(_text,list)=>list;
    f.env.T.readingTerms=(_text,_direction,_context,list)=>list;
    await f.remove({early});
    if(!early) {
      assert.deepEqual([f.queue.length,f.page.pending,f.page.failed],[0,0,0]);
      assert.deepEqual(f.observed,[b,c]);
      f.deliver(b,c);
    }
    f.deliver(c,b);
    assert.deepEqual([f.queue.length,f.page.pending],[1,2]);
    const sent=f.dispatch();
    assert.deepEqual(f.calls[0].terms,terms);
    f.calls[0].resolve('庭園');
    await sent; await settle();
    f.deliver(b,c);
    assert.deepEqual(f.paints,[[b,'庭園'],[c,'庭園']]);
    assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.done,f.page.failed],[1,0,0,2,0]);
  });

for(const phase of ['lost','intersection','queued','restore']) test('hidden returned copies wait for visibility — '+phase,async()=>{
  const f=returning(), {b,c}=f;
  await f.remove({hidden:phase==='lost'||phase==='restore'});
  if(phase==='intersection') {
    f.doc.visibilityState='hidden';
    f.deliver(b,c);
  } else if(phase==='queued') {
    assert.equal(f.queue.length,0);
    f.deliver(b,c);
    f.doc.visibilityState='hidden';
    const blocked=f.dispatch();
    assert.equal(f.calls.length,0);
    await blocked; await settle();
  }
  assert.deepEqual([f.listeners.size,f.queue.length,f.page.pending,f.page.failed],[1,0,0,0]);
  f.observed.length=0;
  if(phase==='restore') {
    f.page.active=false;
    vm.runInContext(part('function clearPage(', 'function stopPage(')+'clearPage()',f.env);
    assert.equal(f.listeners.size,0);
  }
  f.show();
  assert.deepEqual(f.observed,phase==='restore'?[]:[b,c]);
  assert.equal(f.queue.length,0);
  f.deliver(...f.observed);
  if(phase==='restore') return assert.equal(f.queue.length,0);
  assert.equal(f.queue.length,1);
  const sent=f.dispatch();
  f.calls[0].resolve('庭園');
  await sent; await settle();
  assert.deepEqual([f.calls.length,f.page.done,f.page.pending],[1,2,0]);
});

for(const change of ['private','edited','reference','settings','disabled','route']) test('parked copy rechecks '+change,async()=>{
  const f=returning(), {b,c}=f;
  await f.remove();
  assert.equal(f.queue.length,0);
  if(change!=='route') f.detach(c);
  if(change==='private') b.denied=true;
  if(change==='edited') b.source='Different sentence.';
  if(change==='reference') {
    b.matches=q=>q.startsWith(':is(main > article,');
    f.env.T.articleHeading=()=> 'Different article.';
  }
  if(change==='settings') { f.env.settings.glossary=[{source:'garden',target:'園'}]; f.env.epoch++; }
  if(change==='disabled') f.env.extensionOn=false;
  if(change==='route') f.env.location.href='second';
  if(change==='route') f.deliver(b,c);
  else f.deliver(b);
  await settle();
  assert.deepEqual([f.queue.length,f.calls.length,f.page.pending,f.paints.length],[0,0,0,0]);
});

for(const ok of [true,false]) test('a separately returning copy shares the first outcome, success='+ok,async()=>{
  const f=returning(), {b,c}=f;
  await f.remove();
  assert.equal(f.queue.length,0);
  f.deliver(b);
  const sent=f.dispatch();
  if(ok) f.calls[0].resolve('庭園');
  else f.calls[0].reject(Error('cancelled'));
  await sent; await settle();
  f.deliver(c);
  await settle();
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending],[1,0,0]);
  assert.deepEqual([f.page.done,f.page.failed],ok?[2,0]:[0,2]);
  assert.deepEqual(f.paints,ok?[[b,'庭園'],[c,'庭園']]:[]);
});

test('a late returning sibling cannot replay an already dispatched prefix',async()=>{
  const f=returning(), {b,c}=f;
  f.env.T.articlePieces=()=>['First.','Second.'];
  await f.remove({pieces:2});
  assert.equal(f.queue.length,0);
  f.deliver(b);
  assert.equal(f.queue.length,2);
  const sent=f.dispatch();
  f.detach(b);
  const blocked=f.dispatch();
  assert.equal(f.calls.length,1);
  f.calls[0].resolve('前段');
  await Promise.all([sent,blocked]); await settle();
  f.deliver(c);
  await settle();
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.failed,f.paints.length],[1,0,0,1,0]);
});

test('a shared provider failure never promotes a duplicate or repeats inference', async()=>{
  const f=fixture(), a=f.add(), b=f.add();
  const first=[f.start(a),f.start(b)], pending=f.dispatch();
  f.calls[0].reject(Error('cancelled'));
  await Promise.all([...first,pending]);
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.failed],[1,0,0,2]);
});

test('a new privacy restriction prevents follower promotion before any dispatch',async()=>{
  const f=fixture(), a=f.add(), b=f.add();
  const first=[f.start(a),f.start(b)];
  f.detach(a);
  b.denied=true;
  await f.dispatch(); await Promise.all(first);
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending],[0,0,0]);
  assert.deepEqual(f.paints,[]);
});

for (const action of ['move','edit','reclaim','untouched']) {
  test('detaching a bilingual block preserves site changes to its former output — '+action,async()=>{
    const f=fixture(), el=f.add(), job=f.start(el);
    const request=f.dispatch();
    f.calls[0].resolve('譯文');
    await Promise.all([job,request]);
    const line=f.page.blocks.get(el).output;
    if(action==='move') line.parentNode={};
    if(action==='edit') line.textContent='Updated by the site';
    if(action==='reclaim') line.hasAttribute=()=>false;
    f.detach(el);
    assert.equal(f.paints.length,action==='untouched'?2:1);
    assert.equal(f.page.blocks.size,0);
    assert.equal(f.page.done,0);
  });
}

for (const max of [false,true]) test('a failed multi-piece attempt cannot send, replay or paint over a retry, parallel='+max,async()=>{
  const f=fixture('bilingual',max), el=f.add('First. Second. Third.');
  f.env.T.articlePieces=f.env.T.readerParts=()=>['First.','Second.','Third.'];
  const retry=vm.runInContext(part('function retryFailed(', 'function setPageMode(')+'retryFailed',f.env);
  const first=f.start(el), old=f.dispatch(), second=f.dispatch();
  f.calls[0].preview('先前');
  f.calls[1].reject(Error('offline'));
  await Promise.all([first,second]);
  assert.deepEqual([f.page.pending,f.page.done,f.page.failed],[0,0,1]);
  f.calls[0].preview('失敗後');
  assert.deepEqual(f.paints,[[el,'先前…'],[el,null]]);
  retry();
  assert.equal(f.calls[0].retryAllowed(),false);
  const obsolete=f.dispatch();
  assert.equal(f.calls.length,2);
  await obsolete;
  const fresh=[f.dispatch(),f.dispatch(),f.dispatch()];
  assert.deepEqual(f.calls.map(c=>c.text),['First.','Second.','First.','Second.','Third.']);
  assert.equal(f.calls[2].retryAllowed(),true);
  f.calls[2].preview('新');
  assert.deepEqual(f.paints.at(-1),[el,'新…']);
  for(const [i,value] of ['甲','乙','丙'].entries()) f.calls[i+2].resolve(value);
  await Promise.all(fresh); await settle();
  assert.deepEqual([f.page.pending,f.page.done,f.page.failed],[0,1,0]);
  assert.deepEqual(f.paints.at(-1),[el,'甲乙丙']);
  const count=f.paints.length;
  f.calls[0].preview('遲到');
  f.calls[0].resolve('舊');
  await old; await settle();
  assert.equal(f.paints.length,count);
  assert.equal(f.page.blocks.get(el).outputText,'甲乙丙');
  assert.equal(f.queue.length,0);
});

for (const max of [false,true]) test('a recycled card can recover the same unsent text once, parallel='+max,async()=>{
  const f=fixture('bilingual',max), el=f.add(), old=f.start(el);
  f.detach(el);
  f.page.blocks.set(el,{state:'waiting'});
  const current=f.start(el), copy=f.add(), sibling=f.start(copy);
  assert.equal(f.queue.length,1);
  await f.dispatch(); await Promise.all([old,current,sibling]);
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.failed],[0,1,2,0]);
  const pending=f.dispatch();
  f.calls[0].resolve('新卡片');
  await pending; await settle();
  assert.deepEqual(f.paints,[[el,'新卡片'],[copy,'新卡片']]);
  assert.deepEqual([f.calls.length,f.page.pending,f.page.done,f.page.failed],[1,0,2,0]);
});

for (const outcome of ['restricted','provider failure']) test('no unsafe promotion after recycling — '+outcome,async()=>{
  const f=fixture(), el=f.add(), old=f.start(el);
  const dispatched=outcome==='provider failure' && f.dispatch();
  f.detach(el);
  f.page.blocks.set(el,{state:'waiting'});
  const fresh=f.start(el);
  if (dispatched) f.calls[0].reject(Error('offline'));
  else el.denied=true;
  await (dispatched || f.dispatch());
  await Promise.all([old,fresh]); await settle();
  assert.equal(f.calls.length,dispatched?1:0);
  assert.deepEqual([f.queue.length,f.page.failed,f.page.pending],[0,1,0]);
  assert.deepEqual(f.paints,[]);
});

test('an urgent subtitle cannot join the queued page prompt for identical text',async()=>{
  const f=fixture(), el=f.add();
  f.env.T.splitLongText=text=>[text];
  const pageJob=f.start(el);
  const cue=vm.runInContext('translate',f.env)(el.source,{priority:true,lang:'en'});
  assert.equal(f.queue.length,2);
  const urgent=f.queue.pop().dispatch();
  assert.equal(f.calls[0].run,undefined);
  f.calls[0].resolve('字幕');
  await urgent;
  assert.equal(await cue,'字幕');
  assert.deepEqual(f.paints,[]);
  const pending=f.dispatch();
  assert.equal(f.calls[1].run,1);
  f.calls[1].resolve('段落');
  await Promise.all([pending,pageJob]);
  assert.deepEqual(f.paints,[[el,'段落']]);
});

for (const moved of [true,false]) test('a stopped reader restarts with the right SPA memo, moved='+moved,async()=>{
  const f=fixture(), el=f.add(), old=f.start(el), first=f.dispatch();
  f.calls[0].resolve('初次');
  await Promise.all([old,first]);
  f.detach(el);
  f.page.active=false;
  if (moved) f.env.location.href='another';
  Object.assign(f.env,{
    top:true,ready:Promise.resolve(),askLanes(){},restoreSelections(){},host:'fixture',burst:0,jumped:false,lastScrollTop:0,
    clearTimeout(){},setTimeout(){return 1;},setPageMode(){},startVisible(){},scanPage(){},addEventListener(){},
    IntersectionObserver:class {},MutationObserver:class {observe(){}},updateBlocks(){},onPageScroll(){},
    document:{visibilityState:'visible',documentElement:{classList:{add(){}}},addEventListener(){}}
  });
  f.env.settings.autoSites={};
  const start=vm.runInContext(part('let pageIntent =','function readingRank(')+'startPage',f.env);
  await start('bilingual',true);
  f.page.lead=true;
  f.page.blocks.set(el,{state:'waiting'});
  const next=f.start(el);
  assert.equal(f.queue.length,moved?1:0);
  if (moved) {
    const pending=f.dispatch();
    assert.equal(f.calls[1].run,2);
    f.calls[1].resolve('另一頁');
    await pending;
  }
  await next;
  assert.deepEqual(f.paints.at(-1),[el,moved?'另一頁':'初次']);
});

function batch(f) {
  const visits = new Map();
  Object.assign(f.env,{scrollY:0,innerHeight:600,lastScrollTop:0,jumped:false,single:0,
    document:{documentElement:{scrollHeight:9000}},readingRank:el=>{
      visits.set(el,(visits.get(el)||0)+1); return el.rank;
    }});
  f.page.entryY=0;
  const code=part('function queueReadingRange(', '// IntersectionObserver can')+
    part('function enterReadingRange(', 'async function startPage(')+
    part('function reorderPending()', 'let scrollFrame');
  return {visits,...vm.runInContext(code+'({queueReadingRange,reorderPending})',f.env)};
}

for (const max of [true,false]) test('one rank per live card across a batch and all pieces, parallel='+max,async()=>{
  const f=fixture('bilingual',max), b=batch(f);
  const copies=Array.from({length:32},()=>f.add('Card. Detail.'));
  for (const el of copies) el.rank=13;
  copies.at(-1).rank=0;
  f.env.T.articlePieces=f.env.T.readerParts=t=>t==='Card. Detail.'?['Card.','Detail.']:[t];
  const other=f.add('Other.'); other.rank=1;
  b.queueReadingRange([other,...copies],true);
  assert.equal(f.page.copies,null);
  assert.equal(f.queue.length,3);
  assert.deepEqual(f.queue.map(j=>j.owner),[copies[0],copies[0],other]);
  assert.equal(b.visits.size,copies.length+1);
  for (const count of b.visits.values()) assert.equal(count,1);
  f.detach(copies.at(-1));
  f.page.blocks.set(copies.at(-1),{state:'waiting'});
  b.visits.clear(); b.reorderPending();
  assert.equal(b.visits.has(copies.at(-1)),false);
  assert.equal(f.queue[0].owner,other);
  assert.ok(!f.queue[1].shared.has(copies.at(-1)));
  const requests=[f.dispatch(),f.dispatch(),f.dispatch()];
  for (const call of f.calls) call.resolve('譯');
  await Promise.all(requests); await settle();
  assert.equal(f.calls.length,3);
  assert.deepEqual([f.page.pending,f.page.failed,f.page.done],[0,0,32]);
  assert.equal(f.paints.filter(([el])=>el===copies.at(-1)).length,0);
});

test('a batch with only finished hits neither walks the queue per copy nor starts work',async()=>{
  const f=fixture(), seed=f.add(), first=f.start(seed), request=f.dispatch();
  f.calls[0].resolve('花園');
  await Promise.all([first,request]);
  const b=batch(f), other=f.add('Unrelated text.');
  const pending=f.start(other);
  const copies=Array.from({length:16},()=>f.add());
  b.queueReadingRange(copies,false);
  await settle();
  assert.equal(b.visits.size,0);
  assert.equal(f.queue.length,1);
  assert.equal(f.page.done,17);
  assert.equal(f.calls.length,1);
  const next=f.dispatch();
  f.calls[1].resolve('其他');
  await Promise.all([next,pending]);
  assert.equal(f.page.done,18);
});

test('switching mode cannot attach a new card to the cancelled queue before microtasks drain',async()=>{
  const f=fixture('replace'), el=f.add();
  el.parts=[el.source];
  Object.assign(f.env,{splitMoves:null,document:{body:{},visibilityState:'visible',querySelectorAll:()=>[]},
    clearTimeout(){},updatePagePill(){},chrome:{storage:{local:{set:async()=>{}}}},
    scanPage:()=>f.page.blocks.set(el,{state:'waiting'}),startVisible:()=>{f.page.lead=true;void f.start(el);}});
  const setMode=vm.runInContext(part('function clearPage(', 'function stopPage(')+
    part('function setPageMode(', 'async function saveAutoSite(')+'setPageMode',f.env);
  const old=f.start(el);
  const previous=f.queue[0].group.task;
  assert.equal(f.env.memo.get(f.queue[0].key),previous);
  setMode('bilingual');
  assert.equal(f.queue.length,1);
  const next=f.queue[0];
  assert.notEqual(next.group.task,previous);
  await old; await settle();
  assert.equal(f.env.memo.get(next.key),next.group.task);
  const work=f.dispatch();
  f.calls[0].resolve('新模式');
  await work; await settle();
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(f.paints,[[el,'新模式']]);
  assert.deepEqual([f.page.pending,f.page.done,f.page.failed],[0,1,0]);
});

test('cancelling an obsolete piece preserves the newer memo for the same key',async()=>{
  const f=fixture(), el=f.add();
  f.env.document={querySelectorAll:()=>[]};
  const clear=vm.runInContext(part('function clearPage(', 'function stopPage(')+'clearPage',f.env);
  const old=f.start(el), key=f.queue[0].key;
  const fresh=Promise.resolve('已重試');
  f.env.memo.set(key,fresh);
  clear();
  assert.equal(f.env.memo.get(key),fresh);
  await old;
  assert.equal(f.env.memo.get(key),fresh);
  assert.equal(f.calls.length,0);
});

// A parked sibling can join work started by a different, newly visible card.
// The actual sender can already be in flight or merely waiting for a lane.
for (const started of [false,true]) test('a failed joined request is spent for a late parked sibling, started='+started,async()=>{
  const f=returning(), {b,c}=f;
  await f.remove();
  const d=f.add(b.source);
  d.rank=0;
  f.deliver(d);
  const inFlight=started && f.dispatch();
  f.deliver(b);
  const sent=inFlight || f.dispatch();
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending],[1,0,2]);
  f.calls[0].reject(Error('offline'));
  await sent; await settle();
  assert.deepEqual([f.page.pending,f.page.failed,f.env.memo.size],[0,2,0]);
  f.deliver(c);
  await settle();
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.failed],[1,0,0,3]);
  assert.deepEqual(f.paints,[]);
});

// A and D both disappear before sending. Only B joins D, so C still waits
// on the first registration's mark when B later joins E.
for (const phase of ['queued','started','independent','lost','success','evicted']) {
  test('a second unsent handoff keeps late siblings on one dispatch — '+phase,async()=>{
    const f=returning(false), {b,c}=f;
    await f.remove();
    const card=()=>Object.assign(f.add(b.source),{rank:0});
    const retire=async owner=>{
      owner.isConnected=false;
      f.detach(owner);
      f.doc.visibilityState='hidden';
      await f.dispatch(); await settle();
      f.show();
      assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.failed],[0,0,0,0]);
    };
    const d=card();
    f.deliver(d,b);
    await retire(d);
    const e=card();
    if(phase==='independent') {
      // E already has its own parked group before the two groups meet.
      const owner=card();
      f.deliver(owner,e);
      await retire(owner);
    }
    f.deliver(e);
    const started=phase==='started' && f.dispatch();
    f.deliver(b);
    if(phase==='lost') {
      await retire(e);
      f.deliver(c,b);
      assert.equal(f.queue.length,1);
    }
    const sent=started || f.dispatch();
    const ok=phase==='lost'||phase==='success'||phase==='evicted';
    assert.equal(f.calls.length,1);
    if(ok) f.calls[0].resolve('庭園');
    else f.calls[0].reject(Error('Preempted by live audio'));
    await sent; await settle();
    if(phase==='evicted') {
      // Evict the successful value through the normal size limit. The mark
      // only blocks resending a failed or partially dispatched request.
      const memo=f.env.memo, original=[...memo.keys()][0];
      assert.equal(memo.size,1);
      for(let i=1;i<3000;i++) memo.set('unrelated-'+i,Promise.resolve('已譯'));
      f.deliver(Object.assign(f.add('The gates close at sunset.'),{rank:0}));
      assert.equal(memo.has(original),false);
      const other=f.dispatch();
      f.calls[1].resolve('日落時關門。');
      await other; await settle();
      f.deliver(c); await settle();
      assert.deepEqual([f.queue.length,f.page.pending,f.page.failed],[1,1,0]);
      const read=f.dispatch();
      f.calls[2].resolve('庭園');
      await read; await settle();
      assert.deepEqual([f.calls.length,f.page.done,f.page.failed],[3,4,0]);
      assert.deepEqual(f.paints.at(-1),[c,'庭園']);
      return;
    }
    f.deliver(c); await settle();
    assert.deepEqual([f.calls.length,f.queue.length,f.page.pending],[1,0,0]);
    const n=phase==='lost'?2:3;
    assert.deepEqual([f.page.done,f.page.failed,f.paints.length],ok?[n,0,n]:[0,n,0]);
  });
}

// No childList or characterData mutation. Use the actual source normalizer
// and automatic privacy filter on b instead of editing its fixture source.
for (const privateNow of [false,true]) test('a parked element changes by style or privacy attribute only, private='+privateNow,async()=>{
  const f=returning(), {b,c}=f;
  const leaf={nodeType:3,nodeValue:b.source.replace(' to ','\nto ')};
  let pre=false, denied=false, marked=true;
  Object.assign(b,{nodeType:1,tagName:'DIV',firstChild:leaf,lastChild:leaf,childNodes:[leaf],
    querySelectorAll:()=>[],closest:s=>denied && s.includes('[data-private]') ? b : null,
    removeAttribute:name=>{if(name==='data-vlr-block') marked=false;}});
  f.env.T.elementText=globalThis.VocaLumeReaderText.elementText;
  f.env.getComputedStyle=()=>({whiteSpace:pre?'pre-line':'normal',visibility:'visible',opacity:'1'});
  const real=vm.runInContext('(()=>{'+part('const blockSource =','function renderBlock(')+
    part('const restrictedBlock =','function collectBlocks(')+'return {blockSource,automaticPageAllowed};})()',f.env);
  const {blockSource,automaticPageAllowed}=f.env;
  f.env.blockSource=el=>el===b?real.blockSource(el):blockSource(el);
  f.env.automaticPageAllowed=(el,s)=>el===b?real.automaticPageAllowed(el,s):automaticPageAllowed(el,s);
  assert.equal(real.blockSource(b),b.source);
  await f.remove();
  f.detach(c);
  f.observed.length=0;
  denied=privateNow;
  pre=!privateNow;
  assert.equal(real.blockSource(b),privateNow?'':leaf.nodeValue);
  f.deliver(b);
  await settle();
  if(privateNow) {
    assert.deepEqual([f.calls.length,f.queue.length,f.page.pending],[0,0,0]);
    assert.deepEqual([f.page.blocks.has(b),marked],[false,false]);
    return;
  }
  // A clean re-registration may wait for a fresh intersection.
  if(!f.queue.length && f.observed.includes(b)) f.deliver(b);
  assert.equal(f.queue.length,1);
  const sent=f.dispatch();
  assert.equal(f.calls[0].text,leaf.nodeValue);
  f.calls[0].resolve('花園對外開放。');
  await sent; await settle();
  assert.deepEqual([f.calls.length,f.page.pending,f.page.done,f.page.failed],[1,0,1,0]);
  assert.deepEqual(f.paints,[[b,'花園對外開放。']]);
});

// Request admission succeeded while both identical blocks were public.
// Observe commits, including transient writes that cleanup might later undo.
function pendingVisibility(mode) {
  const f=fixture(mode), writes=[], reads=new Map(), observers=new Set();
  f.env.document.defaultView={MutationObserver:class {
    constructor(fn){this.notify=fn;this.pending=[];this.targets=new Map();}
    observe(target,options){this.targets.set(target,options);observers.add(this);}
    takeRecords(){return this.pending.splice(0);}
    disconnect(){this.takeRecords();this.targets.clear();observers.delete(this);}
  }};
  const change=(target,attributeName,deliver=false)=>{
    for(const o of observers) for(let n=target;n;n=n.parentElement){
      const options=o.targets.get(n);
      if(!options || (n!==target && !options.subtree)) continue;
      if(attributeName ? !options.attributeFilter.includes(attributeName) : !options.childList) continue;
      o.pending.push({type:attributeName?'attributes':'childList',target,attributeName,addedNodes:[],removedNodes:[]});
      if(deliver) o.notify(o.takeRecords());
      break;
    }
  };
  const paint=f.env.renderBlock;
  f.env.renderBlock=(el,value)=>{
    paint(el,value);
    f.page.blocks.get(el).output.contains=()=>false;
  };
  const add=()=>{
    const el=f.add(), leaf={nodeType:3,nodeValue:el.source};
    el.ownerDocument=f.env.document;
    Object.assign(el,{nodeType:1,tagName:'DIV',firstChild:leaf,lastChild:leaf,childNodes:[leaf],
      childElementCount:0,parts:[el.source],querySelectorAll:()=>[],attrs:{},css:{},
      getAttribute:k=>el.attrs[k]??null,closest:q=>el.private && q.includes('[data-private]')?el:null});
    return el;
  };
  const a=add(), b=add();
  f.env.document.querySelectorAll=()=>[];
  f.env.T.elementText=globalThis.VocaLumeReaderText.elementText;
  f.env.getComputedStyle=el=>{
    reads.set(el,(reads.get(el)||0)+1);
    return {whiteSpace:'normal',display:'block',visibility:'visible',opacity:'1',clip:'auto',...el.css};
  };
  const real=vm.runInContext('(()=>{'+part('const blockSource =','function renderBlock(')+
    part('const restrictedBlock =','function collectBlocks(')+'return {blockSource,automaticPageAllowed};})()',f.env);
  Object.assign(f.env,real);
  const swap=f.env.applySwap;
  f.env.applySwap=(layout,value)=>{writes.push(layout.base);return swap(layout,value);};
  return {...f,a,b,reads,targets:writes,change,observers};
}

const lateChanges={
  private:el=>{el.private=true;},
  visibility:el=>{el.attrs.class='concealed';el.css.visibility='hidden';},
  display:el=>{el.attrs.style='display:none';el.css.display='none';},
  opacity:el=>{el.attrs.style='opacity:0';el.css.opacity='0';},
  clip:el=>{el.attrs.style='clip:rect(0,0,0,0)';el.css.clip='rect(0px, 0px, 0px, 0px)';},
  clipPath:el=>{el.attrs.class='clipped';el.css.clipPath='inset(100%)';}
};
for(const mode of ['bilingual','replace']) for(const [name,hide] of Object.entries(lateChanges))
  test('late page visibility: '+mode+' / '+name,async()=>{
    const f=pendingVisibility(mode), {a,b}=f;
    const work=[f.start(a),f.start(b)], sent=f.dispatch();
    assert.equal(f.calls.length,1);
    const call=f.calls[0], reads=f.reads.get(b);
    if(mode==='bilingual') call.preview('舊');
    hide(a);
    f.change(a,name==='private'?'data-private':a.attrs.class?'class':'style');
    if(mode==='bilingual' && name!=='clipPath') {
      call.preview('晚');
      assert.equal(f.page.blocks.has(a),false,'revoke before the final arrives');
    }
    call.resolve('花園');
    await Promise.all([...work,sent]); await settle();
    assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.done,f.page.failed],[1,0,0,1,0]);
    assert.equal(f.reads.get(b),reads,'unchanged public copy needs no extra style read');
    assert.equal(f.observers.size,0);
    assert.equal(f.page.blocks.has(a),false);
    if(mode==='replace') assert.deepEqual(f.targets,[b]);
    else {
      assert.deepEqual(f.paints.filter(([el])=>el===a).map(([,value])=>value),['舊…',null]);
      assert.deepEqual(f.paints.filter(([el])=>el===b).map(([,value])=>value),['花園']);
    }
    vm.runInContext(part('function clearPage(', 'function stopPage(')+'clearPage()',f.env);
    assert.equal(f.page.blocks.size,0);
    if(mode==='replace') assert.deepEqual(f.restored,['花園']);
    else assert.deepEqual(f.paints.at(-1),[b,null]);
  });

test('late page visibility: private descendant on a waiting copy leaves the sender public',async()=>{
  const f=pendingVisibility('bilingual'), {a,b}=f;
  let denied=false;
  b.childElementCount=1;
  const child={nodeType:1,tagName:'SPAN',childNodes:[],hasAttribute:name=>denied && name==='data-private',matches:s=>denied && s.includes('[data-private]'),closest:()=>null};
  b.childNodes.push(child);
  b.firstChild.nextSibling=b.lastChild=child;
  b.querySelectorAll=()=>[child];
  b.querySelector=s=>denied && s==='[data-private]'?child:null;
  const work=[f.start(a),f.start(b)], sent=f.dispatch();
  denied=true;
  child.parentElement=b;
  f.change(child,'data-private',true);
  f.calls[0].resolve('花園');
  await Promise.all([...work,sent]);
  assert.deepEqual(f.paints,[[a,'花園']]);
  assert.deepEqual([f.calls.length,f.page.pending,f.page.done,f.page.failed],[1,0,1,0]);
});

test('late page visibility: restore an earlier BR write and decline the next one',async()=>{
  const f=pendingVisibility('replace'), {a}=f;
  a.parts=['The garden is open.','The gate is green.'];
  a.firstChild.nodeValue=a.parts.join(' ');
  const work=f.start(a), first=f.dispatch(), second=f.dispatch();
  f.calls[0].resolve('花園開放。');
  await first; await settle();
  assert.deepEqual(f.writes,['花園開放。']);
  a.private=true;
  f.change(a,'data-private');
  f.calls[1].resolve('綠色的門。');
  await Promise.all([work,second]);
  assert.deepEqual(f.writes,['花園開放。']);
  assert.deepEqual(f.restored,['花園開放。']);
  assert.deepEqual([f.page.pending,f.page.done,f.page.failed],[0,0,0]);
});

for(const mode of ['bilingual','replace']) for(const attr of ['data-sensitive','data-personal','data-secret','insert'])
  test('late page visibility: '+mode+' / empty child / '+attr,async()=>{
    const f=pendingVisibility(mode), {a,b}=f;
    let denied=false;
    const child={parentElement:b,nodeType:1,tagName:'SPAN',childNodes:[],closest:()=>null,
      hasAttribute:name=>denied && name===(attr==='insert'?'data-no-translate':attr),
      matches:s=>denied && s.includes('['+(attr==='insert'?'data-no-translate':attr)+']')};
    function append(){
      b.childElementCount=1;
      b.childNodes.push(child);
      b.firstChild.nextSibling=b.lastChild=child;
      b.querySelectorAll=()=>[child];
    }
    if(attr!=='insert') append();
    const work=[f.start(a),f.start(b)], sent=f.dispatch();
    denied=true;
    if(attr==='insert'){append();f.change(b,null);}
    else f.change(child,attr,true);
    f.calls[0].resolve('花園');
    await Promise.all([...work,sent]);
    if(mode==='replace') assert.deepEqual(f.targets,[a]);
    else assert.deepEqual(f.paints,[[a,'花園']]);
    assert.deepEqual([f.calls.length,f.page.pending,f.page.done,f.page.failed,f.observers.size],[1,0,1,0,0]);
  });

test('late page visibility: edited text fails admission without leaking a busy slot',async()=>{
  const f=pendingVisibility('bilingual'), {a,b}=f;
  f.detach(b); // This case only starts the first block.
  const work=f.start(a), sent=f.dispatch();
  a.firstChild.nodeValue='Recovery phrase:';
  f.calls[0].resolve('花園');
  await Promise.all([work,sent]);
  assert.deepEqual(f.paints,[]);
  assert.deepEqual([f.calls.length,f.queue.length,f.page.blocks.size,f.page.pending,f.observers.size],[1,0,0,0,0]);
});

for(const mode of ['bilingual','replace']) for(const display of ['none','contents'])
  test('late page visibility: '+mode+' / data-state changes to '+display,async()=>{
    const f=pendingVisibility(mode), {a,b}=f;
    b.attrs['data-state']='open';
    // checkVisibility is false both for a hidden box and an allowed display:contents root.
    b.checkVisibility=()=>!['none','contents'].includes(b.css.display);
    const work=[f.start(a),f.start(b)], sent=f.dispatch();
    b.attrs['data-state']='closed';
    b.css.display=display;
    f.change(b,'data-state');
    assert.equal(f.env.automaticPageAllowed(b,b.source),display==='contents');
    f.calls[0].resolve('花園');
    await Promise.all([...work,sent]); await settle();
    const targets=mode==='replace' ? f.targets : f.paints.map(([el])=>el);
    assert.ok(targets.includes(a));
    assert.deepEqual([f.calls.length,f.page.pending,f.page.done,f.page.failed,targets.includes(b)],
      [1,0,display==='contents'?2:1,0,display==='contents']);
  });

test('late page visibility: an explicit selection keeps its own cancellation rules',async()=>{
  const f=pendingVisibility('replace'), {a}=f;
  const manual=vm.runInContext('swapGroup',f.env);
  const task=manual({el:a,text:a.source,index:0},{priority:true,local:true,cancelled:()=>false});
  const sent=f.dispatch();
  a.private=true;
  f.calls[0].resolve('手動選取');
  await Promise.all([task,sent]);
  assert.deepEqual(f.writes,['手動選取']);
});
