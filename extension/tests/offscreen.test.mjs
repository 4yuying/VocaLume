import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {SpeechResultFilter,cleanText} from '../stream-core.mjs';
import {Agreement,DecodeQueue,Measurements} from '../streaming.mjs';
import {PreviewBudget} from '../preview-budget.mjs';
test('real controller forwards partial before final and rejects partial after seek/reset',async()=>{
 let listener;const workers=[],messages=[];
 class Worker{constructor(url){this.url=url;workers.push(this);}postMessage(){}terminate(){}}
 class AudioContext{constructor(){this.sampleRate=48000;this.audioWorklet={addModule:async()=>{}};}resume(){}createMediaStreamSource(){return {connect(){},disconnect(){}};}close(){return Promise.resolve();}}
 class AudioWorkletNode{constructor(){this.port={};}connect(){}disconnect(){}}
 const track={stop(){}};
 const chrome={runtime:{sendMessage:async m=>messages.push(m),onMessage:{addListener:f=>listener=f}}};
 const src=fs.readFileSync(new URL('../offscreen.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(src,{chrome,Worker,AudioContext,AudioWorkletNode,navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}},SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,Date,performance,setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){}});
 const call=m=>new Promise(r=>listener(m,{},r));
 await call({type:'offscreen-start',session:'one',streamId:'test'});
 const asr=workers.find(w=>w.url.startsWith('speech')),vad=workers.find(w=>w.url.startsWith('vad'));
 asr.onmessage({data:{type:'ready',model:'test',dtype:'fp32'}});vad.onmessage({data:{type:'ready'}});
 const job={id:1,epoch:0,audio:new Float32Array(16000),audioEndAt:Date.now(),speechAt:Date.now()-1000,voicedSeconds:1,sampleCount:16000};
 vad.onmessage({data:{type:'segment',job}});
 asr.onmessage({data:{type:'partial',id:1,text:'こんにちは皆さん'}});
 assert.equal(messages.at(-1).type,'speech-result');assert.equal(messages.at(-1).partial,true);
 const count=messages.filter(m=>m.type==='speech-result').length;
 await call({type:'offscreen-reset',session:'two'});
 asr.onmessage({data:{type:'partial',id:1,text:'古い字幕です'}});
 asr.onmessage({data:{type:'result',id:1,text:'古い字幕です'}});
 assert.equal(messages.filter(m=>m.type==='speech-result').length,count);
 await call({type:'offscreen-stop'});
});

test('live desktop pressure updates suppress only rolling decodes and survive an older reply',async()=>{
 let listener,capture;const workers=[];
 class Worker{constructor(url){this.url=url;this.posts=[];workers.push(this);}postMessage(m){this.posts.push(m);}terminate(){}}
 class AudioContext{constructor(){this.sampleRate=48000;this.audioWorklet={addModule:async()=>{}};}resume(){}createMediaStreamSource(){return {connect(){},disconnect(){}};}close(){return Promise.resolve();}}
 class AudioWorkletNode{constructor(){this.port={};capture=this;}connect(){}disconnect(){}}
 const track={stop(){}};
 const chrome={runtime:{id:'test',sendMessage:async()=>({ok:true}),onMessage:{addListener:f=>listener=f}}};
 const src=fs.readFileSync(new URL('../offscreen.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 let now=0;
 vm.runInNewContext(src,{chrome,Worker,DesktopWorker:class extends Worker{constructor(){super('speech-desktop');}},AudioContext,AudioWorkletNode,navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}},SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,Date,performance:{now:()=>now},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){}});
 const call=m=>new Promise(r=>listener(m,{},r));
 const critical={previewsPaused:true,previewFloorMs:2500,previewDutyCycle:.25};
 const nominal={previewsPaused:false,previewFloorMs:0,previewDutyCycle:.85};
 await call({type:'offscreen-start',session:'one',streamId:'test',mode:'desktop',performance:critical});
 const [vad,asr]=workers;
 await asr.onmessage({data:{type:'ready',model:'test'}});
 vad.onmessage({data:{type:'ready'}});
 capture.port.onmessage({data:new Float32Array(2048)});
 assert.equal(vad.posts.at(-1).allowPreview,false,'pressure is enforced before the worker allocates PCM');
 vad.onmessage({data:{type:'processed',epoch:1,probability:.9,vadMs:1}});
 const job=(id,final)=>({id,utteranceId:id,final,epoch:1,audio:new Float32Array(16000),audioEndAt:Date.now(),speechAt:Date.now()-1000,voicedSeconds:1,sampleCount:16000});
 const submit=(id,final)=>vad.onmessage({data:{type:'segment',job:job(id,final)}});
 const push=(session,performance)=>listener({type:'offscreen-performance',session,performance},{id:'test'},()=>{});
 const decoded=()=>asr.posts.filter(m=>m.type==='decode').map(m=>m.id);
 push('previous',nominal);
 submit(1,false);assert.deepEqual(decoded(),[]);
 submit(2,true);assert.deepEqual(decoded(),[2]);
 push('one',nominal);
 capture.port.onmessage({data:new Float32Array(2048)});
 assert.equal(vad.posts.at(-1).allowPreview,false,'do not snapshot while a final is in flight');
 vad.onmessage({data:{type:'processed',epoch:1,probability:.9,vadMs:1}});
 now=50;
 await asr.onmessage({data:{type:'result',id:2,text:'次の文です',performance:critical}});
 capture.port.onmessage({data:new Float32Array(2048)});
 assert.equal(vad.posts.at(-1).allowPreview,true);
 submit(3,false);assert.deepEqual(decoded(),[2,3]);
 await call({type:'offscreen-stop'});
});

for(const recording of [true,false])test(`what is said while the App loads its models is ${recording?'kept in order':'kept while it is fresh'}`,async()=>{
 let listener,capture;const workers=[],sent=[];
 class Worker{constructor(url){this.url=url;this.posts=[];workers.push(this);}postMessage(m){this.posts.push(m);}terminate(){}}
 class AudioContext{constructor(){this.sampleRate=48000;this.audioWorklet={addModule:async()=>{}};}resume(){}createMediaStreamSource(){return {connect(){},disconnect(){}};}close(){return Promise.resolve();}}
 class AudioWorkletNode{constructor(){this.port={};capture=this;}connect(){}disconnect(){}}
 const track={stop(){}};
 const chrome={runtime:{id:'test',sendMessage:async m=>{sent.push(m);return {ok:true};},onMessage:{addListener:f=>listener=f}}};
 const src=fs.readFileSync(new URL('../offscreen.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(src,{chrome,Worker,DesktopWorker:class extends Worker{constructor(){super('speech-desktop');}},AudioContext,AudioWorkletNode,navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}},SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,Date,performance,setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){}});
 const call=m=>new Promise(r=>listener(m,{},r));
 await call({type:'offscreen-start',session:'one',streamId:'test',mode:'desktop',recording});
 const [vad,asr]=workers,packet=()=>capture.port.onmessage({data:new Float32Array(2048)});
 packet();assert.equal(vad.posts.some(m=>m.type==='audio'),false,'the detector is not ready yet');
 vad.onmessage({data:{type:'ready'}});
 packet();
 assert.equal(vad.posts.at(-1).type,'audio','listening starts before the recognizer is ready');
 assert.equal(vad.posts.at(-1).allowPreview,false);
 assert.notEqual(sent.findLast(m=>m.type==='model-status').text,'人聲偵測已就緒');
 vad.onmessage({data:{type:'processed',epoch:1,probability:.9,vadMs:1}});
 const say=(id,ago)=>vad.onmessage({data:{type:'segment',job:{id,utteranceId:id,final:true,epoch:1,audio:new Float32Array(16000),audioEndAt:Date.now()-ago,speechAt:Date.now()-ago-1000,voicedSeconds:1,sampleCount:16000}}});
 say(1,9000);say(2,6000);say(3,1000);
 const decoded=()=>asr.posts.filter(m=>m.type==='decode').map(m=>m.id);
 assert.deepEqual(decoded(),[]);
 await asr.onmessage({data:{type:'ready',model:'test'}});
 for(const id of recording?[1,2,3]:[3]){
  assert.equal(decoded().at(-1),id);
  await asr.onmessage({data:{type:'result',id,text:'原文'}});
 }
 assert.deepEqual(decoded(),recording?[1,2,3]:[3]);
});
for(const mode of ['browser','desktop']) test(`recording retries retained audio across decoder recovery (${mode})`,async()=>{
 let listener,capture;const workers=[],messages=[],timers=[];
 class Worker{constructor(url){this.url=url;workers.push(this);}postMessage(m){this.sent=m;}terminate(){}}
 class AudioContext{constructor(){this.sampleRate=48000;this.audioWorklet={addModule:async()=>{}};}resume(){}createMediaStreamSource(){return {connect(){},disconnect(){}};}close(){return Promise.resolve();}}
 class AudioWorkletNode{constructor(){this.port={};capture=this;}connect(){}disconnect(){}}
 const track={stop(){}};
 const chrome={runtime:{sendMessage:async m=>messages.push(m),onMessage:{addListener:f=>listener=f}}};
 const src=fs.readFileSync(new URL('../offscreen.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(src,{chrome,Worker,DesktopWorker:class extends Worker{constructor(){super('speech-desktop');}},AudioContext,AudioWorkletNode,navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}},SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,Date,performance,setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length;},clearTimeout(){},setInterval:()=>1,clearInterval(){}});
 const call=m=>new Promise(r=>listener(m,{},r));
 await call({type:'offscreen-start',session:'one',streamId:'test',recording:true,mode});
 const asr=workers.find(w=>w.url.startsWith('speech')),vad=workers.find(w=>w.url.startsWith('vad'));
 asr.onmessage({data:{type:'ready',model:'test',dtype:'fp32'}});vad.onmessage({data:{type:'ready'}});
 capture.port.onmessage({data:new Float32Array(1024).fill(.1)});
 vad.onmessage({data:{type:'processed',probability:.9,vadMs:1}});
 const job={id:1,utteranceId:1,final:true,epoch:1,audio:new Float32Array(16000).fill(.1),audioEndAt:Date.now(),speechAt:Date.now()-1000,voicedSeconds:1,sampleCount:16000};
 vad.onmessage({data:{type:'segment',job}});
 timers.filter(t=>t.ms===(mode==='desktop'?60000:15000)).at(-1).fn();
 timers.filter(t=>t.ms===250).at(-1).fn();
 const replacement=workers.filter(w=>w.url.startsWith('speech')).at(-1);assert.notEqual(replacement,asr);
 capture.port.onmessage({data:new Float32Array(1024).fill(.1)});
 assert.equal(vad.sent.type,'audio');
 vad.onmessage({data:{type:'processed',probability:.9,vadMs:1}});
 vad.onmessage({data:{type:'segment',job:{...job,id:2,audio:job.audio.slice()}}});
 replacement.onmessage({data:{type:'ready',model:'test',dtype:'fp32'}});
 assert.equal(replacement.sent.id,1);
 assert.equal(replacement.sent.audio.length,16000,'recovery must not merge distinct cue IDs');
 if(mode==='desktop'){
  // Speech keeps changing while the current recognition runs. Retain only the
  // newest rolling preview and start it as soon as the busy result returns.
  vad.onmessage({data:{type:'segment',job:{...job,id:3,utteranceId:3,final:false,sampleCount:20000}}});
  assert.equal(replacement.sent.id,1);
 }
 // Real audio keeps arriving during recovery, including before the retry completes.
 capture.port.onmessage({data:new Float32Array(1024).fill(.1)});
 await replacement.onmessage({data:{type:'result',id:1,text:'こんにちは皆さん'}});
 assert.equal(replacement.sent.id,2);assert.equal(messages.some(m=>m.type==='speech-error'),false);
 if(mode==='desktop'){
  await replacement.onmessage({data:{type:'result',id:2,text:'次の文です'}});
  // No new VAD tick is required after the busy decode completes.
  assert.equal(replacement.sent.id,3);
  await replacement.onmessage({data:{type:'result',id:3,text:'次の文です'}});
 }
 await call({type:'offscreen-stop'});
});

for(const failedDelivery of [false,true]) test(`stop drains queued speech and final audio before acknowledging (delivery failure: ${failedDelivery})`,async()=>{
 let listener,capture,releaseDelivery;const workers=[],messages=[];let stopped=0,delivering=0;
 class Worker{constructor(url){this.url=url;this.posts=[];workers.push(this);}postMessage(m){this.posts.push(m);}terminate(){this.terminated=true;}}
 class AudioContext{constructor(){this.sampleRate=48000;this.audioWorklet={addModule:async()=>{}};}resume(){}createMediaStreamSource(){return {connect(){},disconnect(){}};}close(){return Promise.resolve();}}
 class AudioWorkletNode{constructor(){this.port={postMessage:m=>{this.command=m;}};capture=this;}connect(){}disconnect(){}}
 const track={stop(){stopped++;}};
 const chrome={runtime:{sendMessage:async m=>{messages.push(m);if(m.type==='speech-result'&&m.final){delivering++;if(delivering===3){await new Promise(r=>releaseDelivery=r);if(failedDelivery)throw new Error('connection lost');}}return {ok:true};},onMessage:{addListener:f=>listener=f}}};
 const src=fs.readFileSync(new URL('../offscreen.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(src,{chrome,Worker,AudioContext,AudioWorkletNode,navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}},SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,Date,performance,setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){}});
 const call=m=>new Promise(r=>listener(m,{},r));
 await call({type:'offscreen-start',session:'drain',streamId:'test',recording:true});
 const asr=workers[1],vad=workers[0];
 await asr.onmessage({data:{type:'ready',model:'test'}});vad.onmessage({data:{type:'ready'}});
 capture.port.onmessage({data:new Float32Array(1024).fill(.1)});
 vad.onmessage({data:{type:'processed',epoch:1,probability:.9,vadMs:1}});
 const job=id=>({id,utteranceId:id,final:true,utteranceEnd:true,epoch:1,audio:new Float32Array(16000).fill(.1),audioEndAt:Date.now(),speechAt:Date.now()-1000,voicedSeconds:1,sampleCount:16000});
 vad.onmessage({data:{type:'segment',job:job(1)}});vad.onmessage({data:{type:'segment',job:job(2)}});
 let done=false;const stopping=call({type:'offscreen-stop',drain:true}).then(r=>{done=true;return r;});
 assert.ok(stopped>0);assert.equal(asr.terminated,undefined);assert.equal(capture.command.type,'flush');
 capture.port.onmessage({data:new Float32Array(128).fill(.1)});
 capture.port.onmessage({data:{type:'flushed'}});
 assert.equal(vad.posts.at(-1).type,'audio');
 vad.onmessage({data:{type:'processed',epoch:1,probability:.9,vadMs:1}});
 assert.equal(vad.posts.at(-1).type,'flush');
 vad.onmessage({data:{type:'segment',job:job(3)}});vad.onmessage({data:{type:'flushed',epoch:1}});
 await asr.onmessage({data:{type:'result',id:1,text:'今日はいい天気ですね'}});
 assert.equal(asr.posts.at(-1).id,2);assert.equal(done,false);
 await asr.onmessage({data:{type:'result',id:2,text:'明日は学校に行きます'}});
 assert.equal(asr.posts.at(-1).id,3);
 const final=asr.onmessage({data:{type:'result',id:3,text:'また来週会いましょう'}});
 await Promise.resolve();assert.equal(done,false);assert.equal(asr.terminated,undefined);
 releaseDelivery();await final;const result=await stopping;
 assert.equal(result.ok,!failedDelivery);assert.equal(asr.terminated,true);assert.equal(delivering,3);
 if(failedDelivery)assert.match(result.error,/傳送失敗/);
});

test('a single guided first read is gated by language, desktop budget and power state',async()=>{
 let listener,capture;const workers=[];
 class Worker{constructor(url){this.url=url;this.posts=[];workers.push(this);}postMessage(m){this.posts.push(m);}terminate(){}}
 class AudioContext{constructor(){this.sampleRate=48000;this.audioWorklet={addModule:async()=>{}};}resume(){}createMediaStreamSource(){return {connect(){},disconnect(){}};}close(){return Promise.resolve();}}
 class AudioWorkletNode{constructor(){this.port={};capture=this;}connect(){}disconnect(){}}
 const track={stop(){}};
 const chrome={runtime:{id:'test',sendMessage:async()=>({ok:true}),onMessage:{addListener:f=>listener=f}}};
 const src=fs.readFileSync(new URL('../offscreen.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 let now=0;
 vm.runInNewContext(src,{chrome,Worker,DesktopWorker:class extends Worker{constructor(){super('speech-desktop');}},AudioContext,AudioWorkletNode,navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}},SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,Date,performance:{now:()=>now},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){}});
 const call=m=>new Promise(r=>listener(m,{},r));
 const nominal={previewsPaused:false,thermalState:'nominal',speedLimit:100,lowPowerMode:false,
  coolingDown:false,memoryPressure:'nominal',previewFloorMs:0,previewDutyCycle:.85};
 for(const [sourceLanguage,config,expected]of [
  ['ja',{},true],['ja',{memoryPressure:'warning',previewFloorMs:1500},true],
  ['en',{},false],['auto',{},false],['ja',{speedLimit:80},false],['ja',{lowPowerMode:true},false],
  ['ja',{coolingDown:true},false],['ja',{previewsPaused:true},false],['ja',{thermalState:'serious'},false],
  ['ja',{memoryPressure:'critical'},false],['ja',{memoryPressure:'unknown'},false]]){
  workers.length=0;
  await call({type:'offscreen-start',session:'one',streamId:'test',mode:'desktop',
    sourceLanguage,performance:{...nominal,...config}});
  const [vad,asr]=workers;
  await asr.onmessage({data:{type:'ready',model:'test'}});
  vad.onmessage({data:{type:'ready'}});
  capture.port.onmessage({data:new Float32Array(2048)});
  const packet=vad.posts.at(-1);
  assert.equal(packet.type,'audio');
  assert.equal(packet.opening,expected);
  if(expected)assert.equal(packet.interval,config.previewFloorMs===1500?1.5:.5);
  await call({type:'offscreen-stop'});
 }
});

async function extraReadSession(){
 let listener,capture,restart;const workers=[];
 class Worker{constructor(url){this.url=url;this.posts=[];workers.push(this);}postMessage(m){this.posts.push(m);}terminate(){}}
 class AudioContext{constructor(){this.sampleRate=48000;this.audioWorklet={addModule:async()=>{}};}resume(){}createMediaStreamSource(){return {connect(){},disconnect(){}};}close(){return Promise.resolve();}}
 class AudioWorkletNode{constructor(){this.port={};capture=this;}connect(){}disconnect(){}}
 const track={stop(){}};
 const chrome={runtime:{id:'test',sendMessage:async()=>({ok:true}),onMessage:{addListener:f=>listener=f}}};
 const src=fs.readFileSync(new URL('../offscreen.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 let now=0;
 const timeout=(fn,ms)=>{if(ms===250)restart=fn;return fn;};
 class DesktopWorker extends Worker{constructor(){super('speech-desktop');this.token=workers.length===2?'worker-A':'worker-B';}}
 vm.runInNewContext(src,{chrome,Worker,DesktopWorker,AudioContext,AudioWorkletNode,navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}},SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,Date,performance:{now:()=>now},setTimeout:timeout,clearTimeout(fn){if(fn===restart)restart=null;},setInterval:()=>1,clearInterval(){}});
 const call=m=>new Promise(r=>listener(m,{},r));
 const nominal={memoryPressure:'nominal',thermalState:'nominal',speedLimit:100,lowPowerMode:false,previewsPaused:false,previewFloorMs:0,previewDutyCycle:.85};
 await call({type:'offscreen-start',session:'one',streamId:'test',mode:'desktop',sourceLanguage:'ja',performance:nominal});
 const [vad]=workers;
 vad.onmessage({data:{type:'ready'}});
 const sample=beforeProcessed=>{
  now+=1000;
  capture.port.onmessage({data:new Float32Array(2048)});
  const x=vad.posts.at(-1);
  assert.equal(x.type,'audio');
  beforeProcessed?.();
  vad.onmessage({data:{type:'processed',epoch:x.epoch,probability:.9,vadMs:1}});
  return {ordinary:x.allowPreview,extra:x.glance>0};
 };
 return {sample,call,ready:(glances,translationEnabled)=>workers.at(-1).onmessage({data:{type:'ready',glances,translationEnabled,model:'test'}}),
  segment:(id,flags={})=>vad.onmessage({data:{type:'segment',job:{epoch:1,id,utteranceId:id,final:false,
   audio:new Float32Array(16000),audioEndAt:Date.now(),speechAt:Date.now()-1000,sampleCount:16000,...flags}}}),
  decoded:()=>workers.at(-1).posts.filter(m=>m.type==='decode').map(m=>m.id),
  complete:id=>workers.at(-1).onmessage({data:{type:'result',id,text:'こんにちは'}}),
  replace:()=>{workers.at(-1).onerror();assert.ok(restart);restart();assert.equal(workers.at(-1).token,'worker-B');},
  pressure:state=>listener({type:'offscreen-performance',session:'one',performance:{...nominal,...state}},{id:'test'},()=>{}),
  signal:(revision,enabled,extra={},sender={id:'test'})=>listener({type:'offscreen-glances',owner:'one',workerToken:'worker-A',revision,enabled,...extra},sender,()=>{})};
}

test('desktop extra reads track permission, reject stale controls and keep regular recognition',async()=>{
 const x=await extraReadSession();
 await x.ready(true);
 assert.deepEqual(x.sample(),{ordinary:true,extra:true});
 x.signal(2,false);
 assert.deepEqual(x.sample(),{ordinary:true,extra:false});
 x.signal(1,true);
 x.signal(2,true);
 x.signal(3,true,{owner:'different'});
 x.signal(3,true,{workerToken:'different'});
 x.signal(3,true,{}, {id:'other'});
 x.signal(3,true,{}, {id:'test',tab:{id:5}});
 x.signal(3,true,{}, {});
 x.signal(3,1);
 x.signal(-1,true);
 x.signal(Infinity,true);
 assert.deepEqual(x.sample(),{ordinary:true,extra:false});
 x.signal(3,true);
 assert.deepEqual(x.sample(),{ordinary:true,extra:true});
 await x.call({type:'offscreen-stop'});
});
test('older worker-ready does not override a newer power control',async()=>{
 for(const enabled of [true,false]){
  const x=await extraReadSession();
  x.signal(2,enabled);
  await x.ready(!enabled);
  assert.deepEqual(x.sample(),{ordinary:true,extra:enabled});
  await x.call({type:'offscreen-stop'});
 }
});

test('a delayed extra segment rechecks permission and pressure without blocking ordinary or final reads',async()=>{
 for(const change of [x=>x.signal(1,false),x=>x.pressure({thermalState:'fair'}),x=>x.pressure({lowPowerMode:true})]){
  const x=await extraReadSession();
  await x.ready(true);
  const sent=x.sample(()=>{change(x);x.segment(1,{glance:true});});
  assert.equal(sent.extra,true);
  assert.deepEqual(x.decoded(),[]);
  x.segment(2);await x.complete(2);
  x.segment(3,{final:true});
  assert.deepEqual(x.decoded(),[2,3]);
  await x.call({type:'offscreen-stop'});
 }
});

test('a replacement worker without extra reads must not retry a failed glance',async()=>{
 const x=await extraReadSession();
 await x.ready(true);
 assert.equal(x.sample().extra,true);
 x.segment(1,{glance:true});
 assert.deepEqual(x.decoded(),[1]);
 x.replace();
 await x.ready(undefined);
 assert.deepEqual(x.decoded(),[]);
 x.segment(2);await x.complete(2);
 x.segment(3,{final:true});
 assert.deepEqual(x.decoded(),[2,3]);
 await x.call({type:'offscreen-stop'});
});

test('explicit source-only readiness overrides an extra-read flag, omitted power stays compatible',async()=>{
 for(const enabled of [undefined,true,false]){
  const x=await extraReadSession();
  await x.ready(true,enabled);
  assert.deepEqual(x.sample(),{ordinary:true,extra:enabled!==false});
  await x.call({type:'offscreen-stop'});
 }
});
