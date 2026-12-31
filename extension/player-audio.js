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
  let sum=0,count=0,phase=0,fill=0,out=new Float32Array(SIZE);
  return (planes,rate)=>{
   for(let i=0;i<planes[0].length;i++){
    let v=0;for(const p of planes)v+=p[i];
    sum+=v/planes.length;count++;phase+=RATE;
    if(phase>=rate){
     phase-=rate;out[fill++]=sum/count;sum=0;count=0;
     if(fill===SIZE){emit(out);out=new Float32Array(SIZE);fill=0;}
    }
   }
  };
 }
 function encode(samples){
  const bytes=new Uint8Array(samples.length*2),view=new DataView(bytes.buffer);
  samples.forEach((v,i)=>view.setInt16(i*2,Math.round(Math.max(-1,Math.min(1,v))*32767),true));
  return btoa(String.fromCharCode(...bytes));
 }
 const findVideo=()=>document.querySelector('#movie_player video.html5-main-video')||document.querySelector('#movie_player video');
 let run=0,port=null,reader=null,level=100,held=null,timer;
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
 function stop(){run++;level=100;release();reader?.cancel().catch(()=>{});reader=null;const p=port;port=null;try{p?.disconnect();}catch{}}
 function start(session){
  stop();
  const token=run,own=port=chrome.runtime.connect({name:'player-audio:'+session});
  own.onDisconnect.addListener(()=>{if(port===own)stop();});
  own.onMessage.addListener(m=>{
   if(port!==own||!Number.isInteger(m?.level)||m.level<0||m.level>100)return;
   level=m.level;adjust();
  });
  const alive=()=>token===run&&port===own;
  const pause=()=>new Promise(resolve=>setTimeout(resolve,RETRY_MS));
  const fail=reason=>{if(alive()){own.postMessage({error:reason});stop();}};
  void (async()=>{
   if(typeof MediaStreamTrackProcessor!=='function'){fail('unsupported');return;}
   while(alive()){
    const video=findVideo();let track;adjust();
    // A finished video hands out a track that stays silent after a replay.
    try{track=video?.ended?undefined:video?.captureStream().getAudioTracks()[0];}
    catch(error){fail(error?.name==='NotSupportedError'?'protected':'unsupported');return;}
    if(!track){await pause();continue;}
    const current=reader=new MediaStreamTrackProcessor({track}).readable.getReader();
    // The player can change before the next poll. Check once per complete packet.
    const feed=mixer(samples=>{if(alive()&&findVideo()===video)own.postMessage({pcm:encode(samples)});});
    // YouTube can swap the element, the source or the track without a reload.
    const watch=setInterval(()=>{if(!alive()||findVideo()!==video||track.readyState==='ended')current.cancel().catch(()=>{});},RETRY_MS);
    try{
     for(;;){
      const {value,done}=await current.read();
      if(done)break;
      try{
       // An advertisement is not the video the viewer chose.
       if(alive()&&!video.closest('.ad-showing')){
        const planes=[];
        for(let c=0;c<value.numberOfChannels;c++){const p=new Float32Array(value.numberOfFrames);value.copyTo(p,{planeIndex:c,format:'f32-planar'});planes.push(p);}
        feed(planes,value.sampleRate);
       }
      }finally{value.close();}
     }
    }catch{}
    finally{clearInterval(watch);track.stop();}
    if(alive())await pause();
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
