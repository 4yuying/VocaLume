(() => {
 if(window.JtlCaptionWindow)return;
 const HIDE_DISTANCE=12,RESTORE_DISTANCE=18,HISTORY_ROWS=40,BOTTOM_SLACK=24;
 // Display-only compression: keep stored transcripts and translation input intact.
 window.jtlCompactCaption=text=>String(text||'').replace(/\s+/g,' ').trim()
  .replace(/([あアぁァ啊呀哇])(?:[あアぁァ啊呀哇ー〜～]*\1){2,}[ー〜～]*[!！]*/gu,'$1～！')
  .replace(/([\p{L}]{2,16}?)(?:[、,，\s]*\1){2,}[、,，]*/gu,'$1…');
 // ‘zh’ is the Traditional Chinese choice in the speech language menu.
 // Set each line separately, including when a reused row changes language.
 const captionLang=code=>code==='zh'?'zh-Hant-TW':code==='yue'?'yue':
  typeof code==='string'&&/^[a-z]{2}(?:-[A-Za-z]{2,4}){0,2}$/.test(code)?code:'';
 // Compare the five display strings without serializing every visible line on each poll.
 const sameCaption=(item,row)=>item.originalRaw===row.original&&item.translatedRaw===row.translated&&
  item.message===row.message&&item.sourceLang===row.sourceLang&&item.targetLang===row.targetLang;
 const fonts=globalThis.VocaLumeCaptionFonts;
 // A page can declare remote @font-face rules using arbitrary names. Bind
 // custom choices to a local-only alias instead of exposing the typed name
 // as a CSS family on the page. No local face means automatic fallback.
 function pageFont(choice){
  const name=fonts.localName(choice)?.trim();
  if(!name)return {value:choice};
  if(!document.fonts||typeof FontFace!=='function')return {value:'auto'};
  try{
   const alias='VocaLume-'+crypto.getRandomValues(new Uint32Array(3)).join('-');
   const face=new FontFace(alias,'local("'+name+'"), local("'+name+' Regular")',{display:'swap'});
   document.fonts.add(face);
   return {value:'local:'+alias,release:()=>document.fonts.delete(face)};
  }catch{return {value:'auto'};}
 }
 window.JtlCaptionWindow=class {
  constructor(root,key){
   this.root=root;this.key=key;root.classList.add('jtl-caption-window');
   root.replaceChildren();this.lines=document.createElement('div');this.lines.className='jtl-lines';root.append(this.lines);this.rows=[];
   for(const side of ['n','s','e','w','ne','nw','se','sw']){const handle=document.createElement('div');handle.className='jtl-resize jtl-'+side;handle.dataset.side=side;root.append(handle);}
   root.addEventListener('pointerdown',e=>this.begin(e));
   root.addEventListener('click',e=>e.stopPropagation());
   root.addEventListener('dblclick',e=>e.stopPropagation());
   // The popup owns preference migration. A playback tab only reads them.
   chrome.storage.local.get(['subtitleSettings',key]).then(saved=>{
    if(this.disposed)return;
    // A live edit and a drag are independent. The startup read must not
    // undo either action while restoring the other part of the window.
    if(!this.applied)this.apply(saved.subtitleSettings||{});
    if(saved[key]&&!this.placed){
     if(this.adjusting)this.pendingRect=saved[key];
     else this.place(saved[key]);
    }
   },()=>{if(!this.disposed&&!this.applied)this.apply({});});
  }
  dispose(){
   this.disposed=true;
   this.sourceFace?.release?.();this.targetFace?.release?.();
   this.stopPointerTracking();
  }
  place(rect){this.placed=true;const r=this.root;r.style.left=(rect.x*100)+'%';r.style.top=(rect.y*100)+'%';r.style.width=(rect.w*100)+'%';r.style.height=(rect.h*100)+'%';r.style.right='auto';r.style.bottom='auto';r.style.transform='none';this.pointerTracking?.refresh();}
  apply(raw={}){
   if(this.disposed)return;
   this.applied=true;
   if(this.key==='youtubeCaptionRect'&&!this.placed){
    const position=Number(raw?.position??6);
    const bottom=(Number.isFinite(position)?Math.max(0,Math.min(position,100)):6)+'%';
    if(this.adjusting)this.pendingBottom=bottom;
    else this.root.style.bottom=bottom;
   }
   const s={fontSize:22,captionOpacity:100,showOutline:true,outlineColor:'#000000',backgroundColor:'#000000',backgroundOpacity:60,japaneseColor:'#ffffff',chineseColor:'#ffffff',outlineWidth:1,...raw};const width=Math.max(0,Number(s.outlineWidth)||0),outline=s.showOutline===true&&width>0,color=/^#[0-9a-f]{6}$/i.test(s.outlineColor)?s.outlineColor:'#000000';this.root.classList?.toggle?.('jtl-has-outline',outline);this.root.style.setProperty('opacity',String(Math.max(0,Math.min(100,Number(s.captionOpacity)))/100));this.root.style.setProperty('--jtl-size',s.fontSize+'px');this.root.style.setProperty('--jtl-ja',s.japaneseColor);this.root.style.setProperty('--jtl-zh',s.chineseColor);this.root.style.setProperty('--jtl-outline',outline?width+'px':'0px');this.root.style.setProperty('--jtl-stroke',outline?'.4px':'0px');this.root.style.setProperty('--jtl-outline-color',outline?color:'transparent');const hex=/^#[0-9a-f]{6}$/i.test(s.backgroundColor)?s.backgroundColor:'#000000';const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));this.root.style.setProperty('--jtl-bg',`rgba(${rgb.join(',')},${Math.max(0,Math.min(100,Number(s.backgroundOpacity)))/100})`);
   this.setFonts(s.sourceFont,s.translatedFont);
   this.hideOnHover=raw?.hideOnHover===true;
   this.syncPointerTracking();
  }
  setFonts(source,target){
   if(!fonts||this.disposed)return;
   source=fonts.normalize(source);target=fonts.normalize(target);
   if(this.sourceChoice===source&&this.targetChoice===target)return;
   const lines=this.lines,follow=lines.scrollHeight-lines.scrollTop-lines.clientHeight<=BOTTOM_SLACK;
   if(this.sourceChoice!==source){
    this.sourceFace?.release?.();this.sourceChoice=source;this.sourceFace=pageFont(source);
   }
   if(this.targetChoice!==target){
    this.targetFace?.release?.();this.targetChoice=target;this.targetFace=pageFont(target);
   }
   for(const row of this.rows)this.styleRow(row);
   if(follow&&this.rows.length)lines.scrollTop=lines.scrollHeight;
  }
  styleRow(row){
   if(!fonts)return;
   for(const [line,face] of [[row.original,this.sourceFace],[row.translated,this.targetFace]]){
    const family=fonts.family(face?.value,line.lang);
    if(family)line.style.setProperty('font-family',family,'important');
    else line.style.removeProperty?.('font-family');
   }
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
    const message=row.failed?'翻譯未完成 · 可在「字幕記錄」重試':row.error?'翻譯未完成':!row.translated&&row.pending?'正在聆聽／翻譯…':'';
    const sourceLang=captionLang(row.sourceLanguage),targetLang=captionLang(row.targetLanguage);
    return {original,translated,message,sourceLang,targetLang};
   });
   if(desired.length===this.rows.length&&desired.every((row,i)=>sameCaption(this.rows[i],row)))return;
   // Follow new lines only while the reader is at the bottom; a scrolled-up view stays put.
   const lines=this.lines,follow=lines.scrollHeight-lines.scrollTop-lines.clientHeight<=BOTTOM_SLACK,keep=lines.scrollTop;
   // Reserve unchanged rows first. Prefer the same position, then
   // the earliest free match. Search the same slots on each edit.
   const unused=this.rows.slice(),next=new Array(desired.length);
   for(let i=0;i<desired.length;i++){
    let at=i;
    if(!unused[at]||!sameCaption(unused[at],desired[i])){
     at=0;
     while(at<unused.length&&(!unused[at]||!sameCaption(unused[at],desired[i])))at++;
     if(at===unused.length)continue;
    }
    next[i]=unused[at];unused[at]=undefined;
   }
   for(let i=0;i<desired.length;i++){
    if(next[i])continue;
    next[i]=unused[i]||this.createRow();
    if(unused[i])unused[i]=undefined;
    this.updateRow(next[i],desired[i]);
   }
   for(const row of unused)if(row)this.lines.removeChild(row.pair);
   for(let i=0;i<next.length;i++){
    const row=next[i],existing=this.lines.children[i];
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
   return {pair,original,translated,message:''};
  }
  updateRow(item,row){
   for(const [line,lang] of [[item.original,row.sourceLang],[item.translated,row.targetLang]]){
    if(lang){if(line.lang!==lang)line.lang=lang;}
    else if(line.lang)line.removeAttribute('lang');
   }
   this.styleRow(item);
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
   item.sourceLang=row.sourceLang;item.targetLang=row.targetLang;
  }
  begin(event){
   if(event.button!==0||this.adjusting)return;
   // Leave the scrollbar to scrolling instead of moving the box.
   const lines=this.lines;if(event.target===lines&&(event.offsetX>=lines.clientWidth||event.offsetY>=lines.clientHeight))return;
   const root=this.root,parent=root.parentElement;if(!parent)return;
   event.preventDefault();event.stopPropagation();
   const box=root.getBoundingClientRect(),host={left:0,top:0,width:window.innerWidth,height:window.innerHeight},side=event.target.dataset.side||'';
   const start={x:box.left-host.left,y:box.top-host.top,w:box.width,h:box.height,px:event.clientX,py:event.clientY};
   root.setPointerCapture(event.pointerId);
   this.adjusting=true;
   let moved=false;
   const move=e=>{
    if(this.disposed||(e.pointerId!=null&&e.pointerId!==event.pointerId))return;
    const dx=e.clientX-start.px,dy=e.clientY-start.py;let{x,y,w,h}=start;
    if(!moved&&!dx&&!dy)return;
    moved=true;
    if(!side){x+=dx;y+=dy;}else{if(side.includes('e'))w+=dx;if(side.includes('s'))h+=dy;if(side.includes('w')){x+=dx;w-=dx;}if(side.includes('n')){y+=dy;h-=dy;}}
    w=Math.min(host.width,Math.max(Math.min(180,host.width),w));h=Math.min(host.height,Math.max(Math.min(60,host.height),h));x=Math.max(0,Math.min(host.width-w,x));y=Math.max(0,Math.min(host.height-h,y));
    this.rect={x:x/host.width,y:y/host.height,w:w/host.width,h:h/host.height};this.place(this.rect);
   };
   const end=e=>{
    if(e?.pointerId!=null&&e.pointerId!==event.pointerId)return;
    this.adjusting=false;
    root.removeEventListener('pointermove',move);root.removeEventListener('pointerup',end);
    root.removeEventListener('pointercancel',end);root.removeEventListener('lostpointercapture',end);
    const rect=this.pendingRect,bottom=this.pendingBottom;
    this.pendingRect=this.pendingBottom=undefined;
    if(this.disposed)return;
    if(!this.placed){
     if(rect)this.place(rect);
     else if(bottom)root.style.bottom=bottom;
    }
    this.pointerTracking?.refresh();
    if(moved)chrome.storage.local.set({[this.key]:this.rect});
   };
   root.addEventListener('pointermove',move);root.addEventListener('pointerup',end);root.addEventListener('pointercancel',end);root.addEventListener('lostpointercapture',end);
  }
 };
})();
