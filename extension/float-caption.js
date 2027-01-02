// Floating captions on a page without its own VocaLume player captions.
// Injected only into the tab whose sound the user started translating.
(() => {
 // social-content.js already shows, and after a reload restores, its own window.
 if(window.top!==window||window.__jtlSocial||document.querySelector('#jtl-subtitles'))return;
 // A page redraw can detach the root while its document listeners are still live.
 window.__jtlCloseFloatingCaption?.();
 const root=document.createElement('div');root.id='jtl-subtitles';
 const view=root.captionWindow=new window.JtlCaptionWindow(root,'floatingCaptionRect');
 const lease=globalThis.VocaLumeDomChanges.captionLease();
 let generation=0,closed=false;
 const mount=()=>{
  if(!valid())return;
  const host=document.fullscreenElement||document.body;
  if(host&&root.parentElement!==host){
   const detached=!root.isConnected;
   host.append(root);
   if(detached&&view.visible)view.syncPointerTracking?.();
  }
 };
 function valid(){
  if(closed)return false;
  if(chrome.runtime?.id)return true;
  close();return false;
 }
 function render(item){
  if(!valid()||(document.hidden&&view.visible===false))return;
  // X Spaces manages its own captions. Hiding a tab never stops capture.
  const allowed=!document.hidden&&!document.querySelector('.jtl-x-live');
  const {rows}=lease.read(allowed?item:null,()=>render(null));
  if(rows.length&&!root.isConnected)mount();
  view.render(rows);root.classList.toggle('jtl-visible',rows.length>0);
 }
 function close(){
  if(closed)return;
  closed=true;generation++;lease.cancel();
  if(window.__jtlCloseFloatingCaption===close)delete window.__jtlCloseFloatingCaption;
  // On extension reload the event objects may already have been invalidated.
  try{chrome.runtime.onMessage.removeListener(update);}catch{}
  try{chrome.storage.onChanged.removeListener(restyle);}catch{}
  document.removeEventListener('fullscreenchange',mount);
  document.removeEventListener('visibilitychange',refresh);
  view.dispose();root.remove();
 }
 function update(m,sender){
  if(closed||!sender||sender.id!==chrome.runtime.id||sender.tab||m?.type!=='subtitle-update'||!lease.acceptView(m))return;
  generation++;
  if(m.running===false)close();else render(m.item);
 }
 function refresh(){
  if(!valid())return;
  const requested=++generation;
  render(null);
  if(document.hidden)return;
  chrome.runtime.sendMessage({type:'subtitles'}).then(reply=>{
   if(closed||requested!==generation||!reply?.ok||!lease.acceptView(reply.text))return;
   if(reply.text?.running)render(reply.text.items?.at(-1));else close();
  },()=>{valid();});
 }
 function restyle(changes,area){if(!closed&&area==='local'&&changes.subtitleSettings)view.apply(changes.subtitleSettings.newValue||{});}
 window.__jtlCloseFloatingCaption=close;
 chrome.runtime.onMessage.addListener(update);
 chrome.storage.onChanged.addListener(restyle);
 document.addEventListener('fullscreenchange',mount);
 document.addEventListener('visibilitychange',refresh);
 refresh();
 mount();
})();
