// Page texts the desktop App holds apart from captions, chat and selections.
const PAGE_PLACES=20,TEXT_PLACES=12,REVIEW_PLACES=8;
const isPageText=(op,fields)=>op==='translate'&&fields.pagePrompt===true;
export class NativeClient {
 constructor(runtime,hostName='org.jtl.companion'){
  this.runtime=runtime;this.hostName=hostName;this.pending=new Map();this.sequence=0;this.generation=0;
  // How many texts the App decodes side by side. Zero until it says so; an older App never does.
  this.lanes=0;this.lanesAfter=0;this.turns=[];
  this.known='';
 }
 connect(){
  if(this.port)return;
  const port=this.port=this.runtime.connectNative(this.hostName);
  this.known='';
  port.onMessage.addListener(message=>{
   // A replaced port can still deliver messages queued before its host died.
   // They belong to the old session: never surface them or settle new work.
   if(this.port!==port)return;
   if(message.event==='translator-changed'){
    this.known='';this.lanes=0;this.lanesAfter=this.sequence;
   }
   if(message.event)this.onEvent?.(message);
   const job=this.pending.get(message.id);if(!job)return;
   if(message.event){job.progress?.(message);return;}
   // Only a current, successful request can report capacity or model identity.
   const current=message.id>this.lanesAfter;
   if(current&&message.ok){
    if((job.op==='translate'||job.op==='prepare-text')&&Number.isInteger(message.result?.lanes))this.lanes=message.result.lanes;
    if(job.op==='prepare-text'&&typeof message.result?.texts==='string')this.known=message.result.texts;
   }
   clearTimeout(job.timer);this.pending.delete(message.id);this.nextTurn();
   // pageLanes.ask also reads the direct reply, independently of this.lanes.
   if(!current&&job.op==='prepare-text'&&message.ok){job.resolve({});return;}
   message.ok?job.resolve(message.result):job.reject(new Error(message.error||'Desktop inference failed'));
  });
  port.onDisconnect.addListener(()=>{
   if(this.port!==port)return;
   const error=this.runtime.lastError?.message||'Desktop companion disconnected';
   this.port=null;this.lanes=0;this.rejectAll(error);
   this.onDisconnect?.(error);
  });
 }
 /** Tells one App, model and set of terms from another. Empty until this connection said so; an older App never does. */
 get texts(){return this.port?this.known:'';}
 rejectAll(error){for(const job of this.pending.values()){clearTimeout(job.timer);job.reject(new Error(error));}this.pending.clear();for(const go of this.turns.splice(0))go(new Error(error));}
 get pageTexts(){let count=0;for(const job of this.pending.values())count+=Number(job.page);return count;}
 get reviews(){let count=0;for(const job of this.pending.values())count+=Number(job.op==='review');return count;}
 /** A better text for a finished page text, or '' to keep it. This never starts the App and never
  * takes the place of a text, a caption or a control message. */
 async review(fields,timeout=9000){
  if(!this.port||this.lanes<=2)return '';
  try{return String((await this.requestOnce('review',fields,timeout))?.text||'').trim();}catch{return '';}
 }
 // An App without lanes shares its text places between pages, chat and selections.
 get pageRoom(){return this.lanes>2?this.pageTexts<PAGE_PLACES:this.pending.size<TEXT_PLACES;}
 // Several translating tabs share these places. Later texts wait here, in order. A place that
 // comes free is taken in the same step, so a newer text can never slip in between.
 nextTurn(){while(this.turns.length&&this.pageRoom)this.turns.shift()();}
 pageRequest(op,fields,timeout,progress){
  if(!this.turns.length&&this.pageRoom)return this.requestOnce(op,fields,timeout,progress);
  const started=Date.now();
  return new Promise((resolve,reject)=>{
   const go=error=>{
    clearTimeout(timer);
    if(error)reject(error);
    else {
     // A port message can run before an overdue timeout callback.
     const remaining=timeout-(Date.now()-started);
     if(remaining<=0){reject(new Error(`${op} timed out`));return;}
     try{this.requestOnce(op,fields,remaining,progress).then(resolve,reject);}
     catch(failure){reject(failure);}
    }
   };
   const timer=setTimeout(()=>{this.turns.splice(this.turns.indexOf(go),1);reject(new Error(`${op} timed out`));},timeout);
   this.turns.push(go);
  });
 }
 async request(op,fields={},timeout=60000,progress){
  const generation=this.generation,started=Date.now();
  for(let attempt=0;;attempt++){
   try{
    if(attempt&&fields.pageLease){fields={...fields};delete fields.pageLease;}
    const left=Math.max(1,timeout-(Date.now()-started));
    if(attempt&&op==='translate'&&Date.now()-started>=timeout)throw new Error(`${op} timed out`);
    return await (isPageText(op,fields)?this.pageRequest(op,fields,left,progress):this.requestOnce(op,fields,left,progress));
   }
   catch(error){
    // Only stateless work may be replayed. Audio/control recovery belongs to
    // the capture session, which must initialize a new decoder first.
    const busy=/queue is full/i.test(error.message);
    const retryable=busy||/host has exited|disconnected|port.*closed|port.*disconnect/i.test(error.message);
    const delay=busy?400:200;
    if(attempt||generation!==this.generation||!['translate','settings'].includes(op)||!retryable||Date.now()-started+delay+50>=timeout)throw error;
    await new Promise(resolve=>setTimeout(resolve,delay));
    if(generation!==this.generation)throw error;
   }
  }
 }
 requestOnce(op,fields={},timeout=60000,progress){
  // The popup, page ownership check and lane discovery can ask the same
  // non-launching question together. Share only an in-flight metadata request
  // on this port and translator, never the text, terms or a completed result.
  const probe=op==='prepare-text'&&!progress&&fields.launch===false&&Object.keys(fields).length===1&&timeout>=1000;
  const start=probe||isPageText(op,fields)?Date.now():0;
  if(probe)for(const [key,job] of this.pending){
   if(key<=this.lanesAfter||!job.probe)continue;
   const remaining=job.probe.expires-start;
   if(start>=job.probe.at&&start-job.probe.at<=40&&remaining<=timeout&&remaining>=timeout*.99)
    return job.probe.result.then(reply=>reply&&typeof reply==='object'?{...reply}:reply);
  }
  // Match the companion's reserved slots so a burst of page translations
  // cannot fill the transport ahead of a live subtitle or audio packet.
  const backgroundText=op==='translate'&&fields.liveCaption!==true;
  // An App that reports its lanes counts page texts separately from everything else.
  const page=isPageText(op,fields),reviews=this.reviews,others=this.pending.size-reviews-(this.lanes>2?this.pageTexts:0);
  // The companion handles cancellation before its work queue. Keep one control slot on an open port.
  const stopping=op==='cancel-translation'&&fields.launch===false&&this.port;
  if(op==='review'?reviews>=REVIEW_PLACES:page?!this.pageRoom:others>=(backgroundText?TEXT_PLACES:stopping?17:16))return Promise.reject(new Error('Desktop queue is full'));
  this.connect();const port=this.port,id=++this.sequence;
  const result=new Promise((resolve,reject)=>{
   // A slow recognition request must not tear down the shared native port:
   // page translation and later audio use the same connection.  Forget only
   // this request; a late host reply is safely ignored by the pending lookup.
   // Give an interrupted body read only the time already left on this request.
   // Queue wait and transport recovery have already been charged by the caller.
   const message={id,op,...fields};
   delete message.pageUntil;
   delete message.pageLease;
   if(page&&!fields.interactive&&!fields.liveCaption&&!fields.pageRetryRun&&
      (fields.direction==='en-zh'||fields.direction==='ja-zh')&&fields.quality!=='quality'&&
      !fields.youtubeGlossary?.length&&Number.isSafeInteger(timeout)&&timeout>0&&timeout<=120000){
    const lease=fields.pageLease;
    if(typeof lease==='string'&&/^[0-9a-f-]{32,36}:[1-9][0-9]{0,11}$/iu.test(lease)&&
       (fields.pageRun===undefined?!fields.pageHeading:fields.opening===true&&fields.pageRun===lease)&&
       typeof fields.text==='string'&&fields.text.length<150&&fields.text.trim()&&!/[\r\n<>]/u.test(fields.text)){
     message.pageLease=lease;
     message.pageUntil=start+timeout;
    }else if(!fields.opening&&typeof fields.pageRun==='string'&&fields.pageRun)message.pageUntil=start+timeout;
   }
   const timer=setTimeout(()=>{
    if(!this.pending.delete(id))return;
    this.nextTurn();
    reject(new Error(`${op} timed out`));
   },timeout);
   this.pending.set(id,{resolve,reject,timer,progress,op,page});
   try{port.postMessage(message);}catch(error){
    clearTimeout(timer);this.pending.delete(id);reject(error);
    if(this.port!==port)return;
    // A local disconnect can suppress onDisconnect. Invalidate capabilities before reconnecting.
    this.port=null;this.lanes=0;this.rejectAll(error.message);
    try{port.disconnect();}finally{this.onDisconnect?.(error.message);}
   }
  });
  if(probe&&this.pending.has(id))this.pending.get(id).probe={at:start,expires:start+timeout,result};
  return result;
 }
 cancelTranslations(){
  this.generation++;
  for(const [id,job] of this.pending){
   // Stop again after a rapid off/on/off. Only the latest acknowledgement is still needed.
   if(!['translate','prepare-text','review','cancel-translation'].includes(job.op))continue;
   clearTimeout(job.timer);this.pending.delete(id);job.reject(new Error('TRANSLATION_DISABLED'));
  }
  for(const go of this.turns.splice(0))go(new Error('TRANSLATION_DISABLED'));
  // Signal only an existing companion. Older companions can reject the
  // operation or time out without affecting capture or local cancellation.
  if(!this.port)return Promise.resolve();
  return this.requestOnce('cancel-translation',{launch:false},1500).catch(()=>{});
 }
 close(){this.generation++;const port=this.port;this.port=null;this.lanes=0;this.rejectAll('Desktop companion stopped');port?.disconnect();}
}
