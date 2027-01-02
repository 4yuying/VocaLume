import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import * as cloud from '../cloud-api.mjs';
import * as policy from '../translation-policy.mjs';
import * as taiwan from '../taiwan-chinese.mjs';
import * as youtubeGlossary from '../youtube-glossary.mjs';
import {RecordingQueue} from '../recording-queue.mjs';
import {SpeechResultFilter,cleanText,ResultGate} from '../stream-core.mjs';
import {Agreement,DecodeQueue,Measurements} from '../streaming.mjs';
import {PreviewBudget} from '../preview-budget.mjs';
import {CueCursor} from '../cue-cursor.mjs';
const read=f=>fs.readFileSync(new URL('../'+f,import.meta.url),'utf8');
const source=f=>read(f).replace(/^import .*;\n/gm,'');
const flush=()=>new Promise(r=>setImmediate(r));

function player(){
 const element=(volume=1)=>({writes:0,v:volume,listeners:new Set(),get volume(){return this.v;},set volume(x){this.writes++;this.v=x;},
  addEventListener(_n,f){this.listeners.add(f);},removeEventListener(_n,f){this.listeners.delete(f);},captureStream:()=>({getAudioTracks:()=>[],getTracks:()=>[]})});
 const h={video:element(),element};let timers=[];
 const port={onDisconnect:{addListener:f=>h.gone=f},onMessage:{addListener:f=>h.level=level=>f({level})},postMessage(){},disconnect(){}};
 const ctx={document:{querySelector:()=>h.video},addEventListener:(n,f)=>{if(n==='pagehide')h.hide=f;},MediaStreamTrackProcessor:class{},
  setTimeout:(f,ms)=>{const t={f,ms};timers.push(t);return t;},clearTimeout:t=>{timers=timers.filter(x=>x!==t);},
  chrome:{runtime:{id:'vl',connect:()=>port,onMessage:{addListener(){}}}}};
 ctx.window=ctx;ctx.top=ctx;vm.runInNewContext(read('player-audio.js'),ctx);
 h.run=async ms=>{const due=timers.filter(t=>t.ms===ms);timers=timers.filter(t=>t.ms!==ms);due.forEach(t=>t.f());await flush();};
 h.outside=async v=>{h.video.v=v;h.video.listeners.forEach(f=>f());await h.run(50);};
 h.api=ctx.VocaLumePlayerAudio;h.api.start('A');return h;
}
test('video-only volume scales the player, never writes zero and restores it',async()=>{
 const h=player();h.level(100);assert.equal(h.video.writes,0,'default playback is untouched');
 h.video.v=.8;h.level(50);assert.equal(h.video.volume,.4);
 for(const bad of [-1,101,1.5,'9',null])h.level(bad);
 assert.equal(h.video.volume,.4);
 h.level(0);assert.ok(h.video.volume>0&&h.video.volume<=.0001);
 h.level(50);await h.outside(.6);assert.equal(h.video.volume,.3,'scales a level chosen in YouTube');
 await h.outside(0);assert.equal(h.video.volume,0,'a silent player is not turned up');
 await h.outside(.6);
 const old=h.video;h.video=h.element(1);await h.run(700);
 assert.equal(old.volume,.6);assert.equal(h.video.volume,.5);
 h.hide();assert.equal(h.video.volume,1);assert.equal(h.video.listeners.size,0);
});
function dragBackToScaledVolume(){
 const h=player();h.video.v=.8;h.level(50);
 assert.equal(h.video.volume,.4);
 for(const volume of [.7,.6,.5,.4]){
  h.video.v=volume;h.video.listeners.forEach(f=>f());
 }
 assert.equal(h.video.writes,1,'wait for the original debounce');
 return h;
}
for(const action of ['settle','stop','disconnect','return to 100%'])test('a player drag back to the scaled value keeps its new base on '+action,async()=>{
 const h=dragBackToScaledVolume();
 if(action==='settle'){
  await h.run(50);
  assert.equal(h.video.volume,.2);
 }
 if(action==='disconnect')h.gone();
 else if(action==='return to 100%')h.level(100);
 else h.api.stop();
 await h.run(50);
 assert.equal(h.video.volume,.4);
 assert.equal(h.video.listeners.size,0);
 if(action!=='settle')assert.equal(h.video.writes,1,'leave the manual level untouched');
});

test('replacing a player during a drag keeps the two volume settings separate',async()=>{
 const h=dragBackToScaledVolume(),old=h.video;
 h.video=h.element(.6);await h.run(50);
 assert.equal(old.volume,.4);assert.equal(old.writes,1);assert.equal(old.listeners.size,0);
 assert.equal(h.video.volume,.3);
 h.api.stop();assert.equal(h.video.volume,.6);assert.equal(h.video.listeners.size,0);
});

test('unchanged volume events preserve the quiet level and its original base',async()=>{
 const h=player();h.video.v=.8;h.level(0);
 for(const muted of [true,false]){
  h.video.muted=muted;h.video.listeners.forEach(f=>f());await h.run(50);
  assert.equal(h.video.volume,.0001);assert.equal(h.video.muted,muted);
 }
 assert.equal(h.video.writes,1);
 h.api.stop();assert.equal(h.video.volume,.8);
});

test('a finished video is attached only once it plays again',async()=>{
 let taken=0;const h=player();h.api.stop();
 h.video={...h.element(1),ended:true,captureStream:()=>{taken++;return {getAudioTracks:()=>[],getTracks:()=>[]};}};
 h.api.start('B');await flush();await h.run(700);assert.equal(taken,0);
 h.video.ended=false;await h.run(700);assert.equal(taken,1);
});
test('losing the capture document restores the player',()=>{
 const h=player();h.level(20);assert.equal(h.video.volume,.2);h.gone();assert.equal(h.video.volume,1);
});
test('popup volume reaches the connected player with the same access checks',async()=>{
 let listen,connect;const got=[],popup={id:'vl',url:'popup.html'};
 class Worker{postMessage(){} terminate(){}}
 vm.runInNewContext(source('offscreen.js'),{Worker,DesktopWorker:Worker,SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,
  performance:{now:()=>0},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},
  chrome:{runtime:{id:'vl',getURL:p=>p,sendMessage:async()=>({ok:true}),onMessage:{addListener:f=>listen=f},onConnect:{addListener:f=>connect=f}}}});
 const call=(m,s={})=>new Promise(r=>listen(m,s,r)),adjust=(action,o={})=>call({type:'tab-playback',action,tabId:9,session:'A',...o},popup);
 await call({type:'offscreen-start',playerAudio:true,mode:'browser',session:'A',tabId:9});
 assert.equal((await adjust('read')).ok,false,'hidden until the player connects');
 connect({name:'player-audio:A',sender:{id:'vl',tab:{id:9},frameId:0},postMessage:m=>got.push(m.level),onMessage:{addListener(){}},onDisconnect:{addListener(){}},disconnect(){}});
 assert.equal((await adjust('read')).text.level,100);assert.deepEqual(got,[]);
 await adjust('set',{level:35});await adjust('toggle');assert.equal((await adjust('toggle')).text.level,35);
 for(const o of [{tabId:8},{session:'B'},{level:101}])assert.equal((await adjust('set',{level:5,...o})).ok,false);
 assert.deepEqual(got,[35,0,35]);
 await call({type:'offscreen-stop'});assert.equal((await adjust('read')).ok,false);
});
async function capture(url,captionInput='auto',selected){
 let listener,updated,scripts;const injected=[];
 class NativeClient{async request(op,f){if(op==='browser-claim'&&selected)return {role:selected,subscription:f.subscription};return {role:'browser'};}close(){}}
 const chrome={storage:{local:{get:async()=>({subtitleSettings:{captionMode:'realtime',captionInput}}),set:async()=>{}}},
  scripting:{insertCSS:async()=>{},executeScript:async o=>{injected.push(o.target.tabId);scripts=o.files;}},
  tabs:{get:async()=>({url}),sendMessage:async()=>{},onRemoved:{addListener(){}},onUpdated:{addListener:f=>updated=f}},
  offscreen:{hasDocument:async()=>true},tabCapture:{getMediaStreamId:async()=>'s'},
  runtime:{getURL:p=>'x/'+p,onMessage:{addListener:f=>listener=f},sendMessage:async()=>({ok:true})}};
 vm.runInNewContext(source('background.js'),{...cloud,...policy,...taiwan,...youtubeGlossary,NativeClient,RecordingQueue,ResultGate,CueCursor,chrome,URLSearchParams,AbortSignal,AbortController,Date,console,setTimeout:()=>1,clearTimeout(){}});
 const control=action=>new Promise(r=>listener({type:'subtitle-control',action,tabId:7},{},r));
 const started=await control('start');assert.equal(started.ok,true,started.error);
 return {injected,scripts,control,update:async(id,status)=>{updated(id,{status});await flush();}};
}
test('floating caption status follows the interface language without duplicate listeners on restart',async()=>{
 const {scripts}=await capture('https://example.test/');
 const listeners=[],line={setAttribute(){},textContent:''};
 const ctx={document:{querySelector:()=>line,querySelectorAll:()=>[line]},navigator:{languages:['en']},addEventListener(){},
  chrome:{storage:{local:{get:async()=>({'vocalume.uiLanguage':'ja'})},onChanged:{addListener:f=>listeners.push(f)}}}};
 ctx.window=ctx;ctx.top=ctx;
 const inject=()=>vm.runInNewContext(scripts.map(read).join('\n'),ctx);
 inject();await flush();
 ctx.VocaLumePageLanguage.bind(line,'翻譯未完成');
 assert.equal(line.textContent,'翻訳未完了');
 inject();await flush();
 assert.equal(listeners.length,1);
 for(const [locale,expected] of [['ko','번역 미완료'],['zh-CN','翻译未完成'],['en','Translation incomplete'],['zh-TW','翻譯未完成']]){
  listeners[0]({'vocalume.uiLanguage':{newValue:locale}},'local');
  assert.equal(line.textContent,expected);
 }
});
test('reloading the captured tab injects the window again, and nothing else does',async()=>{
 const h=await capture('https://x.com/home');assert.equal(h.injected.length,1);
 await h.update(7,'loading');await h.update(8,'complete');assert.equal(h.injected.length,1);
 await h.update(7,'complete');assert.deepEqual(h.injected,[7,7]);
 await h.control('stop');await h.update(7,'complete');assert.equal(h.injected.length,2);
 for(const args of [['https://www.youtube.com/watch?v=a'],['https://www.youtube.com/watch?v=a','player'],['https://x.com/home','auto','shared']]){
  const other=await capture(...args);await other.update(7,'complete');assert.equal(other.injected.length,0,args.join());
 }
});
test('no second window where the site script already owns one',()=>{
 let made=0;
 const run=social=>{
  const root={classList:{toggle(){}},remove(){}},event={addListener(){},removeListener(){}};
  const ctx={__jtlSocial:social,document:{querySelector:()=>null,createElement:()=>{made++;return root;},body:{append(){}},addEventListener(){}},
   JtlCaptionWindow:class{render(){}},clearTimeout(){},chrome:{runtime:{id:'own',onMessage:event,sendMessage:async()=>({ok:false})},storage:{onChanged:event}}};
  ctx.window=ctx;ctx.top=ctx;vm.runInNewContext(read('dom-changes.js')+'\n'+read('float-caption.js'),ctx);
 };
 run(true);assert.equal(made,0);run(undefined);assert.equal(made,1);
});

test('reinjection retires a detached floating window before fullscreen can remount it',()=>{
 const roots=[],timers=[],listeners={fullscreenchange:new Set(),visibilitychange:new Set()};
 const event=()=>({all:new Set(),addListener(f){this.all.add(f);},removeListener(f){this.all.delete(f);}});
 const onMessage=event(),onChanged=event();
 const host={append(el){el.parentElement=this;}};
 const document={body:host,querySelector:s=>s==='#jtl-subtitles'&&roots.find(r=>r.parentElement),
  createElement(){const root={classList:{toggle(){}},remove(){this.parentElement=null;}};roots.push(root);return root;},
  addEventListener:(k,f)=>listeners[k].add(f),removeEventListener:(k,f)=>listeners[k].delete(f)};
 const ctx={document,Date:{now:()=>10000},setTimeout:f=>timers.push(f),clearTimeout(){},
  JtlCaptionWindow:class{constructor(root){this.root=root;}render(rows){this.root.rows=rows;}dispose(){this.root.disposed=true;}},
  chrome:{runtime:{id:'own',onMessage,sendMessage:async()=>({ok:false})},storage:{onChanged}}};
 ctx.window=ctx;ctx.top=ctx;
 const inject=()=>vm.runInNewContext(read('dom-changes.js')+'\n'+read('float-caption.js'),ctx);
 const push=running=>{for(const f of onMessage.all)f({type:'subtitle-update',running,item:{original:'今',expiresAt:15}},{id:'own'});};
 inject();push(true);roots[0].remove();
 inject();inject();push(true);
 document.fullscreenElement={...host};
 for(const f of listeners.fullscreenchange)f();
 timers[0]();
 assert.equal(roots[0].disposed,true);
 assert.equal(roots.filter(root=>root.parentElement).length,1);
 assert.equal(roots[1].rows[0].original,'今');
 const hooks=[onMessage.all,onChanged.all,...Object.values(listeners)];
 assert.ok(hooks.every(set=>set.size===1));
 push(false);
 assert.ok(hooks.every(set=>set.size===0));
});

function floating() {
 const rows=[],timers=[],reads=[],events={};
 const event=()=>({addListener(f){this.fn=f;},removeListener(f){if(this.fn===f)delete this.fn;}});
 const onMessage=event(),onChanged=event();
 const root={classList:{toggle(_name,visible){root.visible=visible;}},remove(){root.connected=false;}};
 const document={hidden:false,createElement:()=>root,querySelector:()=>null,body:{append(el){el.connected=true;el.parentElement=this;}},
  addEventListener:(name,f)=>{events[name]=f;},removeEventListener:(name,f)=>{if(events[name]===f)delete events[name];}};
 const ctx={Date:{now:()=>10000},document,
  JtlCaptionWindow:class{render(items){this.visible=items.length>0;rows.push(items);}apply(){}dispose(){root.disposed=true;}},
  setTimeout(fn){timers.push(fn);return timers.length;},clearTimeout(){},
  chrome:{runtime:{id:'own',onMessage,sendMessage:()=>new Promise(resolve=>reads.push(resolve))},storage:{onChanged}}};
 ctx.window=ctx;ctx.top=ctx;
 vm.runInNewContext(read('dom-changes.js')+'\n'+read('float-caption.js'),ctx);
 return {root,rows,timers,reads,events,push:(item,running=true,sender={id:'own'})=>onMessage.fn?.({type:'subtitle-update',item,running},sender),
  invalidate(){ctx.chrome.runtime=undefined;ctx.chrome.storage=undefined;},
  visibility:hidden=>{document.hidden=hidden;events.visibilitychange?.();}};
}
test('a floating window survives invalid extension APIs only long enough to dispose itself',async()=>{
 const t=floating();
 t.push({original:'最初の字幕',expiresAt:15});
 const count=t.rows.length;
 t.invalidate();t.visibility(true);
 assert.equal(t.root.disposed,true);assert.equal(t.root.connected,false);
 assert.equal(Object.keys(t.events).length,0);
 t.timers.at(-1)();
 t.reads[0]({ok:true,text:{running:true,items:[{original:'遅い字幕',expiresAt:18}]}});
 await flush();
 assert.equal(t.rows.length,count);
});
test('the floating window starts empty and ignores a late stopped snapshot after newer speech',async()=>{
 const t=floating();
 assert.equal(t.root.visible,false);
 t.push({original:'今は大丈夫。',expiresAt:14});
 t.reads[0]({ok:true,text:{running:false,items:[]}});
 await flush();
 assert.equal(t.root.connected,true);
 assert.equal(t.rows.at(-1)[0].original,'今は大丈夫。');
});
test('a source preview cannot evict a translation before its own group is committed',()=>{
 const t=floating();
 const done=Array.from({length:4},(_,i)=>({id:i+1,original:'同じ',translated:'譯'+(i+1)}));
 const preview={id:5,original:'続き',pending:1};
 const ids=()=>Array.from(t.rows.at(-1),row=>row.id);
 const rows=[...done,preview];
 t.push({recordingRows:rows,expiresAt:13});
 assert.deepEqual(ids(),[1,2,3,4]);
 assert.equal(rows.length,5);
 t.push({recordingRows:[done[0],{...done[1],translated:''},...done.slice(2),preview],expiresAt:13});
 assert.deepEqual(ids(),[1,3,4,5]);
 t.push({recordingRows:[...done.slice(1),{...preview,translated:'第五組',pending:0}],expiresAt:14});
 assert.deepEqual(ids(),[2,3,4,5]);
 t.push({id:6,original:'次',translated:'單組',expiresAt:15});
 t.timers[0]();
 assert.deepEqual(ids(),[6]);
 t.timers.at(-1)();
 assert.equal(t.root.visible,false);
});
test('a new floating cue reattaches a removed root without a second injection',()=>{
 const t=floating();
 t.push({original:'前',translated:'前句',expiresAt:13});
 let restored=0;
 t.root.captionWindow.syncPointerTracking=()=>restored++;
 t.root.remove();t.root.parentElement=null;t.root.isConnected=false;
 t.push({original:'次',translated:'後句',expiresAt:16});
 assert.equal(t.root.connected,true);
 assert.equal(restored,1);
 assert.equal(t.rows.at(-1)[0].translated,'後句');
 t.root.remove();t.root.parentElement=null;
 t.timers.at(-1)();
 assert.equal(t.root.connected,false);
});
test('a late startup reply never repaints a closed floating window',async()=>{
 const t=floating();
 t.push(null,false);
 const count=t.rows.length;
 t.reads[0]({ok:true,text:{running:true,items:[{original:'前の録音',expiresAt:14}]}});
 await flush();
 assert.equal(t.root.disposed,true);
 assert.equal(t.root.connected,false);
 assert.equal(t.rows.length,count);
 assert.equal(t.timers.length,0);
});
test('an obsolete expiry cannot hide a new floating line and blank groups clear immediately',()=>{
 const t=floating();
 t.push({original:'さっき',expiresAt:11});
 t.push({original:'今',expiresAt:15});
 t.timers[0]();
 assert.equal(t.root.visible,true);
 assert.equal(t.rows.at(-1)[0].original,'今');
 t.push({recordingRows:[{original:'  '},{translated:'　'}],expiresAt:15});
 assert.equal(t.root.visible,false);
});
test('floating caption ignores messages from another tab and keeps genuine repeated rows',()=>{
 const t=floating();
 t.push({recordingRows:[{original:'絶対'},{original:'絶対'}],expiresAt:13});
 t.push(null,false,{id:'own',tab:{id:8}});
 t.push(null,false,{id:'unrelated'});
 assert.equal(t.rows.at(-1).length,2);
 assert.equal(t.root.connected,true);
 t.timers.at(-1)();
 assert.equal(t.root.visible,false);
});
test('a live preview shares the four visible groups without changing recorded history',()=>{
 const t=floating();
 const recordingRows=Array.from({length:4},(_,i)=>({id:i+1,original:'同じです'}));
 recordingRows.push({id:5,original:'続き',pending:1},{id:6,original:' '},{id:7,original:'古い',expired:true});
 t.push({recordingRows,expiresAt:15});
 assert.deepEqual(Array.from(t.rows.at(-1),row=>row.id),[2,3,4,5]);
 assert.equal(recordingRows.length,7);
 t.timers.at(-1)();
 assert.equal(t.root.visible,false);
});

test('returning to a floating tab needs fresh status; closing it also retires visibility events',async()=>{
 const t=floating();
 t.push({original:'前の行',expiresAt:14});
 t.visibility(true);
 assert.equal(t.root.visible,false);
 const cleared=t.rows.length;
 t.push({original:'裏の行',expiresAt:14});
 t.push({recordingRows:[{original:'裏の行'}],expiresAt:14});
 assert.equal(t.rows.length,cleared);
 assert.equal(t.root.visible,false);
 t.visibility(false);
 assert.equal(t.reads.length,2);
 t.push({original:'新しい行',expiresAt:14});
 t.reads[1]({ok:true,text:{running:false,items:[]}});
 await flush();
 assert.equal(t.rows.at(-1)[0].original,'新しい行');
 t.push(null,false);
 assert.equal(Object.keys(t.events).length,0);
});
