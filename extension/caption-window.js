(() => {
 if(window.JtlCaptionWindow)return;
 // A page left open after the extension reloads keeps this script; Chrome's
 // APIs then throw. extension-context.js (loaded first) makes them fail quietly.
 const extension=globalThis.VocaLumeExtension;
 const extensionAlive=()=>extension?extension.alive():true;
 // Chrome's own promise, so callers' timing is unchanged; a synchronous throw resolves undefined.
 const quietly=request=>{try{const pending=request();pending?.catch?.(()=>{});return pending??Promise.resolve(undefined);}catch{return Promise.resolve(undefined);}};
 const storageGet=keys=>extension?extension.get(keys):quietly(()=>chrome.storage.local.get(keys));
 const storageSet=values=>extension?extension.set(values):quietly(()=>chrome.storage.local.set(values));
 const HIDE_DISTANCE=12,RESTORE_DISTANCE=18,HISTORY_ROWS=40,BOTTOM_SLACK=24;
 // Display-only compression: keep stored transcripts and translation input intact.
 window.jtlCompactCaption=text=>String(text||'').replace(/\s+/g,' ').trim()
  .replace(/([あアぁァ啊呀哇])(?:[あアぁァ啊呀哇ー〜～]*\1){2,}[ー〜～]*[!！]*/gu,'$1～！')
  .replace(/([\p{L}]{2,16}?)(?:[、,，\s]*\1){2,}[、,，]*/gu,'$1…');
 // Realtime captions roll two sentences, one after another: the previous
 // completed sentence on top, the newest (live or just completed) underneath.
 // A new sentence pushes the top one off. With nothing new, a completed line
 // stays for at least clamp(MIN_HOLD_MS, length * HOLD_MS_PER_CHAR, MAX_HOLD_MS).
 // The utterance still being translated shows its source, with no placeholder text.
 const MIN_HOLD_MS=2500,MAX_HOLD_MS=5500,HOLD_MS_PER_CHAR=180,VISIBLE_SENTENCES=2;
 const done=entry=>entry.completedAt!==undefined;
 window.JtlCaptionBuffer=class {
  static holdMs(text){return Math.min(MAX_HOLD_MS,Math.max(MIN_HOLD_MS,String(text||'').length*HOLD_MS_PER_CHAR));}
  constructor(){this.entries=[];}
  clear(){this.entries=[];}
  static completed(item){return Boolean(item.translated)&&!item.pending&&!item.provisional;}
  /** Adds or revises one caption from the background (times in ms). */
  update(item,now=Date.now()){
   if(!item||item.id===undefined)return;
   const expiresAt=(item.expiresAt??(item.updatedAt??now/1000)+3)*1000;
   let entry=this.entries.find(candidate=>candidate.id===item.id&&candidate.source===item.source);
   if(item.expired){
    // An abandoned caption leaves; a completed one keeps its minimum hold.
    if(entry&&!done(entry))this.entries.splice(this.entries.indexOf(entry),1);
    return;
   }
   if(!entry){
    entry={id:item.id,source:item.source};
    // YouTube's own captions revise one rolling cue: replace, never stack.
    if(item.source==='native')this.entries=this.entries.filter(other=>other.source!=='native');
    this.entries.push(entry);
    this.entries.sort((a,b)=>a.id-b.id);
   }
   Object.assign(entry,{item,expiresAt});
   if(window.JtlCaptionBuffer.completed(item)){
    if(!done(entry)||entry.completedText!==item.translated){
     entry.completedAt??=now;entry.completedText=item.translated;
     entry.holdUntil=entry.completedAt+window.JtlCaptionBuffer.holdMs(item.translated);
    }
    // A newer caption still being heard is shown; older unfinished ones were replaced.
   }else{
    entry.completedAt=undefined;entry.holdUntil=undefined;
    // Only the newest unfinished caption is live; an older one that never
    // completed was abandoned by the recognizer.
    this.entries=this.entries.filter(other=>other===entry||done(other)||other.id>entry.id||other.item.final);
   }
  }
  /** The visible sentences, oldest first: never more than two. */
  rows(now=Date.now()){
   this.entries=this.entries.filter(entry=>done(entry)?now<Math.max(entry.holdUntil,entry.expiresAt):now<entry.expiresAt);
   // Older entries are no longer shown; keep only what can still return to view.
   this.entries=this.entries.slice(-VISIBLE_SENTENCES);
   return this.entries.map(entry=>entry.item);
  }
  /** When rows() next changes without a new update, in ms; undefined if never. */
  nextChange(now=Date.now()){
   const times=this.entries.flatMap(entry=>done(entry)?[entry.holdUntil,Math.max(entry.holdUntil,entry.expiresAt)]:[entry.expiresAt]).filter(time=>time>now);
   return times.length?Math.min(...times):undefined;
  }
 };
 window.JtlCaptionWindow=class {
  // fixed: the stylesheet places the box (YouTube-CC style in the player), so
  // it is neither dragged nor resized and no saved rectangle applies.
  constructor(root,key,{relativeToParent=false,fixed=false}={}){
   this.root=root;this.key=key;this.relativeToParent=relativeToParent;this.fixed=fixed;root.classList.add('jtl-caption-window');
   root.replaceChildren();this.lines=document.createElement('div');this.lines.className='jtl-lines';root.append(this.lines);this.rows=[];
   for(const side of ['n','s','e','w','ne','nw','se','sw']){const handle=document.createElement('div');handle.className='jtl-resize jtl-'+side;handle.dataset.side=side;root.append(handle);}
   root.addEventListener('pointerdown',e=>this.begin(e));
   root.addEventListener('click',e=>e.stopPropagation());
   root.addEventListener('dblclick',e=>e.stopPropagation());
   if(extensionAlive())storageGet(['subtitleSettings','captionStyleV34',key]).then(s=>{if(this.disposed||!s||!extensionAlive())return;let prefs=s.subtitleSettings||{};if(!s.captionStyleV34){prefs={...prefs,fontSize:22,japaneseColor:'#ffffff',chineseColor:'#ffffff',outlineWidth:1,backgroundColor:'#000000',backgroundOpacity:60};storageSet({subtitleSettings:prefs,captionStyleV34:true});}this.apply(prefs);if(s[key]&&this.key===key&&!this.fixed)this.place(s[key]);}).catch(()=>{});
  }
  // Switch between a viewport-relative box and one positioned inside a host
  // element (the YouTube player). Each frame keeps its own saved rectangle.
  useFrame(key,relativeToParent,fixed=false){
   if(key===this.key&&relativeToParent===this.relativeToParent&&fixed===this.fixed)return;
   this.key=key;this.relativeToParent=relativeToParent;this.fixed=fixed;this.resetPlacement();
   if(!fixed&&extensionAlive())storageGet(key).then(s=>{if(!this.disposed&&this.key===key&&!this.fixed&&s?.[key])this.place(s[key]);}).catch(()=>{});
   this.pointerTracking?.refresh();
  }
  // Return to the stylesheet's default placement (the saved rect is the caller's to remove).
  resetPlacement(){
   this.rect=undefined;
   const r=this.root.style;for(const name of ['left','top','width','height','right','bottom','transform'])r[name]='';
   this.pointerTracking?.refresh();
  }
  dispose(){
   this.disposed=true;
   this.stopPointerTracking();
  }
  place(rect){const r=this.root;r.style.left=(rect.x*100)+'%';r.style.top=(rect.y*100)+'%';r.style.width=(rect.w*100)+'%';r.style.height=(rect.h*100)+'%';r.style.right='auto';r.style.bottom='auto';r.style.transform='none';this.pointerTracking?.refresh();}
  apply(raw={}){const s={fontSize:22,captionOpacity:100,showOutline:true,outlineColor:'#000000',backgroundColor:'#000000',backgroundOpacity:60,japaneseColor:'#ffffff',chineseColor:'#ffffff',outlineWidth:1,...raw};const width=Math.max(0,Number(s.outlineWidth)||0),outline=s.showOutline===true&&width>0,color=/^#[0-9a-f]{6}$/i.test(s.outlineColor)?s.outlineColor:'#000000';this.root.classList?.toggle?.('jtl-has-outline',outline);this.root.style.setProperty('opacity',String(Math.max(0,Math.min(100,Number(s.captionOpacity)))/100));this.root.style.setProperty('--jtl-size',s.fontSize+'px');this.root.style.setProperty('--jtl-ja',s.japaneseColor);this.root.style.setProperty('--jtl-zh',s.chineseColor);this.root.style.setProperty('--jtl-outline',outline?width+'px':'0px');this.root.style.setProperty('--jtl-stroke',outline?'.4px':'0px');this.root.style.setProperty('--jtl-outline-color',outline?color:'transparent');const hex=/^#[0-9a-f]{6}$/i.test(s.backgroundColor)?s.backgroundColor:'#000000';const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));this.root.style.setProperty('--jtl-bg',`rgba(${rgb.join(',')},${Math.max(0,Math.min(100,Number(s.backgroundOpacity)))/100})`);
   this.hideOnHover=raw?.hideOnHover===true;
   // Display choices from the YouTube player panel; the stylesheet applies them.
   this.root.classList?.toggle?.('jtl-translation-only',raw?.textDisplay==='translation');
   // Original preset: upstream's status line while a caption is being translated.
   this.originalCaptions=raw?.captionPreset==='original';
   this.syncPointerTracking();
  }
  render(rows){
   const visible=rows.length>0;
   if(visible!==this.visible){
    this.root.style.setProperty('visibility',visible?'visible':'hidden','important');
    this.visible=visible;
    this.syncPointerTracking();
   }
   const desired=rows.slice(-HISTORY_ROWS).map(row=>{
    const original=String(row.original||''),translated=String(row.translated||'');
    // A caption still being translated keeps its source text and a subtle
    // marker (jtl-awaiting) instead of a status line replacing earlier captions.
    const message=row.failed?'翻譯未完成 · 可在「字幕記錄」重試':row.error?'翻譯未完成':this.originalCaptions&&!row.translated&&row.pending?'正在聆聽／翻譯…':'';
    return {original,translated,message,key:JSON.stringify([original,translated,message])};
   });
   if(desired.length===this.rows.length&&desired.every((row,i)=>row.key===this.rows[i].key))return;
   // Follow new lines only while the reader is at the bottom; a scrolled-up view stays put.
   const lines=this.lines,follow=lines.scrollHeight-lines.scrollTop-lines.clientHeight<=BOTTOM_SLACK,keep=lines.scrollTop;
   const unused=new Set(this.rows);
   const next=desired.map((row,i)=>{
    const same=this.rows[i];
    const match=same?.key===row.key&&unused.has(same)?same:[...unused].find(item=>item.key===row.key);
    if(match)unused.delete(match);
    return match;
   });
   for(const [i,row] of desired.entries()){
    if(next[i])continue;
    const previous=this.rows[i];
    if(unused.delete(previous))next[i]=previous;
    else next[i]=this.createRow();
    this.updateRow(next[i],row);
   }
   for(const row of unused)this.lines.removeChild(row.pair);
   for(const [i,row] of next.entries()){
    const existing=this.lines.children[i];
    if(existing!==row.pair)this.lines.insertBefore(row.pair,existing||null);
   }
   this.rows=next;
   lines.scrollTop=follow?lines.scrollHeight:keep;
  }
  syncPointerTracking(){
   const root=this.root;
   if(!this.hideOnHover||!this.visible||!root.isConnected){this.stopPointerTracking();return;}
   if(this.pointerTracking){this.pointerTracking.refresh();return;}
   const controller=new AbortController();
   const options={capture:true,passive:true,signal:controller.signal};
   let point,bounds,frame,hidden=false,alt=false,ancestors=[];
   const setHidden=value=>{
    if(value===hidden)return;
    hidden=value;root.classList.toggle('jtl-pointer-hidden',hidden);
   };
   const update=()=>{
    if(alt||this.adjusting||!bounds?.width||!bounds.height){setHidden(false);return;}
    if(!point){
     if(!hidden&&root.matches(':hover'))setHidden(true);
     return;
    }
    // Hiding keeps the box in place. A wider exit region prevents flicker at the edge.
    const distance=hidden?RESTORE_DISTANCE:HIDE_DISTANCE;
    setHidden(point.x>=bounds.left-distance&&point.x<=bounds.right+distance&&
      point.y>=bounds.top-distance&&point.y<=bounds.bottom+distance);
   };
   const refresh=()=>{
    bounds=undefined;
    if(frame!==undefined)return;
    frame=window.requestAnimationFrame(()=>{
     frame=undefined;
     if(!root.isConnected){this.stopPointerTracking();return;}
     bounds=root.getBoundingClientRect();update();
    });
   };
   window.addEventListener('pointermove',event=>{
    if(event.pointerType==='touch')return;
    point={x:event.clientX,y:event.clientY};
    alt=event.altKey;
    bounds??=root.getBoundingClientRect();
    update();
   },options);
   const modifier=event=>{if(event.key==='Alt'){alt=event.altKey;update();}};
   window.addEventListener('keydown',modifier,options);
   window.addEventListener('keyup',modifier,options);
   const leave=()=>{point=undefined;alt=false;setHidden(false);};
   window.addEventListener('pointerout',event=>{if(!event.relatedTarget&&event.pointerType!=='touch')leave();},options);
   window.addEventListener('blur',leave,options);
   window.addEventListener('scroll',refresh,options);
   window.addEventListener('resize',refresh,options);
   document.addEventListener('fullscreenchange',refresh,options);
   const resize=new ResizeObserver(refresh);
   resize.observe(root);
   const removal=new MutationObserver(()=>{
    if(!root.isConnected){this.stopPointerTracking();return;}
    watchAncestors();
   });
   const watchAncestors=()=>{
    const parents=[];
    for(let node=root.parentNode;node;node=node.parentNode)parents.push(node);
    if(parents.length===ancestors.length&&parents.every((node,index)=>node===ancestors[index]))return;
    ancestors=parents;removal.disconnect();
    for(const parent of parents)removal.observe(parent,{childList:true});
    refresh();
   };
   this.pointerTracking={refresh,stop:()=>{
    controller.abort();resize.disconnect();removal.disconnect();
    if(frame!==undefined)window.cancelAnimationFrame(frame);
    setHidden(false);
   }};
   watchAncestors();
  }
  stopPointerTracking(){
   this.pointerTracking?.stop();
   this.pointerTracking=undefined;
  }
  createRow(){
   const pair=document.createElement('div');pair.className='jtl-pair';
   const original=document.createElement('div'),translated=document.createElement('div');
   original.className='jtl-spoken';translated.className='jtl-chinese';
   pair.append(original,translated);
   return {pair,original,translated,key:'',message:''};
  }
  updateRow(item,row){
   for(const field of ['original','translated']){
    if(item[field+'Raw']===row[field])continue;
    item[field+'Raw']=row[field];
    const value=window.jtlCompactCaption(row[field]);
    const line=item[field],backing=line.children[0];
    if(value){
     const text=backing||document.createElement('span');
     if(text.textContent!==value)text.textContent=value;
     if(!backing)line.append(text);
    }else if(backing)line.removeChild(backing);
   }
   if(item.message!==row.message){
    // Status stays separate from text, transcripts and exports.
    if(item.status)item.pair.removeChild(item.status);
    item.status=null;
    if(row.message){
     const status=document.createElement('div');status.className='jtl-caption-status';
     if(globalThis.VocaLumePageLanguage)globalThis.VocaLumePageLanguage.bind(status,row.message);
     else status.textContent=row.message;
     item.status=status;item.pair.append(status);
    }
    item.message=row.message;
   }
   // Lets the YouTube-CC style keep the previous line while this one has no translation yet.
   item.pair.classList?.toggle?.('jtl-awaiting',!row.translated&&!row.message);
   item.key=row.key;
  }
  begin(event){
   if(event.button!==0||this.adjusting||this.fixed)return;
   // Leave the scrollbar to scrolling instead of moving the box.
   const lines=this.lines;if(event.target===lines&&(event.offsetX>=lines.clientWidth||event.offsetY>=lines.clientHeight))return;
   const root=this.root,parent=root.parentElement;if(!parent)return;
   event.preventDefault();event.stopPropagation();
   const box=root.getBoundingClientRect(),frame=this.relativeToParent?parent.getBoundingClientRect():null,host=frame?.width&&frame.height?{left:frame.left,top:frame.top,width:frame.width,height:frame.height}:{left:0,top:0,width:window.innerWidth,height:window.innerHeight},side=event.target.dataset.side||'';
   const start={x:box.left-host.left,y:box.top-host.top,w:box.width,h:box.height,px:event.clientX,py:event.clientY};
   root.setPointerCapture(event.pointerId);
   this.adjusting=true;
   const move=e=>{
    const dx=e.clientX-start.px,dy=e.clientY-start.py;let{x,y,w,h}=start;
    if(!side){x+=dx;y+=dy;}else{if(side.includes('e'))w+=dx;if(side.includes('s'))h+=dy;if(side.includes('w')){x+=dx;w-=dx;}if(side.includes('n')){y+=dy;h-=dy;}}
    w=Math.min(host.width,Math.max(Math.min(180,host.width),w));h=Math.min(host.height,Math.max(Math.min(60,host.height),h));x=Math.max(0,Math.min(host.width-w,x));y=Math.max(0,Math.min(host.height-h,y));
    this.rect={x:x/host.width,y:y/host.height,w:w/host.width,h:h/host.height};this.place(this.rect);
   };
   const end=()=>{this.adjusting=false;root.removeEventListener('pointermove',move);root.removeEventListener('pointerup',end);root.removeEventListener('pointercancel',end);root.removeEventListener('lostpointercapture',end);this.pointerTracking?.refresh();if(this.rect&&extensionAlive())storageSet({[this.key]:this.rect});};
   root.addEventListener('pointermove',move);root.addEventListener('pointerup',end);root.addEventListener('pointercancel',end);root.addEventListener('lostpointercapture',end);
  }
 };
})();
