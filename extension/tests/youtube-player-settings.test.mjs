import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

class El {
 constructor(tag){this.tagName=tag.toUpperCase();this.nodeType=1;this.attrs=new Map();this.children=[];this.parentElement=null;this.listeners={};this.dataset={};this.classes=new Set();this.text='';this.value='';this.checked=false;}
 get className(){return [...this.classes].join(' ');}
 set className(value){this.classes=new Set(String(value).split(/\s+/).filter(Boolean));}
 get classList(){const c=this.classes;return {add:n=>c.add(n),remove:n=>c.delete(n),toggle:(n,on=!c.has(n))=>{if(on)c.add(n);else c.delete(n);return on;},contains:n=>c.has(n)};}
 setAttribute(name,value){if(name==='class')this.className=value;else{this.attrs.set(name,String(value));if(name==='value')this.value=String(value);}}
 getAttribute(name){return this.attrs.has(name)?this.attrs.get(name):null;}
 get hidden(){return this.attrs.has('hidden');}
 set hidden(value){if(value)this.attrs.set('hidden','');else this.attrs.delete('hidden');}
 get firstChild(){return this.children[0];}
 get options(){return this.children.filter(child=>child.tagName==='OPTION');}
 append(...kids){for(const kid of kids){kid.remove?.();kid.parentElement=this;this.children.push(kid);}}
 prepend(kid){kid.remove?.();kid.parentElement=this;this.children.unshift(kid);}
 insertBefore(kid,ref){kid.remove?.();kid.parentElement=this;const i=ref?this.children.indexOf(ref):-1;if(i<0)this.children.push(kid);else this.children.splice(i,0,kid);}
 get nextElementSibling(){const list=this.parentElement?.children;return list?list[list.indexOf(this)+1]??null:null;}
 remove(){if(!this.parentElement)return;const list=this.parentElement.children;list.splice(list.indexOf(this),1);this.parentElement=null;}
 replaceChildren(...kids){for(const kid of this.children)kid.parentElement=null;this.children=[];this.append(...kids);}
 contains(node){for(;node;node=node.parentElement)if(node===this)return true;return false;}
 addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);}
 dispatch(type,event={}){event.target??=this;event.stopPropagation??=()=>{};for(const fn of this.listeners[type]||[])fn(event);}
 get textContent(){return this.text+this.children.map(child=>child.textContent).join('');}
 set textContent(value){this.text=String(value);this.children=[];}
 querySelector(selector){for(const child of this.children){if(child.matches?.(selector))return child;const found=child.querySelector?.(selector);if(found)return found;}return null;}
 matches(selector){return selector.startsWith('.')?this.classes.has(selector.slice(1)):selector.startsWith('#')?this.attrs.get('id')===selector.slice(1):false;}
 focus(){}
}
const find=(root,className)=>root.matches('.'+className)?root:root.querySelector('.'+className);
// Saves are chained (Start waits for them), so allow a few more ticks.
const settle=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};

function setup({health={running:false},pathname='/watch',shortcut='⌥⇧V',control=message=>({ok:true,text:{running:message.action==='start'}}),extra={}}={}){
 const player=new El('div');player.setAttribute('id','movie_player');
 const controls=new El('div');controls.className='ytp-right-controls';
 const youtubeSettings=new El('button');youtubeSettings.className='ytp-settings-button';controls.append(youtubeSettings);
 player.append(controls);
 const docListeners={},intervals=new Map(),requests=[],messageListeners=[];let changed,sequence=0;const state={running:false};
 const store={subtitleSettings:{fontSize:22,position:6,captionMode:'realtime',japaneseColor:'#ff0000'},languageSettings:{speechSource:'ja',speechTarget:'zh',readSource:'ja'}};
 const document={
  activeElement:null,
  createElement:tag=>new El(tag),
  createElementNS:(_,tag)=>new El(tag),
  createTextNode:text=>{const node=new El('#text');node.nodeType=3;node.text=text;return node;},
  querySelector:selector=>selector==='#movie_player'?player:null,
  querySelectorAll:()=>[],
  addEventListener:(type,fn)=>(docListeners[type]??=[]).push(fn)
 };
 const chrome={
  runtime:{id:'test',onMessage:{addListener:fn=>messageListeners.push(fn)},sendMessage:async message=>{
   requests.push(message);
   if(message.type==='subtitles')return {ok:true,text:{running:state.running,items:[]}};
   if(message.type==='caption-shortcut')return {ok:true,text:{shortcut}};
   if(message.type==='subtitle-control'){const reply=control(message);if(reply?.ok)state.running=message.action==='start';return reply;}
   return {ok:true,text:health};
  }},
  storage:{onChanged:{addListener:fn=>{changed=fn;}},local:{
   get:async keys=>Object.fromEntries([keys].flat().map(key=>[key,structuredClone(store[key])])),
   set:async values=>{const before=structuredClone(store);Object.assign(store,structuredClone(values));changed?.(Object.fromEntries(Object.keys(values).map(key=>[key,{oldValue:before[key],newValue:values[key]}])),'local');},
   remove:async keys=>{for(const key of [keys].flat())delete store[key];}
  }}
 };
 const window={addEventListener(){}};window.top=window;
 const location={pathname};
 const context={...extra,window,document,chrome,location,navigator:{languages:['en-US']},
  setInterval:(fn,delay)=>{intervals.set(++sequence,{fn,delay});return sequence;},clearInterval:id=>intervals.delete(id),setTimeout:()=>0,clearTimeout(){}};
 vm.createContext(context);
 for(const file of ['page-language.js','youtube-player-settings.js'])vm.runInContext(fs.readFileSync(new URL('../'+file,import.meta.url),'utf8'),context);
 const fireDocument=(type,event={})=>{for(const fn of docListeners[type]||[])fn({target:player,...event});};
 return {player,controls,store,requests,intervals,location,fireDocument,state,document,chromeRuntime:chrome.runtime,
  receive:message=>messageListeners.forEach(fn=>fn(message,{})),
  toggleButton:()=>find(player,'vocalume-yt-start'),
  toast:()=>player.children.find(child=>child.classes.has('vocalume-yt-toast')),
  gear:()=>controls.children.find(child=>child.classes.has('vocalume-yt-gear')),
  panel:()=>player.children.find(child=>child.classes.has('vocalume-yt-panel'))};
}

test('the gear sits in the player controls and opens a localized panel inside the player',async()=>{
 const t=setup();await settle();
 const gear=t.gear();
 assert.ok(gear,'gear is injected');
 // Exactly one VocaLume button in the control bar, just before YouTube's own settings gear.
 assert.equal(t.controls.children.filter(child=>[...child.classes].some(name=>name.startsWith('vocalume-yt-'))).length,1);
 assert.equal(t.controls.children[0],gear);
 assert.equal(t.controls.children[1].classes.has('ytp-settings-button'),true);
 assert.equal(gear.getAttribute('title'),null,'no browser tooltip over the progress bar');
 const icon=gear.children[0];
 assert.equal(icon.getAttribute('width'),'24');assert.equal(icon.getAttribute('height'),'24');
 assert.equal(icon.children.length,1,'a plain gear, no extra bar under it');
 assert.ok(t.panel().contains(t.toggleButton()),'Start/Stop lives in the panel');
 assert.equal(t.panel().children[1],t.toggleButton(),'at the top, under the title');
 assert.ok(gear.classes.has('ytp-button'));
 assert.equal(gear.getAttribute('aria-label'),'VocaLume caption settings');
 const panel=t.panel();
 assert.ok(panel.hidden,'panel starts closed');
 const health=()=>t.requests.filter(r=>r.type==='health');
 assert.equal(health().length,0,'no status polling while closed');
 gear.dispatch('click');await settle();
 assert.equal(panel.hidden,false);
 assert.equal(gear.getAttribute('aria-expanded'),'true');
 assert.equal(health().length,1);
 assert.equal([...t.intervals.values()].filter(i=>i.delay===1500).length,1);
 assert.equal(find(panel,'vocalume-yt-status-text').textContent,'Captions are off');
 assert.match(find(panel,'vocalume-yt-status-detail').textContent,/Start live translation.* above/);
 const notes=[];const walk=node=>{if(node.classes?.has('vocalume-yt-note'))notes.push(node.textContent);node.children.forEach(walk);};walk(panel);
 assert.equal(notes[0],"When on, the YouTube video or stream you are watching shows captions in the player; when off or away from YouTube, the desktop App's floating window shows them.",'the YouTube CC note, localized');
 assert.equal(notes[1],'When on, nothing is translated while YouTube is muted or at volume 0.','the mute option note, localized');
 assert.equal(JSON.stringify(notes.slice(3)),JSON.stringify([...Array(2).fill('Restart captions to apply'),'Enhanced: two rolling sentences, automatic stream names, live translations, continues on the next stream.']),'language, display mode and caption preset');
 assert.equal(notes[2],'Uses Chrome tab capture: the tab shows a capture icon and fullscreen stays inside the window. Restart captions to apply','the default source says it uses tab capture');
 // Escape closes the panel and stops polling.
 panel.dispatch('keydown',{key:'Escape'});
 assert.ok(panel.hidden);
 assert.equal([...t.intervals.values()].filter(i=>i.delay===1500).length,0);
});

test('panel controls write the existing storage keys without dropping other settings',async()=>{
 const t=setup({health:{running:true,modelStatus:'已辨識語音'}});await settle();
 t.gear().dispatch('click');await settle();
 const panel=t.panel();
 assert.equal(find(panel,'vocalume-yt-status-text').textContent,'Captions running');
 const [visible]=[find(panel,'vocalume-yt-check')];
 assert.equal(visible.checked,true);
 visible.checked=false;visible.dispatch('change');await settle();
 assert.equal(t.store.youtubeOverlayHidden,true);
 const all=className=>{const found=[];const walk=node=>{if(node.classes?.has(className))found.push(node);node.children.forEach(walk);};walk(panel);return found;};
 const selects=all('vocalume-yt-select');
 const [source,target,mode,preset,background,textDisplay]=selects;
 // Caption preset: Enhanced unless Original is saved; both write subtitleSettings.captionPreset.
 assert.deepEqual(preset.children.map(option=>option.value),['enhanced','original']);
 assert.equal(preset.value,'enhanced');
 preset.value='original';preset.dispatch('change');await settle();
 assert.equal(t.store.subtitleSettings.captionPreset,'original');
 assert.equal(t.store.subtitleSettings.japaneseColor,'#ff0000','switching keeps the caption style');
 preset.value='enhanced';preset.dispatch('change');await settle();
 assert.equal(t.store.subtitleSettings.captionPreset,'enhanced');
 assert.equal(source.value,'auto');
 source.value='system';source.dispatch('change');await settle();
 assert.equal(t.store.subtitleSettings.captionInput,'system','desktop system audio can be chosen in fullscreen');
 mode.value='record';mode.dispatch('change');await settle();
 assert.equal(t.store.subtitleSettings.captionMode,'record');
 target.value='ja';target.dispatch('change');await settle();
 assert.equal(t.store.languageSettings.speechTarget,'zh','the source language cannot become the target');
 assert.equal(target.value,'zh');
 target.value='en';target.dispatch('change');await settle();
 assert.equal(t.store.languageSettings.speechTarget,'en');
 assert.equal(t.store.languageSettings.readSource,'ja','other language settings are kept');
 // CC appearance: sliders save live while dragging and show their value.
 const [font,opacity,height]=all('vocalume-yt-range');
 assert.deepEqual([font,opacity,height].map(input=>[input.getAttribute('min'),input.getAttribute('max')]),[['14','48'],['0','100'],['4','40']]);
 assert.equal(opacity.value,'60','background opacity defaults like the popup');
 font.value='44';font.dispatch('input');await settle();
 assert.equal(t.store.subtitleSettings.fontSize,44);
 opacity.value='90';opacity.dispatch('input');await settle();
 assert.equal(t.store.subtitleSettings.backgroundOpacity,90);
 height.value='15';height.dispatch('input');await settle();
 assert.equal(t.store.subtitleSettings.position,15);
 const values=all('vocalume-yt-value').map(output=>output.textContent);
 assert.deepEqual(values,['44 px','90%','15%']);
 assert.equal(textDisplay.value,'bilingual');
 textDisplay.value='translation';textDisplay.dispatch('change');await settle();
 assert.equal(t.store.subtitleSettings.textDisplay,'translation');
 // Background colour presets share the popup's backgroundColor.
 assert.equal(background.value,'#000000');
 assert.deepEqual(background.children.map(option=>option.value),['#000000','#333333','#0b1f4d','transparent','custom']);
 background.value='#0b1f4d';background.dispatch('change');await settle();
 assert.equal(t.store.subtitleSettings.backgroundColor,'#0b1f4d');
 assert.equal(t.store.subtitleSettings.backgroundOpacity,90,'the chosen opacity is kept');
 background.value='transparent';background.dispatch('change');await settle();
 assert.equal(t.store.subtitleSettings.backgroundOpacity,0,'Transparent means 0% opacity');
 assert.equal(t.store.subtitleSettings.backgroundColor,'#0b1f4d');
 assert.equal(opacity.value,'0');
 background.value='#333333';background.dispatch('change');await settle();
 assert.equal(t.store.subtitleSettings.backgroundOpacity,60,'a colour after Transparent becomes visible again');
 opacity.value='90';opacity.dispatch('input');await settle();
 assert.equal(t.store.subtitleSettings.japaneseColor,'#ff0000','other caption style is kept');
 assert.equal(t.store.subtitleSettings.captionInput,'system');
 // Reopening reads the saved values back.
 t.gear().dispatch('click');t.gear().dispatch('click');await settle();
 assert.deepEqual([font.value,opacity.value,height.value,textDisplay.value,background.value],['44','90','15','translation','#333333']);
 assert.equal(preset.value,'enhanced');
 t.store.subtitleSettings={...t.store.subtitleSettings,captionPreset:'original'};
 t.gear().dispatch('click');t.gear().dispatch('click');await settle();
 assert.equal(preset.value,'original','a preset chosen in the popup shows here');
 t.store.subtitleSettings={...t.store.subtitleSettings,backgroundColor:'#123456'};
 t.gear().dispatch('click');t.gear().dispatch('click');await settle();
 assert.equal(background.value,'custom','a colour picked in the popup shows as Custom');
});

test('the panel lets YouTube shortcuts such as F through, except keys a focused control needs',async()=>{
 const t=setup();await settle();
 t.gear().dispatch('click');await settle();
 const panel=t.panel();
 const press=(target,key)=>{let stopped=false;panel.dispatch('keydown',{target,key,stopPropagation:()=>{stopped=true;}});return stopped;};
 assert.equal(press(t.toggleButton(),'f'),false,'F on the Start button reaches YouTube');
 assert.equal(press(panel,'f'),false);
 assert.equal(press(t.toggleButton(),' '),true,'Space activates the focused button');
 assert.equal(press(find(panel,'vocalume-yt-range'),'ArrowLeft'),true,'arrows move a focused slider');
 assert.equal(press(find(panel,'vocalume-yt-select'),'f'),true,'letters pick options in a focused select');
 press(panel,'Escape');
 assert.ok(panel.hidden);
});

test('Start closes the panel and returns focus to the player so F enters fullscreen at once',async()=>{
 const t=setup();await settle();
 let focused=0;t.player.focus=()=>{focused++;};
 t.gear().dispatch('click');await settle();
 t.toggleButton().dispatch('click');await settle();
 assert.ok(t.panel().hidden);
 assert.equal(t.gear().getAttribute('aria-expanded'),'false');
 assert.equal(focused,1);
 assert.equal(t.requests.filter(r=>r.type==='subtitle-control').at(-1).action,'start');
});

test('the gear is only added on watch and live pages and the panel closes on navigation',async()=>{
 const t=setup({pathname:'/feed/subscriptions'});await settle();
 assert.equal(t.gear(),undefined);
 t.location.pathname='/live/abc';t.fireDocument('yt-navigate-finish');
 assert.ok(t.gear());
 t.gear().dispatch('click');await settle();
 assert.equal(t.panel().hidden,false);
 t.fireDocument('yt-navigate-start');
 assert.ok(t.panel().hidden);
 // An outside click closes it too.
 t.gear().dispatch('click');await settle();
 t.fireDocument('click',{target:new El('div')});
 assert.ok(t.panel().hidden);
});

test('the panel button starts and stops live translation for this tab without the toolbar',async()=>{
 const t=setup();await settle();
 const toggle=t.toggleButton();
 assert.equal(toggle.textContent,'Start live translation');
 assert.equal(toggle.getAttribute('aria-pressed'),'false');
 toggle.dispatch('click');await settle();
 const control=t.requests.filter(r=>r.type==='subtitle-control');
 assert.equal(JSON.stringify(control),JSON.stringify([{type:'subtitle-control',action:'start'}]),'no tabId: the background uses the sending tab');
 assert.equal(toggle.textContent,'Stop live translation');
 assert.equal(toggle.getAttribute('aria-pressed'),'true');
 assert.ok(toggle.classes.has('vocalume-yt-start-on'));
 assert.ok(t.gear().classes.has('vocalume-yt-gear-active'),'green dot on the gear while running');
 toggle.dispatch('click');await settle();
 assert.equal(t.requests.filter(r=>r.type==='subtitle-control').at(-1).action,'stop');
 assert.equal(toggle.textContent,'Start live translation');
 // Capture stopped elsewhere (popup, error) is reflected from the background push.
 t.receive({type:'subtitle-update',running:true,item:null});
 assert.equal(toggle.getAttribute('aria-pressed'),'true');
});

test('a refused start shows a localized message inside the player, where fullscreen can see it',async()=>{
 const t=setup({shortcut:'',control:()=>({ok:false,error:'請先在影片分頁點一下翻譯助手圖示，再按開始語音。'})});await settle();
 t.toggleButton().dispatch('click');await settle();
 const toast=t.toast();
 assert.ok(toast,'message is mounted in #movie_player');
 assert.equal(toast.hidden,false);
 assert.match(toast.textContent,/toolbar icon once, or switch the caption source to YouTube CC/);
 assert.equal(t.toggleButton().getAttribute('aria-pressed'),'false');
});

test('the active shortcut is shown in the panel and in the missing-access message',async()=>{
 const t=setup({control:()=>({ok:false,error:'請先在影片分頁點一下翻譯助手圖示，再按開始語音。'})});await settle();
 t.gear().dispatch('click');await settle();
 assert.equal(find(t.panel(),'vocalume-yt-shortcut').textContent,'Start/stop shortcut: ⌥⇧V (works in fullscreen)');
 t.toggleButton().dispatch('click');await settle();
 assert.equal(t.toast().textContent,'Press ⌥⇧V to start tab-audio captions. After that, this button also works on this page.');
});

test('without a shortcut the panel says where to set one and errors fall back to the background text',async()=>{
 const t=setup({shortcut:'',control:()=>({ok:false,error:'請先在影片分頁點一下翻譯助手圖示，再按開始語音。'})});await settle();
 t.gear().dispatch('click');await settle();
 assert.match(find(t.panel(),'vocalume-yt-shortcut').textContent,/chrome:\/\/extensions\/shortcuts/);
 t.toggleButton().dispatch('click');await settle();
 assert.match(t.toast().textContent,/toolbar icon once/);
});

test('keyboard command results update the button and show a message inside the player',async()=>{
 const t=setup();await settle();
 t.receive({type:'caption-command-result',action:'start',ok:true,running:true});
 assert.equal(t.toggleButton().getAttribute('aria-pressed'),'true');
 assert.equal(t.toast().textContent,'Live translation started');
 t.receive({type:'caption-command-result',action:'start',ok:false,running:false,error:'請在 YouTube 影片分頁使用 YouTube CC'});
 assert.equal(t.toggleButton().getAttribute('aria-pressed'),'false');
 assert.equal(t.toast().textContent,'請在 YouTube 影片分頁使用 YouTube CC');
});

test('the gear shows its own tooltip above the bar and is never injected twice',async()=>{
 const t=setup();await settle();
 const gear=t.gear();
 gear.dispatch('mouseenter');
 const tooltip=find(t.player,'vocalume-yt-tooltip');
 assert.ok(tooltip&&!tooltip.hidden,'tooltip is mounted in the player');
 assert.equal(tooltip.textContent,'VocaLume caption settings');
 gear.dispatch('mouseleave');
 assert.ok(tooltip.hidden);
 // YouTube rebuilding the bar, navigation and fullscreen keep exactly one VocaLume button.
 t.fireDocument('yt-player-updated');t.fireDocument('fullscreenchange');t.fireDocument('yt-navigate-finish');
 for(const {fn} of t.intervals.values())fn();
 const ours=t.controls.children.filter(child=>[...child.classes].some(name=>name.startsWith('vocalume-yt-')));
 assert.deepEqual(ours,[gear]);
});

test('Start behaves the same in normal, theater and fullscreen players',async()=>{
 const results=[];
 for(const mode of ['normal','theater','fullscreen']){
  const t=setup();await settle();
  let focused=0;t.player.focus=()=>{focused++;};
  t.document.fullscreenElement=mode==='fullscreen'?t.player:null;
  if(mode==='theater')t.player.classList.add('ytp-big-mode');
  t.fireDocument('fullscreenchange');await settle();
  t.gear().dispatch('click');await settle();
  t.toggleButton().dispatch('click');await settle();
  results.push({mode,requests:t.requests.filter(r=>r.type==='subtitle-control'),hidden:t.panel().hidden,focused,
   running:t.toggleButton().getAttribute('aria-pressed'),gears:t.controls.children.filter(child=>child.classes.has('vocalume-yt-gear')).length});
 }
 for(const result of results){
  assert.equal(JSON.stringify(result.requests),JSON.stringify([{type:'subtitle-control',action:'start'}]),result.mode);
  assert.equal(result.hidden,true,result.mode+': the panel closes');
  assert.equal(result.focused,1,result.mode+': focus returns to the player');
  assert.equal(result.running,'true',result.mode);
  assert.equal(result.gears,1,result.mode+': one gear');
 }
});

test('the panel waits for a source picked just before Start, so Start uses that source',async()=>{
 const t=setup();await settle();
 let sourceAtStart;
 const send=t.chromeRuntime.sendMessage;
 t.chromeRuntime.sendMessage=async message=>{if(message.type==='subtitle-control')sourceAtStart=t.store.subtitleSettings.captionInput;return send(message);};
 t.gear().dispatch('click');await settle();
 const all=[];const walk=node=>{if(node.classes?.has('vocalume-yt-select'))all.push(node);node.children.forEach(walk);};walk(t.panel());
 const source=all[0];
 source.value='system';source.dispatch('change');
 t.toggleButton().dispatch('click');
 await settle();
 assert.equal(sourceAtStart,'system');
});

test('the YouTube CC switch is remembered, shows its state, and turns captions on and off',async()=>{
 const t=setup({health:{running:false,ytCcEnabled:true}});await settle();
 t.gear().dispatch('click');await settle();
 const cc=find(t.panel(),'vocalume-yt-cc');
 assert.equal(cc.checked,true,'reflects the remembered setting');
 cc.checked=false;cc.dispatch('change');await settle();
 assert.deepEqual(JSON.parse(JSON.stringify(t.requests.filter(m=>m.type==="youtube-cc"))),[{type:'youtube-cc',enabled:false}]);
});

test('the mute option is saved for the player and shown in the panel',async()=>{
 const off=setup();await settle();
 off.gear().dispatch('click');await settle();
 assert.equal(find(off.panel(),'vocalume-yt-mute').checked,false,'off unless chosen');
 const t=setup();t.store.pauseWhenMuted=true;await settle();
 t.gear().dispatch('click');await settle();
 const muted=find(t.panel(),'vocalume-yt-mute');
 assert.equal(muted.checked,true,'shows the saved choice');
 muted.checked=false;muted.dispatch('change');await settle();
 assert.equal(t.store.pauseWhenMuted,false);
 assert.equal(t.store.subtitleSettings.fontSize,22,'other settings are kept');
});

test('why the App is not hearing only this video is shown inside the player, localized',async()=>{
 let notice;
 const t=setup({extra:{VocaLumePlayerAudio:{onNotice:handler=>{notice=handler;}}}});await settle();
 notice('protected');
 assert.equal(t.toast().textContent,'This video is copy-protected, so VocaLume does not translate its sound.');
 notice('fallback');
 assert.equal(t.toast().textContent,'Cannot listen to this video alone; listening to the whole computer for now.');
});
