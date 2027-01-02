import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {SpeechWindows} from '../streaming.mjs';
import {RecordingQueue} from '../recording-queue.mjs';
import {ResultGate} from '../stream-core.mjs';
import {CueCursor} from '../cue-cursor.mjs';
import {NativeCueTimeline} from '../youtube-cue.mjs';
import {TranslationMemo,validateTranslation} from '../translation-policy.mjs';
import {youtubeGlossaryPrefix} from '../youtube-glossary.mjs';

const script=readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
const full='新しい企画が始まります',open='建物の窓を開ける前';
const guide={pauseSamples:5120};
function background(){
 let receive,now=20000;
 const chrome={
  storage:{local:{get:async()=>({}),set:async()=>{}},onChanged:{addListener(){}}},
  tabs:{onRemoved:{addListener(){}},sendMessage:async()=>{}},
  runtime:{getURL:file=>'extension-test/'+file,onMessage:{addListener:f=>receive=f},sendMessage:async()=>({ok:true})}
 };
 const context=vm.createContext({chrome,RecordingQueue,ResultGate,CueCursor,NativeCueTimeline,TranslationMemo,
  validateTranslation,youtubeGlossaryPrefix,AbortSignal,AbortController,Date:{now:()=>now},setTimeout(){},clearTimeout(){}});
 vm.runInContext(script,context);
 const setup=vm.runInContext(`(client,record,initial)=>{
  desktopClient=client;running=true;captureRole=engineMode='desktop';speechFrom='ja';captionInput='audio';
  captionMode=record?'record':'realtime';audioOwner=gate.session='owner';desktopWorkerToken='current';
  const key=gate.session+(translationEpoch?':t'+translationEpoch:'')+':1:2';
  const row=(time,source)=>{
   const view=desktopSegments.get(key)||{};
   Object.assign(view,{session:gate.session,epoch:translationEpoch,mode:captionMode});
   view.caption={original:source,final:false};desktopSegments.set(key,view);
   if(record)recordingDisplay={session:gate.session,visible:new Set([key]),updatedAt:time,expiresAt:time+2};
   else items[0]={id:key,updatedAt:time,expiresAt:time+2,original:source};
  };
  if(initial)row(20,initial);
  return {row,hide:()=>{viewPaused=true},disable:()=>{translationEpoch++},replace:()=>{desktopWorkerToken='next'},
   player:()=>{captionInput='player'},switchLanguage:()=>{speechFrom='ko'},seek:()=>{gate.session='other'}};
 }`,context);
 return async({record=false,first=full,text=full,pending=0,updated=false,hint=guide,action,flags={},expire=false,busy=false,hidden=false,skipped=false,before}={})=>{
  const calls=[];
  let controls;
  const native={pageTexts:pending,async request(op,fields){
   calls.push([op,fields]);
   if(updated)controls.row(now/1000,text);
   if(action)controls[action]();
   return {text,guide:hint,busy};
  }};
  controls=setup(native,record,first);
  if(hidden)controls.hide();
  if(before)controls[before]();
  now+=expire?3000:260;
  const reply=await new Promise(r=>receive({type:'desktop-request',op:'decode',owner:'owner',session:'owner',
   workerToken:'current',segment:'1:2',final:false,guided:true,captureStartSample:0,captureEndSample:16000,
   audio:'AAAA',speechAt:19000,speechEndAt:20000,audioEndAt:20000,...flags},
   {url:chrome.runtime.getURL('offscreen.html')},r));
  assert.ok(reply.ok);
  if(skipped){
   assert.equal(calls.length,0);
   assert.equal(reply.text.busy,true);
   assert.equal(reply.text.text,'');
   return;
  }
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],'decode');
  assert.equal('preferRegular'in calls[0][1],false);
  return reply.text.guide?.preferRegular===true;
 };
}

test('only a live, already displayed Japanese source can offer an optional slot',async()=>{
 for(const record of [true,false]){
  assert.equal(await background()({record}),true);
  for(const extra of [{first:'',updated:true},{expire:true},{text:open},{busy:true},{flags:{glance:true}},
   {flags:{guided:false}},{action:'disable'},{action:'replace'},{action:'seek'},{action:'player'},
   {action:'switchLanguage'},{flags:{captureEndSample:undefined}}])
   assert.equal(await background()({record,...extra}),false,JSON.stringify(extra));
 }
});
test('a pending page and a native flag cannot suppress confirmation of an open phrase',async()=>{
 const opts={first:open,text:open,hint:{pauseSamples:12800,preferRegular:true}};
 for(const record of [true,false]){
  assert.equal(await background()({...opts,record}),false);
  assert.equal(await background()({...opts,record,pending:2}),false);
  assert.equal(await background()({...opts,record,pending:2,updated:true}),false);
  assert.equal(await background()({...opts,record,pending:2,text:full}),false);
 }
});
test('even under page load, preserve quotations, numbers, partial words, repeated phrases and closing hints',async()=>{
 for(const text of ['はい','明日は来ます。','「新しい企画が始まります」','来週の朝９時に集合します','今日は行きます今日は行きます','you can see the screen','今後預定開始工作計畫'])
  assert.equal(await background()({first:text,text,pending:3}),false,text);
 for(const extra of [{pauseSamples:0},{pauseSamples:'5120'},{closedTurn:true},{replyEndSample:1},{endSample:16200}])
  assert.equal(await background()({hint:{...guide,...extra},pending:3}),false);
});

function trace({combine=true,text=full,pause=5120,series=[84,54,81,54,64,54],retry=false,weak=false,interval=.5,glance=.25,delay=0,cut=false,late=false}={}){
 const w=new SpeechWindows({shortCues:true}),jobs=[],pending=[];
 let frame=0,refused=false,cutOnce=false;
 const answer=j=>{
  if(cut&&!cutOnce&&j.id===2&&j.endSample-j.speechStartSample>=14000){
   cutOnce=true;w.hint(text,j.utteranceId,j.id,j.sampleCount,{pauseSamples:pause,endSample:j.sampleCount-1024});return;
  }
  w.hint(text,j.utteranceId,j.id,j.sampleCount,{pauseSamples:pause,preferRegular:combine});
 };
 for(const [part,count]of series.entries())for(let n=0;n<count;n++){
  frame++;
  while(pending.length&&pending[0].at<=frame)answer(pending.shift().job);
  const voice=part%2===0,prob=voice?(weak&&n>3?.21:.95):.01;
  const free=!late||w.clock+512-w.lastEmission!==4096;
  const job=w.push(new Float32Array(512).fill(voice?(frame%41+2)/100:0),prob,interval,free,false,glance);
  if(!job)continue;
  jobs.push(job);
  if(job.final||job.glance)continue;
  if(retry&&job.id===2&&!refused&&job.endSample-job.speechStartSample>=16000){
   refused=true;w.refused(job.utteranceId,job.id);continue;
  }
  if(delay)pending.push({at:frame+delay,job});else answer(job);
 }
 return jobs;
}
const ordinary=jobs=>jobs.filter(j=>!j.glance);
const looks=jobs=>jobs.filter(j=>j.glance).map(j=>j.endSample);
test('only one optional slot per later cue, identical primary PCM and identical first cue',()=>{
 const base=trace({combine:false}),next=trace();
 assert.deepEqual(ordinary(next),ordinary(base));
 assert.deepEqual(next.filter(j=>j.id===1),base.filter(j=>j.id===1));
 assert.equal(base.length-next.length,2);
 for(const id of [2,3]){
  const old=base.filter(j=>j.id===id),now=next.filter(j=>j.id===id);
  const dropped=old.filter(j=>!looks(now).includes(j.endSample)&&j.glance);
  assert.equal(dropped.length,1);
  assert.ok(dropped[0].endSample-dropped[0].speechStartSample>=16000);
  assert.ok(now.some(j=>!j.glance&&j.endSample>dropped[0].endSample&&j.endSample-dropped[0].endSample<=4096));
  assert.deepEqual(looks(now).slice(0,2),looks(old).slice(0,2));
 }
});
test('an earlier pause, a hanging clause, weak voice or backoff preserves every extra read',()=>{
 for(const options of [{series:[68,50,13,2,64,55]},{weak:true},{interval:.9},{text:'明日の予定を話して',pause:14400},
  {text:'まだ準備している途中',pause:5120},{delay:18},{glance:0},{glance:.27},{late:true}]){
  const old=trace({...options,combine:false}),now=trace(options);
  assert.deepEqual(looks(now),looks(old),JSON.stringify(options));
  assert.deepEqual(ordinary(now),ordinary(old),JSON.stringify(options));
 }
});
test('a held slot cannot survive a reset, refusal or cut, including a short reply after the cut',()=>{
 const w=new SpeechWindows({shortCues:true});
 const sample=(v=.9)=>w.push(new Float32Array(512),v,.5,true,false,.25);
 for(let i=0;i<32;i++)sample();
 w.hint(full,w.utterance,w.id,w.lastEmission,{...guide,preferRegular:true});
 assert.ok(w.preferRegular);
 w.refused(w.utterance,w.id);
 assert.ok(w.retryAt>w.clock);
 for(let i=0;i<8;i++)sample();
 assert.equal(w.combined,false);
 w.hint(full,w.utterance,w.id,w.clock,{...guide,endSample:w.clock-1024});
 assert.equal(w.preferRegular,false);
 assert.equal(w.combined,false);
 const before=w.id;
 w.hint(full,w.utterance,before-1,w.clock,{...guide,preferRegular:true});
 assert.equal(w.preferRegular,false);
 w.reset();
 assert.equal(w.preferRegular,false);
 assert.equal(w.combined,false);
 const jobs=Array.from({length:43},(_,i)=>sample(i<12?.95:.02)).filter(Boolean);
 assert.ok(jobs.some(j=>j.glance&&j.id===1));
});
test('delayed hints, refusals, cuts, silence runs and later onsets retain every ordinary and final sample',()=>{
 for(const n of [27,32,37,39,40,41,43,48,55,66,81,94])for(const delay of [0,3,9]){
  const opts={series:[46,50,n,7,34,57,10,8,60,55],retry:n%2===0,delay,cut:n%3===0};
  assert.deepEqual(ordinary(trace(opts)),ordinary(trace({...opts,combine:false})));
 }
});

test('only an inactive tab can yield a midpoint to a pending local page after its source has appeared',async()=>{
 for(const record of [true,false]){
  const opts={record,hidden:true,pending:1,flags:{glance:true}};
  await background()({...opts,skipped:true});
  for(const extra of [{first:''},{hidden:false},{pending:0},{flags:{}},{expire:true},
   {flags:{glance:true,guided:false}},{flags:{glance:true,final:true}},
   {flags:{glance:true,captureStartSample:undefined}},{flags:{glance:true,segment:'1:3'}},
   {before:'player'},{before:'switchLanguage'},{before:'disable'}]){
   await background()({...opts,...extra});
  }
 }
});
