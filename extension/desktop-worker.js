// Worker-compatible adapter: audio never leaves the browser's native messaging pipe.
function encodeAudio(bytes){
 if(typeof bytes.toBase64==='function'){
  // Some early native encoders start at byte zero even for a subarray.
  return (bytes.byteOffset===0&&bytes.byteLength===bytes.buffer.byteLength?bytes:bytes.slice()).toBase64();
 }
 let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return btoa(binary);
}
const refusedAudio=()=>({ok:true,text:{text:'',busy:true}});
export class DesktopWorker {
 constructor(){this.serial=0;this.token=crypto.randomUUID();this.listener=m=>{if(m.type==='desktop-partial'&&m.workerToken===this.token&&m.decodeId===this.id&&!this.closed)this.onmessage?.({data:{type:'partial',id:this.id,text:m.text}});};chrome.runtime.onMessage.addListener(this.listener);}
 postMessage(data){
  this.id=data.id;
  const fields={segment:data.segment,utterance:data.utterance,final:data.final,...(data.glance&&{glance:true}),speechSeconds:data.speechSeconds,...(data.fragmentedOnset&&{fragmentedOnset:true}),...(data.final===true&&data.faintTail===true&&{faintTail:true}),speechEndSample:data.speechEndSample,captureStartSample:data.captureStartSample,captureEndSample:data.captureEndSample,continuationExpected:data.continuationExpected,guided:data.guided,speechAt:data.speechAt,speechEndAt:data.speechEndAt,audioEndAt:data.audioEndAt};
  const serial=++this.serial,previous=this.audioAck,revision=this.glanceRevision;
  this.audioAck=undefined;
  const send=packet=>chrome.runtime.sendMessage({type:'desktop-request',op:data.type,owner:data.owner,session:data.session,decodeId:data.id,workerToken:this.token,...fields,...packet});
  const current=()=>!this.closed&&serial===this.serial&&revision===this.glanceRevision&&this.isCurrentPreview?.(data);
  const init=data.type==='init';
  if(init)this.audioWindow=false;
  const offer=init&&this.isCurrentPreview&&data.sourceLanguage==='ja'&&typeof crypto.subtle?.digest==='function';
  const start=data.captureStartSample,end=data.captureEndSample;
  const preview=!init&&this.audioWindow&&data.type==='decode'&&data.final===false&&data.guided===true&&
   !!data.owner&&!!data.session&&!!data.segment&&data.speechSeconds>0&&data.speechEndSample>0&&
   Number.isSafeInteger(start)&&start>=0&&Number.isSafeInteger(end)&&end>start&&end-start<=320000&&
   data.audio instanceof Float32Array&&end-start===data.audio.length&&current();
  const append=preview&&previous&&this.heardPreview?.(data)===true&&previous.owner===data.owner&&previous.session===data.session&&
   previous.segment===data.segment&&previous.start===start&&previous.end<end&&previous.revision===revision&&
   performance.now()<=previous.until;
  const transmit=async()=>{
   if(data.type!=='decode')return send(offer?{audioWindow:1}:{});
   const bytes=new Uint8Array(data.audio.buffer,data.audio.byteOffset,data.audio.byteLength);
   if(!preview)return send({audio:encodeAudio(bytes)});
   const full=extra=>send({audioWindow:1,audio:encodeAudio(bytes),...extra});
   if(!append)return full();
   // Only a real extension of an acknowledged window pays for a digest.
   // The existing capture job owns this immutable PCM until the reply.
   let proof;
   try{proof=encodeAudio(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)));}
   catch{return current()?full():refusedAudio();}
   if(!current())return refusedAudio();
   if(performance.now()>previous.until)return full();
   // An old receiver cannot mistake the tail for a standalone packet.
   const reply=await send({audioWindow:1,audioEpoch:previous.epoch,audioRef:previous.id,
    audioProof:proof,audioTail:encodeAudio(bytes.subarray((previous.end-start)*4))});
   const retry=reply?.text?.audioNeedFull;
   if(!reply?.ok||!retry)return reply;
   // Exactly one explicit pre-admission miss can request a complete packet.
   if(!current()||retry.base!==previous.id||!Number.isSafeInteger(retry.id)||retry.id<=previous.id||
    reply.text.audioEpoch!==previous.epoch)return refusedAudio();
   return full({audioEpoch:previous.epoch,audioRetry:retry.id});
  };
  transmit().then(reply=>{
   if(this.closed)return;
   if(!reply?.ok)throw new Error(reply?.error||'桌面程式無法連線');
   if(init&&offer&&serial===this.serial)this.audioWindow=reply.text?.audioWindow===1;
   const id=reply.text?.audioAck,epoch=reply.text?.audioEpoch;
   if(preview&&current()&&Number.isSafeInteger(id)&&id>0&&Number.isSafeInteger(epoch)&&epoch>=0&&
    !reply.text.busy&&!reply.text.audioNeedFull&&!reply.text.guide?.endSample)
    this.audioAck={id,epoch,start,end,revision,segment:data.segment,owner:data.owner,session:data.session,until:performance.now()+1000};
   this.onmessage?.({data:data.type==='init'?{type:'ready',...reply.text}:{type:'result',id:data.id,text:reply.text.text,guide:reply.text.guide,...(reply.text.busy&&{busy:true}),performance:reply.text.performance}});
  }).catch(error=>{if(!this.closed)this.onmessage?.({data:{type:'error',error:error.message}});});
 }
 terminate(){this.closed=true;this.audioAck=undefined;chrome.runtime.onMessage.removeListener(this.listener);}
}
