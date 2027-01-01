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
function documentOf({capture=async()=>{}}={}){
 let listener;const contexts=[],workers=[],timers=[],captured=[],track={stop(){captured.push('stopped');}};
 class Worker{constructor(url){this.url=url;this.posts=[];workers.push(this);}postMessage(m){this.posts.push(m);}terminate(){this.ended=true;}}
 class AudioContext{constructor(){this.sampleRate=48000;this.audioWorklet={addModule:async()=>{this.modules=(this.modules||0)+1;}};contexts.push(this);}resume(){return captured.includes('asked')?Promise.resolve():new Promise(()=>{});}createMediaStreamSource(){return {connect(){},disconnect(){}};}async close(){this.closed=true;}}
 class AudioWorkletNode{constructor(context){this.context=context;this.port={};}connect(){}disconnect(){}}
 const chrome={runtime:{id:'test',sendMessage:async()=>({ok:true}),onMessage:{addListener:f=>listener=f}}};
 vm.runInNewContext(read('offscreen.js'),{chrome,Worker,DesktopWorker:class extends Worker{constructor(){super('speech-desktop');}},AudioContext,AudioWorkletNode,
  navigator:{mediaDevices:{getUserMedia:async()=>{captured.push('asked');await capture();return {getTracks:()=>[track],getAudioTracks:()=>[track]};}}},
  SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,Date,performance,Float32Array,setInterval:()=>1,clearInterval(){},
  setTimeout:(run,ms)=>{const timer={run,ms};timers.push(timer);return timer;},clearTimeout:timer=>{if(timer)timer.cleared=true;}});
 const call=(m,sender={id:'test'})=>new Promise(resolve=>listener(m,sender,resolve));
 return {call,contexts,workers,timers,captured,vads:()=>workers.filter(w=>w.url.startsWith('vad'))};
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
