// Optional caption source "video sound only". A copy of the sound of the one
// YouTube player in this page goes to VocaLume's own capture document.
// The video keeps playing; its level changes only when the viewer moves
// VocaLume's volume control. No tab capture is used and copy-protected video is refused.
// The idea of using HTMLMediaElement.captureStream comes from humanNoC3's
// VocaLume prototype (pull request 74).
(() => {
 if(window.top!==window||globalThis.VocaLumePlayerAudio)return;
 const RATE=16000,SIZE=2048,RETRY_MS=700;
 function mixer(emit){
  let sum=0,weight=0,fill=0,out=new Float32Array(SIZE);
  return (planes,rate)=>{
   if(!Number.isFinite(rate)||rate<1)throw new Error('Invalid audio sample rate');
   // Measure time in output samples so a partial window survives a rate change.
   const duration=RATE/rate;
   for(let i=0;i<planes[0].length;i++){
    let v=0;for(let c=0;c<planes.length;c++)v+=planes[c][i];
    const mono=v/planes.length;
    let left=duration;
    while(left>1e-8){
     const take=Math.min(left,1-weight);
     sum+=mono*take;weight+=take;left-=take;
     if(1-weight<1e-8){
      out[fill++]=sum/weight;sum=0;weight=0;
      if(fill===SIZE){emit(out);out=new Float32Array(SIZE);fill=0;}
     }
    }
   }
  };
 }
 function encode(samples){
  const bytes=new Uint8Array(samples.length*2),view=new DataView(bytes.buffer);
  for(let i=0;i<samples.length;i++)view.setInt16(i*2,Math.round(Math.max(-1,Math.min(1,samples[i]))*32767),true);
  return typeof bytes.toBase64==='function'?bytes.toBase64():btoa(String.fromCharCode(...bytes));
 }
 const findVideo=()=>document.querySelector('#movie_player video.html5-main-video')||document.querySelector('#movie_player video');
 let run=0,port=null,reader=null,level=100,held=null,timer,cancelRetry;
 // captureStream() copies sound before the element's volume is applied, but
 // Chromium stops feeding the copy at volume 0. "Mute" is therefore -80 dB.
 const QUIET=.0001;
 const changed=()=>{
  // A drag can return to the last scaled value before the timer fires.
  // Once the player moves, that value no longer belongs to us.
  if(held&&held.video.volume!==held.wrote)held.wrote=null;
  clearTimeout(timer);timer=setTimeout(adjust,50);
 };
 function release(){
  if(!held)return;
  const {video,base,wrote}=held;held=null;clearTimeout(timer);
  video.removeEventListener('volumechange',changed);
  if(video.volume===wrote)video.volume=base;
 }
 function adjust(){
  const video=findVideo();
  if(held&&held.video!==video)release();
  if(!video||level===100){release();return;}
  if(!held){held={video,base:video.volume,wrote:video.volume};video.addEventListener('volumechange',changed);}
  // YouTube or the viewer chose another level: scale from that one.
  if(video.volume!==held.wrote)held.base=video.volume;
  const next=Math.min(held.base,Math.max(held.base*level/100,QUIET));
  if(video.volume!==next)video.volume=next;
  held.wrote=video.volume;
 }
 function stop(){run++;cancelRetry?.();level=100;release();reader?.cancel().catch(()=>{});reader=null;const p=port;port=null;try{p?.disconnect();}catch{}}
 function start(session){
  stop();
  const token=run,own=port=chrome.runtime.connect({name:'player-audio:'+session});
  own.onDisconnect.addListener(()=>{if(port===own)stop();});
  let feed,timeline=0;
  own.onMessage.addListener(m=>{
   if(port===own&&m?.type==='reset'){feed=null;timeline=m.timeline??0;return;}
   if(port!==own||!Number.isInteger(m?.level)||m.level<0||m.level>100)return;
   level=m.level;adjust();
  });
  const alive=()=>token===run&&port===own;
  // A content script may outlive the extension context without a disconnect event.
  const connected=()=>{
   if(!alive())return false;
   if(chrome.runtime?.id)return true;
   stop();return false;
  };
  const pause=()=>new Promise(resolve=>{
   const id=setTimeout(()=>{cancelRetry=null;resolve();},RETRY_MS);
   cancelRetry=()=>{clearTimeout(id);cancelRetry=null;resolve();};
  });
  const post=message=>{try{own.postMessage(message);}catch{stop();}};
  const fail=reason=>{if(alive()){post({error:reason});if(alive())stop();}};
  void (async()=>{
   if(typeof MediaStreamTrackProcessor!=='function'){fail('unsupported');return;}
   while(connected()){
    const video=findVideo();let stream,track;adjust();
    // A finished video hands out a track that stays silent after a replay.
    try{
     stream=video?.ended?undefined:video?.captureStream();
     track=stream?.getAudioTracks()[0];
     // Only the first audio copy is consumed, including when retrying a video-only stream.
     if(stream)for(const copy of stream.getTracks())if(copy!==track)copy.stop();
    }
    catch(error){fail(error?.name==='NotSupportedError'?'protected':'unsupported');return;}
    if(!track){await pause();continue;}
    let current;
    try{current=reader=new MediaStreamTrackProcessor({track}).readable.getReader();}
    catch{track.stop();fail("unsupported");return;}
    // YouTube can swap the element, the source or the track without a reload.
    // A removed track can stay live with a pending read on the same video.
    let replaced=false;
    const reconnect=()=>{
     if(replaced||reader!==current)return;
     replaced=true;current.cancel().catch(()=>{});
    };
    // Avoid allocating an array for every PCM frame on native MediaStreams.
    const attached=typeof stream.getTrackById==='function'
     ? ()=>stream.getTrackById(track.id)===track
     : ()=>stream.getAudioTracks().includes(track);
    const removed=e=>{if(e.track===track)reconnect();};
    stream.addEventListener?.('removetrack',removed);
    const watch=setInterval(()=>{
     if(connected()&&(findVideo()!==video||video.ended||track.readyState==='ended'||!attached()))reconnect();
    },RETRY_MS);
    try{
     for(;;){
      const {value,done}=await current.read();
      if(done)break;
      try{
       if(!alive()||replaced)break;
       // A buffered frame can win the race with removetrack and the next watch.
       if(track.readyState==='ended'||!attached()){reconnect();break;}
       if(video.seeking||track.enabled===false){feed=null;continue;}
       // A partial packet or resampling window must not span an ad break.
       if(video.closest('.ad-showing'))feed=null;
       else{
        const planes=[];
        for(let c=0;c<value.numberOfChannels;c++){const p=new Float32Array(value.numberOfFrames);value.copyTo(p,{planeIndex:c,format:'f32-planar'});planes.push(p);}
        feed??=mixer(samples=>{
         if(replaced||!connected())return;
         // Check the element once per complete packet, even before the next poll.
         if(findVideo()!==video){reconnect();return;}
         post({pcm:encode(samples),timeline});
        });
        feed(planes,value.sampleRate);
       }
      }finally{value.close();}
     }
    }catch{}
    finally{
     feed=null;clearInterval(watch);stream.removeEventListener?.('removetrack',removed);
     if(reader===current)reader=null;track.stop();
    }
    if(alive()&&!replaced)await pause();
   }
  })();
 }
 globalThis.VocaLumePlayerAudio={start,stop,mixer,encode};
 chrome.runtime.onMessage.addListener((m,sender)=>{
  if(sender.id!==chrome.runtime.id||sender.tab||m?.type!=='player-audio')return;
  if(m.on===true&&typeof m.session==='string')start(m.session);else stop();
 });
 addEventListener('pagehide',stop);
})();
