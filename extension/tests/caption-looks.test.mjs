import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {SpeechResultFilter,cleanText} from '../stream-core.mjs';
import {Agreement,DecodeQueue,Measurements,SpeechWindows} from '../streaming.mjs';
import {PreviewBudget} from '../preview-budget.mjs';

const FRAME=512,cool={previewsPaused:false,previewFloorMs:0,previewDutyCycle:.85,thermalState:'nominal',speedLimit:100,
 lowPowerMode:false,coolingDown:false,memoryPressure:'nominal'};
/** Speech and silence in frames; returns every job of the capture. */
function listen(windows,parts,{glance=0,answer}={}){
 const jobs=[];
 for(const [frames,probability]of parts)for(let i=0;i<frames;i++){
  const job=windows.push(new Float32Array(FRAME).fill(probability?.2:0),probability,.5,true,false,glance);
  if(job){jobs.push(job);answer?.(job,windows);}
 }
 return jobs;
}
const guide=(job,windows)=>{if(!job.final&&!job.glance)windows.hint('今日は',job.utteranceId,job.id,job.sampleCount,{pauseSamples:14400});};

test('extra looks fit between regular previews without moving them or the caption end',()=>{
 const speech=[[90,.9],[30,.01],[60,.9],[40,.01]];
 const plain=listen(new SpeechWindows({shortCues:true}),speech,{answer:guide});
 const looked=listen(new SpeechWindows({shortCues:true}),speech,{glance:.25,answer:guide});
 const regular=looked.filter(job=>!job.glance),looks=looked.filter(job=>job.glance);
 const place=job=>[job.id,job.startSample,job.endSample,job.final,job.utteranceEnd];
 assert.deepEqual(regular.map(place),plain.map(place));
 assert.ok(looks.length>=4);
 assert.ok(looks.every(job=>!job.final));
 assert.ok(plain.every(job=>job.glance===undefined));
 // The first look comes before the first regular preview.
 assert.ok(looks[0].endSample<regular[0].endSample);
 assert.ok(looks[0].endSample-looks[0].speechStartSample>=5600);
 // Every look waits a quarter of a second after the reading before it.
 let last=-Infinity;
 for(const job of looked){if(job.glance)assert.ok(job.endSample-last>=4000);last=job.final?-Infinity:job.endSample;}
});

test('looks need new speech, so silence costs nothing',()=>{
 const jobs=listen(new SpeechWindows({shortCues:true}),[[40,.9],[200,.01]],{glance:.25});
 const quiet=40*FRAME;
 assert.ok(jobs.filter(job=>job.glance&&job.endSample>quiet+1536).length<=1);
});

test('an extra look never holds up the reading that ends a caption',()=>{
 // The recognizer is busy for two frames after each request, as on a fast Mac.
 const run=(glance,spoken)=>{
  const windows=new SpeechWindows({shortCues:true}),closing=[];let busy=0;
  listen(windows,[[40,.9]]);windows.hint('はい',windows.utterance,windows.id,windows.clock,{pauseSamples:14400});listen(windows,[[30,.01]]);
  const from=windows.clock;
  for(const [frames,probability]of [[spoken,.9],[24,.01]])for(let i=0;i<frames;i++){
   const allowed=busy<=0;busy--;
   const job=windows.push(new Float32Array(FRAME).fill(probability?.2:0),probability,.5,allowed,false,glance);
   if(!job||job.final)continue;
   busy=3;
   if(!job.glance){windows.hint('そうです',job.utteranceId,job.id,job.sampleCount,{pauseSamples:14400});if(job.endSample-from>spoken*FRAME)closing.push(job.endSample-from-spoken*FRAME);}
  }
  return closing[0];
 };
 for(let spoken=24;spoken<56;spoken++)assert.equal(run(.25,spoken),run(0,spoken),`speech of ${spoken} frames`);
});

test('a preview refused by a busy recognizer is asked again at once, even in the following pause',()=>{
 const speech=[[40,.9],[45,.01]];
 const run=refuse=>{
  const windows=new SpeechWindows({shortCues:true}),asked=[];let busyUntil=0;
  // One caption is already on record, so the capture follows its guide.
  listen(windows,[[40,.9]]);windows.hint('はい',windows.utterance,windows.id,windows.clock,{pauseSamples:4800});listen(windows,[[12,.01]]);
  busyUntil=windows.clock+30*FRAME;
  const from=windows.clock;
  const jobs=listen(windows,speech,{answer(job){
   if(job.final)return;
   asked.push(job.endSample-from);
   if(refuse&&job.endSample<busyUntil)windows.refused(job.utteranceId,job.id);
   else windows.hint('そうです',job.utteranceId,job.id,job.sampleCount,{pauseSamples:4800});
  }});
  return {asked,end:jobs.find(job=>job.final)?.endSample-from};
 };
 const clear=run(false),busy=run(true);
 const heard=busy.asked.find(at=>at>=30*FRAME);
 assert.ok(heard!==undefined&&heard-30*FRAME<=8000,'the first free moment is used');
 assert.ok(busy.asked.length<=clear.asked.length+6,'the wait between two attempts grows');
 assert.ok(busy.end<=clear.end+FRAME,'the caption still ends at its own pause');
});

test('refusals belong to one caption',()=>{
 const windows=new SpeechWindows({shortCues:true});
 listen(windows,[[40,.9]]);
 windows.refused(windows.utterance,windows.id);windows.refused(windows.utterance,windows.id);
 windows.refused(windows.utterance,windows.id+1);
 assert.equal(windows.refusals,2);assert.ok(windows.retryAt>windows.clock);
 assert.equal(windows.endAt(20*FRAME+windows.start).final,true);
 assert.equal(windows.refusals,0);assert.equal(windows.retryAt,0);
 assert.equal(windows.lookedAt,0);assert.equal(windows.lastPreviewVoiced,undefined);
});

test('only a cool, fast machine takes extra looks',()=>{
 const fresh=ms=>{const budget=new PreviewBudget();budget.complete(ms,1000);return budget;};
 assert.equal(fresh(30).glanceIntervalMs(cool),250);
 assert.equal(fresh(90).glanceIntervalMs(cool),270);
 assert.equal(fresh(101).glanceIntervalMs(cool),0);
 assert.equal(fresh(30).glanceIntervalMs(),0);
 assert.equal(fresh(30).glanceIntervalMs({...cool,memoryPressure:'warning'}),250);
 for(const state of [{previewsPaused:true},{previewFloorMs:900},{thermalState:'fair'},{thermalState:'unknown'},{speedLimit:80},{speedLimit:undefined},
  {lowPowerMode:true},{lowPowerMode:null},{coolingDown:true},{memoryPressure:'critical'},{memoryPressure:'unknown'}])
  assert.equal(fresh(30).glanceIntervalMs({...cool,...state}),0,JSON.stringify(state));
 const slow=fresh(30);for(let i=0;i<12;i++)slow.glanced(200);
 assert.equal(slow.glanceIntervalMs(cool),0,'slow looks stop themselves');
 slow.glanced(NaN);slow.glanced(-1);assert.equal(slow.glanceIntervalMs(cool),0);
 // A look is not a regular preview: it neither rests nor resets their pace.
 const budget=fresh(30),before=budget.remainingMs(1001,cool);budget.glanced(80);
 assert.equal(budget.remainingMs(1001,cool),before);assert.equal(budget.intervalMs(cool),500);
});

async function capture(ready={glances:true},performance=cool){
 let listener,node,now=0;const workers=[];
 class Worker{constructor(url){this.url=url;this.posts=[];workers.push(this);}postMessage(m){this.posts.push(m);}terminate(){}}
 class AudioContext{constructor(){this.sampleRate=48000;this.audioWorklet={addModule:async()=>{}};}resume(){}createMediaStreamSource(){return {connect(){},disconnect(){}};}close(){return Promise.resolve();}}
 class AudioWorkletNode{constructor(){this.port={};node=this;}connect(){}disconnect(){}}
 const track={stop(){}};
 const chrome={runtime:{id:'test',sendMessage:async()=>({ok:true}),onMessage:{addListener:f=>listener=f}}};
 const src=fs.readFileSync(new URL('../offscreen.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(src,{chrome,Worker,DesktopWorker:class extends Worker{constructor(){super('speech-desktop');}},AudioContext,AudioWorkletNode,navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}},SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,Date,performance:{now:()=>now},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){}});
 const call=m=>new Promise(r=>listener(m,{},r));
 await call({type:'offscreen-start',session:'one',streamId:'test',mode:'desktop',sourceLanguage:'ja',performance});
 const [vad,asr]=workers;
 await asr.onmessage({data:{type:'ready',model:'test',...ready}});vad.onmessage({data:{type:'ready'}});
 const packet=()=>{node.port.onmessage({data:new Float32Array(2048)});const post=vad.posts.at(-1);vad.onmessage({data:{type:'processed',epoch:1,probability:.9,vadMs:1}});return post;};
 const submit=(id,extra)=>vad.onmessage({data:{type:'segment',job:{id,utteranceId:id,final:false,epoch:1,audio:new Float32Array(16000),audioEndAt:Date.now(),speechAt:Date.now()-1000,voicedSeconds:1,sampleCount:16000,...extra}}});
 return {vad,asr,packet,submit,stop:()=>call({type:'offscreen-stop'}),reply:(id,data)=>asr.onmessage({data:{type:'result',id,...data}}),at:ms=>{now=ms;}};
}

test('the capture offers looks only to an App that asked for them',async()=>{
 for(const [ready,performance,expected]of [[{glances:true},cool,.25],[{},cool,0],[{glances:'yes'},cool,0],[{glances:true},{...cool,thermalState:'fair'},0]]){
  const c=await capture(ready,performance);
  assert.equal(c.packet().glance,expected);
  await c.stop();
 }
});

test('a look is marked for the App and leaves the pace of regular previews alone',async()=>{
 const c=await capture();c.packet();
 c.submit(1,{glance:true});
 assert.equal(c.asr.posts.at(-1).glance,true);
 c.at(60);await c.reply(1,{text:'',performance:cool});
 assert.equal(c.vad.posts.filter(m=>m.type==='transcript'||m.type==='refused').length,0,'nothing to learn from a look without a guide');
 assert.equal(c.packet().allowPreview,true);
 c.submit(1,{});
 assert.equal(c.asr.posts.at(-1).glance,undefined);
 await c.reply(1,{text:'今日は',guide:{pauseSamples:9600},performance:cool});
 assert.equal(c.vad.posts.at(-1).type,'transcript');
 // A look can end the caption like any reading that comes with a guide.
 c.submit(1,{glance:true});await c.reply(1,{text:'今日は行きました',guide:{pauseSamples:4800,endSample:9000},performance:cool});
 assert.equal(c.vad.posts.at(-1).type,'transcript');assert.equal(c.vad.posts.at(-1).guide.endSample,9000);
 await c.stop();
});

test('a refused extra look cannot rewind an accepted preview or change the caption boundary',async()=>{
 async function read(busy){
  const c=await capture(),windows=new SpeechWindows({shortCues:true});
  const regular=[],refused=[];let looks=0;
  try{
   c.packet();
   for(let i=0;i<136;i++){
    const speech=i<88;
    const job=windows.push(new Float32Array(FRAME).fill(speech?.2:0),speech?.9:0,.5,true,false,.25);
    if(!job)continue;
    if(job.glance)looks++;
    else regular.push([job.id,job.endSample,job.final]);
    const start=c.vad.posts.length;
    c.at(i*32);c.submit(job.id,job);
    await c.reply(job.id,{busy:busy&&!!job.glance,text:'',performance:cool});
    for(const msg of c.vad.posts.slice(start))if(msg.type==='refused'){
     refused.push(job.endSample);
     windows.refused(msg.utteranceId,msg.id);
    }
   }
   assert.ok(looks>1&&regular.at(-1)[2]);
   return {regular,refused};
  }finally{await c.stop();}
 }
 const plain=await read(false),busy=await read(true);
 assert.deepEqual(busy.regular,plain.regular);
 assert.deepEqual(busy.refused,[]);
});

test('a busy App is told to the voice detector, an empty reading is not',async()=>{
 const c=await capture();c.packet();
 c.submit(1,{});await c.reply(1,{text:'',performance:cool});
 assert.notEqual(c.vad.posts.at(-1).type,'refused');
 c.submit(2,{});await c.reply(2,{text:'',busy:true,performance:cool});
 assert.deepEqual({...c.vad.posts.at(-1)},{type:'refused',epoch:1,id:2,utteranceId:2});
 await c.stop();
});

test('looks and busy replies cross the desktop bridge',async()=>{
 const src=fs.readFileSync(new URL('../desktop-worker.js',import.meta.url),'utf8').replace('export class','globalThis.DesktopWorker=class');
 const sent=[],scope={crypto:{randomUUID:()=>'token'},btoa,String,Uint8Array,chrome:{runtime:{onMessage:{addListener(){},removeListener(){}},sendMessage:async m=>{sent.push(m);return {ok:true,text:{text:'',busy:sent.length===1,performance:cool}};}}}};
 scope.globalThis=scope;vm.runInNewContext(src,scope);
 const worker=new scope.DesktopWorker(),results=[];worker.onmessage=({data})=>results.push(data);
 const post=extra=>worker.postMessage({type:'decode',id:1,segment:'1:1',final:false,guided:true,audio:new Float32Array(8),...extra});
 post({glance:true});await new Promise(setImmediate);post({});await new Promise(setImmediate);
 assert.equal(sent[0].glance,true);assert.equal('glance'in sent[1],false);
 assert.equal(results[0].busy,true);assert.equal('busy'in results[1],false);
 const background=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8');
 assert.match(background,/m\.guided===true&&\{guided:true,\.\.\.\(m\.glance===true&&!m\.final&&\{glance:true\}\)/);
});
