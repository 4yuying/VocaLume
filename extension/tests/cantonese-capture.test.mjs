// Exercise the background message boundary without a browser, host or network.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as cloud from '../cloud-api.mjs';
import * as policy from '../translation-policy.mjs';
import * as taiwan from '../taiwan-chinese.mjs';
import * as glossary from '../youtube-glossary.mjs';
import {RecordingQueue} from '../recording-queue.mjs';
import {ResultGate} from '../stream-core.mjs';
import {CueCursor} from '../cue-cursor.mjs';
import {NativeCueTimeline} from '../youtube-cue.mjs';

function setup({speechMode='desktop',captionInput='auto',speechSource='yue',speechTarget='zh',speechToneMode,
 translationEnabled=true,capable=true,firstStarting=false,respond}={}){
 const saved={speechMode,translationEnabled,languageSettings:{speechSource,speechTarget},subtitleSettings:{captionMode:'realtime',captionInput,speechToneMode}};
 const operations=[],starts=[],changes=[],controls=[];
 let listener,client,streams=0;
 const toggle=on=>{
  saved.translationEnabled=on;
  for(const change of changes)change({translationEnabled:{newValue:on}},'local');
 };
 const chrome={
  storage:{local:{get:async()=>({...saved}),set:async()=>{}},onChanged:{addListener:f=>changes.push(f)}},
  tabs:{onRemoved:{addListener(){}},sendMessage:async()=>{}},
  offscreen:{hasDocument:async()=>true},
  tabCapture:{getMediaStreamId:async()=>{streams++;return 'fake';}},
  runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listener=f},
   sendMessage:async m=>{if(m.type==='offscreen-start')starts.push(m);if(m.type==='offscreen-glances')controls.push(m);return {ok:true};}}
 };
 class NativeClient{
  constructor(){client=this;}
  async request(op,fields){
   this.port??={};
   operations.push({op,fields});
   const response=respond?.(op,fields,toggle);
   if(response!==undefined)return response;
   if(op==='status')return {supportsTranscriptionOnly:capable};
   if(op==='init'&&firstStarting){firstStarting=false;toggle(true);return {role:'starting'};}
   return {};
  }
  close(){this.port=null;}
 }
 const source=readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(source,{...cloud,...policy,...taiwan,...glossary,NativeClient,RecordingQueue,ResultGate,CueCursor,NativeCueTimeline,
  chrome,AbortSignal,AbortController,URLSearchParams,Date,setTimeout:(f,ms)=>{if(ms===750)queueMicrotask(f);},clearTimeout(){}});
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));
 return {operations,starts,controls,event:value=>client.onEvent(value),get streams(){return streams;},call,toggle,
  disconnect(){client.close();client.onDisconnect();},
  worker:(op='init')=>call({type:'desktop-request',op,segment:'1:1',final:true},{url:chrome.runtime.getURL('offscreen.html')}),
  disable(){saved.extensionEnabled=false;for(const change of changes)change({extensionEnabled:{newValue:false}},'local');},
  start:()=>call({type:'subtitle-control',action:'start',tabId:7}),
  stop:()=>call({type:'subtitle-control',action:'stop'})};
}

for(const [speechSource,speechTarget] of [['yue','zh'],['ja','yue']]){
 for(const config of [{speechMode:'browser'},{captionInput:'youtube'}]){
  test(`reject unsupported Cantonese route before capture: ${speechSource}-${speechTarget} ${JSON.stringify(config)}`,async()=>{
   const h=setup({...config,speechSource,speechTarget});
   const response=await h.start();
   assert.equal(response.ok,false);
   assert.match(response.error,/廣東話/);
   assert.equal(h.streams,0);
   assert.equal(h.starts.length,0);
   assert.ok(!h.operations.some(m=>m.op==='init'));
  });
 }
 test(`desktop auto keeps ${speechSource}-${speechTarget} on audio, including transcription only`,async()=>{
  const h=setup({speechSource,speechTarget,translationEnabled:false});
  assert.equal((await h.start()).ok,true);
  const fields=h.operations.find(m=>m.op==='init').fields;
  assert.equal(fields.translationEnabled,false);
  assert.equal(fields.sourceLanguage,speechSource);
  assert.equal(fields.targetLanguage,speechTarget);
  assert.equal(h.starts[0].mode,'desktop');
  assert.equal((await h.call({type:'subtitles'},{tab:{id:7}})).text.captionInput,'audio');
  await h.stop();
 });
}

for(const [speechSource,speechTarget] of [['ja','zh'],['yue','zh'],['zh','yue']]){
 test(`desktop worker keeps ${speechSource}-${speechTarget} after an early reply or reconnection`,async()=>{
  const h=setup({speechSource,speechTarget,speechToneMode:speechSource==='ja'?'草':'invalid',respond(op,fields){
   if(op==='init'&&fields.early&&speechSource==='ja')return {role:'desktop',loading:true};
  }});
  assert.equal((await h.start()).ok,true);
  try{
   const owner=h.starts[0].session;
   const first=h.operations.find(m=>m.op==='init').fields;
   assert.equal(first.subscription,owner);
   assert.equal(first.speechToneMode,speechSource==='ja'?'草':'off');
   await h.call({type:'subtitle-reset'},{tab:{id:7}});
   for(const reconnect of [false,true]){
    if(reconnect)h.disconnect();
    assert.equal((await h.worker()).ok,true);
    const {op,fields}=h.operations.at(-1);
    assert.equal(op,'init');
    assert.equal(fields.subscription,undefined);
    assert.equal(fields.early,undefined);
    assert.equal(fields.failureOwner,owner);
    assert.equal(fields.retrySpeechToneMode,first.speechToneMode);
    assert.equal(fields.speechToneMode,undefined);
    assert.deepEqual([fields.sourceLanguage,fields.targetLanguage],[speechSource,speechTarget]);
   }
  }finally{await h.stop();}
 });
}

test('a cold or unreachable desktop does not imply an outdated App when starting transcription only',async()=>{
 for(const denied of [false,true]){
  const h=setup({translationEnabled:false,respond(op){
   if(op!=='status')return;
   if(denied)throw Error('Access to the specified native messaging host is forbidden.');
   return {captureActive:false,desktopUI:false};
  }});
  const reply=await h.start();
  assert.equal(reply.ok,false);
  assert.match(reply.error,/請先開啟 VocaLume 桌面 App/);
  assert.equal(h.operations.find(m=>m.op==='status')?.fields.launch,false);
  assert.ok(!h.operations.some(m=>m.op==='init'));
  assert.equal(h.streams,0);
  assert.equal(h.starts.length,0);
 }
});

test('unsupported transcription only cannot fall through to a translator or tab capture',async()=>{
 const h=setup({translationEnabled:false,capable:false});
 const reply=await h.start();
 assert.equal(reply.ok,false);
 assert.match(reply.error,/請更新桌面 App/);
 assert.equal(h.streams,0);
 assert.ok(!h.operations.some(m=>m.op==='init'));
});

// A retry must reflect current power, even while the claim is still pending.
test('turning translation on during startup drops the previous transcription-only flag on retry',async()=>{
 const h=setup({translationEnabled:false,firstStarting:true});
 assert.equal((await h.start()).ok,true);
 const requests=h.operations.filter(m=>m.op==='init');
 assert.ok(requests.length>=2);
 assert.equal(requests[0].fields.translationEnabled,false);
 assert.notEqual(requests.at(-1).fields.translationEnabled,false);
 await h.stop();
});

function deferred(){
 let resolve,reject;
 const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
 return {promise,resolve,reject};
}

test('turning translation off during startup applies to retry, worker init and final decode',async()=>{
 let first=true;
 const h=setup({respond(op,fields,toggle){
  if(op==='init'&&first){first=false;toggle(false);return {role:'starting'};}
  if(op==='decode')return {text:'',translated:'unexpected'};
 }});
 assert.equal((await h.start()).ok,true);
 assert.equal((await h.worker()).ok,true);
 const result=await h.worker('decode');
 assert.equal(result.ok,true);
 assert.equal(result.text.translated,'');
 const requests=h.operations.filter(m=>['init','decode'].includes(m.op));
 assert.deepEqual(requests.map(m=>m.fields.translationEnabled),[undefined,false,false,false]);
 assert.ok(!h.operations.some(m=>['translate','prepare-text','review'].includes(m.op)));
 await h.stop();
});

test('a completed claim on the wrong power setting is released before any tab audio',async()=>{
 const h=setup({respond(op,fields,toggle){
  if(op==='init'){toggle(false);return {role:'desktop'};}
 }});
 assert.equal((await h.start()).ok,false);
 assert.equal(h.streams,0);
 assert.equal(h.operations.filter(m=>m.op==='release-capture').length,1);
});

for(const outcome of ['success','failure','replacement'])test('late init never acknowledges ready after '+outcome,async()=>{
 const pending=deferred();
 let first=true;
 const h=setup({respond(op,fields){
  if(op==='init'&&!fields.early&&first){first=false;return pending.promise;}
 }});
 assert.equal((await h.start()).ok,true);
 const stale=h.worker();
 if(outcome==='replacement'){
  await h.stop();
  assert.equal((await h.start()).ok,true);
 }else h.toggle(false);
 if(outcome==='failure')pending.reject(new Error('init failed'));
 else pending.resolve({model:'obsolete'});
 const reply=await stale;
 assert.equal(reply.ok,false);
 if(outcome==='failure')assert.equal(reply.error,'init failed');
 assert.equal((await h.worker()).ok,true);
 await h.stop();
});

test('disconnect invalidates a pending status without poisoning the new connection',async()=>{
 const old=deferred(),fresh=deferred();
 let probes=0;
 const h=setup({translationEnabled:false,respond(op){
  if(op==='status'&&++probes>1)return probes===2?old.promise:fresh.promise;
 }});
 assert.equal((await h.start()).ok,true);
 h.disconnect();
 const stale=h.worker();
 h.disconnect();
 const a=h.worker(),b=h.worker();
 assert.equal(probes,3);
 fresh.resolve({supportsTranscriptionOnly:true});
 assert.equal((await a).ok,true);
 assert.equal((await b).ok,true);
 old.reject(new Error('old port'));
 assert.equal((await stale).ok,false);
 assert.equal((await h.worker()).ok,true);
 assert.equal(probes,3);
 assert.ok(h.operations.filter(m=>m.op==='init').every(m=>m.fields.translationEnabled===false));
 await h.stop();
});

test('a pending capability check cannot enable translation after another pause',async()=>{
 const status=deferred();
 const h=setup({respond:op=>op==='status'?status.promise:undefined});
 assert.equal((await h.start()).ok,true);
 h.toggle(false);h.toggle(true);h.toggle(false);
 const current=h.worker();
 status.resolve({supportsTranscriptionOnly:true});
 assert.equal((await current).ok,true);
 assert.equal(h.operations.filter(m=>m.op==='status').length,1);
 assert.ok(!h.operations.some(m=>m.fields.translationEnabled===true));
 assert.equal(h.operations.at(-1).fields.translationEnabled,false);
 await h.stop();
});

test('master off while probing prevents a late claim and any capture',async()=>{
 const entered=deferred(),status=deferred();
 const h=setup({translationEnabled:false,respond(op){
  if(op==='status'){entered.resolve();return status.promise;}
 }});
 const result=h.start();
 await entered.promise;
 h.disable();
 status.resolve({supportsTranscriptionOnly:true});
 assert.equal((await result).ok,false);
 assert.equal(h.streams,0);
 assert.ok(!h.operations.some(m=>m.op==='init'||m.op==='translate'));
});

test('a late positive capability from the old port never unlocks an unsupported replacement',async()=>{
 const pending=deferred();
 let probes=0;
 const h=setup({translationEnabled:false,respond(op){
  if(op==='status'&&++probes>1)return probes===2?pending.promise:{supportsTranscriptionOnly:false};
 }});
 assert.equal((await h.start()).ok,true);
 h.disconnect();
 const stale=h.worker();
 h.disconnect();
 assert.equal((await h.worker()).ok,false);
 pending.resolve({supportsTranscriptionOnly:true});
 assert.equal((await stale).ok,false);
 assert.equal((await h.worker('decode')).ok,false);
 assert.equal(h.operations.filter(m=>m.op==='init').length,1);
 assert.ok(!h.operations.some(m=>m.op==='decode'));
 await h.stop();
});

test('an init waiting behind a superseded transition must not report ready',async()=>{
 const status=deferred();
 const h=setup({respond:op=>op==='status'?status.promise:undefined});
 assert.equal((await h.start()).ok,true);
 h.toggle(false);
 const stale=h.worker();
 h.toggle(true);
 status.resolve({supportsTranscriptionOnly:true});
 assert.equal((await stale).ok,false);
 assert.equal((await h.worker()).ok,true);
 assert.equal(h.operations.filter(m=>m.op==='init'&&m.fields.translationEnabled===true).length,1);
 await h.stop();
});

test('a seek rotates caption ids while preserving the worker owner',async()=>{
 const pending=deferred();
 const h=setup({respond(op,fields){if(op==='init'&&!fields.early)return pending.promise;}});
 assert.equal((await h.start()).ok,true);
 const current=h.worker();
 assert.equal((await h.call({type:'subtitle-reset'},{tab:{id:7}})).ok,true);
 pending.resolve({model:'current'});
 const reply=await current;
 assert.equal(reply.ok,true);
 assert.equal(reply.text.model,'current');
 await h.stop();
});

test('replacement workers join a pending native init only on the same port',async()=>{
 const old=deferred(),fresh=deferred();
 let loads=0;
 const h=setup({respond(op,fields){
  if(op==='init'&&!fields.early)return ++loads===1?old.promise:fresh.promise;
 }});
 await h.start();
 const init=workerToken=>h.call({type:'desktop-request',op:'init',owner:h.starts[0].session,workerToken},
  {url:'chrome-extension://test/offscreen.html'});
 const a=init('old'),b=init('retry');
 assert.equal(loads,1);
 h.disconnect();
 const c=init('fresh');
 assert.equal(loads,2);
 old.resolve({model:'old'});
 assert.equal((await a).ok,false);
 assert.equal((await b).ok,false);
 const d=init('last');
 assert.equal(loads,2);
 fresh.resolve({model:'fresh'});
 assert.equal((await c).ok,false);
 assert.equal((await d).text.model,'fresh');
 await h.stop();
});

test('an old decode waiting for a power transition cannot run after worker replacement',async()=>{
 const status=deferred();
 const h=setup({respond:op=>op==='status'?status.promise:undefined});
 await h.start();
 const owner=h.starts[0].session;
 const send=(op,workerToken)=>h.call({type:'desktop-request',op,workerToken,owner,session:owner,segment:'1:1',final:true},
  {url:'chrome-extension://test/offscreen.html'});
 await send('init','old');
 h.toggle(false);
 const late=send('decode','old'),replacement=send('init','new');
 status.resolve({supportsTranscriptionOnly:true});
 assert.equal((await late).text.text,'');
 assert.equal((await replacement).ok,true);
 assert.equal(h.operations.some(m=>m.op==='decode'),false);
 await send('decode','new');
 assert.equal(h.operations.filter(m=>m.op==='decode').length,1);
 await h.stop();
});

test('only a matching live tab stops on a recognizer failure with no speech yet',async()=>{
 const h=setup({speechSource:'ja',captionInput:'audio',respond(op,fields){
  if(op==='init'&&fields.early)return {role:'desktop',loading:true};
 }});
 assert.equal((await h.start()).ok,true);
 assert.equal((await h.worker()).ok,true);
 const {failureOwner:subscription}=h.operations.at(-1).fields;
 assert.equal(subscription,h.starts[0].session);
 const health=async()=> (await h.call({type:'health'})).text;
 h.event({event:'recognizer-failed',subscription:'retired'});
 assert.equal((await health()).running,true);
 h.event({event:'recognizer-failed',subscription});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal((await health()).running,false);
 assert.match((await health()).lastError,/語音辨識/);
});

test('a seek preserves the native failure subscription through translation changes',async()=>{
 const h=setup({speechSource:'ja',captionInput:'audio',speechToneMode:'natural'});
 await h.start();
 const owner=h.starts[0].session;
 await h.call({type:'subtitle-reset'},{tab:{id:7}});
 h.toggle(false);await h.worker();
 h.toggle(true);await h.worker();
 const resume=h.operations.find(m=>m.fields.translationEnabled===true).fields;
 assert.equal(resume.subscription,owner);
 assert.equal(resume.retrySpeechToneMode,'natural');
 h.event({event:'recognizer-failed',subscription:owner});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal((await h.call({type:'health'})).text.running,false);
 assert.equal(h.operations.filter(m=>m.op==='stop').length,1);
});

test('a late desktop message cannot claim the current timeline or replacement owner',async()=>{
 const h=setup({speechSource:'ja',captionInput:'audio'});
 await h.start();
 const owner=h.starts[0].session;
 const send=op=>h.call({type:'desktop-request',op,owner,session:owner,segment:'1:1',final:true},
  {url:'chrome-extension://test/offscreen.html'});
 await h.call({type:'subtitle-reset'},{tab:{id:7}});
 assert.equal((await send('init')).ok,true);
 assert.equal((await send('decode')).text.text,'');
 await h.stop();await h.start();
 const count=h.operations.length;
 for(const op of ['init','decode'])assert.equal((await send(op)).ok,false);
 assert.equal(h.operations.length,count);
 assert.equal(h.operations.some(m=>m.op==='decode'),false);
 await h.stop();
});

test('pausing translations drops only optional guided reads after checking the capture owner',async()=>{
 const h=setup({speechSource:'ja',captionInput:'audio',respond(op,fields){
  if(op==='decode')return fields.glance&&fields.translationEnabled===false
   ?{text:'',translated:'',translationEnabled:false,transcriptionOnly:true}
   :{text:'声',translated:fields.translationEnabled===false?'':'聲音'};
 }});
 assert.equal((await h.start()).ok,true);
 const owner=h.starts[0].session;
 const read=extra=>h.call({type:'desktop-request',op:'decode',owner,session:owner,segment:'1:2',
  audio:'AAAAAA==',glance:true,guided:true,captureStartSample:0,captureEndSample:1,final:false,...extra},
  {url:'chrome-extension://test/offscreen.html'});
 const requests=()=>h.operations.filter(m=>m.op==='decode').map(m=>m.fields);
 try{
  assert.equal((await read()).text.text,'声');
  assert.equal(requests()[0].glance,true);
  h.toggle(false);
  const skipped=await read();
  assert.equal(skipped.ok,true);
  assert.deepEqual({...skipped.text},{text:'',translated:'',translationEnabled:false,transcriptionOnly:true});
  assert.equal(requests().length,1);
  assert.equal((await read({owner:'wrong'})).ok,false);
  assert.equal((await read({session:'stale'})).text.transcriptionOnly,undefined);
  assert.equal(requests().length,1);
  for(const extra of [{glance:false},{guided:false},{captureEndSample:undefined},{final:true}]){
   const result=await read(extra);
   assert.equal(result.text.text,'声');
   assert.equal(result.text.translated,'');
   assert.equal(requests().at(-1).glance,undefined);
   assert.equal(requests().at(-1).translationEnabled,false);
  }
  assert.equal(requests().length,5);
  h.toggle(true);
  assert.equal((await read({segment:'1:3'})).text.translated,'聲音');
  assert.equal(requests().length,6);
  assert.equal(requests().at(-1).glance,true);
 }finally{await h.stop();}
});

for(const capable of [false,true])test('resuming a source-only session uses the current desktop extra-read capability '+capable,async()=>{
 const h=setup({speechSource:'ja',captionInput:'audio',translationEnabled:false,respond(op,fields){
  if(op==='init')return {role:'desktop',supportsTranscriptionOnly:true,...(fields.translationEnabled===true&&capable&&{glances:true})};
 }});
 assert.equal((await h.start()).ok,true);
 try{
  const owner=h.starts[0].session;
  const ready=await h.call({type:'desktop-request',op:'init',workerToken:'asr',owner},{url:'chrome-extension://test/offscreen.html'});
  assert.equal(ready.ok,true);
  assert.equal(ready.text.glances,undefined);
  h.toggle(true);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.controls.length,1);
  const m=h.controls[0];
  assert.deepEqual({...m},{type:'offscreen-glances',owner,workerToken:'asr',revision:m.revision,enabled:capable});
  assert.ok(Number.isSafeInteger(m.revision)&&m.revision>0);
  h.toggle(false);
  assert.equal(h.controls.at(-1).enabled,false);
  assert.equal(h.controls.at(-1).revision,m.revision+1);
  assert.equal(h.starts.length,1);
 }finally{await h.stop();}
});

test('late desktop resume cannot turn extra reads back on after pausing again',async()=>{
 let release;
 const waiting=new Promise(resolve=>{release=resolve;});
 const h=setup({speechSource:'ja',captionInput:'audio',respond(op,fields){
  if(op==='init'&&fields.translationEnabled===true)return waiting;
  if(op==='init')return {role:'desktop',supportsTranscriptionOnly:true,glances:true};
 }});
 assert.equal((await h.start()).ok,true);
 try{
  const owner=h.starts[0].session;
  await h.call({type:'desktop-request',op:'init',workerToken:'a',owner},{url:'chrome-extension://test/offscreen.html'});
  h.toggle(false);await new Promise(resolve=>setImmediate(resolve));
  h.toggle(true);await new Promise(resolve=>setImmediate(resolve));
  assert.ok(h.operations.some(m=>m.op==='init'&&m.fields.translationEnabled===true));
  h.toggle(false);release({glances:true});await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(h.controls.map(m=>m.enabled),[false,false]);
  assert.equal(h.controls[1].revision,h.controls[0].revision+2);
 }finally{release({});await h.stop();}
});
