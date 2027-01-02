import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {Agreement,DecodeQueue,Measurements,Resampler,SpeechGain,SpeechWindows} from '../streaming.mjs';
import {ResultGate,SpeechResultFilter,cleanText} from '../stream-core.mjs';
import {PreviewBudget} from '../preview-budget.mjs';
import {DesktopWorker} from '../desktop-worker.js';
import * as youtubeGlossary from '../youtube-glossary.mjs';
import * as cloudApi from '../cloud-api.mjs';
import * as taiwanChinese from '../taiwan-chinese.mjs';
import * as policy from '../translation-policy.mjs';
import {NativeCueTimeline} from '../youtube-cue.mjs';
import {RecordingQueue} from '../recording-queue.mjs';
import {CueCursor} from '../cue-cursor.mjs';

const RATE=16000,VOICE=.9,QUIET=.01;
/** Feeds numbered samples, so that every delivered sample tells its own position. */
function capture(){
 const windows=new SpeechWindows({shortCues:true}),jobs=[];
 let clock=0;
 return {windows,jobs,
  hear(seconds,probability,{preview=false}={}){
   for(let until=clock+Math.round(seconds*RATE/512)*512;clock<until;clock+=512){
    const job=windows.push(Float32Array.from({length:512},(_,i)=>clock+i),probability,.5,preview);
    if(job)jobs.push(job);
   }
  },
  /** A reply to a preview of everything heard so far. */
  reply(guide,text='今日は買い物に行きました'){return windows.hint(text,windows.utterance,windows.id,windows.clock,guide);},
  get clock(){return clock;}
 };
}
const contents=job=>[job.audio[0],job.audio.at(-1)+1,job.audio.length];

test('a guide ends the open caption and keeps the rest for the next one',()=>{
 const c=capture();c.hear(1,QUIET);c.hear(3,VOICE);
 const end=c.clock-12345,job=c.reply({endSample:end,pauseSamples:8000});
 assert.equal(job.final,true);assert.equal(job.utteranceEnd,false);
 assert.deepEqual(contents(job),[job.startSample,end,end-job.startSample]);
 assert.equal(job.endSample,end);assert.equal(job.lastSpeechSample,end);
 assert.ok(job.speechSeconds*RATE<=job.lastSpeechSample-job.startSample);
 c.hear(1,VOICE);c.hear(2,QUIET);
 const next=c.jobs.find(x=>x.final);
 assert.equal(next.id,job.id+1);assert.equal(next.startSample,end);assert.equal(next.utteranceId,job.utteranceId);
 assert.deepEqual(contents(next),[end,next.endSample,next.endSample-end]);
});

test('a guide that leaves no voice behind ends the utterance',()=>{
 const c=capture();c.hear(1,QUIET);c.hear(2,VOICE);c.reply({pauseSamples:20000});
 const spoken=c.clock;c.hear(.5,QUIET);
 const job=c.reply({endSample:spoken+3000,pauseSamples:20000});
 assert.equal(job.utteranceEnd,true);assert.equal(job.lastSpeechSample,spoken);
 c.hear(.1,QUIET);assert.equal(c.windows.active,false);
 c.hear(1,VOICE);c.hear(2,QUIET);
 const next=c.jobs.find(x=>x.final);
 assert.equal(next.utteranceId,job.utteranceId+1);
 // The next words keep their quiet beginning, but never sound that was already sent.
 assert.equal(next.startSample,spoken+3000);
 assert.equal(next.audio[0],spoken+3000);
});

test('a guided caption ends after its own pause once all its speech was recognized',()=>{
 const c=capture();c.hear(1,QUIET);c.hear(2,VOICE);c.hear(.2,QUIET);
 c.reply({pauseSamples:8000});
 c.hear(.2,QUIET);assert.equal(c.jobs.length,0);
 c.hear(.2,QUIET);assert.equal(c.jobs.length,1);assert.equal(c.jobs[0].utteranceEnd,true);
});

test('newer speech waits for its own recognition before a short pause can end it',()=>{
 const c=capture();c.hear(1,QUIET);c.hear(1,VOICE);c.reply({pauseSamples:8000});
 c.hear(.5,VOICE);c.hear(1,QUIET);assert.equal(c.jobs.length,0);
 c.hear(.5,QUIET);assert.equal(c.jobs.length,1);
});

test('a pause after new words is recognized at once, also when a request delays it',()=>{
 const c=capture();c.hear(1,QUIET);c.hear(1,VOICE,{preview:true});
 c.reply({pauseSamples:20000});c.jobs.length=0;
 c.hear(.1,VOICE);c.hear(.4,QUIET);assert.equal(c.jobs.length,0);
 c.hear(.1,QUIET,{preview:true});
 assert.equal(c.jobs.length,1);assert.equal(c.jobs[0].final,false);
 c.hear(.3,QUIET,{preview:true});assert.equal(c.jobs.length,1);
});

test('guided speech is not cut at a short breath or after eight seconds',()=>{
 const c=capture();c.hear(1,QUIET);
 for(let i=0;i<10;i++){c.hear(.8,VOICE);c.hear(.35,QUIET);c.reply({pauseSamples:14000});}
 assert.equal(c.jobs.length,0);
 c.hear(1,VOICE);assert.equal(c.jobs.length,1);assert.equal(c.jobs[0].utteranceEnd,false);
 assert.ok(c.jobs[0].audio.length<=12*RATE+512);
});

test('the capture ends captions alone when guided replies stop',()=>{
 const c=capture();c.hear(1,QUIET);c.hear(1,VOICE);c.reply({pauseSamples:8000});
 c.hear(8,VOICE);
 assert.equal(c.jobs.length,1);assert.ok(c.jobs[0].audio.length<=8*RATE+512);
});

test('a guide for another position or caption changes nothing',()=>{
 const c=capture();c.hear(1,QUIET);c.hear(2,VOICE);
 const {start,clock}=c.windows;
 for(const endSample of [start,start-1,clock+1,clock-.5,NaN,'1'])assert.equal(c.reply({endSample,pauseSamples:8000}),undefined);
 assert.equal(c.reply({endSample:clock-100}),undefined);
 assert.equal(c.windows.hint('別の字幕',c.windows.utterance,c.windows.id+1,clock,{endSample:clock-100,pauseSamples:8000}),undefined);
 assert.equal(c.windows.start,start);
});

test('a few words after a guided end are still delivered',()=>{
 const c=capture();c.hear(1,QUIET);c.hear(2,VOICE);
 c.reply({endSample:c.clock-1500,pauseSamples:8000});
 c.hear(2,QUIET);
 assert.equal(c.jobs.length,1);assert.equal(c.jobs[0].final,true);
});

const source=name=>fs.readFileSync(new URL('../'+name,import.meta.url),'utf8')
 .replace(/^import .*;\n/gm,'').replaceAll('import.meta.url',"'https://example.test/'");

test('a caption end from the desktop app travels to the capture and comes back as a finished caption',async()=>{
 const requests=[],vad={};let listener,capture,worker;
 // Any sound counts as a voice here, and silence does not.
 const ort={env:{wasm:{}},Tensor:class{constructor(type,data){this.data=data;}dispose(){}},InferenceSession:{create:async()=>({run:async({input})=>
  ({stateN:{dispose(){}},output:{data:[input.data.at(-1)?VOICE:QUIET],dispose(){}}})})}};
 vm.runInNewContext(source('vad-worker.js'),{ort,self:vad,URL,Float32Array,BigInt64Array,performance,Resampler,SpeechGain,SpeechWindows,postMessage:data=>worker.onmessage({data})});
 class Worker{constructor(){worker=this;}postMessage(data){vad.onmessage({data});}terminate(){}}
 class AudioContext{constructor(){this.sampleRate=RATE;this.audioWorklet={addModule:async()=>{}};}resume(){}createMediaStreamSource(){return {connect(){},disconnect(){}};}close(){return Promise.resolve();}}
 class AudioWorkletNode{constructor(){this.port={};capture=this;}connect(){}disconnect(){}}
 const track={stop(){}};
 const answer=m=>{
  if(m.op!=='decode')return {model:'test'};
  requests.push(m);
  const ends=!m.final&&requests.length===2;
  return m.final?{text:'今日は買い物に行きました',translated:'今天去買東西了'}:
   {text:'今日は買い物に行きました',guide:{pauseSamples:8000,...(ends&&{endSample:m.captureEndSample-3000})}};
 };
 const chrome={runtime:{id:'test',onMessage:{addListener:f=>listener??=f,removeListener(){}},
  sendMessage:async m=>m.type==='desktop-request'?{ok:true,text:answer(m)}:{ok:true}}};
 vm.runInNewContext(source('offscreen.js'),{chrome,Worker,DesktopWorker,AudioContext,AudioWorkletNode,
  navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}},
  SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,Date,performance,setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){}});
 const call=m=>new Promise(resolve=>listener(m,{},resolve));
 const settle=()=>new Promise(resolve=>setImmediate(resolve));
 globalThis.chrome=chrome;
 try{
  await call({type:'offscreen-start',session:'one',streamId:'test',mode:'desktop'});
  for(let i=0;i<5;i++)await settle();
  for(let i=0;i<40;i++){capture.port.onmessage({data:new Float32Array(2048).fill(.2)});for(let j=0;j<8;j++)await settle();}
  const [first,second,final,next]=requests;
  assert.ok(requests.every(r=>r.guided===true));
  assert.deepEqual([first.final,second.final,final.final,next.final],[false,false,true,false]);
  assert.equal(final.segment,second.segment);assert.notEqual(next.segment,final.segment);
  assert.equal(final.captureEndSample,second.captureEndSample-3000);
  assert.equal(final.continuationExpected,true);
  assert.equal(next.captureStartSample,final.captureEndSample);
  await call({type:'offscreen-stop'});
 }finally{delete globalThis.chrome;}
});

for(const switched of [false,true])test('the background passes a guided capture on only with its positions'+(switched?' after translation resumes':''),async()=>{
 let listener;const requests=[];
 class NativeClient{async request(op,fields){requests.push({op,fields});return op==='decode'?{text:'',translated:'',pending:true}:{};}}
 const chrome={storage:{local:{get:async()=>({speechMode:'desktop',subtitleSettings:{captionMode:'realtime'},recordedCaptions:[]}),set:async()=>{}}},tabs:{sendMessage:async()=>{},onRemoved:{addListener(){}}},offscreen:{hasDocument:async()=>true},tabCapture:{getMediaStreamId:async()=>'stream'},runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listener=f},sendMessage:async()=>({ok:true})}};
 const context=vm.createContext({...cloudApi,...youtubeGlossary,...taiwanChinese,chrome,NativeClient,RecordingQueue,ResultGate,CueCursor,NativeCueTimeline,...policy,URLSearchParams,AbortSignal,AbortController,Date});
 vm.runInContext(source('background.js'),context);
 if(switched)vm.runInContext('syncTranslationPower({translationEnabled:false});syncTranslationPower({translationEnabled:true});',context);
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));
 await call({type:'subtitle-control',action:'start',tabId:7});
 const positions={captureStartSample:0,captureEndSample:16000};
 for(const [i,fields] of [{...positions,guided:true,fragmentedOnset:true,faintTail:true},{...positions,guided:'yes',fragmentedOnset:true,faintTail:true},positions,{guided:true}, {...positions,guided:true,fragmentedOnset:'yes',faintTail:'true'}].entries())
  await call({type:'desktop-request',op:'decode',segment:(i<2?'0:':'1:')+i,utterance:String(i),final:true,audio:'test',...fields,speechAt:Date.now(),audioEndAt:Date.now()},{url:'chrome-extension://test/offscreen.html'});
 const [first,second,seek]=requests.filter(r=>r.op==='decode').map(r=>r.fields.segment);
 const stream=id=>id.slice(0,id.lastIndexOf(':')+1);
 assert.notEqual(first,second);
 assert.equal(first.endsWith(':t2:0:0'),switched);
 assert.equal(stream(first),stream(second));
 assert.notEqual(stream(second),stream(seek));
 assert.deepEqual(requests.filter(r=>r.op==='decode').map(r=>r.fields.guided),[true,undefined,undefined,undefined,true]);
 assert.deepEqual(requests.filter(r=>r.op==='decode').map(r=>r.fields.fragmentedOnset),[true,undefined,undefined,undefined,undefined]);
 assert.deepEqual(requests.filter(r=>r.op==='decode').map(r=>r.fields.faintTail),[true,undefined,undefined,undefined,undefined]);
 await call({type:'subtitle-control',action:'stop'});
});
