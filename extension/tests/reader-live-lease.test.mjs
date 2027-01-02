import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {NativeClient} from '../native-client.mjs';
import {installReaderTools} from '../reader-background.mjs';
import {selectedApi, apiCacheScope} from '../cloud-api.mjs';
import {matchingYoutubeGlossary} from '../youtube-glossary.mjs';
import {TranslationMemo,protectNames,phraseTranslation,translateFormatted,validateTranslation,normalizeGreetingSource} from '../translation-policy.mjs';
import '../reader/text-tools.js';

const read = file => readFileSync(new URL('../'+file,import.meta.url),'utf8');
const section = source => (start,stop) => {
  const i=source.indexOf(start),j=source.indexOf(stop,i+1);
  assert.ok(i>=0&&j>i,start);
  return source.slice(i,j);
};
const bg=section(read('background.js')), cs=section(read('reader/content.js'));
const documentId='2f3ab358-d76e-44b5-bb0c-52c8c7f74106';
const lease=documentId+':4';
const source='The clock stopped before noon.';
const base={type:'reader-translate',text:source,direction:'en-zh',leaseRun:4,glossary:[]};
const flush=()=>new Promise(r=>setImmediate(r));

// Run the actual reader listener, local router, validation and native queue.
// Substitute a synthetic sender, settings and a controllable port.
function bridge(options={}) {
  const sent=[],provider=[];
  const port={onMessage:{addListener(fn){port.receive=fn;}},onDisconnect:{addListener(){}},postMessage(m){
    sent.push({...m});
    if(options.hold)return;
    const error=options.errors?.[sent.length-1];
    queueMicrotask(()=>port.receive(error?{id:m.id,ok:false,error}:{id:m.id,ok:true,result:{text:'時鐘在中午前停了。'}}));
  }};
  const desktop=new NativeClient({connectNative:()=>port});
  const env={TranslationMemo,matchingYoutubeGlossary,protectNames,phraseTranslation,translateFormatted,validateTranslation,
    normalizeGreetingSource,selectedApi,apiCacheScope,LANGUAGE_CODES:new Set(['en','ja','zh']),engineMode:'desktop',
    powerReady:Promise.resolve(),desktop,localTranslationMemo:new TranslationMemo(),textMemo:new TranslationMemo(),
    settings:async()=>({speechMode:'desktop',...options.settings}),
    running:true,captureRole:'desktop',drainingSession:null,...options.state,
    taiwanProviderOutput:(_text,_direction,value)=>value,styledTranslation:async text=>{provider.push(text);return '雲端模擬';}};
  const translate=vm.runInNewContext(
    bg('const glossaryNames=', 'import {protectDraftText')+
    bg('let translationEnabled=true','const publicTranslations=new Map')+
    bg('const fixedGlossaryTranslation =','const deadline=')+
    bg('async function localTranslation(','async function makeDraft(')+
    bg('async function translateSingle(','// A browser caption can spend')+
    bg('const readerTranslation=', '// How many page texts')+';readerTranslation',env);
  let receive;
  const inert={addListener(){}};
  installReaderTools({translate,privateReader:()=>({translate}),chrome:{runtime:{id:'local',onMessage:{addListener:fn=>receive=fn}},
    storage:{onChanged:inert},contextMenus:{onClicked:inert}}});
  const route=(message,sender={})=>new Promise(resolve=>receive(message,
    {id:'local',documentId,frameId:0,tab:{id:1,active:true},...sender},resolve));
  return {sent,provider,desktop,port,route};
}

function readBlock(route,{opening=true,grouped=false,text=source,tag='p',lang='en'}={}) {
  const leaf={nodeType:3,nodeValue:text};
  const owner={isConnected:true,firstChild:leaf,childNodes:[leaf],querySelector:()=>null,
    closest:()=>null,matches:q=>q===tag||q.includes('article > p')||q.includes(':is(p,h1,h2,h3)')||q.includes(':is(h1,h2,h3)'),
    getBoundingClientRect:()=>({top:10,bottom:42})};
  const block={gap:{element:owner},source:text,run:4,state:'busy'};
  const page={active:true,manual:true,run:4,generation:3,route:'first',mode:'bilingual',blocks:new Map([[owner,block]]),
    opening:new Set(opening?[owner]:[]),lead:grouped};
  for(let n=1;n<9;n++)page.blocks.set({}, {});
  let dispatch;
  const reader=globalThis.VocaLumeReaderText;
  const env={page,location:{href:'first'},document:{visibilityState:'visible'},top:true,innerHeight:480,
    extensionOn:true,epoch:3,contextLost:false,memo:new Map(),looks:new Map(),previews:new Map(),nextPreview:0,
    noteLanes(){},queue:[],settings:{desktop:true,target:'zh',glossary:[]},chrome:{runtime:{sendMessage:route}},
    CHATTER:'chat',parallel:()=>false,blockSource:el=>el.firstChild.nodeValue,automaticPageAllowed:el=>!el.denied,
    pageLang:()=>lang,lineRequest:()=>undefined,followsParagraph:()=>false,
    T:{...reader,articleHeading:()=>'',articleAllowed:()=>false,readingTerms:()=>[]},
    schedule:fn=>new Promise((resolve,reject)=>{dispatch=()=>fn(grouped).then(resolve,reject);})};
  const translate=vm.runInNewContext(cs('async function request(','let ui;')+';translate',env);
  const result=translate(text,{owner,lang});
  return {owner,block,page,env,send(){dispatch();return result;}};
}

for (const item of [
  {tag:'h1'}, {tag:'p'}, {grouped:true}, {opening:false}, {opening:false,grouped:true},
  {lang:'ja',text:'時計は正午前に止まりました。'}
]) test('the original reader path keeps its page flags and one dispatch '+JSON.stringify(item),async()=>{
  const b=bridge(),before=Date.now();
  assert.equal(await readBlock(b.route,item).send(),'時鐘在中午前停了。');
  assert.equal(b.sent.length,1);
  const [m]=b.sent;
  assert.equal(m.pagePrompt,true);
  assert.equal(m.pageRun,item.grouped?lease:undefined);
  assert.equal(m.opening,item.opening===false?undefined:true);
  assert.equal(m.pageLease,item.grouped&&item.opening===false?undefined:lease);
  assert.ok(m.pageUntil>=before+120000&&m.pageUntil<=Date.now()+120000);
  assert.equal(m.text,item.text||source);
  assert.equal(m.pageHeading,undefined);
  assert.equal(b.provider.length,0);
});

test('no extra dispatch on a final native preemption or other terminal error',async()=>{
  for(const error of ['Preempted by live audio','cancelled','TRANSLATION_DISABLED','translate timed out']){
    const b=bridge({errors:[error]});
    const reply=await b.route({...base,opening:true});
    assert.equal(reply.error,error);
    assert.equal(b.sent.length,1);
    assert.equal(b.sent[0].pageLease,lease);
    assert.equal(b.desktop.pending.size,0);
    assert.equal(b.provider.length,0);
  }
});

test('queued source, privacy, navigation and permission changes block the original dispatch',async()=>{
  for(const change of [f=>f.owner.denied=true,f=>f.owner.firstChild.nodeValue='different',f=>f.env.location.href='next',
      f=>f.page.run++,f=>f.env.extensionOn=false,f=>f.env.epoch++,f=>f.owner.isConnected=false,f=>f.page.blocks.delete(f.owner)]){
    const b=bridge(), f=readBlock(b.route);
    change(f);
    await assert.rejects(f.send(),/cancelled/);
    assert.equal(b.sent.length,0);
  }
});

test('auto, hidden, subframe, edited profile, nonplain and noninitial reads do not carry metadata',async()=>{
  for(const change of [f=>f.page.manual=false,f=>f.env.document.visibilityState='hidden',f=>f.env.top=false,
      f=>f.env.settings.glossary.push({source:'unused',target:'無'}),f=>f.owner.childNodes.push({}),f=>f.block.gap=null]){
    const b=bridge(), f=readBlock(b.route);
    change(f);await f.send();
    assert.equal(b.sent[0].pageLease,undefined);
    assert.equal(b.sent[0].pageUntil,undefined);
  }
});

test('only browser-owned visible, matching and nonprivate documents can identify an opening',async()=>{
  for(const [change,sender] of [
    [{},{tab:{id:1,active:false}}],[{},{tab:{id:1,active:true,incognito:true}}],[{},{frameId:1}],
    [{documentId},{documentId:'bogus'}],[{pageRun:2}],[{leaseRun:0}],[{leaseRun:1.5}],
    [{leaseRun:1e12}],[{leaseRun:'4'}],[{local:true}],[{prose:true}],[{priority:true}],
    [{text:source.padEnd(149,'a')+'b'}],[{glossary:[{source:'clock',target:'時鐘'}]}]
  ]){
    const b=bridge();
    await b.route({...base,opening:true,...change},sender);
    assert.equal(b.sent.length,1);
    assert.equal(b.sent[0].pageLease,undefined);
    assert.equal(b.sent[0].pageUntil,undefined);
  }
});

test('existing memo and provider routing do not depend on scheduling metadata',async()=>{
  const b=bridge();
  await Promise.all([b.route(base),b.route({...base,leaseRun:5})]);
  await b.route({...base,leaseRun:undefined});
  assert.equal(b.sent.length,1);
  for(const state of [{running:false},{drainingSession:'drain'},{captureRole:'shared'}]){
    const quiet=bridge({state});
    await quiet.route(base);
    assert.equal(quiet.sent[0].pageLease,undefined);
  }
  const cloud=bridge({settings:{cloudTranslation:{provider:'openai'}}});
  await cloud.route(base);
  assert.equal(cloud.sent.length,0);
  assert.deepEqual(cloud.provider,[source]);
});

test('single fallback and validation retry consume no second lease',async()=>{
  for(const error of ['PAGE_RETRY_SINGLE','翻譯服務回傳格式不正確']){
    const b=bridge({errors:[error]});
    await b.route({...base,opening:true,pageRun:4});
    assert.equal(b.sent.length,2);
    assert.equal(b.sent[0].pageLease,lease);
    assert.equal(b.sent[1].pageLease,undefined);
    assert.equal(b.sent[1].pageUntil,undefined);
  }
});

test('native queue consumes the original deadline and cancellation retires the request',async t=>{
  const b=bridge({hold:true});
  let now=43000;t.mock.method(Date,'now',()=>now);
  const fields=Object.freeze({pagePrompt:true,opening:true,text:source,direction:'en-zh',pageLease:lease});
  const jobs=Array.from({length:13},()=>b.desktop.request('translate',fields,4500).catch(e=>e.message));
  assert.equal(b.sent.length,12);
  now+=500;
  b.port.receive({id:1,ok:true,result:{text:'時鐘'}});
  await flush();
  assert.equal(b.sent.length,13);
  assert.ok(b.sent.every(m=>m.pageUntil===47500&&m.pageLease===lease));
  const off=b.desktop.cancelTranslations();
  b.port.receive({id:b.sent.at(-1).id,ok:true,result:{}});
  await off;
  assert.deepEqual((await Promise.all(jobs)).slice(1),Array(12).fill('TRANSLATION_DISABLED'));
  assert.equal(b.desktop.pending.size,0);
});
