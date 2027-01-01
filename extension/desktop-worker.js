// Worker-compatible adapter: audio never leaves the browser's native messaging pipe.
export class DesktopWorker {
 constructor(){this.token=crypto.randomUUID();this.listener=m=>{if(m.type==='desktop-partial'&&m.workerToken===this.token&&m.decodeId===this.id&&!this.closed)this.onmessage?.({data:{type:'partial',id:this.id,text:m.text}});};chrome.runtime.onMessage.addListener(this.listener);}
 postMessage(data){
  this.id=data.id;
  const fields={segment:data.segment,utterance:data.utterance,final:data.final,...(data.glance&&{glance:true}),speechSeconds:data.speechSeconds,...(data.fragmentedOnset&&{fragmentedOnset:true}),...(data.final===true&&data.faintTail===true&&{faintTail:true}),speechEndSample:data.speechEndSample,captureStartSample:data.captureStartSample,captureEndSample:data.captureEndSample,continuationExpected:data.continuationExpected,guided:data.guided,speechAt:data.speechAt,speechEndAt:data.speechEndAt,audioEndAt:data.audioEndAt};
  if(data.type==='decode'){
   const bytes=new Uint8Array(data.audio.buffer,data.audio.byteOffset,data.audio.byteLength);
   if(typeof bytes.toBase64==='function'){
    // Some early native encoders start at byte zero even for a subarray.
    // Ordinary full packets already own their bytes and need no copy.
    fields.audio=(bytes.byteOffset===0&&bytes.byteLength===bytes.buffer.byteLength?bytes:bytes.slice()).toBase64();
   }
   else {
    let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    fields.audio=btoa(binary);
   }
  }
  chrome.runtime.sendMessage({type:'desktop-request',op:data.type,owner:data.owner,session:data.session,decodeId:data.id,workerToken:this.token,...fields}).then(reply=>{
   if(this.closed)return;
   if(!reply?.ok)throw new Error(reply?.error||'桌面程式無法連線');
   this.onmessage?.({data:data.type==='init'?{type:'ready',...reply.text}:{type:'result',id:data.id,text:reply.text.text,guide:reply.text.guide,...(reply.text.busy&&{busy:true}),performance:reply.text.performance}});
  }).catch(error=>{if(!this.closed)this.onmessage?.({data:{type:'error',error:error.message}});});
 }
 terminate(){this.closed=true;chrome.runtime.onMessage.removeListener(this.listener);}
}
