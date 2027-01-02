import {SpeechResultFilter,cleanText} from './stream-core.mjs';
import {Agreement,DecodeQueue,Measurements} from './streaming.mjs';
import {DesktopWorker} from './desktop-worker.js';
import {PreviewBudget} from './preview-budget.mjs';
let active=null;
const MAX_WORKER_RESTARTS=2;
const LIVE_VAD_BACKLOG=24;
const LIVE_WAIT_MS=4000;
const TAB_OPEN_MS=10000;
const restartDelay=attempt=>Math.min(1000,250*2**(attempt-1));
const send=(s,type,extra={})=>{
 const session=s.session;
 if(type==='speech-error')s.stopFailure=extra.error;
 return active===s?chrome.runtime.sendMessage({type,session,...extra}).catch(error=>{
  if(active===s&&s.session===session&&type==='speech-result'&&extra.final){
   s.stopFailure='最後字幕傳送失敗：'+error.message;send(s,'speech-error',{error:s.stopFailure});stop();
  }
 }):Promise.resolve();
};
function stop(){
 const s=active;active=null;if(!s)return;
 clearInterval(s.monitor);clearTimeout(s.timeout);clearTimeout(s.vadTimeout);clearTimeout(s.flushTimeout);clearTimeout(s.restartTimer);
 s.cancelOpen?.(new Error(s.stopFailure||'分頁收音啟動已取消'));
 s.vadQueue=[];s.queue.clear();s.busy=null;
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
function stopCapture(drain,workletFailed=false){
 const s=active;
 if(!s||!drain||!s.recording||((!s.node||workletFailed)&&!s.receiving&&!s.busy&&!s.queue.jobs.length)){stop();return Promise.resolve({ok:true});}
 if(s.stopPromise){if(workletFailed)finishInput(s);return s.stopPromise;}
 s.stopping=true;
 s.stopPromise=new Promise(resolve=>{s.stopResolve=resolve;});
 // Stop acquiring sound immediately; keep decoders alive until accepted audio drains.
 s.source?.disconnect();s.stream?.getTracks().forEach(t=>{t.onended=null;t.stop();});
 send(s,'model-status',{text:'已停止收音，正在完成剩餘字幕…'});
 // If the worklet cannot flush its tail, still drain audio already accepted.
 s.flushTimeout=setTimeout(()=>{
  if(active!==s)return;
  if(!s.stopFailure)send(s,'speech-error',{error:'收音收尾逾時，字幕未全部完成'});
  if(s.receiving||s.busy||s.queue.jobs.length)finishInput(s);else stop();
 },5000);
 if(s.player||workletFailed){s.player?.close();finishInput(s);}else s.node.port.postMessage({type:'flush'});
 return s.stopPromise;
}
function filterTabSpeech(s){
 return s.desktop===true&&!s.player&&s.sourceLanguage==='ja'&&s.context.sampleRate===48000;
}
function syncVad(s){
 s.vad.postMessage({type:'reset',epoch:s.epoch,origin:Math.round(s.origin),rate:s.context.sampleRate,desktop:s.desktop,playerAudio:!!s.player,speechLowpass:filterTabSpeech(s)});
}
function resetAudio(s,origin=Date.now()){
 s.previewBudget.resetSource();
 if(s.desktop&&s.worker)s.worker.audioAck=undefined;
 s.epoch++;s.queue.clear();s.filter.reset();s.agreement.reset();s.vadQueue=[];s.lastId=null;s.previewId=null;s.origin=origin;s.nativeCoverage=null;
 if(s.vadReady)syncVad(s);
}
function expireStartupJobs(s){
 if(!s.desktop||s.recording||s.everReady||!s.queue.jobs.length)return;
 const cutoff=Date.now()-LIVE_WAIT_MS,count=s.queue.jobs.length;
 s.queue.jobs=s.queue.jobs.filter(job=>job.audioEndAt>=cutoff);
 s.expired+=count-s.queue.jobs.length;
}
function decode(s,job){
 if(job.epoch!==s.epoch||((s.recording||s.cpu)&&!s.desktop&&!job.final))return;
 // During a long first connection, expired live finals must not exhaust the recording guard.
 if(!s.ready&&job.final)expireStartupJobs(s);
 if(!s.ready){if(s.recording||s.desktop||job.final){try{s.queue.push(job);}catch(error){send(s,'speech-error',{error:error.message});stop();}}return;}
 if(s.busy){try{s.queue.push(job);}catch(error){send(s,'speech-error',{error:error.message});stop();}return;}
 // The rolling VAD buffer keeps all speech. Skip only speculative revisions;
 // completed utterances bypass the cooldown and retain their queue order.
 const covered=s.nativeCoverage&&Date.now()-s.nativeCoverage.end<650&&
  job.speechAt>=s.nativeCoverage.start&&job.audioEndAt<=s.nativeCoverage.end;
 const stalePreview=s.desktop&&Date.now()-job.audioEndAt>LIVE_WAIT_MS;
 // A VAD batch or a retried read may outlive the permission, worker or power budget that admitted it.
 if(!job.final&&(s.stopping||stalePreview||covered||s.queue.jobs.some(x=>x.final)||
  (job.glance&&(!s.glances||!s.previewBudget.glanceIntervalMs(s.performance)))||
  s.previewBudget.remainingMs(performance.now(),s.performance)>0)){
  s.previewsSkipped++;const next=s.queue.takeFresh(Date.now(),s.epoch);if(next)decode(s,next);else finishDrain(s);return;
 }
 if(!s.recording&&!s.desktop&&Date.now()-job.audioEndAt>4000){s.expired++;return;}
 s.busy=job;s.started=performance.now();s.decodePerformanceRevision=s.performanceRevision;
 const queueMs=Date.now()-job.audioEndAt;s.metrics.add('queueMs',queueMs);
 if(job.final){s.metrics.add('finalQueueMs',queueMs);s.metrics.add('finalBoundaryMs',job.audioEndAt-job.speechEndAt);}
 s.timeout=setTimeout(()=>restartWorker(s,'辨識逾時'),s.desktop?60000:15000);
 // The desktop job owns this view until its reply and never transfers it.
 // Real workers detach the posted buffer, so keep their retry PCM separate.
 const audio=s.desktop?job.audio:job.audio.slice();
 s.worker.postMessage({type:'decode',...(s.desktop&&{owner:s.owner,session:s.session}),id:job.id,audio,segment:s.epoch+':'+job.id,utterance:s.epoch+':'+job.utteranceId,final:job.final,speechSeconds:job.speechSeconds,...(job.glance&&{glance:true}),...(job.fragmentedOnset&&{fragmentedOnset:true}),...(job.final===true&&job.faintTail===true&&{faintTail:true}),speechEndSample:job.lastSpeechSample-job.startSample,captureStartSample:job.startSample,captureEndSample:job.endSample,continuationExpected:job.final&&!job.utteranceEnd,guided:true,speechAt:job.speechAt,speechEndAt:job.speechEndAt,audioEndAt:job.audioEndAt},s.desktop?undefined:[audio.buffer]);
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
 const glance=s.glances&&allowPreview?s.previewBudget.glanceIntervalMs(state)/1000:0;
 const opening=allowPreview&&s.desktop&&s.sourceLanguage==='ja'&&s.previewBudget.completedAt===null&&
  state?.thermalState==='nominal'&&state.speedLimit>=100&&state.lowPowerMode===false&&!state.coolingDown&&
  !state.previewsPaused&&(state.memoryPressure==='nominal'||state.memoryPressure==='warning');
 s.vad.postMessage({type:'audio',batch,epoch:s.epoch,interval:s.previewBudget.intervalMs(state)/1000,allowPreview,opening,glance},batch.map(audio=>audio.buffer));
}
function sample(s,data,syntheticSilence=false){
 if(active!==s||s.inputFlushed)return;
 s.frames++;
 if(syntheticSilence)s.level=0;
 else{let energy=0;for(let i=0;i<data.length;i++){const v=data[i];energy+=v*v;}s.level=Math.sqrt(energy/data.length);}
 // The detector and its sample clock outlive a decoder restart. Keep the
 // onset during warmup. Browser live finals still use the two-job, four-second queue.
 if(!s.receiving){s.receiving=true;resetAudio(s,Date.now()-1000*data.length/s.context.sampleRate);}
 // Before VAD starts, slide the live window. For a recording only retire
 // leading digital silence from a full tab queue, never a nonzero sample.
 const limit=s.recording?120:LIVE_VAD_BACKLOG;
 if(!s.vadReady&&s.vadQueue.length>=limit&&(!s.recording||(!s.player&&s.vadQueue[0].every(v=>v===0)))){
  s.origin+=1000*s.vadQueue.shift().length/s.context.sampleRate;s.overruns++;
 }
 if(s.vadQueue.length>=limit){
  if(s.recording){send(s,'speech-error',{error:'收音處理積壓，已停止收音；已辨識文字仍保留'});stop();return;}
  // As on first receipt, the retained packet ends now. Its first sample starts the new clock.
  s.overruns++;resetAudio(s,Date.now()-1000*data.length/s.context.sampleRate);
 }
 s.vadQueue.push(data);drainVad(s);
}
// A rejected ONNX run can leave the GPU session unusable. Keep the user's
// language and run Whisper Base on the bundled CPU backend for this capture.
function gpuFailure(reason){
 return /WebGPU (?:validation failed|(?:is )?not supported|(?:is )?not available|is unavailable|device (?:was )?lost)|(?:no available backend|unsupported device|device not supported|failed to (?:initialize|create))[^\n]{0,160}webgpu|\bGPU(?:ValidationError|DeviceLost|OutOfMemoryError)\b|failed to get GPU adapter|\[Invalid Buffer[^\n]{0,250}is invalid due to a previous error|\[Device\]\.CreateBindGroup/i.test(String(reason));
}
// Whisper's fatal download errors attach the remote location to a fixed label.
// Keep only the status from that label, never the location or a number inside it.
const downloadCodes=new Map([
 ['Bad request error occurred while trying to load file',400],
 ['Unauthorized access to file',401],
 ['Forbidden access to file',403],
 ['Could not locate file',404],
 ['Request timeout error occurred while trying to load file',408],
 ['Internal server error error occurred while trying to load file',500],
 ['Bad gateway error occurred while trying to load file',502],
 ['Service unavailable error occurred while trying to load file',503],
 ['Gateway timeout error occurred while trying to load file',504]
]);
function recoveryReason(reason){
 const text=String(reason),end=text.indexOf(': "');
 if(end>=0){
  const label=text.slice(0,end);
  const code=downloadCodes.get(label)??Number(/^Error \(([45]\d\d)\) occurred while trying to load file$/.exec(label)?.[1]);
  if(code===401||code===403)return `下載來源拒絕存取（HTTP ${code}）`;
  if(code)return `模型下載失敗（HTTP ${code}）`;
 }
 return /\\|(?:^|[\s'":：=(])\/\S/.test(text)?'語音模型發生錯誤':reason;
}
function restartWorker(s,reason){
 if(active!==s||s.restartTimer)return;
 // A failed decode from before a seek may be the last thing blocking stop.
 if(s.stopping&&s.busy&&s.busy.epoch!==s.epoch){
  s.busy=null;finishDrain(s);if(active!==s)return;
 }
 const wasZipformer=s.workerUsesZipformer;
 const switchToCpu=!s.desktop&&!wasZipformer&&!s.cpu&&gpuFailure(reason);
 reason=recoveryReason(reason);
 if(wasZipformer){
  s.zipformerUnavailable=true;s.workerUsesZipformer=false;
  reason='韓文 Zipformer 無法使用，切換到 Whisper';
 }
 if(s.restarts>=MAX_WORKER_RESTARTS){send(s,'speech-error',{error:reason+'；自動復原已達上限，請重新開始字幕'});stop();return;}
 const attempt=++s.restarts,delay=restartDelay(attempt);
 clearTimeout(s.timeout);
 // Keep completed speech from the same capture, never a queued preview.
 if(!s.recording&&!s.desktop)s.queue.jobs=s.queue.jobs.filter(job=>job.final);
 if(switchToCpu){
  s.cpu=true;s.profile='default';s.profileFallback=false;
  // Recording uses the lossless retry queue below. In live mode retain
  // only fresh work in cue order, dropping revisions superseded by a final.
  if(!s.recording&&s.busy?.epoch===s.epoch&&s.busy.final){
   const job=s.busy,later=s.queue.jobs;
   if(!later.some(x=>x.id===job.id)){
    if(later.length<2)later.unshift(job);else s.queue.dropped++;
   }
  }
 }
 if(!wasZipformer&&!s.ready&&s.profile==='small-fp16'){s.profile='default';s.profileFallback=true;}
 if(s.busy?.epoch===s.epoch&&(s.recording||s.desktop))s.queue.retry(s.busy);
 const failed=s.worker;s.worker=null;failed?.terminate();s.ready=false;s.busy=null;
 // Explicit nulls clear the previous heartbeat when the background merges diagnostics.
 s.model=null;s.dtype=null;
 send(s,'model-status',{text:switchToCpu?'WebGPU 無法使用，改用本機 CPU 辨識。首次載入 Whisper Base 需下載約 294 MB。':`${reason}，${delay} 毫秒後進行第 ${attempt}/${MAX_WORKER_RESTARTS} 次復原…`});
 s.restartTimer=setTimeout(()=>{s.restartTimer=null;replaceWorker(s);},delay);
}
// Retries and profile changes run outside start()'s setup error handler.
function replaceWorker(s){
 if(active!==s)return;
 try{initializeWorker(s);}
 catch{restartWorker(s,'無法重新建立語音模型');}
}
function initializeWorker(s){
 s.workerUsesZipformer=!s.desktop&&s.sourceLanguage==='ko'&&!s.zipformerUnavailable;
 const worker=s.worker=s.desktop?new DesktopWorker():s.workerUsesZipformer?new Worker('korean-zipformer-worker.js'):new Worker('speech-worker.js?v=3.4.8',{type:'module'});
 if(s.desktop&&s.sourceLanguage==='ja'&&!s.player){
  worker.isCurrentPreview=data=>active===s&&s.worker===worker&&!s.stopping&&s.glances===true&&
   s.session===data.session&&s.owner===data.owner&&s.busy?.epoch===s.epoch&&s.busy?.audio===data.audio;
  // Even several successive empty reads must not delay the first text.
  worker.heardPreview=data=>s.lastId===data.id;
 }
 worker.onerror=()=>{if(active===s&&s.worker===worker)restartWorker(s,'語音模型發生錯誤');};
 s.timeout=setTimeout(()=>restartWorker(s,'模型載入逾時'),120000);
 worker.onmessage=async({data})=>{
  if(active!==s||s.worker!==worker)return;
  if(data.type==='progress'){
   if(s.ready)return;
   clearTimeout(s.timeout);s.timeout=setTimeout(()=>restartWorker(s,'模型載入逾時'),120000);
   const whisper=!s.desktop&&!s.workerUsesZipformer;
   if(!s.cpu&&Number.isFinite(data.progress)&&data.progress>=0&&(data.progress<100||!whisper)&&Date.now()-(s.lastProgress||0)>1000){
    const label=whisper||data.fromCache?'載入辨識模型 ':'下載辨識模型 ';
    s.lastProgress=Date.now();send(s,'model-status',{text:label+data.progress+'%…'});
   }
   return;
  }
  if(data.type==='profile-fallback'&&s.profile==='small-fp16'){
   if(gpuFailure(data.error)){restartWorker(s,data.error);return;}
   clearTimeout(s.timeout);s.worker=null;worker.terminate();s.profile='default';s.profileFallback=true;
   replaceWorker(s);return;
  }
  if(data.type==='ready'){
   if(s.ready)return;
   clearTimeout(s.timeout);s.ready=true;s.model=data.model;s.dtype=data.dtype;
   // A power change may already have superseded this worker's ready reply.
   if(worker.glanceRevision===undefined)s.glances=s.desktop&&data.glances===true&&data.translationEnabled!==false;
   const text=!s.cpu&&(s.profileFallback||data.fallback)
    ?data.model+' 已回到 FP32，等待人聲'
    :data.model+(data.dtype?' '+data.dtype:'')+(s.cpu?' (CPU)':'')+' 已就緒，等待人聲';
   send(s,'model-status',{text});
   // A single live caption shows what is being said. A recording keeps everything.
   expireStartupJobs(s);
   s.everReady=true;
   const next=s.queue.takeFresh(Date.now(),s.epoch);if(next)decode(s,next);return;
  }
  if(data.type==='error'&&s.workerUsesZipformer&&!s.ready&&data.code==='KO_CACHE_BODY'){
   // Restarting here could download Whisper while memory is already tight.
   send(s,'speech-error',{error:'韓文語音模型快取讀取中斷，請稍後重新開始字幕。'});
   stop();return;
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
  if(data.type!=='result'||!s.busy||data.id!==s.busy.id)return;
  clearTimeout(s.timeout);s.decodeMs=performance.now()-s.started;s.cadenceMs=.75*(s.cadenceMs||s.decodeMs)+.25*s.decodeMs;s.metrics.add('decodeMs',s.decodeMs);
  if(s.busy?.glance)s.previewBudget.glanced(s.decodeMs);else if(!data.busy)s.previewBudget.complete(s.decodeMs,performance.now());
  // Reconcile with decode replies, except when a pushed update arrived in the meantime.
  if(data.performance&&s.decodePerformanceRevision===s.performanceRevision)s.performance=data.performance;
  // A seek reuses segment IDs. Release the old decode without guiding the new timeline.
  const job=s.busy?.epoch===s.epoch?s.busy:null;
  if(job?.final)s.metrics.add('finalDecodeMs',s.decodeMs);
  // Guided captions end where the words do, so a repeated hypothesis still matters.
  if(job&&!job.glance)s.previewBudget.observeSource(data.guide?'':data.text||'',job.final);
  if(job&&data.busy){
   // Only an ordinary preview advanced the detector's retry position. A
   // refused extra look must not rewind a successful ordinary reading.
   if(!job.glance)s.vad?.postMessage({type:'refused',epoch:job.epoch,id:job.id,utteranceId:job.utteranceId});
  }
  else if(job&&(data.text||data.guide))s.vad?.postMessage({type:'transcript',epoch:job.epoch,id:job.id,utteranceId:job.utteranceId,sampleCount:job.sampleCount,text:data.text,guide:data.guide});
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
 worker.postMessage({type:'init',...(s.desktop&&{owner:s.owner}),sourceLanguage:s.sourceLanguage,profile:s.profile,...(s.cpu&&{device:'wasm',model:'whisper-base'})});
}
const newVad=()=>new Worker('vad-worker.js?v=4.6.8',{type:'module'});
// Opening the sound output and the voice detector takes longer than asking for the
// tab's sound. Both can happen while the App still answers. Nothing is captured here.
let prepared=null;
const failedPreloads=new WeakSet();
const PREPARED_MS=20000;
function prepare(owner){
 if(active)return;
 if(prepared){if(owner!==undefined)prepared.owner=owner;return;}
 let context,vad;
 try{
  context=new AudioContext();vad=newVad();
  // A worker script can fail before capture attaches the normal error handler.
  vad.onerror=()=>failedPreloads.add(vad);
  const opened=context.audioWorklet.addModule('audio-worklet.js');
  // A browser may refuse to start the output until a tab is captured. Never wait for it here.
  // A failed speculative module must not poison the next authorized start.
  // Once taken by openTab, the capture owns its own error and cleanup path.
  opened.catch(()=>{failedPreloads.add(context);if(prepared?.context===context)discardPrepared();});
  context.resume().catch(()=>{});vad.postMessage({type:'load'});
  prepared={owner,context,vad,opened,timer:setTimeout(discardPrepared,PREPARED_MS)};
 }catch{
  // No owner or expiry timer yet. Release a partial warmup and allow a cold start.
  vad?.terminate();context?.close().catch(()=>{});return false;
 }
}
function takePrepared(){const p=prepared;prepared=null;clearTimeout(p?.timer);return p;}
function discardPrepared(){const p=takePrepared();p?.vad.terminate();p?.context.close().catch(()=>{});}
function initializeVad(s){
 if(failedPreloads.has(s.vad)){s.vad.terminate();s.vad=null;}
 s.vad??=newVad();
 s.vadTimeout=setTimeout(()=>{if(active===s){send(s,'speech-error',{error:'人聲模型載入逾時'});stop();}},30000);
 s.vad.onerror=()=>{if(active===s){send(s,'speech-error',{error:'人聲模型載入失敗'});stop();}};
 s.vad.onmessage=({data:m})=>{
  if(active!==s)return;
  if(m.type==='ready'){
   clearTimeout(s.vadTimeout);s.vadReady=true;if(s.epoch)syncVad(s);
   // A late detector must not replace the CPU download or ready notice.
   if(!s.cpu&&(s.ready||!s.desktop))send(s,'model-status',{text:'人聲偵測已就緒'});
   drainVad(s);return;
  }
  if(m.type==='flushed'&&m.epoch===s.epoch){clearTimeout(s.vadTimeout);s.vadFlushed=true;s.queue.jobs=s.queue.jobs.filter(job=>job.final);finishDrain(s);return;}
  if(m.type==='error'){send(s,'speech-error',{error:'人聲偵測失敗：'+m.error});stop();return;}
  if(m.type==='processed'){clearTimeout(s.vadTimeout);s.vadBusy=false;s.probability=m.probability;s.metrics.add('vadMs',m.vadMs);drainVad(s);}
  if(m.type==='segment'&&m.job.epoch===s.epoch){
   if(m.job.final){s.metrics.add('cueMs',m.job.audio.length/16);if(!s.desktop)s.finalRecognition.emitted++;}
   decode(s,m.job);
  }
 };
 s.vad.postMessage({type:'init',epoch:s.epoch,origin:Date.now(),rate:s.context.sampleRate,desktop:s.desktop,playerAudio:!!s.player,speechLowpass:filterTabSpeech(s)});
}
async function openTab(s,m){
  let early=takePrepared();
  if(early){s.context=early.context;s.vad=early.vad;}
  s.stream=await navigator.mediaDevices.getUserMedia({audio:{mandatory:{chromeMediaSource:'tab',chromeMediaSourceId:m.streamId}},video:false});
  if(active!==s){s.stream.getTracks().forEach(t=>t.stop());return;}
  const track=s.stream.getAudioTracks()[0];
  if(!track||track.readyState==='ended')throw new Error('分頁音訊已中斷，請重新開始');
  const interrupted=workletFailed=>{
   if(active!==s||s.inputFlushed)return;
   if(!s.stopFailure)send(s,'speech-error',{error:'分頁音訊已中斷，請重新開始'});
   void stopCapture(true,workletFailed);
  };
  track.onended=()=>interrupted(false);
  const connect=async()=>{
   if(track.readyState==='ended')throw new Error('分頁音訊已中斷，請重新開始');
   s.context??=new AudioContext();await s.context.resume();if(active!==s)return;
   s.source=s.context.createMediaStreamSource(s.stream);
   // Only the listening branch changes level. Keep a mute set during startup.
   if(s.context.createGain){
    s.playback=s.context.createGain();s.playbackLevel??=100;s.lastAudible??=100;s.tabId=m.tabId;
    if(s.playbackLevel!==100)s.playback.gain.value=s.playbackLevel/100;
    s.source.connect(s.playback);s.playback.connect(s.context.destination);
   }else s.source.connect(s.context.destination);
  };
  if(early){
   // A rejection can also arrive after permission or while resume() is pending.
   if(!failedPreloads.has(early.context))await connect();
   if(active!==s)return;
   try{await early.opened;}
   catch(error){
    if(active!==s)return;
    if(s.stopping||track.readyState==='ended'||!['AbortError','NetworkError','Error'].includes(error?.name))throw error;
    // Only the speculative module gets a fallback. Reuse the authorized
    // stream and VAD, but retire the failed graph before allocating another.
    s.source?.disconnect();s.playback?.disconnect();s.source=s.playback=s.context=null;
    await early.context.close();early=null;
    if(active!==s)return;
   }
  }
  if(!early){
   await connect();if(active!==s)return;
   await s.context.audioWorklet.addModule('audio-worklet.js');
  }
  if(active!==s)return;
  if(track.readyState==='ended')throw new Error('分頁音訊已中斷，請重新開始');
  s.node=new AudioWorkletNode(s.context,'subtitle-capture');
  s.node.onprocessorerror=()=>interrupted(true);
  s.node.port.onmessage=({data})=>{
   if(data?.type==='flushed')finishInput(s);
   else if(data?.type==='reset'){
    if(data.epoch===s.pendingReset)s.pendingReset=null;
   }else if(!s.pendingReset)sample(s,data);
  };
  s.source.connect(s.node);s.node.connect(s.context.destination);
}
async function start(m){
 stop();const s=active={session:m.session,owner:m.session,epoch:0,ready:false,vadReady:false,restarts:0,restartTimer:null,frames:0,level:0,decodeMs:500,previewBudget:new PreviewBudget(),previewsSkipped:0,recording:Boolean(m.recording),queue:new DecodeQueue({retainFinals:Boolean(m.recording)||m.mode==='desktop',retainInterim:m.mode==='desktop'}),vadQueue:[],filter:new SpeechResultFilter(),agreement:new Agreement(),metrics:new Measurements(),expired:0,rejected:0,overruns:0,finalRecognition:{emitted:0,accepted:0,rejected:0}};
 try{
  s.desktop=m.mode==='desktop';s.sourceLanguage=m.sourceLanguage;
  s.profile=!s.desktop&&m.speechProfile==='small-fp16'?'small-fp16':'default';
  s.performanceRevision=0;
  if(s.desktop)s.performance=m.performance;
  if(m.playerAudio){discardPrepared();startPlayer(s,m);return;}
  // Bound only local tab setup. Model loading has its own recovery budget.
  const cancelled=new Promise((_,reject)=>{s.cancelOpen=reject;});
  const timer=setTimeout(()=>s.cancelOpen?.(new Error('分頁收音啟動逾時，請回到影片分頁重新開始')),TAB_OPEN_MS);
  try{await Promise.race([openTab(s,m),cancelled]);}
  finally{clearTimeout(timer);s.cancelOpen=null;}
  if(active!==s)throw new Error('分頁收音啟動已取消');
  initializeVad(s);initializeWorker(s);
  monitor(s);
  send(s,'model-status',{text:'正在載入人聲與辨識模型…'});
 }catch(error){if(active===s){send(s,'speech-error',{error:error.message});stop();}throw error;}
}
function monitor(s){
  s.monitor=setInterval(()=>send(s,'audio-health',{frames:s.frames,level:s.level,ready:s.ready&&s.vadReady,model:s.model,dtype:s.dtype,cpu:!!s.cpu,probability:s.probability||0,busy:Boolean(s.busy),decodeMs:Math.round(s.decodeMs),metrics:s.metrics.summary(),dropped:s.queue.dropped,expired:s.expired,rejected:s.rejected,overruns:s.overruns,cadenceMs:s.cpu||s.performance?.previewsPaused?null:Math.round(s.previewBudget.intervalMs(s.performance)),previewsSkipped:s.previewsSkipped,finalRecognition:s.finalRecognition,performance:s.performance,queueDepth:s.queue.jobs.length}),1000);
}
// Sound of one player, sent by the page itself. The page cannot choose the
// tab, the session or any setting. A paused or skipped stretch becomes silence
// so an unfinished sentence still ends.
const PLAYER_RATE=16000,PLAYER_FRAME=2048;
// A padded packet carries exactly 2048 signed little-endian samples.
// A damaged packet must not start the silence timer or enter the detector.
function decodePlayerFrame(pcm){
 if(typeof pcm!=='string'||pcm.length!==5464||!pcm.endsWith('=='))return;
 let raw;
 try{raw=typeof Uint8Array.fromBase64==='function'?Uint8Array.fromBase64(pcm):atob(pcm);}
 catch(error){
  if(error?.name==='InvalidCharacterError'||error?.name==='SyntaxError')return;
  throw error;
 }
 if(raw.length!==PLAYER_FRAME*2)return;
 const data=new Float32Array(PLAYER_FRAME);
 if(typeof raw==='string'){
  for(let i=0;i<PLAYER_FRAME;i++){const v=raw.charCodeAt(i*2)|raw.charCodeAt(i*2+1)<<8;data[i]=(v>32767?v-65536:v)/32768;}
 }else{
  const view=new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
  for(let i=0;i<PLAYER_FRAME;i++)data[i]=view.getInt16(i*2,true)/32768;
 }
 return data;
}
const PLAYER_ERRORS={protected:'這部影片受版權保護，無法使用「僅影片聲音」',unsupported:'這個瀏覽器無法只擷取影片聲音，請改用「語音辨識」'};
function startPlayer(s,m){
 s.context={sampleRate:PLAYER_RATE,close:async()=>{}};s.tabId=m.tabId;
 const frameMs=PLAYER_FRAME/PLAYER_RATE*1000;
 let heard,idle,port=null,timeline=0;
 const fillGap=()=>{if(active===s&&port&&Date.now()-heard>frameMs*2)sample(s,new Float32Array(PLAYER_FRAME),true);};
 const wait=setTimeout(()=>{if(active===s&&!port){send(s,'speech-error',{error:'影片聲音未連線，請重新載入分頁'});stop();}},8000);
 s.player={
  reset(){
   if(!port)return;
   try{port.postMessage({type:'reset',timeline:++timeline});}catch{/* disconnect handles a lost port */}
  },
  accepts:p=>!s.stopping&&!port&&p.name==='player-audio:'+s.owner&&p.sender?.id===chrome.runtime.id&&p.sender.tab?.id===s.tabId&&p.sender.frameId===0,
  attach(p){
   port=p;clearTimeout(wait);
   // This sound never passes through here, so the page sets its own player.
   s.playback={setLevel:level=>p.postMessage({level}),disconnect(){}};s.playbackLevel=100;s.lastAudible=100;
   p.onMessage.addListener(d=>{
    if(active!==s||port!==p)return;
    if(d?.error){send(s,'speech-error',{error:PLAYER_ERRORS[d.error]||PLAYER_ERRORS.unsupported});void stopCapture(true);return;}
    // Unversioned packets are from a page running the previous player script.
    if(d?.timeline!==undefined&&d.timeline!==timeline)return;
    const data=decodePlayerFrame(d?.pcm);
    if(!data)return;
    // Until the first PCM packet there is no timeline or sentence to finish.
    heard=Date.now();idle??=setInterval(fillGap,frameMs);sample(s,data);
   });
   p.onDisconnect.addListener(()=>{if(active===s&&port===p&&!s.stopping){send(s,'speech-error',{error:'影片分頁已重新載入，請重新開始'});void stopCapture(true);}});
  },
  close(){clearInterval(idle);clearTimeout(wait);const p=port;port=null;try{p?.disconnect();}catch{}}
 };
 initializeVad(s);initializeWorker(s);monitor(s);
 send(s,'model-status',{text:'正在載入人聲與辨識模型…'});
}
chrome.runtime.onConnect?.addListener(p=>{if(!p.name.startsWith('player-audio:'))return;if(active?.player?.accepts(p))active.player.attach(p);else p.disconnect();});
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 // Page scripts use the player port. Only the extension controls the graph.
 if(typeof m.type==='string'&&m.type.startsWith('offscreen-')&&(s.tab||(s.id!==undefined&&s.id!==chrome.runtime.id))){
  reply({ok:false});return;
 }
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
 if(m.type==='offscreen-glances'){
  const a=active,worker=a?.worker;
  if(s.id===chrome.runtime.id&&a?.desktop&&!a.stopping&&a.owner&&a.owner===m.owner&&
   worker?.token&&worker.token===m.workerToken&&typeof m.enabled==='boolean'&&
   Number.isSafeInteger(m.revision)&&m.revision>(worker.glanceRevision??0)){
   worker.audioAck=undefined;worker.glanceRevision=m.revision;a.glances=m.enabled;
  }
  return;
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
 if(m.type==='offscreen-prepare'){reply({ok:s.id===chrome.runtime.id&&prepare(m.owner)!==false});return;}
 if(m.type==='offscreen-start'){start(m).then(()=>reply({ok:true}),e=>reply({ok:false,error:e.message}));return true;}
 // Delayed controls from another capture cannot reset or terminate this one.
 // A rejected stream ID can stop its warmup before offscreen-start arrives.
 if(m.type==='offscreen-stop'&&!active&&prepared&&m.owner===prepared.owner){
  discardPrepared();reply({ok:true});return;
 }
 if((m.type==='offscreen-reset'||m.type==='offscreen-stop')&&m.owner!==undefined&&m.owner!==active?.owner){
  reply({ok:m.type==='offscreen-stop',stale:true});return;
 }
 if(m.type==='offscreen-reset'){
  if(active&&!active.stopping){
   active.session=m.session;resetAudio(active);
   // A full block may already be in transit when the timeline changes.
   if(active.node?.port.postMessage){
    active.pendingReset=active.epoch;
    active.node.port.postMessage({type:'reset',epoch:active.epoch});
   }
   active.player?.reset();
  }
  reply({ok:Boolean(active&&!active.stopping)});return;
 }
 if(m.type==='offscreen-stop'){discardPrepared();stopCapture(m.drain).then(reply,e=>reply({ok:false,error:e.message}));return true;}
});
