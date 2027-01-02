import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {SpeechResultFilter,cleanText} from '../stream-core.mjs';
import {Agreement,DecodeQueue,Measurements,Resampler,SpeechGain,SpeechWindows} from '../streaming.mjs';
import {PreviewBudget} from '../preview-budget.mjs';

const read=name=>fs.readFileSync(new URL('../'+name,import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
const flush=()=>new Promise(resolve=>setImmediate(resolve));

/** The production capture document with its parts recorded. Its browser does not
 * start any sound output before a tab is captured. */
function documentOf({capture=async()=>{},loadWorklet=()=>{},resumeTab=()=>{},closeContext=()=>{}}={}){
 let listener;const contexts=[],workers=[],timers=[],captured=[],tracks=[];
 class Worker{constructor(url){this.url=url;this.posts=[];workers.push(this);}postMessage(m){this.posts.push(m);}terminate(){this.ended=true;}}
 class AudioContext{
  constructor(){this.sampleRate=48000;this.currentTime=0;this.audioWorklet={addModule:async()=>{this.modules=(this.modules||0)+1;return loadWorklet();}};contexts.push(this);}
  resume(){return captured.includes('asked')?Promise.resolve(resumeTab(this)):new Promise(()=>{});}
  createMediaStreamSource(stream){return this.source={stream,connect(){},disconnect(){this.detached=true;}};}
  createGain(){return this.playback={gain:{value:1,cancelAndHoldAtTime(){},linearRampToValueAtTime(v){this.value=v;}},connect(){},disconnect(){this.detached=true;}};}
  async close(){const wait=closeContext(this);if(wait)await wait;this.closed=true;}
 }
 class AudioWorkletNode{constructor(context){this.context=context;this.port={};}connect(){}disconnect(){}}
 const chrome={runtime:{id:'test',getURL:p=>p,sendMessage:async()=>({ok:true}),onMessage:{addListener:f=>listener=f}}};
 vm.runInNewContext(read('offscreen.js'),{chrome,Worker,DesktopWorker:class extends Worker{constructor(){super('speech-desktop');}},AudioContext,AudioWorkletNode,
  navigator:{mediaDevices:{getUserMedia:async()=>{
   captured.push('asked');
   const track={readyState:'live',stop(){this.readyState='ended';captured.push('stopped');}};
   tracks.push(track);await capture();return {getTracks:()=>[track],getAudioTracks:()=>[track]};
  }}},
  SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,Date,performance,Float32Array,setInterval:()=>1,clearInterval(){},
  setTimeout:(run,ms)=>{const timer={run,ms};timers.push(timer);return timer;},clearTimeout:timer=>{if(timer)timer.cleared=true;}});
 const call=(m,sender={id:'test'})=>new Promise(resolve=>listener(m,sender,resolve));
 return {call,contexts,workers,timers,captured,tracks,vads:()=>workers.filter(w=>w.url.startsWith('vad'))};
}
const start={type:'offscreen-start',session:'one',streamId:'test',mode:'desktop',recording:true};

test('the sound output and the voice detector open before the capture and are used by it',async()=>{
 const d=documentOf();
 await d.call({type:'offscreen-prepare'});await d.call({type:'offscreen-prepare'});await flush();
 assert.equal(d.contexts.length,1);
 assert.deepEqual(d.vads().map(w=>w.posts.map(m=>m.type)),[['load']]);
 assert.deepEqual(d.captured,[],'nothing is captured by the preparation');
 assert.equal((await d.call(start)).ok,true);
 assert.equal(d.contexts.length,1);assert.equal(d.contexts[0].modules,1);
 assert.deepEqual(d.vads().map(w=>w.posts.map(m=>m.type)),[['load','init']]);
 // The time limit belonged to the preparation alone.
 const limit=d.timers.find(t=>t.ms===20000);assert.equal(limit.cleared,true);
 await d.call({type:'offscreen-prepare'});assert.equal(d.contexts.length,1,'a running capture prepares nothing');
 await d.call({type:'offscreen-stop',owner:'one'});
 assert.equal(d.contexts[0].closed,true);assert.equal(d.vads()[0].ended,true);
 // The next capture works without a preparation too.
 assert.equal((await d.call({...start,session:'two'})).ok,true);
 assert.equal(d.contexts.length,2);assert.deepEqual(d.vads()[1].posts.map(m=>m.type),['init']);
});

for(const always of [false,true])test('a rejected preparation leaves one normal tab attempt (persistent failure: '+always+')',async()=>{
 let loads=0;
 const d=documentOf({loadWorklet:()=>{if(++loads===1||always)throw Error('module unavailable');}});
 await d.call({type:'offscreen-prepare',owner:'one'});await flush();
 assert.deepEqual(d.captured,[]);
 assert.equal(d.contexts[0].closed,true);
 assert.equal(d.vads()[0].ended,true);
 assert.equal(d.timers.find(t=>t.ms===20000).cleared,true);
 const reply=await d.call(start);
 assert.equal(loads,2);
 assert.equal(reply.ok,!always);
 if(always){
  assert.deepEqual(d.captured,['asked','stopped']);
  assert.equal(d.contexts[1].closed,true);
 }else{
  assert.deepEqual(d.captured,['asked']);
  assert.deepEqual(d.vads()[1].posts.map(m=>m.type),['init']);
  await d.call({type:'offscreen-stop',owner:'one'});
 }
});

test('a late worklet rejection cannot discard another preparation',async()=>{
 let reject,loads=0;
 const first=new Promise((_,fail)=>{reject=fail;});
 const d=documentOf({loadWorklet:()=>++loads===1?first:undefined});
 await d.call({type:'offscreen-prepare',owner:'old'});
 await d.call({type:'offscreen-stop',owner:'old'});
 await d.call({type:'offscreen-prepare',owner:'one'});
 reject(Error('stale'));await flush();
 assert.deepEqual(d.captured,[]);
 assert.ok(!d.contexts[1].closed&&!d.vads()[1].ended);
 assert.equal((await d.call(start)).ok,true);
 assert.equal(loads,2);
 await d.call({type:'offscreen-stop',owner:'one'});
});

for(const scenario of ['transient','persistent','cancel'])test('worklet fails while awaiting tab sound: '+scenario,async()=>{
 let failFirst,grantFirst,loads=0,asks=0;
 const worklet=new Promise((_,reject)=>{failFirst=reject;});
 const audio=new Promise(resolve=>{grantFirst=resolve;});
 const d=documentOf({
  capture:()=>++asks===1?audio:undefined,
  loadWorklet:()=>{
   if(++loads===1)return worklet;
   if(scenario==='persistent')throw Error('module still unavailable');
  }
 });
 await d.call({type:'offscreen-prepare',owner:'one'});
 const opening=d.call(start);await flush();
 assert.deepEqual(d.captured,['asked']);
 if(scenario==='cancel'){
  assert.equal((await d.call({type:'offscreen-stop',owner:'one',drain:true})).ok,true);
  assert.equal((await opening).ok,false);
  assert.equal((await d.call({...start,session:'two'})).ok,true);
 }
 failFirst(Error('module rejected'));await flush();
 grantFirst();await flush();
 assert.equal(d.contexts[0].closed,true);
 assert.equal(loads,2);
 assert.equal(d.contexts.length,2);
 if(scenario==='cancel'){
  assert.deepEqual(d.captured,['asked','asked','stopped']);
  assert.deepEqual(d.tracks.map(t=>t.readyState),['ended','live']);
  assert.ok(d.vads()[0].ended&&!d.vads()[1].ended&&!d.contexts[1].closed);
  assert.equal((await d.call({type:'offscreen-stop',owner:'one'})).stale,true);
  await d.call({type:'offscreen-stop',owner:'two'});
 }else{
  assert.equal(asks,1,'reuse the granted track');
  const answer=await opening;
  assert.equal(answer.ok,scenario==='transient');
  assert.equal(d.vads().length,1);
  if(scenario==='transient'){
   assert.deepEqual(d.captured,['asked']);
   assert.deepEqual(d.vads()[0].posts.map(m=>m.type),['load','init']);
   assert.ok(!d.contexts[1].closed);
   await d.call({type:'offscreen-stop',owner:'one'});
  }else assert.match(answer.error,/module still unavailable/);
  assert.deepEqual(d.captured,['asked','stopped']);
  assert.equal(d.vads()[0].ended,true);
 }
 assert.equal(d.contexts[1].closed,true);
});

for(const scenario of ['normal','recover','resuming','persistent','security','stop','timeout','ended','ending','stop-closing','timeout-retry','ended-retry']){
 test('prepared module settles after tab permission: '+scenario,async()=>{
  let resolveFirst,rejectFirst,release,finishRetry,loads=0;
  const first=new Promise((resolve,reject)=>{resolveFirst=resolve;rejectFirst=reject;});
  const wait=new Promise(resolve=>{release=resolve;});
  const retry=new Promise(resolve=>{finishRetry=resolve;});
  const d=documentOf({
   loadWorklet:()=>{
    if(++loads===1)return first;
    if(scenario==='persistent')throw Error('second failure');
    if(scenario.endsWith('-retry'))return retry;
   },
   resumeTab:ctx=>scenario==='resuming'&&ctx===d.contexts[0]?wait:undefined,
   closeContext:ctx=>scenario==='stop-closing'&&ctx===d.contexts[0]?wait:undefined
  });
  await d.call({type:'offscreen-prepare',owner:'one'});
  const opening=d.call({...start,tabId:9});await flush();
  const initial=d.contexts[0],track=d.tracks[0],timer=d.timers.find(t=>t.ms===10000);
  assert.equal(typeof track.onended,'function');
  if(scenario!=='resuming')assert.ok(initial.source);
  const stop=()=>d.call({type:'offscreen-stop',owner:'one',drain:true});
  const end=()=>{track.readyState='ended';track.onended();};
  if(scenario==='recover'){
   const muted=await d.call({type:'tab-playback',action:'set',level:0,session:'one',tabId:9},{id:'test',url:'popup.html'});
   assert.equal(muted.ok,true);
  }
  if(scenario==='stop')await stop();
  if(scenario==='timeout')timer.run();
  if(scenario==='ended')end();
  if(scenario==='ending')track.readyState='ended'; // onended queued, not delivered yet
  if(['stop','timeout','ended'].includes(scenario))assert.equal((await opening).ok,false);
  if(scenario==='normal')resolveFirst();
  else rejectFirst(Object.assign(Error('first failure'),{name:scenario==='security'?'SecurityError':'AbortError'}));
  await flush();
  if(scenario==='stop-closing'){
   assert.equal(d.contexts.length,1);assert.equal(track.readyState,'live');
   await stop();
  }
  if(scenario.endsWith('-retry')){
   assert.equal(loads,2);assert.equal(timer.cleared,undefined);
   if(scenario==='timeout-retry')timer.run();else end();
   assert.equal((await opening).ok,false);
  }
  release();finishRetry();await flush();
  const answer=await opening;
  const ok=['normal','recover','resuming'].includes(scenario);
  const rebuilt=scenario.endsWith('-retry')||['recover','resuming','persistent'].includes(scenario);
  assert.equal(answer.ok,ok);
  if(scenario==='persistent')assert.match(answer.error,/second failure/);
  if(scenario.startsWith('timeout'))assert.match(answer.error,/逾時/);
  assert.equal(loads,rebuilt?2:1);assert.equal(d.contexts.length,loads);
  assert.equal(d.tracks.length,1);assert.equal(d.vads().length,1);
  assert.equal(d.timers.filter(t=>t.ms===10000).length,1);assert.equal(timer.cleared,true);
  if(rebuilt){
   assert.equal(initial.closed,true);
   assert.ok(initial.source.detached&&initial.playback.detached);
   assert.equal(initial.source.stream,d.contexts[1].source.stream);
  }
  if(scenario==='recover')assert.equal(d.contexts[1].playback.gain.value,0);
  if(ok){
   assert.equal(track.readyState,'live');
   assert.deepEqual(d.vads()[0].posts.map(m=>m.type),['load','init']);
   await d.call({type:'offscreen-stop',owner:'one'});
  }else assert.deepEqual(d.vads()[0].posts.map(m=>m.type),['load']);
  assert.deepEqual(d.captured,['asked','stopped']);
  assert.ok(d.contexts.every(c=>c.closed)&&d.vads()[0].ended);
 });
}

test('only the current warmup owner can discard an unused graph after a stream ID failure',async()=>{
 const d=documentOf();
 await d.call({type:'offscreen-prepare',owner:'old'});
 await d.call({type:'offscreen-prepare',owner:'new'});
 assert.equal(d.contexts.length,1);assert.equal(d.vads().length,1);
 assert.equal((await d.call({type:'offscreen-stop',owner:'old'})).stale,true);
 assert.ok(!d.contexts[0].closed&&!d.vads()[0].ended);
 assert.equal((await d.call({type:'offscreen-stop',owner:'new'})).ok,true);
 assert.equal(d.contexts[0].closed,true);assert.equal(d.vads()[0].ended,true);
 assert.equal(d.timers.find(t=>t.ms===20000).cleared,true);
 assert.deepEqual(d.captured,[]);
});

test('a preparation that no capture uses is closed again',async()=>{
 const d=documentOf();
 await d.call({type:'offscreen-prepare'},{id:'another extension'});assert.equal(d.contexts.length,0);
 await d.call({type:'offscreen-prepare'});
 d.timers.find(t=>t.ms===20000).run();
 assert.equal(d.contexts[0].closed,true);assert.equal(d.vads()[0].ended,true);
 // A tab that cannot be captured closes what was prepared for it.
 const refused=documentOf({capture:async()=>{throw Error('no permission');}});
 await refused.call({type:'offscreen-prepare'});
 assert.equal((await refused.call(start)).ok,false);
 assert.equal(refused.contexts[0].closed,true);assert.equal(refused.vads()[0].ended,true);
});

test('the voice detector loads its model once, and an init reports a model that cannot load',async()=>{
 const run=failures=>{
  const posted=[],asked=[];
  const worker={};
  class Tensor{constructor(_type,data){this.data=data;}dispose(){}}
  const ort={env:{wasm:{}},Tensor,InferenceSession:{create:async url=>{asked.push(url);if(asked.length<=failures)throw Error('no model');return {run:async()=>({output:new Tensor('',[0]),stateN:new Tensor('',[])})};}}};
  vm.runInNewContext(read('vad-worker.js').replaceAll('import.meta.url','"https://test/"'),{ort,self:worker,postMessage:m=>posted.push(m),URL,Float32Array,BigInt64Array,performance,Resampler,SpeechWindows,SpeechGain});
  return {posted,asked,wasm:ort.env.wasm,say:async m=>{worker.onmessage({data:m});for(let i=0;i<5;i++)await flush();}};
 };
 const init={type:'init',epoch:0,origin:0,rate:48000,desktop:true};
 const fine=run(0);await fine.say({type:'load'});assert.deepEqual(fine.posted,[]);await fine.say(init);
 assert.equal(fine.asked.length,1);assert.equal(fine.posted.at(-1).type,'ready');
 assert.equal(fine.wasm.wasmPaths,'https://test/reader/vendor/ort/');
 assert.equal(fine.wasm.numThreads,1);
 assert.equal(fine.wasm.wasmBinary,undefined);
 const second=run(1);await second.say({type:'load'});await second.say(init);
 assert.equal(second.asked.length,2);assert.equal(second.posted.at(-1).type,'ready');
 const broken=run(2);await broken.say({type:'load'});assert.deepEqual(broken.posted,[]);await broken.say(init);
 assert.equal(broken.posted.at(-1).type,'error');
});


test('only 48 kHz Japanese desktop tab capture requests the speech low pass',async()=>{
 for(const [mode,sourceLanguage,expected]of [['desktop','ja',true],['desktop','ko',false],['desktop','en',false],['local','ja',false]]){
  const d=documentOf();assert.equal((await d.call({...start,mode,sourceLanguage})).ok,true);
  const init=d.vads()[0].posts.find(m=>m.type==='init');
  assert.equal(init.rate,48000);assert.equal(init.speechLowpass,expected);
  await d.call({type:'offscreen-stop',owner:'one'});
 }
});
