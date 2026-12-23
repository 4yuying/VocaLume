import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {SpeechResultFilter,cleanText} from '../stream-core.mjs';
import {Agreement,DecodeQueue,Measurements} from '../streaming.mjs';
import {PreviewBudget} from '../preview-budget.mjs';

function harness(){
 let listener,capture,now=0;const speech=[],workers=[],messages=[],timers=[];
 class Worker{constructor(url){this.url=url;this.posts=[];workers.push(this);}postMessage(m){this.posts.push(m);}terminate(){this.terminated=true;}}
 class DesktopWorker extends Worker{constructor(){super('speech-desktop');speech.push(this);}}
 class AudioContext{constructor(){this.sampleRate=48000;this.audioWorklet={addModule:async()=>{}};}resume(){}createMediaStreamSource(){return {connect(){},disconnect(){}};}close(){return Promise.resolve();}}
 class AudioWorkletNode{constructor(){this.port={};capture=this;}connect(){}disconnect(){}}
 const track={stop(){}};
 const chrome={runtime:{sendMessage:async m=>{messages.push(m);return {ok:true};},onMessage:{addListener:f=>listener=f}}};
 const timeout=(fn,ms)=>{const timer={fn,ms,cleared:false};timers.push(timer);return timer;};
 const src=fs.readFileSync(new URL('../offscreen.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(src,{chrome,Worker,DesktopWorker,AudioContext,AudioWorkletNode,navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}},SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,Date,performance:{now:()=>now},setTimeout:timeout,clearTimeout:t=>{if(t)t.cleared=true;},setInterval:()=>1,clearInterval(){}});
 const call=m=>new Promise(r=>listener(m,{},r));
 const fire=ms=>{const t=timers.find(x=>x.ms===ms&&!x.cleared&&!x.fired);assert.ok(t,`missing ${ms} ms timer`);t.fired=true;t.fn();};
 return {call,fire,speech,workers,messages,advance:ms=>{now+=ms;},get capture(){return capture;}};
}

test('stale controls cannot stop a replacement capture, even after a seek',async()=>{
 const h=harness();
 const open=session=>h.call({type:'offscreen-start',session,mode:'desktop',streamId:'fake'});
 await open('a');await open('b');
 const current=h.speech.at(-1);
 assert.equal(h.speech[0].terminated,true);
 const reset=await h.call({type:'offscreen-reset',owner:'a',session:'late'});
 assert.equal(reset.stale,true);
 assert.equal(reset.ok,false);
 const stop=await h.call({type:'offscreen-stop',owner:'a'});
 assert.equal(stop.stale,true);
 assert.equal(stop.ok,true);
 assert.ok(!current.terminated);
 assert.equal((await h.call({type:'offscreen-reset',owner:'b',session:'after-seek'})).ok,true);
 assert.equal((await h.call({type:'offscreen-stop',owner:'b'})).ok,true);
 assert.ok(current.terminated);
 await open('legacy');
 assert.equal((await h.call({type:'offscreen-stop'})).ok,true);
 assert.ok(h.speech.at(-1).terminated);
});

test('slow and hot workers skip queued previews but decode every accepted final in order',async()=>{
 const h=harness();await h.call({type:'offscreen-start',session:'thermal',streamId:'test',mode:'desktop'});
 const vad=h.workers.find(w=>w.url.startsWith('vad')),worker=h.speech[0];
 vad.onmessage({data:{type:'ready'}});worker.onmessage({data:{type:'ready'}});
 const job=(id,final=false)=>({id,utteranceId:id,epoch:0,final,audio:new Float32Array(16000),audioEndAt:Date.now(),speechAt:Date.now()-1000});
 vad.onmessage({data:{type:'segment',job:job(1)}});
 vad.onmessage({data:{type:'segment',job:job(2)}});
 h.advance(5000);await worker.onmessage({data:{type:'result',id:1,text:'草稿'}});
 assert.equal(worker.posts.filter(m=>m.type==='decode').length,1,'no immediate second decode after slow inference');
 vad.onmessage({data:{type:'segment',job:job(3,true)}});
 vad.onmessage({data:{type:'segment',job:job(4,true)}});
 vad.onmessage({data:{type:'segment',job:job(5)}});
 h.advance(1000);await worker.onmessage({data:{type:'result',id:3,performance:{previewsPaused:true,previewDutyCycle:.25}}});
 assert.equal(worker.posts.at(-1).id,4,'critical temperature never blocks the next final');
 await worker.onmessage({data:{type:'result',id:4,performance:{previewsPaused:true}}});
 assert.deepEqual(worker.posts.filter(m=>m.type==='decode').map(m=>m.id),[1,3,4]);
 await h.call({type:'offscreen-stop'});
});

test('skipping a browser preview immediately drains the final behind it without another VAD tick',async()=>{
 const h=harness();await h.call({type:'offscreen-start',session:'browser',streamId:'test',mode:'browser'});
 const vad=h.workers.find(w=>w.url.startsWith('vad')),worker=h.workers.find(w=>w.url.startsWith('speech-worker'));
 vad.onmessage({data:{type:'ready'}});worker.onmessage({data:{type:'ready'}});
 const job=(id,final=false)=>({id,utteranceId:id,epoch:0,final,audio:new Float32Array(16000),audioEndAt:Date.now(),speechAt:Date.now()-1000});
 for(const j of [job(1),job(2),job(3,true)])vad.onmessage({data:{type:'segment',job:j}});
 h.advance(5000);await worker.onmessage({data:{type:'result',id:1,text:''}});
 assert.deepEqual(worker.posts.filter(m=>m.type==='decode').map(m=>m.id),[1,3]);
 await h.call({type:'offscreen-stop'});
});

test('Korean browser recognition falls back to Whisper once when Zipformer is unavailable',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'ko',streamId:'test',mode:'browser',sourceLanguage:'ko'});
 const zipformer=h.workers.find(w=>w.url==='korean-zipformer-worker.js');
 assert.ok(zipformer);
 zipformer.onmessage({data:{type:'error',error:'model unavailable'}});
 assert.equal(zipformer.terminated,true);
 h.fire(250);
 const whisper=h.workers.find(w=>w.url.startsWith('speech-worker.js'));
 assert.ok(whisper);
 assert.equal(whisper.posts[0].sourceLanguage,'ko');
 assert.equal(h.workers.filter(w=>w.url==='korean-zipformer-worker.js').length,1);
 await h.call({type:'offscreen-stop'});
});

test('two separated desktop deaths recover with backoff, a third stops, and manual Start resets the budget',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'long',streamId:'test',recording:true,mode:'desktop'});
 const vad=h.workers.find(w=>w.url.startsWith('vad'));
 vad.onmessage({data:{type:'ready'}});
 const ready=worker=>worker.onmessage({data:{type:'ready',model:'local',dtype:'q4'}});
 const job=id=>({id,utteranceId:id,final:true,utteranceEnd:true,epoch:0,audio:new Float32Array(16000).fill(.1),audioEndAt:Date.now(),speechAt:Date.now()-500,speechSeconds:1,voicedSeconds:1,sampleCount:16000});

 ready(h.speech[0]);
 vad.onmessage({data:{type:'segment',job:job(1)}});
 const first=h.speech[0];
 first.onmessage({data:{type:'error',error:'第一次中斷'}});
 first.onmessage({data:{type:'result',id:1,text:'舊程序結果'}});
 assert.equal(h.messages.some(m=>m.text==='舊程序結果'),false,'a dead worker cannot publish a late result');
 h.fire(250);ready(h.speech[1]);
 assert.equal(h.speech[1].posts.at(-1).id,1,'accepted audio is retried after the first death');
 await h.speech[1].onmessage({data:{type:'result',id:1,text:'一回目の復旧'}});

 vad.onmessage({data:{type:'segment',job:job(2)}});
 h.speech[1].onmessage({data:{type:'error',error:'第二次中斷'}});
 h.fire(500);ready(h.speech[2]);
 assert.equal(h.speech[2].posts.at(-1).id,2,'accepted audio is retried after the second death');
 await h.speech[2].onmessage({data:{type:'result',id:2,text:'二回目の復旧'}});
 assert.equal(h.messages.some(m=>m.type==='speech-error'),false,'both allowed recoveries remain invisible to the user');

 vad.onmessage({data:{type:'segment',job:job(3)}});
 h.speech[2].onmessage({data:{type:'error',error:'第三次中斷'}});
 const terminal=h.messages.findLast(m=>m.type==='speech-error');
 assert.match(terminal.error,/自動復原已達上限/);
 assert.equal(h.speech.length,3,'a permanently failing host is not launched forever');

 await h.call({type:'offscreen-start',session:'manual',streamId:'test',recording:true,mode:'desktop'});
 const manual=h.speech.at(-1);ready(manual);
 manual.onmessage({data:{type:'error',error:'手動重開後中斷'}});
 h.fire(250);
 assert.equal(h.speech.length,5,'manual Start receives a fresh recovery budget');
 const stopped=await h.call({type:'offscreen-stop'});
 assert.equal(stopped.ok,true);
});

async function seekDuringDecode(final){
 const h=harness();
 await h.call({type:'offscreen-start',session:'before',streamId:'test',recording:true,mode:'desktop'});
 const vad=h.workers.find(w=>w.url.startsWith('vad')),worker=h.speech[0];
 vad.onmessage({data:{type:'ready'}});
 await worker.onmessage({data:{type:'ready'}});
 // The detector restarts both counters at 1 after a timeline reset.
 const segment=(epoch,final)=>vad.onmessage({data:{type:'segment',job:{
  epoch,id:1,utteranceId:1,final,utteranceEnd:final,audio:new Float32Array(16000),
  sampleCount:16000,audioEndAt:Date.now(),speechAt:Date.now()-1000
 }}});
 segment(0,final);
 assert.equal(worker.posts.at(-1).segment,'0:1');
 await h.call({type:'offscreen-reset',session:'after'});
 segment(1,true);
 return {h,vad,worker};
}

test('a late preview cannot cut new speech after a seek and the next final still runs',async()=>{
 const {h,vad,worker}=await seekDuringDecode(false);
 await worker.onmessage({data:{type:'result',id:1,text:'前の文',guide:{pauseSamples:4800,endSample:6144}}});
 assert.equal(vad.posts.some(m=>m.type==='transcript'),false);
 assert.equal(worker.posts.at(-1).segment,'1:1');
 await worker.onmessage({data:{type:'result',id:1,text:'次の文'}});
 const hints=vad.posts.filter(m=>m.type==='transcript');
 assert.deepEqual(hints.map(m=>[m.epoch,m.text]),[[1,'次の文']]);
 await h.call({type:'offscreen-stop'});
});

test('restarting after a seek keeps the new final with the same segment id',async()=>{
 const {h,worker}=await seekDuringDecode(true);
 await worker.onmessage({data:{type:'error',error:'辨識中斷'}});
 h.fire(250);
 const recovered=h.speech[1];
 await recovered.onmessage({data:{type:'ready'}});
 assert.deepEqual(recovered.posts.filter(m=>m.type==='decode').map(m=>m.segment),['1:1']);
 await h.call({type:'offscreen-stop'});
});

test('desktop recovery runs accepted finals and the newest preview before an interrupted stale preview',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'ordering',streamId:'test',recording:true,mode:'desktop'});
 const vad=h.workers.find(w=>w.url.startsWith('vad'));
 vad.onmessage({data:{type:'ready'}});
 const ready=worker=>worker.onmessage({data:{type:'ready',model:'local',dtype:'q4'}});
 const job=(id,final,sampleCount)=>({id,utteranceId:id,final,utteranceEnd:final,epoch:0,audio:new Float32Array(16000).fill(.1),audioEndAt:Date.now(),speechAt:Date.now()-500,speechSeconds:1,voicedSeconds:1,sampleCount});

 ready(h.speech[0]);
 vad.onmessage({data:{type:'segment',job:job(1,false,100)}});
 vad.onmessage({data:{type:'segment',job:job(2,true,160)}});
 vad.onmessage({data:{type:'segment',job:job(3,false,200)}});
 h.speech[0].onmessage({data:{type:'error',error:'預覽期間中斷'}});
 h.fire(250);ready(h.speech[1]);
 assert.equal(h.speech[1].posts.at(-1).id,2,'accepted final is not blocked by the stale preview');
 await h.speech[1].onmessage({data:{type:'result',id:2,text:'完成した文'}});
 assert.equal(h.speech[1].posts.at(-1).id,3,'the newest rolling preview follows the final');
 assert.equal(h.speech[1].posts.some(post=>post.id===1),false,'obsolete interrupted preview is not decoded');
 await h.call({type:'offscreen-stop'});
});

test('desktop recovery retries an interrupted preview when no newer work exists',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'preview-retry',streamId:'test',recording:true,mode:'desktop'});
 const vad=h.workers.find(w=>w.url.startsWith('vad'));
 vad.onmessage({data:{type:'ready'}});
 const job={id:1,utteranceId:1,final:false,epoch:0,audio:new Float32Array(16000).fill(.1),audioEndAt:Date.now(),speechAt:Date.now()-500,speechSeconds:1,voicedSeconds:1,sampleCount:16000};
 h.speech[0].onmessage({data:{type:'ready',model:'local',dtype:'q4'}});
 vad.onmessage({data:{type:'segment',job}});
 h.speech[0].onmessage({data:{type:'error',error:'預覽期間中斷'}});
 h.fire(250);h.speech[1].onmessage({data:{type:'ready',model:'local',dtype:'q4'}});
 assert.equal(h.speech[1].posts.at(-1).id,1,'the still-useful preview is retried');
 await h.call({type:'offscreen-stop'});
});

test('optional FP16 failure terminates its worker before loading FP32',async()=>{
 const h=harness();
 assert.equal((await h.call({type:'offscreen-start',session:'profile',streamId:'test',mode:'browser',speechProfile:'small-fp16',sourceLanguage:'ja'})).ok,true);
 const speech=()=>h.workers.filter(w=>w.url.startsWith('speech-worker.js'));
 const [first]=speech();
 assert.equal(first.posts[0].profile,'small-fp16');
 await first.onmessage({data:{type:'profile-fallback'}});
 const [,fallback]=speech();
 assert.equal(first.terminated,true);
 assert.equal(fallback.posts[0].profile,'default');
 assert.equal(fallback.posts[0].sourceLanguage,'ja');
 await fallback.onmessage({data:{type:'ready',model:'whisper-small',dtype:'fp32'}});
 assert.ok(h.messages.some(m=>m.type==='model-status'&&m.text.includes('已回到 FP32')));
 await h.call({type:'offscreen-stop'});
});

const invalidGpu='failed to call OrtRun(). ERROR_CODE: 1, ERROR_MESSAGE: WebGPU validation failed. [Invalid Buffer (unlabeled)] is invalid due to a previous error. While calling [Device].CreateBindGroup([BindGroupDescriptor "Div"]).';
async function browserSession(options={}){
 const h=harness();
 const start=()=>h.call({type:'offscreen-start',mode:'browser',streamId:'fake',session:'gpu',sourceLanguage:'ja',...options});
 await start();
 const vad=h.workers.find(w=>w.url.startsWith('vad'));
 vad.onmessage({data:{type:'ready'}});
 const speech=()=>h.workers.filter(w=>w.url.startsWith('speech-worker'));
 const current=()=>speech().at(-1);
 const message=(data,w=current())=>w.onmessage({data});
 const ready=()=>message({type:'ready',model:current().posts[0].model||'whisper-small',dtype:'fp32'});
 const fail=(error=invalidGpu)=>message({type:'error',error});
 const job=(id,final=true,age=0,epoch=0)=>vad.onmessage({data:{type:'segment',job:{
  id,utteranceId:id,epoch,final,utteranceEnd:final,voicedSeconds:1,speechSeconds:1,
  audioEndAt:Date.now()-age,speechAt:Date.now()-age-1000,sampleCount:16000,audio:new Float32Array(16000).fill(.1)
 }}});
 return {h,start,vad,speech,current,message,ready,fail,job};
}

test('#75 replaces the rejected GPU worker, replays a fresh final once, and clears CPU mode on manual start',async()=>{
 const {h,start,current,ready,fail,job,message,speech}=await browserSession();
 const old=current();await ready();job(21);await fail();
 assert.equal(old.terminated,true);
 await message({type:'result',id:21,text:'舊字幕'},old);
 h.fire(250);
 assert.equal(current().posts[0].device,'wasm');
 assert.equal(current().posts[0].model,'whisper-base');
 assert.equal(current().posts[0].profile,'default');
 await message({type:'progress',progress:100});
 await ready();
 assert.equal(current().posts.at(-1).id,21);
 await message({type:'result',id:21,text:'今日は晴れです。'});
 assert.deepEqual(h.messages.filter(m=>m.type==='speech-result'&&m.final).map(m=>m.text),['今日は晴れです。']);
 job(22,false);
 assert.equal(current().posts.at(-1).id,21,'a speculative decode must not block the next final on CPU');
 job(22,true);
 assert.equal(current().posts.at(-1).id,22);
 assert.ok(h.messages.some(m=>m.text?.includes('(CPU)')));
 assert.equal(h.messages.some(m=>m.type==='speech-error'||m.text?.includes('100%')||m.text?.includes('OrtRun')),false);
 await h.call({type:'offscreen-stop'});await start();
 assert.equal(speech().length,3);
 assert.notEqual(current().posts[0].device,'wasm');
});

test('#75 falls back during initialization, including missing adapters and a broken FP16 device',async()=>{
 for(const error of ['WebGPU not available on this browser','Unsupported device: "webgpu". Should be one of: wasm.','no available backend found. ERR: [webgpu] failed','Failed to get GPU adapter.', 'GPUValidationError','GPUDeviceLost','WebGPU device was lost',invalidGpu]){
  const {h,current,fail}=await browserSession();
  await fail(error);h.fire(250);assert.equal(current().posts[0].device,'wasm',error);
 }
 const {h,current,message}=await browserSession({speechProfile:'small-fp16'});
 await message({type:'profile-fallback',error:invalidGpu});h.fire(250);
 assert.equal(current().posts[0].profile,'default');
 assert.equal(current().posts[0].device,'wasm');
});

test('#75 recording retries interrupted finals in order without the live freshness cutoff',async()=>{
 const {h,current,ready,fail,job,message}=await browserSession({recording:true});
 await ready();job(10,true,8000);job(11,true,7000);await fail();job(12);
 h.fire(250);await ready();
 for(const id of [10,11,12]){
  assert.equal(current().posts.at(-1).id,id);
  await message({type:'result',id,text:'段落です。'});
 }
 assert.deepEqual(current().posts.filter(m=>m.type==='decode').map(m=>m.id),[10,11,12]);
});

test('#75 a newer final replaces an interrupted preview and no old timeline returns',async()=>{
 const {h,current,message,ready,fail,job}=await browserSession();
 await ready();job(4,false);job(4,true);await fail();job(5,true);
 h.fire(250);await ready();
 assert.equal(current().posts.at(-1).final,true);
 await message({type:'result',id:4,text:'第一段です。'});
 assert.deepEqual(current().posts.filter(m=>m.type==='decode').map(m=>m.id),[4,5]);
 const second=await browserSession();await second.ready();second.job(10);await second.fail();
 await second.h.call({type:'offscreen-reset',session:'seek'});
 second.h.fire(250);await second.ready();
 assert.equal(second.current().posts.some(m=>m.type==='decode'),false);
});

test('#75 fresh browser finals survive warmup but expired live audio is skipped',async()=>{
 const {h,current,ready,job,fail}=await browserSession();
 await ready();job(2);await fail();job(3,true,9000);job(4);
 h.fire(250);await ready();
 assert.equal(current().posts.at(-1).id,4);
});

test('#75 the CPU route has a bounded restart budget and never loops to the failed GPU',async()=>{
 const {h,current,fail,speech}=await browserSession();
 await fail();h.fire(250);await fail('WASM failed');h.fire(500);
 assert.equal(current().posts[0].device,'wasm');
 await fail('WASM failed');
 assert.equal(speech().length,3);
 assert.equal(h.messages.filter(m=>m.type==='speech-error').length,1);
 assert.ok(current().terminated);
});

test('#75 ordinary errors keep their existing backend and a stopped capture cannot resurrect a worker',async()=>{
 for(const reason of ['NetworkError: model download failed','failed to call OrtRun(). Invalid input dimensions','辨識逾時']){
  const {h,current,fail}=await browserSession();
  await fail(reason);h.fire(250);assert.notEqual(current().posts[0].device,'wasm');
 }
 const {h,fail,speech}=await browserSession();
 await fail();await h.call({type:'offscreen-stop'});
 assert.throws(()=>h.fire(250),/missing/);
 assert.equal(speech().length,1);
});

test('#75 a late progress event cannot cancel a decode timeout or show a download after readiness',async()=>{
 const {h,ready,job,message}=await browserSession();
 await ready();job(1);await message({type:'progress',progress:98});
 assert.equal(h.messages.some(m=>m.text?.includes('98%')),false);
 h.fire(15000);h.fire(250);
});

test('#75 an error from Desktop or Korean Zipformer cannot select the Whisper CPU backend directly',async()=>{
 const d=harness();
 await d.call({type:'offscreen-start',session:'desktop',mode:'desktop',sourceLanguage:'ja',streamId:'test'});
 d.speech[0].onmessage({data:{type:'error',error:invalidGpu}});
 d.fire(250);assert.equal(d.speech.length,2);assert.equal(d.speech[1].posts[0].device,undefined);
 const {h,current}=await browserSession({sourceLanguage:'ko'});
 h.workers.find(w=>w.url.includes('zipformer')).onmessage({data:{type:'error',error:invalidGpu}});
 h.fire(250);assert.equal(current().posts[0].device,undefined);
});
