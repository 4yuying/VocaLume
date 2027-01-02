import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {RecordingQueue} from '../recording-queue.mjs';
import {ResultGate} from '../stream-core.mjs';
import {CueCursor} from '../cue-cursor.mjs';
import {NativeCueTimeline} from '../youtube-cue.mjs';
import {TranslationMemo,validateTranslation} from '../translation-policy.mjs';
import {youtubeGlossaryPrefix} from '../youtube-glossary.mjs';

const script=readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
async function drain({record=true,action='same',suffix=false,result}={}){
 let receive,finish,release,didDrain,requests=0;
 const chrome={
  storage:{local:{get:async()=>({}),set:async()=>{}},onChanged:{addListener(){}}},
  tabs:{onRemoved:{addListener(){}},sendMessage:async()=>{}},
  runtime:{id:'unit',getURL:file=>'unit/'+file,onMessage:{addListener:f=>receive=f},sendMessage:async m=>{
   if(m.type==='offscreen-stop'){didDrain=m.drain;return new Promise(r=>release=r);}
   return {ok:true};
  }}
 };
 const context=vm.createContext({chrome,RecordingQueue,ResultGate,CueCursor,NativeCueTimeline,TranslationMemo,
  validateTranslation,youtubeGlossaryPrefix,AbortSignal,AbortController,Date,setTimeout(){},clearTimeout(){}});
 vm.runInContext(script,context);
 const setup=vm.runInContext(`(client,record)=>{
  desktopClient=client;running=true;captureRole=engineMode='desktop';speechFrom='ja';captionInput='audio';
  captionMode=record?'record':'realtime';audioOwner='graph';gate.session='timeline';captureTabId=17;
  return {stop:stopCapture,owner:()=>drainingOwner='other',session:()=>drainingSession='next',
   seek:()=>gate.session='next',worker:()=>desktopWorkerToken='replacement',disabled:()=>translationEnabled=false,
   switch:()=>translationEpoch++,port:()=>desktopClient.port={},restart:()=>running=true,
   retire:()=>audioBridge=undefined,replace:()=>audioOwner='new',paused:()=>desktopPaused=true};
 }`,context);
 const state=setup({port:{},async request(op){
  if(op==='init')return {glances:true,audioWindow:1};
  if(op==='stop')return {stopped:true};
  requests++;
  return new Promise(r=>finish=r);
 }},record);
 const send=m=>new Promise(r=>receive({type:'desktop-request',owner:'graph',workerToken:'first',audioWindow:1,...m},
  {id:'unit',url:chrome.runtime.getURL('offscreen.html')},r));
 const ready=await send({op:'init'});assert.equal(ready.text.audioWindow,1);
 const waiting=send({op:'decode',session:'timeline',segment:'1:1',final:false,guided:true,
  captureStartSample:0,captureEndSample:16000,
  ...(suffix?{audioTail:'AQ==',audioRef:7,audioEpoch:0,audioProof:'test'}:{audio:'AQ=='})});
 const stopped=state.stop();
 assert.equal(didDrain,record);assert.equal(typeof finish,'function');
 if(action!=='same')state[action]();
 finish(result??{text:'guide',guide:{endSample:13500,preferRegular:true},audioEpoch:0,audioAck:8});
 const answer=await waiting;
 release({ok:true});await stopped;
 assert.equal(requests,1);
 return answer.text;
}

test('only an already accepted reply to the exact recording being drained keeps its boundary',async()=>{
 for(const suffix of [false,true]){
  const answer=await drain({suffix});
  assert.equal(answer.text,'guide');
  assert.equal(answer.guide.endSample,13500);
  assert.equal(answer.guide.preferRegular,false);
  for(const key of ['audioAck','audioNeedFull','audioEpoch','audioRef','audioTail'])assert.equal(key in answer,false);
 }
});
test('replaced, retired, paused, source-only and non-recording workers cannot reuse the reply',async()=>{
 for(const action of ['owner','session','seek','worker','port','switch','disabled','restart','retire','replace','paused']){
  const answer=await drain({suffix:true,action});
  assert.equal(answer.busy,true,action);
  assert.equal(answer.guide,undefined,action);
  assert.equal(answer.audioAck,undefined,action);
 }
 assert.equal((await drain({record:false})).busy,true);
});
test('a failed or unadmitted request cannot start a whole replay while draining',async()=>{
 for(const result of [{audioNeedFull:{id:8,base:7}},{busy:true,audioAck:7}]){
  const answer=await drain({suffix:true,result});
  assert.equal(answer.busy,true);
  assert.equal(answer.audioNeedFull,undefined);
  assert.equal(answer.audioAck,undefined);
 }
});
