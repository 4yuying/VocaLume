import {SpeechResultFilter,cleanText} from './stream-core.mjs';
import {Agreement,DecodeQueue,Measurements} from './streaming.mjs';
import {DesktopWorker} from './desktop-worker.js';
import {PreviewBudget} from './preview-budget.mjs';
let active=null;
const MAX_WORKER_RESTARTS=2;
const LIVE_VAD_BACKLOG=24;
const restartDelay=attempt=>Math.min(1000,250*2**(attempt-1));
const send=(s,type,extra={})=>{if(type==='speech-error')s.stopFailure=extra.error;return active===s?chrome.runtime.sendMessage({type,session:s.session,...extra}).catch(error=>{if(type==='speech-result'&&extra.final){s.stopFailure='最後字幕傳送失敗：'+error.message;send(s,'speech-error',{error:s.stopFailure});stop();}}):Promise.resolve();};
function stop(){
 const s=active;active=null;if(!s)return;
 clearInterval(s.monitor);clearTimeout(s.timeout);clearTimeout(s.vadTimeout);clearTimeout(s.flushTimeout);clearTimeout(s.restartTimer);
 s.player?.close();s.worker?.terminate();s.vad?.terminate();s.node?.disconnect();s.source?.disconnect();s.playback?.disconnect();
 s.stream?.getTracks().forEach(t=>{t.onended=null;t.stop();});s.context?.close().catch(()=>{});
 s.stopResolve?.({ok:!s.stopFailure,error:s.stopFailure});
}
function finishDrain(s){
 if(active!==s||!s.stopping||!s.vadFlushed||s.busy||s.queue.jobs.length)return;
 stop();
}
function flushVad(s){
 if(!s.stopping||!s.inputFlushed||!s.vadReady||s.vadBusy||s.vadQueue.length||s.flushSent)return;
 s.flushSent=true;
 s.vadTimeout=setTimeout(()=>{if(active===s){send(s,'speech-error',{error:'最後一段人聲處理逾時，字幕未全部完成'});stop();}},5000);
 s.vad.postMessage({type:'flush',epoch:s.epoch});
}
function finishInput(s){
 if(active!==s||s.inputFlushed)return;
 s.inputFlushed=true;clearTimeout(s.flushTimeout);
 s.node?.disconnect();s.context?.close().catch(()=>{});
 drainVad(s);flushVad(s);
}
function stopCapture(drain){
 const s=active;
 if(!s||!drain||!s.recording||(!s.receiving&&!s.busy&&!s.queue.jobs.length)){stop();return Promise.resolve({ok:true});}
 if(s.stopPromise)return s.stopPromise;
 s.stopping=true;
 s.stopPromise=new Promise(resolve=>{s.stopResolve=resolve;});
 // Stop acquiring sound immediately; keep decoders alive until accepted audio drains.
 s.source?.disconnect();s.stream?.getTracks().forEach(t=>{t.onended=null;t.stop();});
 send(s,'model-status',{text:'已停止收音，正在完成剩餘字幕…'});
 s.flushTimeout=setTimeout(()=>{if(active===s){send(s,'speech-error',{error:'收音收尾逾時，字幕未全部完成'});stop();}},5000);
 if(s.player){s.player.close();finishInput(s);}else s.node.port.postMessage({type:'flush'});
 return s.stopPromise;
}
function resetAudio(s){
 s.previewBudget.resetSource();
 s.epoch++;s.queue.clear();s.filter.reset();s.agreement.reset();s.vadQueue=[];s.lastId=null;s.previewId=null;s.origin=Date.now();s.nativeCoverage=null;
 s.vad?.postMessage({type:'reset',epoch:s.epoch,origin:s.origin,rate:s.context.sampleRate,desktop:s.desktop});
}
function decode(s,job){
 if(job.epoch!==s.epoch||((s.recording||s.cpu)&&!s.desktop&&!job.final))return;
 if(!s.ready){if(s.recording||s.desktop||(s.switchingToCpu&&job.final)){try{s.queue.push(job);}catch(error){send(s,'speech-error',{error:error.message});stop();}}return;}
 if(s.busy){try{s.queue.push(job);}catch(error){send(s,'speech-error',{error:error.message});stop();}return;}
 // The rolling VAD buffer keeps all speech. Skip only speculative revisions;
 // completed utterances bypass the cooldown and retain their queue order.
 const covered=s.nativeCoverage&&Date.now()-s.nativeCoverage.end<650&&
  job.speechAt>=s.nativeCoverage.start&&job.audioEndAt<=s.nativeCoverage.end;
 if(!job.final&&(covered||s.queue.jobs.some(x=>x.final)||s.previewBudget.remainingMs(performance.now(),s.performance)>0)){
  s.previewsSkipped++;const next=s.queue.takeFresh(Date.now(),s.epoch);if(next)decode(s,next);else finishDrain(s);return;
 }
 if(!s.recording&&!s.desktop&&Date.now()-job.audioEndAt>4000){s.expired++;return;}
 s.busy=job;s.started=performance.now();s.decodePerformanceRevision=s.performanceRevision;
 const queueMs=Date.now()-job.audioEndAt;s.metrics.add('queueMs',queueMs);
 if(job.final&&!s.desktop){s.metrics.add('finalQueueMs',queueMs);s.metrics.add('finalBoundaryMs',job.audioEndAt-job.speechEndAt);}
 s.timeout=setTimeout(()=>restartWorker(s,'辨識逾時'),s.desktop?60000:15000);
 const audio=job.audio.slice();s.worker.postMessage({type:'decode',id:job.id,audio,segment:s.epoch+':'+job.id,utterance:s.epoch+':'+job.utteranceId,final:job.final,speechSeconds:job.speechSeconds,...(job.fragmentedOnset&&{fragmentedOnset:true}),...(job.final===true&&job.faintTail===true&&{faintTail:true}),speechEndSample:job.lastSpeechSample-job.startSample,captureStartSample:job.startSample,captureEndSample:job.endSample,continuationExpected:job.final&&!job.utteranceEnd,guided:true,speechAt:job.speechAt,audioEndAt:job.audioEndAt},[audio.buffer]);
}
function drainVad(s){
 if(s.vadBusy||!s.vadReady)return;
 if(!s.vadQueue.length){flushVad(s);return;}
 // Catch up using frames already in the queue. Never wait to fill a batch.
 const batch=s.vadQueue.splice(0,4);
 s.vadBusy=true;s.vadTimeout=setTimeout(()=>{if(active===s){send(s,'speech-error',{error:'人聲偵測無回應，請重新開始'});stop();}},5000);
 // Gate before the VAD worker copies and transfers a rolling PCM window.
 // VAD still sees every frame and emits final windows independently.
 const allowPreview=batch.length===1&&!s.stopping&&s.ready&&!s.cpu&&!(s.recording&&!s.desktop)&&!s.busy&&!s.queue.jobs.length&&s.previewBudget.remainingMs(performance.now(),s.performance)===0;
 const state=s.performance;
 const opening=allowPreview&&s.desktop&&s.sourceLanguage==='ja'&&s.previewBudget.completedAt===null&&
  state?.thermalState==='nominal'&&state.speedLimit>=100&&state.lowPowerMode===false&&!state.coolingDown&&
  !state.previewsPaused&&(state.memoryPressure==='nominal'||state.memoryPressure==='warning');
 s.vad.postMessage({type:'audio',batch,epoch:s.epoch,interval:s.previewBudget.intervalMs(state)/1000,allowPreview,opening},batch.map(audio=>audio.buffer));
}
function sample(s,data){
 if(active!==s||s.inputFlushed)return;
 s.frames++;let energy=0;for(const v of data)energy+=v*v;s.level=Math.sqrt(energy/data.length);
 if(!s.vadReady||(!s.ready&&!((s.recording||s.switchingToCpu)&&s.receiving)))return;
 if(!s.receiving){s.receiving=true;resetAudio(s);}
 if(s.vadQueue.length>=(s.recording?120:LIVE_VAD_BACKLOG)){if(s.recording){send(s,'speech-error',{error:'收音處理積壓，已停止收音；已辨識文字仍保留'});stop();return;}s.overruns++;resetAudio(s);}
 s.vadQueue.push(data);drainVad(s);
}
// A rejected ONNX run can leave the GPU session unusable. Keep the user's
// language and run Whisper Base on the bundled CPU backend for this capture.
function gpuFailure(reason){
 return /WebGPU (?:validation failed|(?:is )?not supported|(?:is )?not available|is unavailable|device (?:was )?lost)|(?:no available backend|unsupported device|device not supported|failed to (?:initialize|create))[^\n]{0,160}webgpu|\bGPU(?:ValidationError|DeviceLost|OutOfMemoryError)\b|failed to get GPU adapter|\[Invalid Buffer[^\n]{0,250}is invalid due to a previous error|\[Device\]\.CreateBindGroup/i.test(String(reason));
}
function restartWorker(s,reason){
 if(active!==s||s.restartTimer)return;
 const switchToCpu=!s.desktop&&!s.workerUsesZipformer&&!s.cpu&&gpuFailure(reason);
 if(s.workerUsesZipformer){
  s.zipformerUnavailable=true;s.workerUsesZipformer=false;
  reason='韓文 Zipformer 無法使用，切換到 Whisper';
 }
 if(s.restarts>=MAX_WORKER_RESTARTS){send(s,'speech-error',{error:reason+'；自動復原已達上限，請按停止後再開始'});stop();return;}
 const attempt=++s.restarts,delay=restartDelay(attempt);
 clearTimeout(s.timeout);
 if(switchToCpu){
  s.cpu=true;s.switchingToCpu=true;s.profile='default';s.profileFallback=false;
  // Recording uses the lossless retry queue below. In live mode retain
  // only fresh work in cue order, dropping revisions superseded by a final.
  if(!s.recording)s.queue.jobs=s.queue.jobs.filter(job=>job.final);
  if(!s.recording&&s.busy?.epoch===s.epoch&&s.busy.final){
   const job=s.busy,later=s.queue.jobs;
   if(!later.some(x=>x.id===job.id)){
    if(later.length<2)later.unshift(job);else s.queue.dropped++;
   }
  }
 }
 if(!s.ready&&s.profile==='small-fp16'){s.profile='default';s.profileFallback=true;}
 if(s.busy?.epoch===s.epoch&&(s.recording||s.desktop))s.queue.retry(s.busy);
 const failed=s.worker;s.worker=null;failed?.terminate();s.ready=false;s.busy=null;
 if(!s.recording&&!s.desktop&&!switchToCpu){s.switchingToCpu=false;s.receiving=false;resetAudio(s);}
 send(s,'model-status',{text:switchToCpu?'WebGPU 無法使用，改用本機 CPU 辨識。首次載入 Whisper Base 需下載約 294 MB。':`${reason}，${delay} 毫秒後進行第 ${attempt}/${MAX_WORKER_RESTARTS} 次復原…`});
 s.restartTimer=setTimeout(()=>{s.restartTimer=null;if(active===s)initializeWorker(s);},delay);
}
function initializeWorker(s){
 s.workerUsesZipformer=!s.desktop&&s.sourceLanguage==='ko'&&!s.zipformerUnavailable;
 const worker=s.worker=s.desktop?new DesktopWorker():s.workerUsesZipformer?new Worker('korean-zipformer-worker.js'):new Worker('speech-worker.js?v=3.4.8',{type:'module'});
 worker.onerror=()=>{if(active===s&&s.worker===worker)restartWorker(s,'語音模型發生錯誤');};
 s.timeout=setTimeout(()=>restartWorker(s,'模型載入逾時'),120000);
 worker.onmessage=async({data})=>{
  if(active!==s||s.worker!==worker)return;
  if(data.type==='progress'){
   if(s.ready)return;
   clearTimeout(s.timeout);s.timeout=setTimeout(()=>restartWorker(s,'模型載入逾時'),120000);
   const whisper=!s.desktop&&!s.workerUsesZipformer;
   if(!s.cpu&&Number.isFinite(data.progress)&&data.progress>=0&&(data.progress<100||!whisper)&&Date.now()-(s.lastProgress||0)>1000){
    const label=whisper?'載入辨識模型 ':'下載辨識模型 ';
    s.lastProgress=Date.now();send(s,'model-status',{text:label+data.progress+'%…'});
   }
   return;
  }
  if(data.type==='profile-fallback'&&s.profile==='small-fp16'){
   if(gpuFailure(data.error)){restartWorker(s,data.error);return;}
   clearTimeout(s.timeout);worker.terminate();s.profile='default';s.profileFallback=true;
   initializeWorker(s);return;
  }
  if(data.type==='ready'){
   clearTimeout(s.timeout);s.ready=true;s.switchingToCpu=false;s.model=data.model;s.dtype=data.dtype;
   const status=s.cpu?' (CPU)':s.profileFallback||data.fallback?'，已回到 FP32':'';
   send(s,'model-status',{text:data.model+(data.dtype?' '+data.dtype:'')+status+' 已就緒，等待人聲'});
   const next=s.queue.takeFresh(Date.now(),s.epoch);if(next)decode(s,next);return;
  }
  if(data.type==='error'){restartWorker(s,data.error);return;}
  if(data.type==='partial'){
   if(s.desktop)return;
   const job=s.busy;
   if(!job||data.id!==job.id||job.epoch!==s.epoch||Date.now()-job.audioEndAt>=5000)return;
   const text=cleanText(data.text);
   if(!text||job.voicedSeconds<.4||/視聴|チャンネル登録/.test(text))return;
   const result=s.agreement.preview(text,job);if(!result)return;
   if(s.previewId!==job.id){s.previewId=job.id;s.metrics.add('firstTokenMs',Date.now()-job.speechAt);}
   send(s,'speech-result',{...result,id:s.epoch*1000000+job.id,partial:true,utteranceId:s.epoch*1000000+job.utteranceId,decodeMs:Math.round(performance.now()-s.started),speechAt:job.speechAt,audioEndAt:job.audioEndAt});
   return;
  }
  if(data.type!=='result')return;
  clearTimeout(s.timeout);s.decodeMs=performance.now()-s.started;s.cadenceMs=.75*(s.cadenceMs||s.decodeMs)+.25*s.decodeMs;s.metrics.add('decodeMs',s.decodeMs);
  s.previewBudget.complete(s.decodeMs,performance.now());
  // Reconcile with decode replies, except when a pushed update arrived in the meantime.
  if(data.performance&&s.decodePerformanceRevision===s.performanceRevision)s.performance=data.performance;
  // A seek reuses segment IDs. Release the old decode without guiding the new timeline.
  const job=s.busy?.epoch===s.epoch?s.busy:null;
  if(job?.final&&!s.desktop)s.metrics.add('finalDecodeMs',s.decodeMs);
  // Guided captions end where the words do, so a repeated hypothesis still matters.
  if(job)s.previewBudget.observeSource(data.guide?'':data.text||'',job.final);
  if(job&&(data.text||data.guide))s.vad?.postMessage({type:'transcript',epoch:job.epoch,id:job.id,utteranceId:job.utteranceId,sampleCount:job.sampleCount,text:data.text,guide:data.guide});
  if(job&&(s.recording||Date.now()-job.audioEndAt<5000)){
   if(s.desktop&&data.text&&s.lastId!==job.id){s.lastId=job.id;s.metrics.add('firstJapaneseMs',Date.now()-job.speechAt);s.metrics.add('audioLagMs',Date.now()-job.audioEndAt);}
   const text=s.desktop?null:s.filter.accept(data.text,job);
   const result=text?s.agreement.accept(text,job):null;
   if(job.final&&!s.desktop)s.finalRecognition[result?'accepted':'rejected']++;
   if(result){
    if(s.lastId!==job.id){s.metrics.add('firstJapaneseMs',Date.now()-job.speechAt);s.lastId=job.id;}
    s.metrics.add('audioLagMs',Date.now()-job.audioEndAt);
    await send(s,'speech-result',{...result,id:s.epoch*1000000+job.id,final:job.final,utteranceId:s.epoch*1000000+job.utteranceId,utteranceEnd:job.utteranceEnd,decodeMs:Math.round(s.decodeMs),speechAt:job.speechAt,speechEndAt:job.speechEndAt,audioEndAt:job.audioEndAt});
   }else if(!s.desktop)s.rejected++;
  }
  if(active!==s||s.worker!==worker)return;
  s.busy=null;const next=s.queue.takeFresh(Date.now(),s.epoch);if(next)decode(s,next);else finishDrain(s);
 };
 worker.postMessage({type:'init',sourceLanguage:s.sourceLanguage,profile:s.profile,...(s.cpu&&{device:'wasm',model:'whisper-base'})});
}
function initializeVad(s){
 s.vad=new Worker('vad-worker.js?v=4.6.8',{type:'module'});
 s.vadTimeout=setTimeout(()=>{if(active===s){send(s,'speech-error',{error:'人聲模型載入逾時'});stop();}},30000);
 s.vad.onerror=()=>{if(active===s){send(s,'speech-error',{error:'人聲模型載入失敗'});stop();}};
 s.vad.onmessage=({data:m})=>{
  if(active!==s)return;
  if(m.type==='ready'){clearTimeout(s.vadTimeout);s.vadReady=true;send(s,'model-status',{text:'人聲偵測已就緒'});drainVad(s);return;}
  if(m.type==='flushed'&&m.epoch===s.epoch){clearTimeout(s.vadTimeout);s.vadFlushed=true;s.queue.jobs=s.queue.jobs.filter(job=>job.final);finishDrain(s);return;}
  if(m.type==='error'){send(s,'speech-error',{error:'人聲偵測失敗：'+m.error});stop();return;}
  if(m.type==='processed'){clearTimeout(s.vadTimeout);s.vadBusy=false;s.probability=m.probability;s.metrics.add('vadMs',m.vadMs);drainVad(s);}
  if(m.type==='segment'&&m.job.epoch===s.epoch){
   if(m.job.final){s.metrics.add('cueMs',m.job.audio.length/16);if(!s.desktop)s.finalRecognition.emitted++;}
   decode(s,m.job);
  }
 };
 s.vad.postMessage({type:'init',epoch:s.epoch,origin:Date.now(),rate:s.context.sampleRate,desktop:s.desktop});
}
async function start(m){
 stop();const s=active={session:m.session,owner:m.session,epoch:0,ready:false,vadReady:false,restarts:0,restartTimer:null,frames:0,level:0,decodeMs:500,previewBudget:new PreviewBudget(),previewsSkipped:0,recording:Boolean(m.recording),queue:new DecodeQueue({retainFinals:Boolean(m.recording)||m.mode==='desktop',retainInterim:m.mode==='desktop'}),vadQueue:[],filter:new SpeechResultFilter(),agreement:new Agreement(),metrics:new Measurements(),expired:0,rejected:0,overruns:0,finalRecognition:{emitted:0,accepted:0,rejected:0}};
 try{
  s.desktop=m.mode==='desktop';s.sourceLanguage=m.sourceLanguage;
  s.profile=!s.desktop&&m.speechProfile==='small-fp16'?'small-fp16':'default';
  s.performanceRevision=0;
  if(s.desktop)s.performance=m.performance;
  if(m.playerAudio){startPlayer(s,m);return;}
  s.stream=await navigator.mediaDevices.getUserMedia({audio:{mandatory:{chromeMediaSource:'tab',chromeMediaSourceId:m.streamId}},video:false});
  if(active!==s){s.stream.getTracks().forEach(t=>t.stop());return;}
  s.context=new AudioContext();await s.context.resume();if(active!==s)return;
  s.source=s.context.createMediaStreamSource(s.stream);
  // Only the listening branch changes level. VAD and ASR always get the original stream.
  if(s.context.createGain){
   s.playback=s.context.createGain();s.playbackLevel=100;s.lastAudible=100;s.tabId=m.tabId;
   s.source.connect(s.playback);s.playback.connect(s.context.destination);
  }else s.source.connect(s.context.destination);
  await s.context.audioWorklet.addModule('audio-worklet.js');if(active!==s)return;
  s.node=new AudioWorkletNode(s.context,'subtitle-capture');s.node.port.onmessage=e=>{if(e.data?.type==='flushed')finishInput(s);else sample(s,e.data);};s.source.connect(s.node);s.node.connect(s.context.destination);
  s.stream.getAudioTracks()[0].onended=()=>{if(active===s){send(s,'speech-error',{error:'分頁音訊已中斷，請重新開始'});stop();}};
  initializeVad(s);initializeWorker(s);
  monitor(s);
  send(s,'model-status',{text:'正在載入人聲與辨識模型…'});
 }catch(error){send(s,'speech-error',{error:error.message});stop();throw error;}
}
function monitor(s){
  s.monitor=setInterval(()=>send(s,'audio-health',{frames:s.frames,level:s.level,ready:s.ready&&s.vadReady,model:s.model,dtype:s.dtype,probability:s.probability||0,busy:Boolean(s.busy),decodeMs:Math.round(s.decodeMs),metrics:s.metrics.summary(),dropped:s.queue.dropped,expired:s.expired,rejected:s.rejected,overruns:s.overruns,cadenceMs:s.performance?.previewsPaused?null:Math.round(s.previewBudget.intervalMs(s.performance)),previewsSkipped:s.previewsSkipped,finalRecognition:s.finalRecognition,performance:s.performance,queueDepth:s.queue.jobs.length}),1000);
}
// Sound of one player, sent by the page itself. The page cannot choose the
// tab, the session or any setting. A paused or skipped stretch becomes silence
// so an unfinished sentence still ends.
const PLAYER_RATE=16000,PLAYER_FRAME=2048;
const PLAYER_ERRORS={protected:'這部影片受版權保護，無法使用「僅影片聲音」',unsupported:'這個瀏覽器無法只擷取影片聲音，請改用「語音辨識」'};
function startPlayer(s,m){
 s.context={sampleRate:PLAYER_RATE,close:async()=>{}};s.tabId=m.tabId;
 const frameMs=PLAYER_FRAME/PLAYER_RATE*1000;
 let heard=0,port=null;
 const idle=setInterval(()=>{if(active===s&&port&&Date.now()-heard>frameMs*2)sample(s,new Float32Array(PLAYER_FRAME));},frameMs);
 const wait=setTimeout(()=>{if(active===s&&!port){send(s,'speech-error',{error:'影片聲音未連線，請重新載入分頁'});stop();}},8000);
 s.player={
  accepts:p=>!port&&p.name==='player-audio:'+s.owner&&p.sender?.id===chrome.runtime.id&&p.sender.tab?.id===s.tabId&&p.sender.frameId===0,
  attach(p){
   port=p;clearTimeout(wait);
   // This sound never passes through here, so the page sets its own player.
   s.playback={setLevel:level=>p.postMessage({level}),disconnect(){}};s.playbackLevel=100;s.lastAudible=100;
   p.onMessage.addListener(d=>{
    if(active!==s||port!==p)return;
    if(d?.error){send(s,'speech-error',{error:PLAYER_ERRORS[d.error]||PLAYER_ERRORS.unsupported});stop();return;}
    if(typeof d?.pcm!=='string'||d.pcm.length!==5464)return;
    const raw=atob(d.pcm),data=new Float32Array(PLAYER_FRAME);
    for(let i=0;i<PLAYER_FRAME;i++){const v=raw.charCodeAt(i*2)|raw.charCodeAt(i*2+1)<<8;data[i]=(v>32767?v-65536:v)/32768;}
    heard=Date.now();sample(s,data);
   });
   p.onDisconnect.addListener(()=>{if(active===s&&port===p&&!s.stopping){send(s,'speech-error',{error:'影片分頁已重新載入，請重新開始'});stop();}});
  },
  close(){clearInterval(idle);clearTimeout(wait);const p=port;port=null;try{p?.disconnect();}catch{}}
 };
 initializeVad(s);initializeWorker(s);monitor(s);
 send(s,'model-status',{text:'正在載入人聲與辨識模型…'});
}
chrome.runtime.onConnect?.addListener(p=>{if(!p.name.startsWith('player-audio:'))return;if(active?.player?.accepts(p))active.player.attach(p);else p.disconnect();});
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(m.type==='tab-playback'){
  if(!s.id||s.id!==chrome.runtime.id||s.url!==chrome.runtime.getURL('popup.html'))return;
  const a=active;
  if(!a?.playback||a.stopping||!Number.isSafeInteger(m.tabId)||m.tabId!==a.tabId){
   reply({ok:false});return;
  }
  if(m.action!=='read'){
   if(!a.session||m.session!==a.session){reply({ok:false});return;}
   const level=m.action==='toggle'?(a.playbackLevel===0?a.lastAudible:0):m.action==='set'?m.level:null;
   if(!Number.isInteger(level)||level<0||level>100){reply({ok:false});return;}
   if(a.playback.setLevel)a.playback.setLevel(level);
   else{
   const gain=a.playback.gain,now=a.context.currentTime;
   if(gain.cancelAndHoldAtTime)gain.cancelAndHoldAtTime(now);
   else{const current=gain.value;gain.cancelScheduledValues(now);gain.setValueAtTime(current,now);}
   gain.linearRampToValueAtTime(level/100,now+0.015);
   }
   if(level>0)a.lastAudible=level;
   a.playbackLevel=level;
  }
  reply({ok:true,text:{session:a.session,level:a.playbackLevel}});return;
 }
 if(m.type==='offscreen-performance'){
  if(s.id===chrome.runtime.id&&active?.desktop&&m.session===active.session){
   active.performance=m.performance;active.performanceRevision++;
  }
  return;
 }
 if(m.type==='offscreen-native-coverage'){
  if(active&&m.session===active.session&&Number.isFinite(m.start)&&Number.isFinite(m.end)&&m.start<=m.end){
   active.nativeCoverage={start:m.start,end:m.end};
  }
  reply({ok:true});return;
 }
 if(m.type==='offscreen-start'){start(m).then(()=>reply({ok:true}),e=>reply({ok:false,error:e.message}));return true;}
 // Delayed controls from another capture cannot reset or terminate this one.
 if((m.type==='offscreen-reset'||m.type==='offscreen-stop')&&m.owner!==undefined&&m.owner!==active?.owner){
  reply({ok:m.type==='offscreen-stop',stale:true});return;
 }
 if(m.type==='offscreen-reset'){if(active){active.session=m.session;resetAudio(active);}reply({ok:Boolean(active)});return;}
 if(m.type==='offscreen-stop'){stopCapture(m.drain).then(reply,e=>reply({ok:false,error:e.message}));return true;}
});
