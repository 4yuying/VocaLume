import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {SpeechResultFilter,cleanText} from '../stream-core.mjs';
import {Agreement,DecodeQueue,Measurements} from '../streaming.mjs';
import {PreviewBudget} from '../preview-budget.mjs';

function harness(getUserMedia,resume,deliver,creatingWorker,interval=()=>1){
 let listener,capture,now=0;const speech=[],workers=[],messages=[],timers=[],contexts=[];
 class Worker{constructor(url){creatingWorker?.();this.url=url;this.posts=[];workers.push(this);}postMessage(m){this.posts.push(m);}terminate(){this.terminated=true;}}
 class DesktopWorker extends Worker{constructor(){super('speech-desktop');speech.push(this);}}
 class AudioContext{constructor(){contexts.push(this);this.sampleRate=48000;this.audioWorklet={addModule:async()=>{}};}resume(){return resume?.();}createMediaStreamSource(){return {connect(){},disconnect(){}};}close(){this.closed=true;return Promise.resolve();}}
 class AudioWorkletNode{constructor(){this.port={postMessage:m=>{
  this.command=m;if(m.type==='reset')this.port.onmessage({data:m});
 }};capture=this;}connect(){}disconnect(){}}
 const track={stop(){}};
 const chrome={runtime:{sendMessage:async m=>{messages.push(m);return deliver?.(m)??{ok:true};},onMessage:{addListener:f=>listener=f}}};
 const timeout=(fn,ms)=>{const timer={fn,ms,cleared:false};timers.push(timer);return timer;};
 const src=fs.readFileSync(new URL('../offscreen.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(src,{chrome,Worker,DesktopWorker,AudioContext,AudioWorkletNode,navigator:{mediaDevices:{getUserMedia:getUserMedia??(async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]}))}},SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,Date,performance:{now:()=>now},setTimeout:timeout,clearTimeout:t=>{if(t)t.cleared=true;},setInterval:interval,clearInterval(){}});
 const call=(m,sender={})=>new Promise(r=>listener(m,sender,r));
 const fire=ms=>{const t=timers.find(x=>x.ms===ms&&!x.cleared&&!x.fired);assert.ok(t,`missing ${ms} ms timer`);t.fired=true;t.fn();};
 return {call,fire,speech,workers,messages,contexts,advance:ms=>{now+=ms;},get capture(){return capture;}};
}

for(const cause of ['ended','processor','during stop','flush timeout'])test('recording preserves accepted finals on input loss: '+cause,async()=>{
 const track={stop(){}},h=harness(async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]}));
 await h.call({type:'offscreen-start',session:'a',mode:'browser',recording:true,sourceLanguage:'ko',streamId:'test'});
 const [vad,worker]=h.workers;
 vad.onmessage({data:{type:'ready'}});await worker.onmessage({data:{type:'ready'}});
 h.capture.port.onmessage({data:new Float32Array(64)});
 for(const id of [1,2])vad.onmessage({data:{type:'segment',job:{epoch:1,id,utteranceId:id,final:true,utteranceEnd:true,
  voicedSeconds:.5,sampleCount:8000,audio:new Float32Array(32).fill(id/4),audioEndAt:Date.now()}}});
 vad.onmessage({data:{type:'processed',epoch:1}});
 const stop=()=>h.call({type:'offscreen-stop',owner:'a',drain:true});
 let stopping;
 if(cause==='during stop'||cause==='flush timeout')stopping=stop();
 if(cause==='ended')track.onended();
 else if(cause!=='flush timeout')h.capture.onprocessorerror();
 stopping??=stop();
 if(cause==='ended')h.capture.port.onmessage({data:{type:'flushed'}});
 if(cause==='flush timeout')h.fire(5000);
 assert.equal(vad.posts.filter(m=>m.type==='flush').length,1);
 vad.onmessage({data:{type:'flushed',epoch:1}});
 for(const id of [1,2]){
  assert.equal(worker.posts.at(-1).id,id);
  await worker.onmessage({data:{type:'result',id,text:'PCM'+id}});
 }
 assert.deepEqual(h.messages.filter(m=>m.type==='speech-result'&&m.final).map(m=>m.id),[1000001,1000002]);
 assert.equal(h.messages.filter(m=>m.type==='speech-error').length,1);
 assert.ok(worker.terminated&&vad.terminated);
 assert.equal((await stopping).ok,false);
});

test('queued worklet blocks cannot cross two seeks and only the new tail drains',async()=>{
 const h=harness(),pending=[];
 await h.call({type:'offscreen-start',session:'a',mode:'browser',recording:true,streamId:'test'});
 let Processor;
 vm.runInNewContext(fs.readFileSync(new URL('../audio-worklet.js',import.meta.url),'utf8'),{
  Float32Array,registerProcessor:(_,p)=>Processor=p,
  AudioWorkletProcessor:class{constructor(){this.port={postMessage:data=>pending.push(data)};}}
 });
 const cap=new Processor(),vad=h.workers[0],port=h.capture.port;
 port.postMessage=data=>cap.port.onmessage({data});
 const push=(value,n)=>{for(let i=0;i<n;i++)cap.process([[new Float32Array(128).fill(value)]]);};
 const deliver=()=>{while(pending.length)port.onmessage({data:pending.shift()});};
 vad.onmessage({data:{type:'ready'}});
 push(.125,16);deliver();vad.onmessage({data:{type:'processed',epoch:1}});
 for(const session of ['b','c']){
  push(.75,16); // full packet posted before the reset, delivered after it
  await h.call({type:'offscreen-reset',owner:'a',session});
 }
 push(-.25,1);
 const stopping=h.call({type:'offscreen-stop',owner:'a',drain:true});
 deliver();port.onmessage({data:{type:'flushed'}});
 const audio=vad.posts.filter(m=>m.type==='audio');
 assert.deepEqual(audio.map(m=>m.epoch),[1,3]);
 assert.equal(audio[1].batch[0].length,128);
 assert.ok(audio[1].batch[0].every(x=>x===-.25));
 vad.onmessage({data:{type:'processed',epoch:3}});
 assert.equal(vad.posts.filter(m=>m.type==='flush').length,1);
 vad.onmessage({data:{type:'flushed',epoch:3}});
 assert.equal((await stopping).ok,true);
});

test('a seek also clears a partial worklet block before silence and new speech',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'a',mode:'browser',streamId:'test'});
 let Processor;
 vm.runInNewContext(fs.readFileSync(new URL('../audio-worklet.js',import.meta.url),'utf8'),{
  Float32Array,registerProcessor:(_,p)=>Processor=p,
  AudioWorkletProcessor:class{constructor(){this.port={postMessage:data=>h.capture.port.onmessage({data})};}}
 });
 const cap=new Processor(),vad=h.workers[0];
 h.capture.port.postMessage=data=>cap.port.onmessage({data});
 vad.onmessage({data:{type:'ready'}});
 for(let i=0;i<31;i++)cap.process([[new Float32Array(128).fill(.75)]]);
 vad.onmessage({data:{type:'processed',epoch:1}});
 await h.call({type:'offscreen-reset',owner:'a',session:'b'});
 for(let i=0;i<8;i++)cap.process([]);
 for(let i=0;i<8;i++)cap.process([[new Float32Array(128).fill(-.25)]]);
 const m=vad.posts.at(-1);
 assert.equal(m.epoch,2);assert.equal(m.batch[0].length,2048);
 assert.ok(m.batch[0].subarray(0,1024).every(x=>x===0));
 assert.ok(m.batch[0].subarray(1024).every(x=>x===-.25));
 await h.call({type:'offscreen-stop'});
});

test('a worklet failure stops only its own capture and reports the interruption once',async()=>{
 const h=harness(),open=session=>h.call({type:'offscreen-start',mode:'browser',session});
 await open('a');const old=h.capture;
 await open('b');old.onprocessorerror();
 assert.equal(h.messages.some(m=>m.type==='speech-error'),false);
 assert.equal(h.contexts[1].closed,undefined);
 const current=h.capture;
 current.onprocessorerror();current.onprocessorerror();
 const failures=h.messages.filter(m=>m.type==='speech-error');
 assert.deepEqual(failures.map(m=>m.session),['b']);
 assert.match(failures[0].error,/分頁音訊已中斷/);
 assert.equal(h.contexts[1].closed,true);
});

test('stale controls cannot stop a replacement capture, even after a seek',async()=>{
 const h=harness();
 const open=session=>h.call({type:'offscreen-start',session,mode:'desktop',streamId:'fake'});
 await open('a');await open('b');
 const current=h.speech.at(-1);
 assert.equal(h.speech[0].terminated,true);
 for(const type of ['offscreen-stop','offscreen-start','offscreen-reset']){
  assert.equal((await h.call({type,session:'bad'},{tab:{id:7}})).ok,false);
 }
 assert.ok(!current.terminated);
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

for(const queued of [false,true])test(`stop after a seek and a stale decode failure (new final queued: ${queued})`,async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'a',mode:'browser',sourceLanguage:'ko',streamId:'test',recording:true});
 const vad=h.workers.find(w=>w.url.startsWith('vad')),worker=h.workers.find(w=>w.url==='korean-zipformer-worker.js');
 vad.onmessage({data:{type:'ready'}});await worker.onmessage({data:{type:'ready'}});
 const segment=epoch=>{
  h.capture.port.onmessage({data:new Float32Array(8)});
  vad.onmessage({data:{type:'segment',job:{epoch,id:1,utteranceId:1,final:true,utteranceEnd:true,audio:new Float32Array(8),audioEndAt:Date.now()}}});
  vad.onmessage({data:{type:'processed',epoch,vadMs:1}});
 };
 segment(1);
 assert.equal(worker.posts.at(-1).segment,'1:1');
 await h.call({type:'offscreen-reset',owner:'a',session:'b'});
 if(queued)segment(2);
 const stopping=h.call({type:'offscreen-stop',owner:'a',drain:true});
 h.capture.port.onmessage({data:{type:'flushed'}});
 assert.equal(vad.posts.at(-1).type,'flush');
 assert.equal(vad.posts.at(-1).epoch,2);
 vad.onmessage({data:{type:'flushed',epoch:2}});
 await worker.onmessage({data:{type:'error',error:'stale decode failed'}});
 assert.equal(worker.terminated,true);
 if(queued){
  h.fire(250);
  const next=h.workers.at(-1);
  await next.onmessage({data:{type:'ready'}});
  assert.equal(next.posts.at(-1).segment,'2:1');
  assert.ok(!vad.terminated);
  await next.onmessage({data:{type:'result',id:1,text:''}});
  assert.equal(next.terminated,true);
 }
 assert.equal(vad.terminated,true);
 assert.equal((await stopping).ok,true);
});

test('stopping a Korean load retires late events without starting fallback',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'ko',streamId:'test',mode:'browser',sourceLanguage:'ko'});
 const zip=h.workers.find(w=>w.url==='korean-zipformer-worker.js');
 await zip.onmessage({data:{type:'progress',progress:42,fromCache:true}});
 assert.equal((await h.call({type:'offscreen-stop',owner:'ko'})).ok,true);
 assert.equal(zip.terminated,true);
 const count=h.messages.length;
 for(const type of ['error','ready','progress'])await zip.onmessage({data:{type,error:'late'}});
 assert.equal(h.messages.length,count);
 assert.throws(()=>h.fire(250),/missing 250 ms timer/);
 assert.equal(h.workers.some(w=>w.url.startsWith('speech-worker.js')),false);
});

test('changing language cancels a Korean fallback and a new Korean session tries Zipformer again',async()=>{
 const h=harness();
 const start=(session,sourceLanguage)=>h.call({type:'offscreen-start',session,sourceLanguage,streamId:'test',mode:'browser'});
 await start('first','ko');
 const zip=h.workers.at(-1);
 assert.equal(zip.url,'korean-zipformer-worker.js');
 await zip.onmessage({data:{type:'error',error:'storage busy'}});
 assert.equal(zip.terminated,true);
 await start('second','ja');
 const japanese=h.workers.at(-1);
 assert.ok(japanese.url.startsWith('speech-worker.js'));
 assert.equal(japanese.posts[0].sourceLanguage,'ja');
 assert.throws(()=>h.fire(250),/missing 250 ms timer/);
 await zip.onmessage({data:{type:'ready'}});
 await start('third','ko');
 assert.equal(japanese.terminated,true);
 assert.equal(h.workers.at(-1).url,'korean-zipformer-worker.js');
 assert.equal(h.workers.at(-1).posts[0].sourceLanguage,'ko');
 await h.call({type:'offscreen-stop',owner:'third'});
});

test('Korean model progress distinguishes cached files from downloads',async()=>{
 for(const [fromCache,label] of [[true,'載入辨識模型 '],[false,'下載辨識模型 ']]){
  const h=harness();
  await h.call({type:'offscreen-start',session:'ko',streamId:'test',mode:'browser',sourceLanguage:'ko'});
  const worker=h.workers.find(w=>w.url==='korean-zipformer-worker.js');
  worker.onmessage({data:{type:'progress',progress:80,fromCache}});
  assert.ok(h.messages.some(m=>m.type==='model-status'&&m.text===label+'80%…'));
  await h.call({type:'offscreen-stop'});
 }
});

test('Korean recovery clears the retired model in health until Whisper is ready',async()=>{
 let pulse;
 const h=harness(undefined,undefined,undefined,undefined,fn=>{pulse=fn;return 1;});
 const health=()=>{
  pulse();
  const m=h.messages.at(-1);
  assert.equal(m.type,'audio-health');
  return [m.ready,m.model,m.dtype];
 };
 await h.call({type:'offscreen-start',session:'ko',streamId:'test',mode:'browser',sourceLanguage:'ko'});
 const [vad,zip]=h.workers;
 assert.equal(zip.url,'korean-zipformer-worker.js');
 vad.onmessage({data:{type:'ready'}});
 await zip.onmessage({data:{type:'ready',model:'Korean Zipformer 174M',dtype:'int8'}});
 assert.deepEqual(health(),[true,'Korean Zipformer 174M','int8']);
 await zip.onmessage({data:{type:'error',error:'decode failed'}});
 assert.equal(zip.terminated,true);
 h.fire(250);
 const whisper=h.workers.at(-1);
 assert.ok(whisper.url.startsWith('speech-worker.js'));
 assert.deepEqual(health(),[false,null,null]);
 await whisper.onmessage({data:{type:'ready',model:'whisper-small',dtype:'fp32'}});
 assert.deepEqual(health(),[true,'whisper-small','fp32']);
 await h.call({type:'offscreen-stop'});
});

test('local Korean cache body failures stop without scheduling a Whisper download',async()=>{
 const h=harness();
 const start=session=>h.call({type:'offscreen-start',session,mode:'browser',sourceLanguage:'ko',streamId:'test'});
 await start('old');
 const [vad,zip]=h.workers;
 assert.equal(zip.url,'korean-zipformer-worker.js');
 await zip.onmessage({data:{type:'error',code:'KO_CACHE_BODY',error:'private failure text'}});
 assert.ok(zip.terminated&&vad.terminated);
 const errors=h.messages.filter(m=>m.type==='speech-error');
 assert.equal(errors.length,1);
 assert.equal(errors[0].session,'old');
 assert.match(errors[0].error,/韓文.*快取/);
 assert.doesNotMatch(errors[0].error,/private|Whisper/);
 assert.throws(()=>h.fire(250),/missing 250 ms timer/);
 assert.throws(()=>h.fire(120000),/missing 120000 ms timer/);
 await start('new');
 const next=h.workers.at(-1);
 assert.equal(next.url,'korean-zipformer-worker.js');
 await zip.onmessage({data:{type:'error',code:'KO_CACHE_BODY'}});
 assert.ok(!next.terminated);
 // An ordinary transport error must still take the normal fallback.
 await next.onmessage({data:{type:'error',error:'Korean model download failed'}});
 h.fire(250);
 assert.ok(h.workers.at(-1).url.startsWith('speech-worker.js'));
 await h.call({type:'offscreen-stop',owner:'new'});
});

test('Korean browser recognition falls back to Whisper once when Zipformer is unavailable',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'ko',streamId:'test',mode:'browser',sourceLanguage:'ko',speechProfile:'small-fp16'});
 const zipformer=h.workers.find(w=>w.url==='korean-zipformer-worker.js');
 assert.ok(zipformer);
 zipformer.onmessage({data:{type:'error',error:'model unavailable'}});
 assert.equal(zipformer.terminated,true);
 h.fire(250);
 const whisper=h.workers.find(w=>w.url.startsWith('speech-worker.js'));
 assert.ok(whisper);
 assert.equal(whisper.posts[0].sourceLanguage,'ko');
 assert.equal(whisper.posts[0].profile,'small-fp16','Zipformer failed before Whisper could try the selected precision');
 assert.equal(h.workers.filter(w=>w.url==='korean-zipformer-worker.js').length,1);
 await h.call({type:'offscreen-stop'});
});

test('raw model paths stay out of retry messages and the final stop notice',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'paths',streamId:'test',mode:'desktop'});
 const fail=(i,error)=>h.speech[i].onmessage({data:{type:'error',error}});
 await fail(0,'open D:\\synthetic\\private\\model');h.fire(250);
 await fail(1,"open '/synthetic/private/model'");h.fire(500);
 await fail(2,'open \\\\synthetic\\private\\model');
 const notices=h.messages.filter(m=>m.type==='model-status'||m.type==='speech-error').map(m=>m.text||m.error);
 assert.doesNotMatch(notices.join(' '),/synthetic/);
 assert.ok(notices.some(text=>text.includes('語音模型發生錯誤，250 毫秒後進行第 1/2 次復原')));
 assert.match(notices.at(-1),/語音模型發生錯誤；自動復原已達上限/);
});

test('Whisper recovery keeps HTTP status but never echoes the download location',async()=>{
 const {h,fail}=await browserSession();
 await fail('Unauthorized access to file: "synthetic://private/404".');h.fire(250);
 await fail('Error (429) occurred while trying to load file: "synthetic://private/401".');h.fire(500);
 await fail('Forbidden access to file: "synthetic://private/500".');
 const notices=h.messages.filter(m=>m.type==='model-status'||m.type==='speech-error').map(m=>m.text||m.error);
 assert.doesNotMatch(notices.join(' '),/synthetic|private/);
 assert.ok(notices.some(text=>text.includes('下載來源拒絕存取（HTTP 401），250 毫秒後進行第 1/2 次復原')));
 assert.ok(notices.some(text=>text.includes('模型下載失敗（HTTP 429），500 毫秒後進行第 2/2 次復原')));
 assert.match(notices.at(-1),/^下載來源拒絕存取（HTTP 403）；自動復原已達上限/);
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
 assert.equal(worker.posts[0].owner,'before');
 assert.equal(worker.posts.at(-1).owner,'before');
 assert.equal(worker.posts.at(-1).session,'after');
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

test('constructor failures after a crash use the remaining retry and release the graph',async()=>{
 let fail=false,stops=0;
 const track={stop(){stops++;}};
 const h=harness(async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]}),undefined,undefined,
  ()=>{if(fail)throw Error('worker unavailable');});
 assert.equal((await h.call({type:'offscreen-start',session:'crash',streamId:'test',mode:'browser'})).ok,true);
 const [vad,worker]=h.workers;
 fail=true;worker.onerror();h.fire(250);
 assert.equal(stops,0);
 assert.equal(worker.terminated,true);
 assert.equal(h.messages.some(m=>m.type==='speech-error'),false);
 h.fire(500);
 assert.equal(h.messages.filter(m=>m.type==='speech-error').length,1);
 assert.equal(stops,1);assert.equal(vad.terminated,true);assert.equal(h.contexts[0].closed,true);
 assert.throws(()=>h.fire(30000),/missing/);
 assert.throws(()=>h.fire(120000),/missing/);
 worker.onerror();
 assert.equal(stops,1);
 assert.throws(()=>h.fire(250),/missing/);
});

test('a failed FP32 constructor after profile fallback can still recover',async()=>{
 let fail=false;
 const h=harness(undefined,undefined,undefined,()=>{if(fail)throw Error('worker unavailable');});
 await h.call({type:'offscreen-start',session:'profile',streamId:'test',mode:'browser',speechProfile:'small-fp16'});
 const [vad,first]=h.workers;
 fail=true;await first.onmessage({data:{type:'profile-fallback'}});
 assert.ok(first.terminated);assert.ok(!vad.terminated);
 fail=false;h.fire(250);
 const next=h.workers.at(-1);
 assert.notEqual(next,first);assert.equal(next.posts[0].profile,'default');
 await next.onmessage({data:{type:'ready'}});
 assert.equal(h.messages.some(m=>m.type==='speech-error'),false);
 await h.call({type:'offscreen-stop',owner:'profile'});
 assert.ok(next.terminated&&vad.terminated);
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
 assert.ok(h.messages.some(m=>m.type==='model-status'&&m.text==='whisper-small 已回到 FP32，等待人聲'));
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

test('#75 late voice detection does not replace the CPU download notice',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'late-vad',mode:'browser',sourceLanguage:'ja',streamId:'fake'});
 const [vad,gpu]=h.workers;
 await gpu.onmessage({data:{type:'error',error:invalidGpu}});
 h.fire(250);
 vad.onmessage({data:{type:'ready'}});
 assert.match(h.messages.findLast(m=>m.type==='model-status').text,/CPU.*294 MB/);
 await h.call({type:'offscreen-stop'});
});

test('#75 CPU recovery clears old precision, reports paused previews and resets on restart',async()=>{
 let pulse;
 const h=harness(undefined,undefined,undefined,undefined,fn=>{pulse=fn;return 1;});
 const start=async()=>{
  await h.call({type:'offscreen-start',session:'gpu',mode:'browser',sourceLanguage:'ja',streamId:'fake'});
  h.workers.at(-2).onmessage({data:{type:'ready'}});
  await h.workers.at(-1).onmessage({data:{type:'ready',model:'whisper-small',dtype:'fp16'}});
 };
 const state=()=>{
  pulse();
  const m=h.messages.at(-1);
  return [m.ready,m.model,m.dtype,Boolean(m.cpu),m.cadenceMs];
 };
 await start();
 assert.deepEqual(state(),[true,'whisper-small','fp16',false,500]);
 await h.workers.at(-1).onmessage({data:{type:'error',error:invalidGpu}});
 assert.deepEqual(state(),[false,null,null,true,null]);
 h.fire(250);
 const cpu=h.workers.at(-1);
 assert.equal(cpu.posts[0].device,'wasm');
 await cpu.onmessage({data:{type:'ready',model:'whisper-base',dtype:'fp32'}});
 assert.deepEqual(state(),[true,'whisper-base','fp32',true,null]);
 await h.call({type:'offscreen-stop'});
 await start();
 assert.deepEqual(state(),[true,'whisper-small','fp16',false,500]);
 await h.call({type:'offscreen-stop'});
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

test('a browser decoder restart keeps the first packet and fresh finals on the same VAD clock',async()=>{
 const {h,vad,current,ready,job,message,fail}=await browserSession();
 const packet=value=>{
  h.capture.port.onmessage({data:new Float32Array(1024).fill(value)});
  vad.onmessage({data:{type:'processed',probability:.9,vadMs:1}});
 };
 await ready();packet(.25);
 const old=current();
 job(1,false,0,1);
 await fail('辨識逾時');
 packet(.5);
 job(2,true,5000,1);
 h.fire(250);
 packet(.75);
 job(3,true,0,1);
 await message({type:'result',id:1,text:'前の文'},old);
 await ready();
 const packets=vad.posts.filter(m=>m.type==='audio');
 assert.deepEqual(packets.map(m=>[m.epoch,m.batch[0][0]]),[[1,.25],[1,.5],[1,.75]]);
 assert.ok(packets.slice(1).every(m=>!m.allowPreview));
 assert.deepEqual(current().posts.filter(m=>m.type==='decode').map(m=>m.segment),['1:3']);
 await message({type:'result',id:3,text:'今の文です。'});
 assert.deepEqual(h.messages.filter(m=>m.type==='speech-result').map(m=>m.text),['今の文です。']);
 await h.call({type:'offscreen-stop'});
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

for(const recording of [false,true])test(`desktop VAD warmup preserves ordered packets within the capture budget (recording=${recording})`,async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'warm',mode:'desktop',recording});
 const vad=h.workers[0];
 for(let i=1;i<=27;i++)h.capture.port.onmessage({data:Float32Array.of(i)});
 assert.equal(vad.posts.length,1);
 vad.onmessage({data:{type:'ready'}});
 assert.equal(vad.posts[1].type,'reset');
 for(let i=0;i<7;i++)vad.onmessage({data:{type:'processed'}});
 const audio=vad.posts.filter(m=>m.type==='audio');
 assert.ok(audio.every(m=>!m.allowPreview&&m.epoch===1&&m.batch.length<=4));
 assert.deepEqual(audio.flatMap(m=>Array.from(m.batch,x=>x[0])),Array.from({length:recording?27:24},(_,i)=>i+(recording?1:4)));
 await h.call({type:'offscreen-stop'});
});

for(const mode of ['browser','desktop'])test(mode+' recording keeps the onset after a silent tab fills the VAD warmup queue',async t=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'silent',mode,recording:true});
 const vad=h.workers[0],packetMs=2048*1000/h.contexts[0].sampleRate;
 let now=10000;
 t.mock.method(Date,'now',()=>now);
 for(let i=1;i<=121;i++){
  now=10000+i*packetMs;
  h.capture.port.onmessage({data:new Float32Array(2048)});
 }
 const onset=new Float32Array(2048);onset[0]=.25;onset[2047]=-.25;
 now+=packetMs+350; // Delayed delivery must not move the sample clock.
 h.capture.port.onmessage({data:onset.slice()});
 assert.ok(!h.messages.some(m=>m.type==='speech-error'));
 vad.onmessage({data:{type:'ready'}});
 assert.equal(vad.posts.find(m=>m.type==='reset').origin,Math.round(10000+2*packetMs));
 for(let i=0;i<30;i++)vad.onmessage({data:{type:'processed',epoch:1,vadMs:1}});
 const packets=vad.posts.filter(m=>m.type==='audio').flatMap(m=>m.batch);
 assert.equal(packets.length,120);
 assert.ok(packets.slice(0,-1).every(p=>p.every(v=>v===0)));
 assert.deepEqual(packets.at(-1),onset);
 await h.call({type:'offscreen-stop'});
});

test('recording still stops before dropping even one quiet nonzero sample during VAD warmup',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'quiet',mode:'browser',recording:true});
 const first=new Float32Array(2048);first[2047]=1e-8;
 h.capture.port.onmessage({data:first});
 for(let i=1;i<120;i++)h.capture.port.onmessage({data:new Float32Array(2048)});
 assert.ok(!h.messages.some(m=>m.type==='speech-error'));
 h.capture.port.onmessage({data:new Float32Array(2048)});
 assert.match(h.messages.find(m=>m.type==='speech-error').error,/積壓/);
 assert.equal(h.contexts[0].closed,true);
});

test('live VAD overrun anchors the new epoch to the start of the retained packet',async t=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'overrun',mode:'desktop'});
 const vad=h.workers[0],packetMs=2048*1000/h.contexts[0].sampleRate;
 vad.onmessage({data:{type:'ready'}});
 let now=0,packet;
 t.mock.method(Date,'now',()=>now);
 // One packet in flight, 24 waiting, then the first packet of the next epoch.
 for(let i=1;i<=26;i++){
  now=10000-Math.round((26-i)*packetMs);
  packet=new Float32Array(2048);
  h.capture.port.onmessage({data:packet});
 }
 const reset=vad.posts.at(-1);
 assert.equal(reset.type,'reset');
 assert.equal(reset.epoch,2);
 assert.equal(reset.origin,Math.round(now-packetMs));
 vad.onmessage({data:{type:'processed',epoch:1,vadMs:1}});
 const next=vad.posts.at(-1);
 assert.equal(next.type,'audio');
 assert.equal(next.epoch,reset.epoch);
 assert.equal(next.batch.length,1);
 assert.equal(next.batch[0],packet);
 await h.call({type:'offscreen-stop'});
});

test('a seek discards buffered startup audio and a stop prevents late VAD replay',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'warm',mode:'desktop'});
 const vad=h.workers[0];
 h.capture.port.onmessage({data:Float32Array.of(1)});
 await h.call({type:'offscreen-reset',session:'seek'});
 h.capture.port.onmessage({data:Float32Array.of(2)});
 vad.onmessage({data:{type:'ready'}});
 assert.deepEqual(Array.from(vad.posts.at(-1).batch,x=>x[0]),[2]);
 await h.call({type:'offscreen-stop'});
 const count=vad.posts.length;
 vad.onmessage({data:{type:'ready'}});
 assert.equal(vad.posts.length,count);
});

test('first desktop readiness after retry expires old live work only, stale previews cannot delay finals',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'retry',mode:'desktop'});
 const vad=h.workers[0];
 vad.onmessage({data:{type:'ready'}});
 const emit=(id,ago,final=true)=>vad.onmessage({data:{type:'segment',job:{id,epoch:0,final,audio:Float32Array.of(1),audioEndAt:Date.now()-ago,speechEndAt:123}}});
 emit(1,9000);emit(2,500);
 h.speech[0].onmessage({data:{type:'error',error:'offline'}});
 h.fire(250);
 const worker=h.speech[1];
 await worker.onmessage({data:{type:'ready'}});
 assert.equal(worker.posts.at(-1).id,2);
 assert.equal(worker.posts.at(-1).speechEndAt,123);
 await worker.onmessage({data:{type:'result',id:2,text:''}});
 emit(3,9000,false);emit(4,9000);
 assert.deepEqual(worker.posts.filter(m=>m.type==='decode').map(m=>m.id),[2,4]);
 await h.call({type:'offscreen-stop'});
});

test('a superseded stream failure cannot terminate the current tab',async()=>{
 let rejectOld,first=true;
 const track={stop(){}};
 const h=harness(()=>{if(first){first=false;return new Promise((_,reject)=>{rejectOld=reject;});}
  return Promise.resolve({getTracks:()=>[track],getAudioTracks:()=>[track]});});
 const old=h.call({type:'offscreen-start',session:'old',mode:'desktop'});
 await h.call({type:'offscreen-start',session:'new',mode:'desktop'});
 rejectOld(new Error('cancelled'));
 assert.equal((await old).ok,false);
 assert.ok(!h.speech[0].terminated);
 await h.call({type:'offscreen-stop'});
});

for(const order of ['empty','slow-empty','queued','late'])test('stop preserves the VAD tail across a failed old epoch: '+order,async()=>{
 const empty=order.endsWith('empty'),slow=order==='late'||order==='slow-empty';
 let delivered,stopped=false;
 const h=harness(undefined,undefined,m=>m.type==='speech-result'?new Promise(resolve=>{delivered=resolve;}):undefined);
 await h.call({type:'offscreen-start',session:'owner',mode:'browser',sourceLanguage:'ko',streamId:'test',recording:true});
 const [vad,old]=h.workers;
 vad.onmessage({data:{type:'ready'}});
 await old.onmessage({data:{type:'ready'}});
 const packet=()=>h.capture.port.onmessage({data:new Float32Array(2048)});
 const segment=epoch=>vad.onmessage({data:{type:'segment',job:{epoch,id:1,utteranceId:1,utteranceEnd:true,
  final:true,voicedSeconds:1,sampleCount:16000,audio:new Float32Array(16000),audioEndAt:Date.now()}}});
 packet();segment(1);
 vad.onmessage({data:{type:'processed',epoch:1}});
 await h.call({type:'offscreen-reset',owner:'owner',session:'next'});
 const stopping=h.call({type:'offscreen-stop',owner:'owner',drain:true}).then(r=>{stopped=true;return r;});
 packet();
 h.capture.port.onmessage({data:{type:'flushed'}});
 assert.equal(vad.posts.at(-1).type,'audio');
 await old.onmessage({data:{type:'error',error:'old worker failed'}});
 assert.equal(old.terminated,true);
 assert.ok(!vad.terminated);
 assert.equal((await h.call({type:'offscreen-reset',owner:'owner',session:'late'})).ok,false);
 if(slow)h.fire(250);
 vad.onmessage({data:{type:'processed',epoch:2}});
 assert.equal(vad.posts.at(-1).type,'flush');
 vad.onmessage({data:{type:'flushed',epoch:1}});
 assert.ok(!vad.terminated);
 if(!empty)segment(2);
 vad.onmessage({data:{type:'flushed',epoch:2}});
 if(empty){
  if(!slow){
   assert.equal(h.workers.length,2);
   assert.throws(()=>h.fire(250),/missing 250 ms timer/);
  }
  assert.ok(h.workers.every(w=>w.terminated));
  assert.equal(h.messages.some(m=>m.type==='speech-result'),false);
 }else{
  assert.ok(!vad.terminated);
  if(order==='queued')h.fire(250);
  assert.equal(h.workers.length,3);
  const next=h.workers[2];
  await next.onmessage({data:{type:'ready'}});
  await old.onmessage({data:{type:'result',id:1,text:'이전 문장입니다.'}});
  const result=next.onmessage({data:{type:'result',id:1,text:'오늘은 날씨가 좋습니다.'}});
  await Promise.resolve();
  assert.equal(stopped,false);
  assert.ok(!vad.terminated);
  assert.deepEqual(h.messages.filter(m=>m.type==='speech-result').map(m=>[m.session,m.text,m.final]),
   [['next','오늘은 날씨가 좋습니다.',true]]);
  delivered({ok:true});await result;
  assert.equal(next.terminated,true);
 }
 assert.equal(vad.terminated,true);
 assert.equal((await stopping).ok,true);
 assert.ok(h.workers.filter(w=>w!==vad).flatMap(w=>w.posts.filter(m=>m.type==='init')).length<=2);
 assert.deepEqual(h.workers.flatMap(w=>w.posts.filter(m=>m.type==='decode').map(m=>m.segment)),
  empty?['1:1']:['1:1','2:1']);
});

test('a failed current final still retries once when the VAD has already flushed',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'owner',mode:'desktop',recording:true});
 const [vad,worker]=h.workers;
 vad.onmessage({data:{type:'ready'}});
 await worker.onmessage({data:{type:'ready'}});
 h.capture.port.onmessage({data:new Float32Array(2048)});
 vad.onmessage({data:{type:'processed',epoch:1}});
 const stopping=h.call({type:'offscreen-stop',owner:'owner',drain:true});
 h.capture.port.onmessage({data:{type:'flushed'}});
 vad.onmessage({data:{type:'segment',job:{epoch:1,id:1,utteranceId:1,final:true,utteranceEnd:true,
  audio:Float32Array.of(.5),audioEndAt:Date.now()}}});
 vad.onmessage({data:{type:'flushed',epoch:1}});
 await worker.onmessage({data:{type:'error',error:'current final failed'}});
 assert.ok(!vad.terminated);
 h.fire(250);
 const retry=h.speech[1];
 await retry.onmessage({data:{type:'ready'}});
 assert.deepEqual(h.speech.flatMap(w=>w.posts.filter(m=>m.type==='decode').map(m=>[m.segment,m.audio[0]])),
  [['1:1',.5],['1:1',.5]]);
 await retry.onmessage({data:{type:'result',id:1,text:'最後の一言です。'}});
 assert.equal((await stopping).ok,true);
 assert.equal(vad.terminated,true);
 assert.equal(h.speech.length,2);
});

for(const mode of ['desktop','browser'])test(mode+' recording drains a first partial packet even before VAD is ready',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'tail',mode,recording:true});
 const vad=h.workers[0],stopping=h.call({type:'offscreen-stop',drain:true});
 assert.equal(h.capture.command.type,'flush');
 h.capture.port.onmessage({data:Float32Array.of(.5)});
 h.capture.port.onmessage({data:{type:'flushed'}});
 h.capture.onprocessorerror(); // A late event cannot interrupt draining accepted samples.
 assert.equal(h.messages.some(m=>m.type==='speech-error'),false);
 assert.equal((await h.call({type:'offscreen-reset',session:'late'})).ok,false);
 vad.onmessage({data:{type:'ready'}});
 assert.equal(vad.posts.at(-1).batch[0][0],.5);
 vad.onmessage({data:{type:'processed'}});
 assert.equal(vad.posts.at(-1).type,'flush');
 vad.onmessage({data:{type:'flushed',epoch:1}});
 assert.equal((await stopping).ok,true);
});

for(const recording of [false,true])test('browser cold PCM and distinct finals survive first load, recording='+recording,async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'cold',mode:'browser',recording});
 const [vad,gpu]=h.workers;
 for(const value of [.25,.5])h.capture.port.onmessage({data:new Float32Array(2048).fill(value)});
 vad.onmessage({data:{type:'ready'}});
 const first=vad.posts.at(-1);
 assert.deepEqual(Array.from(first.batch,x=>x[0]),[.25,.5]);
 assert.equal(first.allowPreview,false);
 vad.onmessage({data:{type:'processed',epoch:1}});
 h.capture.port.onmessage({data:new Float32Array(2048).fill(.75)});
 assert.equal(vad.posts.at(-1).batch[0][0],.75);
 assert.equal(vad.posts.at(-1).allowPreview,false);
 vad.onmessage({data:{type:'processed',epoch:1}});
 const submit=(id,age)=>vad.onmessage({data:{type:'segment',job:{epoch:1,id,utteranceId:id,final:true,
  audio:new Float32Array(16000).fill(.25),audioEndAt:Date.now()-age,voicedSeconds:1,sampleCount:id*16000}}});
 submit(1,9000);submit(2,100);
 assert.equal(gpu.posts.length,1);
 await gpu.onmessage({data:{type:'error',error:invalidGpu}});
 h.fire(250);
 const cpu=h.workers.at(-1);
 assert.equal(cpu.posts[0].device,'wasm');
 await cpu.onmessage({data:{type:'ready'}});
 const expected=recording?[1,2]:[2];
 assert.equal(cpu.posts.at(-1).id,expected[0]);
 await cpu.onmessage({data:{type:'ready'}});
 await cpu.onmessage({data:{type:'result',id:99,text:'前の文'}});
 assert.equal(cpu.posts.length,2);
 for(const id of expected){
  assert.equal(cpu.posts.at(-1).id,id);
  await cpu.onmessage({data:{type:'result',id,text:''}});
 }
 assert.deepEqual(cpu.posts.slice(1).map(m=>m.id),expected);
 await h.call({type:'offscreen-stop'});
});

test('tab startup timeout settles the request and releases a late stream without starting workers',async()=>{
 let grant,released,stopped=0;
 const closed=new Promise(resolve=>{released=resolve;});
 const h=harness(()=>new Promise(resolve=>{grant=resolve;}));
 const start=h.call({type:'offscreen-start',session:'slow',mode:'desktop'});
 h.fire(10000);
 const response=await start;
 assert.equal(response.ok,false);
 assert.match(response.error,/逾時/);
 grant({getTracks:()=>[{stop(){stopped++;released();}}]});
 await closed;
 assert.equal(stopped,1);
 assert.equal(h.workers.length,0);
});

for(const action of ['stop','ended','timeout'])test(`suspended tab audio releases startup on ${action}`,async()=>{
 let resume,entered,stopped=0;
 const waiting=new Promise(resolve=>{entered=resolve;});
 const track={stop(){stopped++;}};
 const h=harness(async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]}),()=>new Promise(resolve=>{resume=resolve;entered();}));
 const start=h.call({type:'offscreen-start',session:'pending',mode:'desktop'});
 await waiting;
 if(action==='stop')await h.call({type:'offscreen-stop',owner:'pending'});
 else if(action==='ended')track.onended();
 else h.fire(10000);
 assert.equal((await start).ok,false);
 assert.equal(stopped,1);
 assert.equal(track.onended,null);
 resume();
 await Promise.resolve();
 assert.equal(h.workers.length,0);
 assert.equal(h.capture,undefined);
});

for(const mode of ['desktop','browser'])test(mode+' preserves retry PCM and distinct repeated finals across transfer',async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'pcm',streamId:'test',recording:true,mode});
 const vad=h.workers[0];
 vad.onmessage({data:{type:'ready'}});
 const sent=[];
 const attach=()=>{
  const worker=h.workers.at(-1);
  worker.postMessage=(message,transfer)=>{
   assert.equal(message.type,'decode');
   if(mode==='desktop')assert.equal(transfer,undefined);
   else assert.equal(transfer[0],message.audio.buffer);
   const delivered=mode==='desktop'?message:structuredClone(message,{transfer});
   sent.push(delivered);
   if(mode==='browser')assert.equal(message.audio.byteLength,0);
  };
  worker.onmessage({data:{type:'ready',model:'test'}});
  return worker;
 };
 const first=attach();
 const make=()=>Float32Array.of(9,-.25,0,.125,8).subarray(1,4);
 const one=make(),two=make();
 const submit=(id,audio)=>vad.onmessage({data:{type:'segment',job:{epoch:0,id,utteranceId:id,utteranceEnd:true,
  final:true,audio,audioEndAt:Date.now(),speechAt:Date.now()-1,sampleCount:audio.length}}});
 submit(1,one);submit(2,two);
 assert.equal(sent.length,1);
 if(mode==='desktop')assert.equal(sent[0].audio,one);
 await first.onmessage({data:{type:'error',error:'interrupted'}});
 h.fire(250);
 const retry=attach();
 assert.deepEqual(sent.map(m=>m.id),[1,1]);
 await retry.onmessage({data:{type:'result',id:1,text:''}});
 assert.deepEqual(sent.map(m=>m.id),[1,1,2]);
 for(const audio of [one,two,...sent.map(m=>m.audio)])assert.deepEqual(Array.from(audio),[-.25,0,.125]);
 if(mode==='desktop'){assert.equal(sent[1].audio,one);assert.equal(sent[2].audio,two);}
 await h.call({type:'offscreen-stop'});
});

test('desktop adapter encodes exactly the borrowed PCM view without changing its backing bytes',async()=>{
 const sent=[];
 const chrome={runtime:{onMessage:{addListener(){},removeListener(){}},
  sendMessage:async m=>{sent.push(m);return {ok:true,text:{text:''}};}}};
 const source=fs.readFileSync(new URL('../desktop-worker.js',import.meta.url),'utf8').replace('export class DesktopWorker','class DesktopWorker');
 const Adapter=vm.runInNewContext(source+'\nDesktopWorker',{chrome,crypto:{randomUUID:()=> 'test'},btoa});
 const adapter=new Adapter();
 const pcm=Float32Array.of(99,.125,-0,-.75,88),view=pcm.subarray(1,4);
 const before=Buffer.from(new Uint8Array(pcm.buffer));
 const expected=before.subarray(view.byteOffset,view.byteOffset+view.byteLength).toString('base64');
 adapter.postMessage({type:'decode',id:1,audio:view,final:false});
 adapter.postMessage({type:'decode',id:1,audio:view,final:true,owner:'before',session:'after'});
 assert.equal(sent[1].owner,'before');
 assert.equal(sent[1].session,'after');
 assert.deepEqual(sent.map(m=>m.audio),[expected,expected]);
 await Promise.resolve();
 assert.deepEqual(Buffer.from(pcm.buffer),before);
 adapter.terminate();
});

test('a rejected browser final from before a seek cannot stop the new timeline',async()=>{
 let reject;
 const h=harness(undefined,undefined,m=>m.type==='speech-result'?new Promise((_,fail)=>{reject=fail;}):undefined);
 await h.call({type:'offscreen-start',mode:'browser',session:'one',recording:true});
 const [vad,worker]=h.workers;
 vad.onmessage({data:{type:'ready'}});
 await worker.onmessage({data:{type:'ready'}});
 const submit=epoch=>vad.onmessage({data:{type:'segment',job:{epoch,id:1,utteranceId:1,
  final:true,audio:new Float32Array(16000),audioEndAt:Date.now(),voicedSeconds:1,sampleCount:16000}}});
 submit(0);
 const first=worker.onmessage({data:{type:'result',id:1,text:'今日は晴れです。'}});
 await h.call({type:'offscreen-reset',owner:'one',session:'two'});
 submit(1);
 reject(Error('old channel closed'));
 await first;
 assert.equal(h.messages.some(m=>m.type==='speech-error'),false);
 assert.equal(worker.posts.at(-1).segment,'1:1');
 assert.ok(!worker.terminated);
 await h.call({type:'offscreen-stop'});
});

for(const recording of [false,true])test('long first desktop wait preserves queue policy, recording='+recording,async()=>{
 const h=harness();
 await h.call({type:'offscreen-start',session:'busy',mode:'desktop',recording});
 const vad=h.workers[0],worker=h.speech[0];
 vad.onmessage({data:{type:'ready'}});
 const now=Date.now();
 for(let id=1;id<=61;id++){
  vad.onmessage({data:{type:'segment',job:{id,epoch:0,final:true,audio:Float32Array.of(1),
   audioEndAt:id<60?now-(60-id)*5000:now}}});
 }
 const errors=h.messages.filter(m=>m.type==='speech-error');
 if(recording){
  assert.equal(errors.length,1);
  assert.match(errors[0].error,/積壓/);
 }else{
  assert.equal(errors.length,0);
  await worker.onmessage({data:{type:'ready'}});
  assert.equal(worker.posts.at(-1).id,60);
  await worker.onmessage({data:{type:'result',id:60,text:''}});
  assert.deepEqual(worker.posts.filter(m=>m.type==='decode').map(m=>m.id),[60,61]);
 }
 await h.call({type:'offscreen-stop'});
});

for(const phase of ['worker','resume'])test('a synchronous '+phase+' failure releases the partial warmup graph before a cold start',async()=>{
 let first=true;
 const failOnce=at=>{if(first&&phase===at){first=false;throw Error('warmup failed');}};
 const h=harness(undefined,()=>{failOnce('resume');return Promise.resolve();},undefined,()=>failOnce('worker'));
 assert.equal((await h.call({type:'offscreen-prepare'})).ok,false);
 assert.equal(h.contexts[0].closed,true);
 if(phase==='worker')assert.equal(h.workers.length,0);
 else assert.equal(h.workers[0].terminated,true);
 assert.equal((await h.call({type:'offscreen-start',session:'cold',mode:'desktop',streamId:'test'})).ok,true);
 assert.equal(h.contexts.length,2);
 assert.equal(h.workers.filter(w=>w.url.startsWith('vad')&&!w.terminated).length,1);
 await h.call({type:'offscreen-stop',owner:'cold'});
 assert.equal(h.contexts[1].closed,true);
});

for(const failure of ['none','before','opening'])test('prepared VAD worker error: '+failure,async()=>{
 const h=harness(undefined,async()=>{});
 await h.call({type:'offscreen-prepare'});
 const first=h.workers[0];
 assert.equal(first.posts[0].type,'load');
 if(failure==='before')first.onerror({});
 const opening=h.call({type:'offscreen-start',session:'prepared',mode:'desktop',streamId:'test'});
 if(failure==='opening')first.onerror({});
 assert.equal((await opening).ok,true);
 const detectors=h.workers.filter(w=>w.url.startsWith('vad'));
 assert.equal(detectors.length,failure==='none'?1:2);
 assert.equal(Boolean(first.terminated),failure!=='none');
 assert.equal(detectors.flatMap(w=>w.posts).filter(m=>m.type==='init').length,1);
 assert.equal(h.speech.length,1);
 const detector=detectors.at(-1);
 h.capture.port.onmessage({data:new Float32Array(2048)});
 detector.onmessage({data:{type:'ready'}});
 assert.equal(detector.posts.at(-1).type,'audio');
 detector.onerror({});
 assert.equal(h.messages.filter(m=>m.type==='speech-error').length,1);
 assert.equal(detector.terminated,true);
});
test('native base64 encoders that ignore offsets cannot include audio outside a view',()=>{
 const sent=[],owners=[];
 const chrome={runtime:{onMessage:{addListener(){},removeListener(){}},sendMessage:async m=>{sent.push(m);return {ok:true,text:{text:''}};}}};
 class Encoder extends Uint8Array {
  toBase64(){
   owners.push(this.buffer);
   return Buffer.from(this.buffer,0,this.byteLength).toString('base64');
  }
 }
 const source=fs.readFileSync(new URL('../desktop-worker.js',import.meta.url),'utf8').replace('export class DesktopWorker','class DesktopWorker');
 const Adapter=vm.runInNewContext(source+'\nDesktopWorker',{chrome,crypto:{randomUUID:()=> 'test'},Uint8Array:Encoder,btoa});
 const adapter=new Adapter();
 const block=Float32Array.of(100,.25,-.5,.75,-100);
 for(const audio of [block,block.subarray(1,4),block.subarray(0,3)]){
  adapter.postMessage({type:'decode',id:1,audio,final:true});
  assert.equal(sent.at(-1).audio,Buffer.from(block.buffer,audio.byteOffset,audio.byteLength).toString('base64'));
 }
 assert.equal(owners[0],block.buffer);
 assert.deepEqual([...block],[100,.25,-.5,.75,-100]);
 adapter.terminate();
});
