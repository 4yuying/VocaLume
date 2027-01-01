import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const code=readFileSync(new URL('../reader/content.js',import.meta.url),'utf8');
const helpers=readFileSync(new URL('../reader/text-tools.js',import.meta.url),'utf8');

function part(start, end) {
  const i=code.indexOf(start), j=code.indexOf(end,i+1);
  assert.ok(i>=0 && j>i, start);
  return code.slice(i,j);
}

// Keep the real label, article, privacy and line-alignment checks. The URL is
// only a value for eligiblePage. No browser or translation service is used.
function batch(tag, withReference=false) {
  const labels=tag==='LI', parent={querySelector:()=>null};
  const nodes=[], queue=[], sent=[], calls=[], paints=new Map(), observed=[];
  const location=new URL('https://example.test/article');
  const page={blocks:new Map(),active:true,lead:true,route:location.href,mode:'bilingual',run:1,
    done:1,failed:0,pending:0,observer:{unobserve(){},observe:el=>observed.push(el)}};
  let hit, reply;
  const env=vm.createContext({page,queue,location,window:{},innerHeight:600,innerWidth:800,
    extensionOn:true,contextLost:false,epoch:1,jumped:false,urgent:[],pageLang:()=> 'en',
    settings:{desktop:true,target:'zh',glossary:[]},
    memo:new Map(),looks:new Map(),unread:new Set(),SKIP_SELECTOR:'script',parallel:()=>false,
    queueGaps(){},throttledPill(){},pumpReviews(){},reorderPending(){},
    nextPreview:0,previews:new Map(),noteLanes(){},
    schedule:(run,priority,owner,size,wide,pack,key,selection,group)=>
      new Promise((resolve,reject)=>queue.push({run,owner,pack,key,group,resolve,reject})),
    renderBlock:(owner,text)=>paints.set(owner,text),
    document:{visibilityState:'visible',documentElement:{lang:'en'},elementFromPoint:()=>hit,
      createRange:()=>({selectNodeContents(text){hit=text.parentElement;},
        getClientRects:()=>[{left:10,right:200,top:40,bottom:60,width:190,height:20}]})},
    getComputedStyle:()=>({visibility:'visible',opacity:1,clip:'auto',clipPath:'none',filter:'none',
      webkitLineClamp:'none',fontSize:'16px',maskImage:'none',whiteSpace:'normal'}),
    chrome:{runtime:{sendMessage:message=>new Promise((resolve,reject)=>{
      if (message.type==='reader-local-lines') { sent.push(message); reply=resolve; }
      else calls.push({message,resolve,reject});
    })}}});
  env.window.top=env.window;
  vm.runInContext(helpers,env);
  env.T=env.VocaLumeReaderText;
  const api=vm.runInContext(part('const restrictedBlock =','function collectBlocks(')+
    part('const blockSource =','function renderBlock(')+part('const lineOwners =','// Give an article')+
    part('async function request(','let ui;')+part('async function translateBlock(', '// ---------- a second look')+
    part('function detachBlock(', 'function updateBlocks(')+'({translateBlock,takeLines,sendLines,detachBlock})',env);
  function row(source) {
    const el={nodeType:1,tagName:tag,parentElement:parent,isConnected:true,children:[],
      matches:q=>labels?q.split(',').includes('nav li'):q==='p'||q==='p,h1,h2,h3,h4,blockquote'||q.startsWith(':is(main > article,')||q.includes('article > p'),
      closest:q=>!labels && q==='article'?parent:null,querySelector:()=>null,querySelectorAll:()=>[],removeAttribute(){},checkVisibility:()=>true,
      getBoundingClientRect:()=>({top:40,bottom:60}),
      contains(n){return n===this;},get childNodes(){return [this.firstChild];},
      get previousSibling(){return nodes[nodes.indexOf(this)-1]||null;},
      get nextSibling(){return nodes[nodes.indexOf(this)+1]||null;},
      get nextElementSibling(){return this.nextSibling;},get previousElementSibling(){return this.previousSibling;}};
    el.firstChild={nodeType:3,nodeValue:source,parentElement:el};
    page.blocks.set(el,{state:'waiting',source:''});
    return el;
  }
  const prior=row('The gardeners arrived.');
  Object.assign(page.blocks.get(prior),{state:'done',run:1,source:prior.firstChild.nodeValue});
  const rows=(labels?['Directions','Tickets','Opening hours']:
    [withReference?'They opened the doors to the public.':'The doors opened.','The doors closed before dark.']).map(row);
  if (!labels) nodes.push(prior);
  nodes.push(...rows);
  for(let i=page.blocks.size;i<8;i++) row('Other text.');
  const tasks=rows.map(el=>api.translateBlock(el));
  const plan=api.takeLines(queue.shift());
  assert.equal(plan?.jobs.length,rows.length);
  const pending=api.sendLines(plan);
  assert.equal(sent.length,1);
  assert.equal(sent[0].type,'reader-local-lines');
  assert.equal(sent[0].text,rows.map(el=>el.firstChild.nodeValue).join('\n'));
  assert.equal(sent[0].pageHeading,withReference?prior.firstChild.nodeValue:undefined);
  function replace(old) {
    const fresh=row(old.firstChild.nodeValue);
    nodes[nodes.indexOf(old)]=fresh;
    old.isConnected=false;
    old.parentElement=null;
    if (old===prior) {
      page.blocks.set(fresh,{...page.blocks.get(old)});
      page.blocks.delete(old);
    } else api.detachBlock(old,page.blocks.get(old));
    return fresh;
  }
  async function settleBatch() {
    const body=withReference?'園丁開門。\n天黑前關上門。':'門開了。\n天黑前關上門。';
    reply({ok:true,text:labels?'方向\n票券\n開放時間':body});
    await Promise.all([pending,...tasks]);
    assert.equal(sent.length,1);
  }
  async function finish() {
    await settleBatch();
    assert.equal(calls.length,0);
    assert.equal(queue.length,0);
    assert.deepEqual([page.failed,page.pending],[0,0]);
    return rows.map(el=>paints.get(el));
  }
  const bridge={sent,reply,pending,tasks,runtime:env.chrome.runtime};
  return {rows,prior,page,replace,finish,settleBatch,paints,observed,api,row,queue,calls,bridge};
}

// Exercise the browser reply and the actual single-line routing, not just queue length.
for (const scenario of ['disabled','wrong count','configured provider','became private']) {
  test('local line fallback / '+scenario,async()=>{
    const {installReaderTools}=await import('../reader-background.mjs');
    const {NativeClient}=await import('../native-client.mjs');
    const {selectedApi,apiCacheScope}=await import('../cloud-api.mjs');
    const {matchingYoutubeGlossary}=await import('../youtube-glossary.mjs');
    const {TranslationMemo,protectNames,phraseTranslation,translateFormatted,validateTranslation}=await import('../translation-policy.mjs');
    const bg=readFileSync(new URL('../background.js',import.meta.url),'utf8');
    const slice=(a,b)=>{
      const i=bg.indexOf(a),j=bg.indexOf(b,i+1);
      assert.ok(i>=0 && j>i,a);
      return bg.slice(i,j);
    };
    const local=[],provider=[],single=[];
    const port={onMessage:{addListener(fn){port.receive=fn;}},onDisconnect:{addListener(){}},
      postMessage(m){
        assert.equal(m.op,'translate');
        local.push(m.text);
        const reply=scenario==='disabled' ? {ok:false,error:'TRANSLATION_DISABLED',code:'TRANSLATION_DISABLED'}
          : {ok:true,result:{text:'大門打開了，天黑以前又關上了。'}};
        queueMicrotask(()=>port.receive({id:m.id,...reply}));
      }};
    const cloud=scenario==='configured provider';
    const translate=vm.runInNewContext(
      slice('const glossaryNames=', 'import {protectDraftText')+
      slice('let translationEnabled=true','const publicTranslations=new Map')+
      slice('const fixedGlossaryTranslation =','const deadline=')+
      slice('async function localTranslation(','async function makeDraft(')+
      slice('async function translateSingle(','// A browser caption can spend')+
      slice('const readerTranslation=', '// How many page texts')+';readerTranslation',
      {TranslationMemo,matchingYoutubeGlossary,protectNames,phraseTranslation,translateFormatted,validateTranslation,
       selectedApi,apiCacheScope,LANGUAGE_CODES:new Set(['en','zh']),engineMode:'desktop',powerReady:Promise.resolve(),
       desktop:new NativeClient({connectNative:()=>port}),localTranslationMemo:new TranslationMemo(),textMemo:new TranslationMemo(),
       settings:async()=>({speechMode:'desktop',cloudTranslation:{provider:cloud?'openai':'auto'}}),
       taiwanProviderOutput:(_text,_direction,value)=>value,
       styledTranslation:async text=>{provider.push(text);return '這是單段譯文。';}});
    let receive;
    const inert={addListener(){}};
    installReaderTools({translate,chrome:{runtime:{id:'local',onMessage:{addListener:fn=>receive=fn}},
      storage:{onChanged:inert},contextMenus:{onClicked:inert}}});
    const sender={id:'local',documentId:'doc',frameId:0,tab:{id:1,active:true}};
    const route=m=>new Promise(resolve=>receive(m,sender,resolve));
    const f=batch('P'), {sent,reply,pending,tasks,runtime}=f.bridge;
    const texts=f.rows.map(el=>el.firstChild.nodeValue);
    runtime.sendMessage=m=>{single.push(m.text);return route(m);};
    const result=await route(sent[0]);
    assert.equal(result.error,cloud?'cancelled':scenario==='disabled'?'TRANSLATION_DISABLED':'Invalid packed line count');
    reply(result);
    await pending;
    if(scenario==='became private'){
      const el=f.rows[1],closest=el.closest;
      el.closest=q=>q.includes('[data-private]')?el:closest(q);
    }
    while(f.queue.length) await dispatch(f);
    await Promise.all(tasks);
    const wanted=scenario==='disabled'?[]:scenario==='became private'?texts.slice(0,1):texts;
    assert.deepEqual(single,wanted);
    assert.deepEqual(local,cloud?[]:[texts.join('\n'),...wanted]);
    assert.deepEqual(provider,cloud?wanted:[]);
    assert.equal(f.page.pending,0);
    if(scenario==='disabled'){
      assert.equal(f.page.failed,2);
      assert.equal(f.page.error,'TRANSLATION_DISABLED');
      assert.equal(f.paints.size,0);
    }
  });
}

for (const change of ['edit','new row','new registration']) {
  test('a replaced navigation label keeps the other two results in their original positions — '+change,async()=>{
    const f=batch('LI'), middle=f.rows[1];
    let fresh;
    if(change==='edit') middle.firstChild.nodeValue='Information';
    if(change==='new row') fresh=f.replace(middle);
    if(change==='new registration') f.api.detachBlock(middle,f.page.blocks.get(middle),true);
    assert.deepEqual(await f.finish(),['方向',undefined,'開放時間']);
    assert.equal(f.paints.size,2);
    if(fresh) assert.equal(f.page.blocks.get(fresh).state,'waiting');
  });
}

for (const referenced of [false,true]) {
  test('an identical new paragraph cannot inherit the previous batch, reference='+referenced,async()=>{
    const f=batch('P',referenced), fresh=f.replace(f.rows[1]);
    await f.finish();
    assert.equal(f.paints.size,0);
    assert.deepEqual(f.observed,[f.rows[0]]);
    assert.equal(f.page.blocks.get(fresh).state,'waiting');
  });

  test('only the preceding paragraph actually sent with a batch binds the reply, reference='+referenced,async()=>{
    const f=batch('P',referenced);
    f.replace(f.prior);
    const values=await f.finish();
    if(referenced) {
      assert.equal(f.paints.size,0);
      assert.equal(f.observed.length,2);
      assert.ok(f.rows.every(el=>f.observed.includes(el)));
    } else assert.deepEqual(values,['門開了。','天黑前關上門。']);
  });
}

test('identical leaf text under unchanged owners preserves the approved inputs',async()=>{
  const f=batch('P',true);
  for(const el of [f.prior,...f.rows]) el.firstChild={...el.firstChild};
  assert.deepEqual(await f.finish(),['園丁開門。','天黑前關上門。']);
  assert.equal(f.observed.length,0);
});

function renew(f,el) {
  f.api.detachBlock(el,f.page.blocks.get(el),true);
  return f.api.translateBlock(el);
}

function dispatch(f) {
  const job=f.queue.shift();
  return job.run().then(job.resolve,job.reject);
}

for (const tag of ['LI','P']) for (const oldFirst of [true,false]) {
  test('re-registering a dispatched line — '+tag+', old first='+oldFirst,async()=>{
    const f=batch(tag,tag==='P'), el=f.rows[tag==='LI'?1:0];
    const fresh=renew(f,el);
    await f.api.translateBlock(el);
    assert.equal(f.queue.length,1);
    assert.equal(f.queue[0].pack.entry,f.page.blocks.get(el));
    const next=dispatch(f);
    if (oldFirst) {
      await f.settleBatch();
      assert.deepEqual([f.paints.has(el),f.page.pending,f.page.failed],[false,1,0]);
    }
    assert.equal(f.calls.length,1);
    f.calls[0].resolve({ok:true,text:'本次譯文'});
    await Promise.all([next,fresh]);
    if (!oldFirst) await f.settleBatch();
    assert.deepEqual(f.rows.map(row=>f.paints.get(row)),tag==='LI'
      ? ['方向','本次譯文','開放時間'] : ['本次譯文',undefined]);
    // Even a late rejection from the old batch must leave the completed hit intact.
    f.paints.delete(el);
    const cached=renew(f,el);
    assert.equal(f.queue.length,0);
    await cached;
    assert.equal(f.paints.get(el),'本次譯文');
    assert.deepEqual([f.calls.length,f.page.pending,f.page.failed,f.page.done],[1,0,0,tag==='LI'?4:2]);
  });
}

test('repeated renewals before dispatch coalesce and only the live line reaches the provider',async()=>{
  const f=batch('LI');
  await f.finish();
  const el=f.row('Museum tickets');
  const tasks=[f.api.translateBlock(el),renew(f,el),renew(f,el)];
  assert.equal(f.queue.length,1);
  await dispatch(f);
  await Promise.all(tasks);
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending],[0,1,1]);
  assert.equal(f.queue[0].pack.entry,f.page.blocks.get(el));
  const next=dispatch(f);
  f.calls[0].resolve({ok:true,text:'博物館門票'});
  await next;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.paints.get(el),'博物館門票');
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.failed],[1,0,0,0]);
});

for (const ordinary of [true,false]) test('retired port cannot cancel a new registration, ordinary='+ordinary,async()=>{
  const f=batch('LI');
  await f.finish();
  const el=f.row('Museum tickets');
  if (ordinary) el.matches=()=>false;
  const old=f.api.translateBlock(el), sent=dispatch(f);
  const fresh=renew(f,el);
  assert.equal(f.queue.length,1);
  const next=dispatch(f);
  f.calls[0].reject(Error('The message port closed before a response was received.'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(f.calls.map(c=>c.message.type),['reader-translate','reader-translate']);
  await Promise.all([sent,old]);
  assert.deepEqual([f.page.pending,f.page.failed],[1,0]);
  f.calls[1].resolve({ok:true,text:'博物館門票'});
  await Promise.all([next,fresh]);
  assert.equal(f.paints.get(el),'博物館門票');
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.failed],[2,0,0,0]);
});

for (const outcome of ['success', 'offline', 'cancelled', 'closed']) {
  test('a recycled standalone card shares a settled outcome, with fresh work only for a blocked retry — '+outcome,async()=>{
    const f=batch('LI');
    await f.finish();
    const el=f.row('Admission at the side gate');
    el.matches=()=>false;
    const old=f.api.translateBlock(el), first=dispatch(f);
    f.api.detachBlock(el,f.page.blocks.get(el));
    f.page.blocks.set(el,{state:'waiting'});
    const current=f.api.translateBlock(el);
    assert.equal(f.queue.length,0);
    if (outcome==='success') f.calls[0].resolve({ok:true,text:'從側門入場'});
    else f.calls[0].reject(Error(outcome==='closed'?'The message port closed before a response was received.':outcome));
    await Promise.all([old,first]);
    await new Promise(resolve=>setImmediate(resolve));
    const closed=outcome==='closed';
    assert.equal(f.queue.length,Number(closed));
    if (closed) {
      const next=dispatch(f);
      f.calls[1].resolve({ok:true,text:'從側門入場'});
      await next;
    }
    await current;
    const ok=closed || outcome==='success';
    assert.deepEqual(f.calls.map(c=>c.message.type),Array(closed?2:1).fill('reader-translate'));
    assert.equal(f.paints.get(el),ok?'從側門入場':undefined);
    assert.deepEqual([f.page.pending,f.page.failed,f.queue.length],[0,Number(!ok),0]);
  });
}

test('only the latest recycled sender waits, and explicit re-observation retires its registration',async()=>{
  const f=batch('LI');
  await f.finish();
  const el=f.row('Opening times'), copy=f.row('Opening times');
  el.matches=copy.matches=()=>false;
  const old=f.api.translateBlock(el), sent=dispatch(f), other=f.api.translateBlock(copy);
  const waiting=[];
  let settled=0;
  for(let i=0;i<3;i++) {
    f.api.detachBlock(el,f.page.blocks.get(el));
    f.page.blocks.set(el,{state:'waiting'});
    waiting.push(f.api.translateBlock(el).then(()=>{ settled++; }));
  }
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual([settled,f.calls.length,f.queue.length,f.page.pending,f.page.failed],[2,1,0,2,0]);
  const current=renew(f,el);
  assert.equal(f.queue.length,1);
  const next=dispatch(f);
  f.calls[0].resolve({ok:true,text:'開放時間'});
  await Promise.all([sent,old,other,...waiting]);
  assert.deepEqual([f.paints.has(el),f.paints.get(copy),f.page.pending],[false,'開放時間',1]);
  f.calls[1].resolve({ok:true,text:'營業時間'});
  await Promise.all([next,current]);
  assert.equal(f.paints.get(el),'營業時間');
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.failed],[2,0,0,0]);
});

test('ordinary copies still share a request and a provider cancellation never promotes a copy',async()=>{
  const f=batch('LI');
  await f.finish();
  const a=f.row('Opening times'), b=f.row('Opening times'), c=f.row('Opening times');
  a.matches=b.matches=c.matches=()=>false; // Outside the selectors for line grouping.
  const tasks=[f.api.translateBlock(a),f.api.translateBlock(b)];
  assert.equal(f.queue.length,1);
  assert.ok(f.queue[0].shared.has(b));
  const next=dispatch(f);
  tasks.push(f.api.translateBlock(c));
  assert.equal(f.queue.length,0);
  f.calls[0].reject(Error('cancelled'));
  await Promise.all([next,...tasks]);
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.failed],[1,0,0,3]);
});

test('re-registering the sender keeps the original reply available to a different live copy',async()=>{
  const f=batch('LI');
  await f.finish();
  const a=f.row('Opening times'), b=f.row('Opening times');
  a.matches=b.matches=()=>false;
  const first=f.api.translateBlock(a), sent=dispatch(f), copy=f.api.translateBlock(b);
  assert.equal(f.queue.length,0);
  const fresh=renew(f,a);
  assert.equal(f.queue.length,1);
  const next=dispatch(f);
  f.calls[0].resolve({ok:true,text:'開放時間'});
  await Promise.all([sent,first,copy]);
  assert.deepEqual([f.paints.has(a),f.paints.get(b),f.page.pending],[false,'開放時間',1]);
  f.calls[1].resolve({ok:true,text:'營業時間'});
  await Promise.all([next,fresh]);
  assert.deepEqual([f.paints.get(a),f.paints.get(b)],['營業時間','開放時間']);
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.failed],[2,0,0,0]);
});

const longRow=Array(9).fill('The guide prepared a map of the gardens for the visitors.').join(' ');

for (const shared of [false,true]) test('queued long text returns after a different edit, shared='+shared,async()=>{
  const f=batch('LI');
  await f.finish();
  const el=f.row(longRow), copy=shared?f.row(longRow):null;
  el.matches=()=>false;
  if (copy) copy.matches=el.matches;
  const tasks=[f.api.translateBlock(el)];
  if (copy) tasks.push(f.api.translateBlock(copy));
  assert.equal(f.queue.length,2);
  el.firstChild.nodeValue='Another group toured the library.';
  tasks.push(renew(f,el));
  assert.equal(f.queue.length,3);
  el.firstChild.nodeValue=longRow;
  tasks.push(renew(f,el));
  assert.equal(f.queue.length,3);

  // Retire the two original pieces and the intermediate edit before sending.
  for (let i=0;i<3;i++) await dispatch(f);
  await Promise.all(tasks);
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending],[0,2,shared?2:1]);
  const next=[dispatch(f),dispatch(f)];
  assert.equal(f.calls.map(c=>c.message.text).join(' '),longRow);
  f.calls[0].resolve({ok:true,text:'前段'});
  f.calls[1].resolve({ok:true,text:'後段'});
  await Promise.all(next);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.paints.get(el),'前段後段');
  if (copy) assert.equal(f.paints.get(copy),'前段後段');
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.failed],[2,0,0,0]);
});

test('a recycled sender after the first piece starts cannot replay a shared prefix',async()=>{
  const f=batch('LI');
  await f.finish();
  const a=f.row(longRow), b=f.row(longRow);
  a.matches=b.matches=()=>false;
  const tasks=[f.api.translateBlock(a),f.api.translateBlock(b)], sent=dispatch(f);
  f.api.detachBlock(a,f.page.blocks.get(a));
  await dispatch(f);
  f.calls[0].resolve({ok:true,text:'前段'});
  await Promise.all([sent,...tasks]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.paints.has(b),false);
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.failed],[1,0,0,1]);
});

test('a blocked legacy retry from a removed sender leaves one request for its other live copies',async()=>{
  const f=batch('LI');
  await f.finish();
  const a=f.row('Opening times'), b=f.row('Opening times'), c=f.row('Opening times');
  a.matches=b.matches=c.matches=()=>false;
  const old=f.api.translateBlock(a), sent=dispatch(f);
  a.isConnected=false;
  f.api.detachBlock(a,f.page.blocks.get(a));
  const copies=[b,c].map(el=>f.api.translateBlock(el));
  assert.equal(f.queue.length,0);
  f.calls[0].reject(Error('The message port closed before a response was received.'));
  await Promise.all([sent,old,...copies]);
  assert.deepEqual([f.calls.length,f.queue.length,f.page.pending,f.page.failed],[1,1,2,0]);
  const next=dispatch(f);
  assert.deepEqual(f.calls.map(c=>c.message.type),['reader-translate','reader-translate']);
  f.calls[1].resolve({ok:true,text:'開放時間'});
  await next;
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual([f.paints.has(a),f.paints.get(b),f.paints.get(c)],[false,'開放時間','開放時間']);
  assert.deepEqual([f.queue.length,f.page.pending,f.page.failed],[0,0,0]);
});

test('a second closed port cannot pass the same request on to another late copy',async()=>{
  const f=batch('LI');
  await f.finish();
  const [a,b,c,d]=Array.from({length:4},()=>f.row('Opening times'));
  a.matches=b.matches=c.matches=d.matches=()=>false;
  const retire=el=>{
    el.isConnected=false;
    f.api.detachBlock(el,f.page.blocks.get(el));
  };
  const close=i=>f.calls[i].reject(Error('The message port closed before a response was received.'));
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  const first=f.api.translateBlock(a), port=dispatch(f);
  retire(a);
  const copies=[b,c].map(el=>f.api.translateBlock(el));
  close(0);
  await Promise.all([first,port,...copies]);
  assert.equal(f.queue.length,1);
  assert.equal(f.queue[0].owner,b);

  // Moving the unsent retry from B to C must not replenish the allowance.
  retire(b);
  await dispatch(f);
  await settle();
  assert.equal(f.queue.length,1);
  assert.equal(f.queue[0].owner,c);
  const second=dispatch(f), late=f.api.translateBlock(d);
  assert.equal(f.queue.length,0);
  retire(c);
  close(1);
  await Promise.all([second,late]);
  await settle();
  assert.deepEqual(f.calls.map(call=>call.message.type),['reader-translate','reader-translate']);
  assert.deepEqual([f.queue.length,f.page.pending,f.page.failed],[0,0,1]);
  assert.equal(f.page.blocks.get(d).state,'failed');
  assert.ok([a,b,c,d].every(el=>!f.paints.has(el)));
});
