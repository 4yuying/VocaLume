// Floating captions on a page without its own VocaLume player captions.
// Injected only into the tab whose sound the user started translating.
(() => {
 // social-content.js already shows, and after a reload restores, its own window.
 if(window.top!==window||window.__jtlSocial||document.querySelector('#jtl-subtitles'))return;
 const root=document.createElement('div');root.id='jtl-subtitles';
 const view=root.captionWindow=new window.JtlCaptionWindow(root,'floatingCaptionRect');
 let timer;
 const mount=()=>{const host=document.fullscreenElement||document.body;if(root.parentElement!==host)host.append(root);};
 function render(item){
  clearTimeout(timer);
  const live=item&&!item.recordingRows,expires=item?.expiresAt??(item?.updatedAt+3);
  const rows=item?.recordingRows?.slice()??(live&&!item.expired&&item.original&&Date.now()/1000<expires?[item]:[]);
  // An X Space panel brings its own caption window.
  if(document.querySelector('.jtl-x-live'))rows.length=0;
  view.render(rows);root.classList.toggle('jtl-visible',rows.length>0);
  if(live&&rows.length)timer=setTimeout(()=>render(null),Math.max(0,expires*1000-Date.now()));
 }
 function close(){clearTimeout(timer);chrome.runtime.onMessage.removeListener(update);chrome.storage.onChanged.removeListener(restyle);document.removeEventListener('fullscreenchange',mount);view.dispose();root.remove();}
 function update(m,sender){
  if(sender.id!==chrome.runtime.id||sender.tab||m?.type!=='subtitle-update')return;
  if(m.running===false)close();else render(m.item);
 }
 function restyle(changes,area){if(area==='local'&&changes.subtitleSettings)view.apply(changes.subtitleSettings.newValue||{});}
 chrome.runtime.onMessage.addListener(update);chrome.storage.onChanged.addListener(restyle);
 document.addEventListener('fullscreenchange',mount);
 mount();
 chrome.runtime.sendMessage({type:'subtitles'}).then(r=>{if(r?.ok&&r.text.running)render(r.text.items?.at(-1));else if(r?.ok)close();},()=>{});
})();
