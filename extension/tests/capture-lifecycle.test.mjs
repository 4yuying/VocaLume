import * as taiwanChinese from '../taiwan-chinese.mjs';
import * as youtubeGlossary from '../youtube-glossary.mjs';
import * as cloudApi from '../cloud-api.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {RecordingQueue} from '../recording-queue.mjs';
import {ResultGate} from '../stream-core.mjs';
import {CueCursor} from '../cue-cursor.mjs';
import {streamGlossary} from '../stream-names.mjs';
import * as policy from '../translation-policy.mjs';

const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
const settle=async()=>{for(let i=0;i<40;i++)await new Promise(resolve=>setImmediate(resolve));};
// The grace after a video goes away: held back here, fired by passLeaveGrace().
const LEAVE_GRACE_MS=Number(source.match(/const LEAVE_GRACE_MS=(\d+);/)[1]);

/** Background with a fake desktop App, tabs and offscreen document. */
function load({captionInput='system',answer,tabCapture,captionPreset,ytCc,captionMode='realtime',session={},intercept}={}){
 let listener,client,removed,updated,activated,command,focusChanged,connectListener,activeTab=null;const storageListeners=[];
 let subtitleSettings={captionMode,captionInput,...(captionPreset&&{captionPreset})};
 const requests=[],offscreen=[],captured=[],tabMessages=[],stored={...(ytCc!==undefined&&{ytCcEnabled:ytCc})},closed=new Set(),sessionStored={...session};
 const tabs={7:'https://www.youtube.com/watch?v=a',8:'https://www.youtube.com/watch?v=b',9:'https://www.youtube.com/live/abc',10:'https://example.com/',11:'https://www.youtube.com/'};
 class NativeClient{
  constructor(){client=this;}
  async request(op,fields){requests.push({op,...fields});const early=intercept?.(op,fields);if(early!==undefined)return early;return answer?answer(op,fields,requests):defaultAnswer(op,fields);}
 }
 // The App: translation on runs its own capture, which Chrome then joins.
 let appCapturing=false,chromeOwns=false;
 const defaultAnswer=(op,fields)=>{
  if(op==='translation'){
   if(fields.action==='on')appCapturing=true;
   if(fields.action==='off'){appCapturing=false;chromeOwns=false;}
   return {on:appCapturing};
  }
  if(op==='system-capture'&&fields.action==='start'){const started=!appCapturing;appCapturing=true;chromeOwns=started;return {role:'system',started};}
  if(op==='system-capture'){const stopped=chromeOwns;if(stopped){appCapturing=false;chromeOwns=false;}return {stopped};}
  if(op==='browser-claim')return {role:'shared',subscription:fields.subscription,sourceLanguage:'ja',targetLanguage:'zh'};
  return {};
 };
 const chrome={
  storage:{local:{get:async()=>({...stored,subtitleSettings,languageSettings:{speechSource:'ja',speechTarget:'zh'}}),set:async values=>{Object.assign(stored,values);}},onChanged:{addListener:fn=>storageListeners.push(fn)},session:{get:async key=>({[key]:sessionStored[key]}),set:async values=>{Object.assign(sessionStored,values);}}},
  windows:{onFocusChanged:{addListener:fn=>{focusChanged=fn;}}},
  tabs:{sendMessage:async(id,m)=>tabMessages.push({id,...structuredClone(m)}),get:async id=>{if(closed.has(id))throw new Error('No tab with id: '+id);return {id,url:tabs[id]};},
   onRemoved:{addListener:fn=>removed=fn},onUpdated:{addListener:fn=>updated=fn},onActivated:{addListener:fn=>activated=fn},query:async q=>q?.url?Object.keys(tabs).map(Number).filter(id=>!closed.has(id)).map(id=>({id,url:tabs[id]})):activeTab===null?[]:[{id:activeTab,url:tabs[activeTab]}]},
  offscreen:{hasDocument:async()=>true,createDocument:async()=>{},closeDocument:async()=>{offscreen.push({type:'close'});}},
  tabCapture:{getMediaStreamId:async({targetTabId})=>{captured.push(targetTabId);return tabCapture?tabCapture(targetTabId,captured):'stream-'+targetTabId;}},
  commands:{onCommand:{addListener:fn=>command=fn},getAll:async()=>[]},
  runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:fn=>listener=fn},onConnect:{addListener:fn=>{connectListener=fn;}},
   sendMessage:async m=>{if(String(m?.type).startsWith('offscreen-'))offscreen.push(structuredClone(m));return {ok:true};}}
 };
 const leaveTimers=new Map();let leaveId=0;
 const timeout=(fn,ms,...args)=>{if(ms!==LEAVE_GRACE_MS)return setTimeout(fn,ms,...args);const id={leave:++leaveId};leaveTimers.set(id,fn);return id;};
 const clear=id=>{if(id&&typeof id==='object'&&'leave' in id)leaveTimers.delete(id);else clearTimeout(id);};
 vm.runInNewContext(source,{...cloudApi,...taiwanChinese,...youtubeGlossary,streamGlossary,chrome,NativeClient,RecordingQueue,ResultGate,CueCursor,...policy,
  URLSearchParams,AbortSignal,AbortController,Date,setTimeout:timeout,clearTimeout:clear,console});
 /** The grace after a video goes away runs out. */
 const passLeaveGrace=async()=>{await settle();const due=[...leaveTimers.values()];leaveTimers.clear();due.forEach(fn=>fn());await settle();};
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));
 // A page opening a channel to the extension (chrome.runtime.connect).
 const connect=(name,sender)=>{
  const port={name,sender,disconnected:false,listeners:[],onMessage:{addListener:fn=>port.listeners.push(fn)},disconnect(){port.disconnected=true;},post(m){port.listeners.forEach(fn=>fn(m));}};
  connectListener?.(port);return port;
 };
 return {call,connect,passLeaveGrace,leaveWaiting:()=>leaveTimers.size,requests,offscreen,captured,tabs,tabMessages,stored,sessionStored,appCapturing:()=>appCapturing,appOff:()=>{appCapturing=false;chromeOwns=false;},close:id=>{closed.add(id);removed(id);},navigate:(id,url)=>{tabs[id]=url;updated(id,{url},{id,url,active:true});},desktopEvent:event=>client.onEvent(event),
  setPower:on=>{const oldValue=stored.extensionEnabled;stored.extensionEnabled=on;for(const fn of storageListeners)fn({extensionEnabled:{oldValue,newValue:on}},'local');},
  setPreset:preset=>{const oldValue=subtitleSettings;subtitleSettings={...subtitleSettings,captionPreset:preset};for(const fn of storageListeners)fn({subtitleSettings:{oldValue,newValue:subtitleSettings}},'local');},
  removed:id=>removed(id),updated:(id,change)=>updated(id,change),activate:id=>{activeTab=id;activated({tabId:id});},setActive:id=>{activeTab=id;},focusWindow:()=>focusChanged?.(-1),command:(name,tab)=>command(name,tab),
  health:async(tab=7)=>(await call({type:'health'},{tab:{id:tab}})).text,
  ops:()=>requests.map(r=>r.op+(r.action?':'+r.action:''))};
}

test('closing the captured tab turns everything off: Chrome\'s captions and the App\'s listening',async()=>{
 const t=load();
 t.setActive(7);
 assert.equal((await t.call({type:'subtitle-control',action:'start'},{tab:{id:7},frameId:0,documentId:'doc-1'})).ok,true);
 t.removed(8);await settle();
 assert.equal((await t.health()).running,true,'another tab closing changes nothing');
 t.setActive(10);t.close(7);await settle();
 assert.equal((await t.health()).running,true,'for 5 s a next video can still take over');
 assert.ok(!t.ops().includes('translation:off'));
 await t.passLeaveGrace();
 assert.equal((await t.health()).running,false);
 assert.ok(t.ops().includes('translation:off'));
 assert.equal(t.appCapturing(),false);
 assert.equal(t.captured.length,0);
});
test('with YouTube CC on, a reload or another stream in the same tab keeps captions; leaving the video turns everything off',async()=>{
 const t=load({ytCc:true});t.setActive(7);
 const page=(documentId,url,extra={})=>t.call({type:'subtitles',...extra},{tab:{id:7},frameId:0,documentId,url});
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7},frameId:0,documentId:'doc-1'});
 await page('doc-1','https://www.youtube.com/watch?v=a',{title:'【雑談】【千石ユノ】',channel:'千石ユノ'});await settle();
 // SPA navigation to another video, then a full reload to another stream.
 t.updated(7,{url:'https://www.youtube.com/watch?v=next'});await settle();
 await page('doc-2','https://www.youtube.com/live/next',{title:'【歌枠】【宝鐘マリン】',channel:'Marine Ch. 宝鐘マリン'});await settle();
 const health=await t.health();
 assert.equal(health.running,true,'the new stream keeps captions');
 assert.equal(health.captureHere,true);
 assert.ok(!t.ops().includes('system-capture:stop'));
 assert.deepEqual(t.requests.filter(r=>r.op==='stream-terms').map(r=>r.terms.map(term=>term.source)),[['千石ユノ'],['宝鐘マリン']],
  'the new stream\'s names reach the App');
 // Back to the YouTube home page: the video is gone, so translation turns off.
 t.navigate(7,'https://www.youtube.com/');await settle();await t.passLeaveGrace();
 assert.equal((await t.health()).running,false);
 assert.equal(t.appCapturing(),false);
});

test('tab audio still restarts on a reload, since the old page\'s stream is gone',async()=>{
 const t=load({captionInput:'audio',answer:()=>({role:'browser'})});
 await t.call({type:'subtitle-control',action:'start',tabId:7},{tab:{id:7},frameId:0,documentId:'doc-1'});
 await t.call({type:'subtitles'},{tab:{id:7},frameId:0,documentId:'doc-1',url:'https://www.youtube.com/watch?v=a'});
 await t.call({type:'subtitles'},{tab:{id:7},frameId:0,documentId:'doc-2',url:'https://www.youtube.com/watch?v=a'});await settle();
 assert.equal((await t.health()).running,false);
});

test('YouTube CC survives a reload in the same tab too',async()=>{
 const t=load({captionInput:'youtube'});
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7},frameId:0,documentId:'doc-1'});
 await t.call({type:'subtitles'},{tab:{id:7},frameId:0,documentId:'doc-2',url:'https://www.youtube.com/watch?v=b'});await settle();
 assert.equal((await t.health()).running,true);
});

test('with YouTube CC on, captions move to the YouTube stream tab the viewer switches to, with its stream names',async()=>{
 const t=load({ytCc:true});
 t.setActive(7);
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
 await t.call({type:'subtitles',title:'【雑談】【千石ユノ】',channel:'千石ユノ'},{tab:{id:7},frameId:0});await settle();
 t.activate(9);await settle();
 const health=await t.health(9);
 assert.equal(health.running,true);assert.equal(health.captureTabId,9);assert.equal(health.captureHere,true);
 assert.equal((await t.health(7)).captureHere,false);
 assert.equal(t.tabMessages.filter(m=>m.id===7).at(-1).running,false,'the old tab hides its captions');
 assert.equal(t.tabMessages.filter(m=>m.id===9).at(-1).running,true,'the new tab starts showing them');
 assert.ok(!t.ops().includes('system-capture:stop'),'the App keeps capturing');
 // The new tab's names replace the old ones; the old tab can no longer set them.
 await t.call({type:'subtitles',title:'【雑談】【千石ユノ】',channel:'千石ユノ'},{tab:{id:7},frameId:0});
 await t.call({type:'subtitles',title:'【歌枠】【宝鐘マリン】',channel:'Marine Ch. 宝鐘マリン'},{tab:{id:9},frameId:0});await settle();
 assert.deepEqual(t.requests.filter(r=>r.op==='stream-terms').at(-1).terms.map(term=>term.source),['宝鐘マリン']);
 assert.equal(t.captured.length,0,'still no tab capture');
});
test('with YouTube CC on, closing the captured tab continues in the focused stream tab, or turns everything off',async()=>{
 const t=load({ytCc:true});
 t.setActive(7);
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
 t.setActive(8);t.close(7);await settle();
 assert.equal((await t.health(8)).captureTabId,8);
 assert.equal((await t.health(8)).running,true);
 t.setActive(10);t.close(8);await settle();await t.passLeaveGrace();
 assert.equal((await t.health()).running,false,'no stream tab to continue in');
 assert.equal(t.appCapturing(),false);
});
test('tab audio does not follow tab switches',async()=>{
 const t=load({captionInput:'audio',answer:()=>({role:'browser'})});
 await t.call({type:'subtitle-control',action:'start',tabId:7});
 t.activate(8);await settle();
 assert.equal((await t.health()).captureTabId,7);
});

test('Start on a new tab takes over from a running session on another tab without reloading the extension',async()=>{
 const t=load();
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
 const moved=await t.call({type:'subtitle-control',action:'start'},{tab:{id:8}});
 assert.equal(moved.ok,true);
 const health=await t.health(8);
 assert.equal(health.captureTabId,8);
 assert.equal(health.captureHere,true);
 assert.equal((await t.health(7)).captureHere,false,'the old tab sees captions running elsewhere');
 assert.equal(t.tabMessages.filter(m=>m.id===7).at(-1).running,false,'the old tab is told captions stopped');
 assert.equal(t.captured.length,0);
});

test('a start stalled on the desktop App never blocks a new Start on another tab',async()=>{
 let releaseStalled;
 const stalled=new Promise(resolve=>{releaseStalled=resolve;});
 let first=true;
 const t=load({answer:(op,fields)=>{
  if(op==='system-capture'&&fields.action==='start'&&first){first=false;return stalled;}
  if(op==='system-capture')return fields.action==='start'?{role:'system',started:true}:{stopped:true};
  if(op==='browser-claim')return {role:'shared',subscription:fields.subscription};
  return {};
 }});
 const old=t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
 await settle();
 assert.equal((await t.health()).controlBusy,true,'the first start is still waiting');
 // Before: every Start answered "正在切換，請稍候" until the extension was reloaded.
 const fresh=await t.call({type:'subtitle-control',action:'start'},{tab:{id:8}});
 assert.equal(fresh.ok,true);
 assert.equal((await old).text.superseded,true,'the stalled start stands down quietly');
 const health=await t.health(8);
 assert.equal(health.running,true);assert.equal(health.captureTabId,8);assert.equal(health.controlBusy,false);
 // The App answering the abandoned start late does not stop the capture the new tab now uses.
 releaseStalled({role:'system',started:true});await settle();
 assert.equal(t.ops().filter(op=>op==='system-capture:stop').length,0);
 assert.equal((await t.health(8)).running,true);
});

test('a stalled start that is stopped instead releases what the App starts for it afterwards',async()=>{
 let releaseStalled;
 const t=load({answer:(op,fields)=>{
  if(op==='system-capture'&&fields.action==='start')return new Promise(resolve=>{releaseStalled=resolve;});
  return {stopped:true};
 }});
 const old=t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
 await settle();
 assert.equal((await t.call({type:'subtitle-control',action:'stop'},{tab:{id:7}})).ok,true);
 assert.equal((await old).text.superseded,true);
 releaseStalled({role:'system',started:true});await settle();
 assert.equal(t.ops().at(-1),'system-capture:stop','the late capture is stopped, not left running hidden');
 assert.equal((await t.health()).running,false);
});

test('desktop system audio never calls chrome.tabCapture from the panel, the shortcut or after another tab used tab audio',async()=>{
 const t=load();
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
 await t.call({type:'subtitle-control',action:'stop'},{tab:{id:7}});
 await t.command('toggle-captions',{id:8});await settle();
 assert.equal((await t.health(8)).captureHere,true,'the keyboard shortcut starts system audio too');
 await t.command('toggle-captions',{id:8});await settle();
 assert.equal((await t.health(8)).running,false);
 assert.equal(t.captured.length,0,'zero chrome.tabCapture calls');
 assert.equal(t.offscreen.some(m=>m.type==='offscreen-start'),false);
});

test('tab audio held by an orphaned capture is released and retried instead of failing until reload',async()=>{
 const t=load({captionInput:'audio',answer:()=>({role:'browser'}),tabCapture:(_id,calls)=>{
  if(calls.length===1)throw new Error('Cannot capture a tab with an active stream.');
  return 'stream-ok';
 }});
 const started=await t.call({type:'subtitle-control',action:'start',tabId:7});
 assert.equal(started.ok,true,started.error);
 assert.equal(t.captured.length,2);
 assert.ok(t.offscreen.some(m=>m.type==='offscreen-stop'&&m.session===undefined),'the orphaned stream is stopped first');
 assert.equal(t.offscreen.filter(m=>m.type==='offscreen-start').at(-1).streamId,'stream-ok');
});

test('stream names reach the desktop App for the live session only, once per stream',async()=>{
 const t=load();
 const poll=(title,channel)=>t.call({type:'subtitles',title,channel},{tab:{id:7},frameId:0});
 const sent=()=>t.requests.filter(r=>r.op==='stream-terms');
 await poll('【雑談】【千石ユノ/ネオポルテ】','Yuno Sengoku Ch. 千石ユノ');await settle();
 assert.equal(sent().length,0,'nothing is sent without a live desktop session');
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
 const session=t.requests.find(r=>r.op==='system-capture').subscription;
 await poll('【雑談】【千石ユノ/ネオポルテ】','Yuno Sengoku Ch. 千石ユノ');await settle();
 await poll('【雑談】【千石ユノ/ネオポルテ】','Yuno Sengoku Ch. 千石ユノ');await settle();
 assert.equal(sent().length,1,'sent once per session and stream');
 assert.equal(sent()[0].subscription,session);
 assert.equal(sent()[0].launch,false,'never starts the App');
 assert.deepEqual(sent()[0].terms.map(term=>term.source),['千石ユノ','ネオポルテ']);
 assert.ok(sent()[0].terms.every(term=>term.target===term.source));
 // Another stream in the same tab replaces the names.
 await poll('【歌枠】【宝鐘マリン】','Marine Ch. 宝鐘マリン');await settle();
 assert.deepEqual(sent().at(-1).terms.map(term=>term.source),['宝鐘マリン']);
 // Another tab's page cannot set them.
 await t.call({type:'subtitles',title:'【雑談】【別の人】',channel:''},{tab:{id:8},frameId:0});await settle();
 assert.equal(sent().length,2);
 // After a stop nothing is sent; the next session sends its names again.
 await t.call({type:'subtitle-control',action:'stop'},{tab:{id:7}});
 await poll('【歌枠】【宝鐘マリン】','Marine Ch. 宝鐘マリン');await settle();
 assert.equal(sent().length,2);
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
 await poll('【歌枠】【宝鐘マリン】','Marine Ch. 宝鐘マリン');await settle();
 assert.equal(sent().length,3);
 assert.notEqual(sent().at(-1).subscription,session);
});

test('shared system audio shows the App\'s live caption at once and replaces it with the final',async()=>{
 const t=load();
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
 const session=t.requests.find(r=>r.op==='system-capture').subscription;
 const shared=result=>t.desktopEvent({event:'shared-caption',subscription:session,result:{sourceLanguage:'ja',targetLanguage:'zh',...result}});
 const pushed=()=>t.tabMessages.filter(m=>m.type==='subtitle-update'&&m.item).map(m=>m.item);
 shared({text:'今日はね',translated:'',interim:true,timestamp:10});
 shared({text:'今日はね、みんなと',translated:'今天呢，和大家',interim:true,timestamp:11});
 const live=pushed().at(-1);
 assert.equal(live.source,'shared-live');assert.equal(live.translated,'今天呢，和大家');assert.equal(live.provisional,true);
 assert.equal(pushed().filter(item=>item.source==='shared-live').map(item=>item.id).every(id=>id===live.id),true,'one live slot');
 shared({text:'今日はね、みんなとゲームします。',translated:'今天要和大家玩遊戲。',timestamp:9,revision:0});
 const [expired,final]=pushed().slice(-2);
 assert.deepEqual({id:expired.id,expired:expired.expired},{id:live.id,expired:true},'the final replaces its live line');
 assert.equal(final.translated,'今天要和大家玩遊戲。');
 // A late piece of the finished sentence is not shown again; the next sentence is.
 const count=pushed().length;
 shared({text:'今日はね、みんなと',translated:'今天呢',interim:true,timestamp:12});
 assert.equal(pushed().length,count);
 shared({text:'次はマリオカート',translated:'接下來是瑪利歐賽車',interim:true,timestamp:13});
 assert.equal(pushed().at(-1).original,'次はマリオカート');
 // A final for an earlier sentence leaves the next sentence's live line.
 shared({text:'別の文です。',translated:'另一句。',timestamp:14,revision:0});
 assert.equal(pushed().at(-1).translated,'另一句。');
 assert.equal(pushed().at(-2).expired,undefined);
});

test('caption records show the words being spoken as the newest row, replaced by the finished sentence',async()=>{
 const t=load({captionMode:'record'});await settle();
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
 const session=t.requests.find(r=>r.op==='system-capture').subscription;
 const shared=result=>t.desktopEvent({event:'shared-caption',subscription:session,result:{sourceLanguage:'ja',targetLanguage:'zh',...result}});
 const rows=()=>t.tabMessages.filter(m=>m.type==='subtitle-update'&&m.item?.recordingRows).at(-1)?.item.recordingRows??[];
 shared({text:'今日はね',translated:'',interim:true,timestamp:10});
 assert.deepEqual(rows().map(r=>[r.original,r.translated]),[['今日はね','']]);
 shared({text:'今日はね、みんなと',translated:'',interim:true,timestamp:11});
 assert.equal(rows().at(-1).original,'今日はね、みんなと','the live row grows as it is spoken');
 shared({text:'今日はね、みんなとゲームします。',translated:'今天要和大家玩遊戲。',timestamp:12,revision:0});
 await settle();
 assert.deepEqual(rows().map(r=>[r.original,r.translated]),[['今日はね、みんなとゲームします。','今天要和大家玩遊戲。']]);
 // A late piece of the recorded sentence does not come back as a live row.
 shared({text:'今日はね、みんなと',translated:'',interim:true,timestamp:13});
 assert.equal(rows().length,1);
});

for(const [preset,expected] of [['enhanced','今天呢，和大家'],['original','']]){
 test(`caption records in the ${preset} preset ${expected?'show':'do not show'} the live Chinese draft while the sentence is spoken`,async()=>{
  const t=load({captionMode:'record',captionPreset:preset});await settle();
  await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
  const session=t.requests.find(r=>r.op==='system-capture').subscription;
  const shared=result=>t.desktopEvent({event:'shared-caption',subscription:session,result:{sourceLanguage:'ja',targetLanguage:'zh',...result}});
  const rows=()=>t.tabMessages.filter(m=>m.type==='subtitle-update'&&m.item?.recordingRows).at(-1)?.item.recordingRows??[];
  shared({text:'今日はね、みんなと',translated:'今天呢，和大家',interim:true,timestamp:10});
  assert.deepEqual(rows().map(r=>[r.original,r.translated,Boolean(r.pending)]),[['今日はね、みんなと',expected,true]]);
  shared({text:'今日はね、みんなとゲームします。',translated:'今天要和大家玩遊戲。',timestamp:11,revision:0});
  await settle();
  assert.deepEqual(rows().map(r=>[r.original,r.translated,Boolean(r.pending)]),[['今日はね、みんなとゲームします。','今天要和大家玩遊戲。',false]],'the final replaces the draft');
 });
}

test('original preset: no automatic stream names or stream following, upstream\'s listening indicator; reloads stop as before',async()=>{
 const t=load({captionPreset:'original'});await settle();
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7},frameId:0,documentId:'doc-1'});
 await t.call({type:'subtitles',title:'【雑談】【千石ユノ】',channel:'千石ユノ'},{tab:{id:7},frameId:0,documentId:'doc-1',url:'https://www.youtube.com/watch?v=a'});await settle();
 assert.equal(t.requests.filter(r=>r.op==='stream-terms').length,0,'no automatic names reach the App');
 const session=t.requests.find(r=>r.op==='system-capture').subscription;
 const before=t.tabMessages.length;
 t.desktopEvent({event:'shared-caption',subscription:session,result:{text:'今日はね',translated:'今天呢',interim:true,timestamp:10,sourceLanguage:'ja',targetLanguage:'zh'}});
 const live=t.tabMessages.slice(before).filter(m=>m.item?.source==='shared-live').map(m=>m.item);
 assert.equal(live.length,1,'the words heard so far are shown at once');
 assert.deepEqual([live[0].original,live[0].translated,live[0].pending],['今日はね','',true],
  'without the live translation: upstream\'s "正在聆聽／翻譯…" indicator shows until the final');
 t.desktopEvent({event:'shared-caption',subscription:session,result:{text:'今日はね、雨です。',translated:'今天下雨。',timestamp:9,revision:0,sourceLanguage:'ja',targetLanguage:'zh'}});
 assert.equal(t.tabMessages.at(-1).item.translated,'今天下雨。','the final replaces the indicator');
 t.activate(9);await settle();
 assert.equal((await t.health()).captureTabId,7,'captions stay in their tab');
 await t.call({type:'subtitles'},{tab:{id:7},frameId:0,documentId:'doc-2',url:'https://www.youtube.com/watch?v=next'});await settle();
 assert.equal((await t.health()).running,false,'a reload stops, as before');
});

test('switching presets mid-session: Original clears the App\'s stream names, Enhanced brings them back',async()=>{
 const t=load();await settle();
 t.setActive(7);
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7},frameId:0});
 const page=()=>t.call({type:'subtitles',title:'【雑談】【千石ユノ】',channel:'千石ユノ'},{tab:{id:7},frameId:0});
 await page();await settle();
 const terms=()=>JSON.parse(JSON.stringify(t.requests.filter(r=>r.op==='stream-terms').map(r=>r.terms.map(term=>term.source))));
 assert.deepEqual(terms(),[['千石ユノ']]);
 t.setPreset('original');await settle();
 assert.deepEqual(terms(),[['千石ユノ'],[]],'the App forgets the names at once');
 await page();await settle();
 assert.equal(terms().length,2,'and gets no new ones');
 t.setPreset('enhanced');await settle();
 await page();await settle();
 assert.deepEqual(terms().at(-1),['千石ユノ']);
 assert.equal((await t.health()).running,true);
 assert.equal(t.captured.length,0,'still no tab capture');
});

test('an unknown or missing preset means Enhanced',async()=>{
 for(const captionPreset of [undefined,'something-else']){
  const t=load({captionPreset});await settle();
  await t.call({type:'subtitle-control',action:'start'},{tab:{id:7},frameId:0});
  await t.call({type:'subtitles',title:'【千石ユノ】',channel:'千石ユノ'},{tab:{id:7},frameId:0});await settle();
  assert.equal(t.requests.filter(r=>r.op==='stream-terms').length,1,String(captionPreset));
 }
});

test('a recognized sentence still being translated by a slow local model shows as pending in both presets',async()=>{
 for(const captionPreset of ['original','enhanced']){
  const t=load({captionPreset});await settle();
  await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
  const session=t.requests.find(r=>r.op==='system-capture').subscription;
  // What the App now forwards for every translator (PLaMo 3, HY-MT2…) before its translation.
  t.desktopEvent({event:'shared-caption',subscription:session,result:{text:'今日はみんなとゲームします。',translated:'',interim:true,timestamp:20,sourceLanguage:'ja',targetLanguage:'zh'}});
  const live=t.tabMessages.filter(m=>m.item?.source==='shared-live').at(-1)?.item;
  assert.deepEqual([live?.original,live?.translated,live?.pending],['今日はみんなとゲームします。','',true],
   captionPreset+': the caption window shows the source with "正在聆聽／翻譯…" (Original) or the awaiting marker (Enhanced)');
  t.desktopEvent({event:'shared-caption',subscription:session,result:{text:'今日はみんなとゲームします。',translated:'今天要和大家玩遊戲。',timestamp:19,revision:0,sourceLanguage:'ja',targetLanguage:'zh'}});
  assert.equal(t.tabMessages.at(-1).item.translated,'今天要和大家玩遊戲。');
  assert.equal(t.captured.length,0);
 }
});

test('joining system audio the App started (radio, games) never follows YouTube tabs or pages, and never stops the App',async()=>{
 // The App was already capturing: system-capture reports it did not start anything for Chrome.
 const t=load({answer:(op,fields)=>op==='system-capture'?(fields.action==='start'?{role:'system',started:false}:{stopped:false})
  :op==='browser-claim'?{role:'shared',subscription:fields.subscription,sourceLanguage:'ja',targetLanguage:'zh'}:{}});await settle();
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7},frameId:0,documentId:'doc-1'});
 assert.equal((await t.health()).running,true,'an explicit Start in Chrome still shows the App\'s captions here');
 t.activate(9);await settle();
 assert.equal((await t.health()).captureTabId,7,'no following to another YouTube tab');
 await t.call({type:'subtitles'},{tab:{id:7},frameId:0,documentId:'doc-2',url:'https://www.youtube.com/watch?v=next'});await settle();
 assert.equal((await t.health()).running,false,'a new page leaves the App\'s capture instead of carrying it along');
 assert.ok(!t.ops().includes('system-capture:stop'),'the App keeps capturing for its floating window');
 // Closing the tab with another YouTube stream active does not move it there either.
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7},frameId:0});
 t.setActive(8);t.close(7);await settle();await t.passLeaveGrace();
 assert.equal((await t.health(8)).running,false);
 assert.ok(!t.ops().includes('system-capture:stop'));
 assert.equal(t.captured.length,0);
});

test('when the viewer moves captions to the App\'s floating window, Chrome stops and says where they went',async()=>{
 const t=load();await settle();
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7},frameId:0});
 const session=t.requests.find(r=>r.op==='system-capture').subscription;
 t.desktopEvent({event:'shared-ended',subscription:session,reason:'desktop-window'});await settle();
 const health=await t.health();
 assert.equal(health.running,false);
 assert.equal(health.lastError,'字幕已改由桌面 App 懸浮窗顯示');
 t.activate(9);await settle();
 assert.equal((await t.health(9)).running,false,'nothing follows YouTube tabs afterwards');
});

test('a stopped session never sends caption text to the player',async()=>{
 const t=load();await settle();
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7},frameId:0});
 await t.call({type:'subtitle-control',action:'stop'},{tab:{id:7},frameId:0});await settle();
 const stopped=t.tabMessages.filter(m=>m.type==='subtitle-update'&&m.running===false);
 assert.ok(stopped.length>0);
 assert.ok(stopped.every(m=>m.item===null));
});

// The two switches: subtitle translation (the App's capture) and YouTube CC (where captions show).
const translationOps=t=>t.ops().filter(op=>op.startsWith('translation:')&&op!=='translation:status');

test('translation on + YouTube CC on: the focused video shows captions, and the next video or video tab keeps them without restarting audio',async()=>{
 const t=load({ytCc:true});await settle();
 await t.call({type:'translation',on:true},{});await settle();
 assert.equal(t.appCapturing(),true);
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 assert.equal((await t.health()).running,true,'YouTube CC shows');
 assert.equal((await t.health()).captureTabId,7);
 assert.ok(t.ops().includes('browser-claim'),'the App hides its floating window while Chrome shows them');
 // The next video in the same tab, a live stream in another tab.
 t.navigate(7,'https://www.youtube.com/watch?v=next');await settle();
 assert.equal((await t.health()).captureTabId,7);
 t.activate(9);await settle();
 assert.equal((await t.health(9)).captureTabId,9);
 assert.equal((await t.health(9)).running,true);
 assert.ok(t.tabMessages.some(m=>m.id===7&&m.type==='subtitle-update'&&m.running===false&&m.item===null),'the old tab is cleared');
 assert.deepEqual(translationOps(t),['translation:on']);
 assert.equal(t.ops().filter(op=>op==='system-capture:start').length,1);
 assert.equal(t.captured.length,0);
});

test('translation on + YouTube CC off: no YouTube tab shows captions, and the App keeps capturing for its floating window',async()=>{
 const t=load({ytCc:false});await settle();
 await t.call({type:'translation',on:true},{});await settle();
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 t.activate(9);await settle();
 assert.equal((await t.health()).running,false);
 assert.equal(t.appCapturing(),true);
 assert.ok(!t.ops().includes('browser-claim'));
});

for(const [leave,act] of [
 ['going back to the YouTube home page',t=>t.navigate(7,'https://www.youtube.com/')],
 ['closing the YouTube tab',t=>{t.setActive(10);t.close(7);}],
]){
 test(`translation on + YouTube CC on, then ${leave}: everything turns off, the player's captions and the App's listening`,async()=>{
  const t=load({ytCc:true});await settle();
  await t.call({type:'translation',on:true},{});
  t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
  assert.equal((await t.health()).running,true);
  act(t);await settle();
  assert.equal((await t.health(10)).translationOn,true,'for 5 s a next video can still take over');
  assert.equal(t.appCapturing(),true);
  await t.passLeaveGrace();
  const health=await t.health(10);
  assert.equal(health.running,false);
  assert.equal(health.translationOn,false);
  assert.equal(t.appCapturing(),false,'the App stops listening, so no floating window');
  assert.deepEqual(translationOps(t),['translation:on','translation:off']);
  assert.equal(t.stored.ytCcEnabled,true,'YouTube CC stays on for next time');
  const cleared=t.tabMessages.filter(m=>m.type==='subtitle-update'&&m.running===false);
  assert.ok(cleared.length>0&&cleared.every(m=>m.item===null));
 });
}

test('translation on + YouTube CC on, then looking at another page or app: the captions stay in the YouTube player',async()=>{
 const t=load({ytCc:true});await settle();
 await t.call({type:'translation',on:true},{});
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 t.activate(10);await settle();
 t.focusWindow();await settle();
 t.navigate(10,'https://example.com/other');await settle();
 const health=await t.health(7);
 assert.equal(health.running,true);
 assert.equal(health.captureHere,true,'still on the YouTube tab');
 assert.ok(!t.ops().includes('release-capture'),'the floating window does not take over');
});

test('translation on from a YouTube video with CC on tells the App Chrome will show the captions, so its floating window does not flash',async()=>{
 const t=load({ytCc:true});await settle();
 t.setActive(7);await settle();
 await t.call({type:'translation',on:true},{});await settle();
 assert.equal(t.requests.find(r=>r.op==='translation'&&r.action==='on')?.browser,true);
 const other=load({ytCc:true});await settle();
 other.setActive(10);await settle();
 await other.call({type:'translation',on:true},{});await settle();
 assert.equal(other.requests.find(r=>r.op==='translation'&&r.action==='on')?.browser,undefined,'not on a video: the floating window shows');
});

test('YouTube CC on: after the video closes and translation turns off, the next video or stream turns it back on by itself',async()=>{
 const t=load({ytCc:true});await settle();
 await t.call({type:'translation',on:true},{});
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 assert.equal((await t.health(7)).running,true);
 // Back to the YouTube home page: everything off.
 t.navigate(7,'https://www.youtube.com/');await settle();await t.passLeaveGrace();
 assert.equal((await t.health(7)).running,false);
 assert.equal(t.appCapturing(),false);
 assert.equal(t.sessionStored.resumeOnVideo,true,'remembered across a service worker restart');
 // Another stream in the same tab: on again, in the player, with no floating window flash.
 t.navigate(7,'https://www.youtube.com/live/next');await settle();
 const health=await t.health(7);
 assert.equal(health.running,true);
 assert.equal(health.captureHere,true);
 assert.equal(health.translationOn,true);
 assert.equal(t.appCapturing(),true);
 assert.equal(t.requests.filter(r=>r.op==='translation'&&r.action==='on').at(-1).browser,true);
 assert.equal(t.sessionStored.resumeOnVideo,false);
 // Closing that tab, then opening a video in another one: on again.
 t.setActive(10);t.close(7);await settle();await t.passLeaveGrace();
 assert.equal((await t.health(10)).running,false);
 assert.equal(t.appCapturing(),false);
 t.activate(8);t.navigate(8,'https://www.youtube.com/watch?v=b');await settle();
 assert.equal((await t.health(8)).running,true);
 assert.equal((await t.health(8)).captureHere,true);
 assert.equal(t.appCapturing(),true);
});

test('it keeps working video after video: every close turns everything off, every new video or stream turns it back on',async()=>{
 const t=load({ytCc:true});await settle();
 await t.call({type:'translation',on:true},{});
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=v0');await settle();
 assert.equal((await t.health(7)).running,true);
 let tab=7,nextTab=20;
 for(let round=1;round<=4;round++){
  // Leave the video: alternately back to the home page, or closing its tab
  // and opening a new one.
  if(round%2){t.navigate(tab,'https://www.youtube.com/');}
  else{t.setActive(10);t.close(tab);tab=nextTab++;t.navigate(tab,'https://example.com/');t.activate(tab);}
  await t.passLeaveGrace();
  assert.equal((await t.health(tab)).running,false,'off after leaving, round '+round);
  assert.equal(t.appCapturing(),false,'the App stops listening, round '+round);
  t.navigate(tab,round%2?'https://www.youtube.com/live/s'+round:'https://www.youtube.com/watch?v=v'+round);await settle();
  const health=await t.health(tab);
  assert.equal(health.running,true,'back on for the next video, round '+round);
  assert.equal(health.captureHere,true);
  assert.equal(t.appCapturing(),true);
 }
});

test('if the App refuses to come back on for one video, the next video tries again',async()=>{
 let refuse=false;
 const t=load({ytCc:true,intercept:(op,fields)=>refuse&&op==='translation'&&fields.action==='on'?{on:false,busy:true}:undefined});await settle();
 await t.call({type:'translation',on:true},{});
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 t.setActive(10);t.close(7);await settle();await t.passLeaveGrace();
 refuse=true;
 t.activate(8);t.navigate(8,'https://www.youtube.com/watch?v=b');await settle();
 assert.equal((await t.health(8)).running,false);
 // Further events on the same page do not hammer the App.
 const attempts=t.requests.filter(r=>r.op==='translation'&&r.action==='on').length;
 t.navigate(8,'https://www.youtube.com/watch?v=b');await settle();
 assert.equal(t.requests.filter(r=>r.op==='translation'&&r.action==='on').length,attempts);
 refuse=false;
 t.navigate(8,'https://www.youtube.com/watch?v=c');await settle();
 assert.equal((await t.health(8)).running,true);
 assert.equal(t.appCapturing(),true);
});

test('after a service worker restart, the next video still turns translation back on',async()=>{
 const t=load({ytCc:true,session:{resumeOnVideo:true}});await settle();
 t.activate(8);t.navigate(8,'https://www.youtube.com/watch?v=b');await settle();
 assert.equal((await t.health(8)).running,true);
 assert.equal(t.appCapturing(),true);
});

for(const [off,act] of [
 ['the toolbar switch',t=>t.call({type:'translation',on:false},{})],
 ['YouTube CC off',t=>t.call({type:'youtube-cc',enabled:false},{})],
 ['the power switch',t=>{t.setPower(false);}],
]){
 test(`after the video closes, turning things off with ${off} means the next video stays off`,async()=>{
  const t=load({ytCc:true});await settle();
  await t.call({type:'translation',on:true},{});
  t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
  t.setActive(10);t.close(7);await settle();await t.passLeaveGrace();
  assert.equal(t.sessionStored.resumeOnVideo,true);
  await act(t);await settle();
  if(off==='the power switch'){t.setPower(true);await settle();}
  t.activate(8);t.navigate(8,'https://www.youtube.com/watch?v=b');await settle();
  assert.equal((await t.health(8)).running,false);
  assert.equal(t.appCapturing(),false);
 });
}

test('translation turned off by the viewer while watching does not come back on the next video',async()=>{
 const t=load({ytCc:true});await settle();
 await t.call({type:'translation',on:true},{});
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 await t.call({type:'translation',on:false},{});await settle();
 t.navigate(7,'https://www.youtube.com/watch?v=c');await settle();
 t.activate(8);t.navigate(8,'https://www.youtube.com/watch?v=b');await settle();
 assert.equal((await t.health(8)).running,false);
 assert.equal(t.appCapturing(),false);
});

test('YouTube CC in the player: only that video\'s own sound reaches the App, and it follows the viewer between videos',async()=>{
 const t=load({ytCc:true});await settle();
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 await t.call({type:'translation',on:true},{});await settle();
 assert.equal((await t.health(7)).captureHere,true);
 // The App is told from the start that the player will send its sound.
 assert.equal(t.requests.find(r=>r.op==='translation'&&r.action==='on').playerAudio,true);
 const claim=t.requests.filter(r=>r.op==='browser-claim').at(-1);
 assert.equal(claim.playerAudio,true);
 // The player's tab is asked for its sound; nothing else is captured.
 assert.ok(t.tabMessages.some(m=>m.id===7&&m.type==='player-audio'&&m.on===true));
 assert.equal(t.captured.length,0,'no tab capture');
 assert.equal((await t.call({type:'player-audio-state'},{tab:{id:7},frameId:0})).text.on,true);
 assert.equal((await t.call({type:'player-audio-state'},{tab:{id:8},frameId:0})).text.on,false);
 // Its sound goes to the App for this session.
 const port=t.connect('player-audio',{tab:{id:7},frameId:0});
 assert.equal(port.disconnected,false);
 port.post({audio:'AAAAAA=='});await settle();
 const sent=t.requests.filter(r=>r.op==='player-audio');
 assert.equal(sent.length,1);
 assert.equal(sent[0].subscription,claim.subscription);
 assert.equal(sent[0].audio,'AAAAAA==');
 assert.equal(sent[0].launch,false);
 // Oversized or malformed messages are dropped; other tabs and frames are refused.
 port.post({audio:'A'.repeat(100000)});port.post({audio:42});await settle();
 assert.equal(t.requests.filter(r=>r.op==='player-audio').length,1);
 assert.equal(t.connect('player-audio',{tab:{id:8},frameId:0}).disconnected,true);
 assert.equal(t.connect('player-audio',{tab:{id:7},frameId:3}).disconnected,true);
 // Another video in front: the old tab stops, the new one sends.
 t.activate(8);t.navigate(8,'https://www.youtube.com/watch?v=b');await settle();
 assert.ok(t.tabMessages.some(m=>m.id===7&&m.type==='player-audio'&&m.on===false));
 assert.ok(t.tabMessages.some(m=>m.id===8&&m.type==='player-audio'&&m.on===true));
 port.post({audio:'AAAAAA=='});await settle();
 assert.equal(t.requests.filter(r=>r.op==='player-audio').length,1,'the old tab is no longer heard');
 // Leaving the video: the tab stops sending.
 t.navigate(8,'https://www.youtube.com/');await settle();await t.passLeaveGrace();
 assert.equal(t.tabMessages.filter(m=>m.type==='player-audio').at(-1).on,false);
});

test('closing a video and opening another within 5 s carries on, without the App stopping or restarting',async()=>{
 const t=load({ytCc:true});await settle();
 await t.call({type:'translation',on:true},{});
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 const before=translationOps(t);
 t.setActive(10);t.close(7);await settle();
 assert.equal(t.leaveWaiting(),1,'the 5 s wait has started');
 t.activate(8);t.navigate(8,'https://www.youtube.com/watch?v=b');await settle();
 assert.equal(t.leaveWaiting(),0,'the next video cancels it');
 const health=await t.health(8);
 assert.equal(health.running,true);
 assert.equal(health.captureHere,true);
 assert.deepEqual(translationOps(t),before,'no off, no second on: the App keeps listening');
 assert.ok(t.tabMessages.some(m=>m.id===8&&m.type==='player-audio'&&m.on===true),'the new video sends its sound');
 await t.passLeaveGrace();
 assert.equal((await t.health(8)).running,true);
});

test('going home and then into another video in the same tab within 5 s carries on',async()=>{
 const t=load({ytCc:true});await settle();
 await t.call({type:'translation',on:true},{});
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 t.navigate(7,'https://www.youtube.com/');await settle();
 t.navigate(7,'https://www.youtube.com/watch?v=next');await settle();
 await t.passLeaveGrace();
 assert.equal((await t.health(7)).running,true);
 assert.equal(t.appCapturing(),true);
 assert.ok(!translationOps(t).includes('translation:off'));
});

test('the popup says the next video turns translation back on, and its Cancel keeps it off',async()=>{
 const t=load({ytCc:true});await settle();
 const popup={url:'chrome-extension://test/popup.html'};
 const status=async()=>(await t.call({type:'health'},popup)).text.resumeOnVideo;
 await t.call({type:'translation',on:true},{});
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 assert.equal(await status(),false,'not while translating');
 t.setActive(10);t.close(7);await settle();
 assert.equal(await status(),false,'not during the 5 s wait');
 await t.passLeaveGrace();
 assert.equal(await status(),true);
 // Only the popup may cancel.
 assert.equal((await t.call({type:'resume-cancel'},{tab:{id:10},url:'https://example.com/'})).ok,false);
 assert.equal(await status(),true);
 assert.equal((await t.call({type:'resume-cancel'},popup)).ok,true);
 assert.equal(await status(),false);
 assert.equal(t.sessionStored.resumeOnVideo,false);
 t.activate(8);t.navigate(8,'https://www.youtube.com/watch?v=b');await settle();
 assert.equal((await t.health(8)).running,false,'the next video stays off');
});

test('a page that cannot reach its player\'s sound tells the App, which falls back to the whole Mac',async()=>{
 const t=load({ytCc:true});await settle();
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 await t.call({type:'translation',on:true},{});await settle();
 t.connect('player-audio',{tab:{id:7},frameId:0}).post({unavailable:true});await settle();
 assert.equal(t.requests.filter(r=>r.op==='player-audio').at(-1).unavailable,true);
});

test('an older App without player sound keeps the whole Mac, and the page stops sending',async()=>{
 const t=load({ytCc:true,intercept:op=>{if(op==='player-audio')throw new Error('Unsupported operation');}});await settle();
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 await t.call({type:'translation',on:true},{});await settle();
 const port=t.connect('player-audio',{tab:{id:7},frameId:0});
 port.post({audio:'AAAAAA=='});await settle();
 assert.equal(t.tabMessages.filter(m=>m.type==='player-audio').at(-1).on,false);
 port.post({audio:'AAAAAA=='});await settle();
 assert.equal(t.requests.filter(r=>r.op==='player-audio').length,1);
 assert.equal((await t.health(7)).running,true,'captions keep going');
});

test('tab-audio captions never ask a page for its player\'s sound',async()=>{
 const t=load({captionInput:'audio',answer:()=>({role:'browser'})});await settle();
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7},frameId:0});await settle();
 assert.ok(!t.tabMessages.some(m=>m.type==='player-audio'));
});

test('the VocaLume power switch off ends everything: the player\'s captions, the App\'s capture and its floating window',async()=>{
 const t=load({ytCc:true});await settle();
 await t.call({type:'translation',on:true},{});
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 assert.equal((await t.health(7)).running,true);
 t.setPower(false);await settle();
 const health=await t.health(7);
 assert.equal(health.running,false);
 assert.equal(health.translationOn,false);
 assert.equal(t.appCapturing(),false,'the App stops, so no floating window');
 assert.ok(translationOps(t).includes('translation:off'));
 // Nothing comes back by itself while it is off.
 t.activate(8);t.navigate(8,'https://www.youtube.com/watch?v=b');await settle();
 assert.equal((await t.health(8)).running,false);
 const on=await t.call({type:'translation',on:true},{});
 assert.equal(on.ok,false);
 assert.equal(t.appCapturing(),false);
});

test('turning YouTube CC off and on while translation is on moves captions between the floating window and the player',async()=>{
 const t=load({ytCc:true});await settle();
 await t.call({type:'translation',on:true},{});
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 // Off: straight to the floating window; translation stays on.
 const off=await t.call({type:'youtube-cc',enabled:false},{tab:{id:7},frameId:0});await settle();
 assert.equal(off.text.ytCcEnabled,false);
 assert.equal(off.text.on,true);
 assert.equal((await t.health()).running,false);
 assert.equal(t.stored.ytCcEnabled,false);
 assert.equal(t.appCapturing(),true);
 // On again on this video: YouTube CC takes over, the floating window hides.
 await t.call({type:'youtube-cc',enabled:true},{tab:{id:7},frameId:0});await settle();
 assert.equal((await t.health()).running,true);
 assert.equal(t.ops().filter(op=>op==='browser-claim').length,2);
 assert.deepEqual(translationOps(t).filter(op=>op==='translation:off'),[]);
 assert.equal(t.captured.length,0);
});

test('YouTube CC on while translation is off turns both on in one click',async()=>{
 const t=load();await settle();
 t.setActive(7);
 const reply=await t.call({type:'youtube-cc',enabled:true},{tab:{id:7},frameId:0});await settle();
 assert.equal(reply.text.on,true);
 assert.equal(t.appCapturing(),true);
 assert.equal((await t.health()).running,true);
 assert.equal((await t.health()).translationOn,true);
 assert.equal(t.captured.length,0);
});

test('stopping system-audio captions from the page (gear button or shortcut) turns translation off, so the floating window does not take over',async()=>{
 const t=load({ytCc:true});await settle();
 await t.call({type:'translation',on:true},{});
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 assert.equal((await t.health()).running,true);
 // Act: the gear's stop button on the video.
 const stopped=await t.call({type:'subtitle-control',action:'stop'},{tab:{id:7},frameId:0});await settle();
 // Assert: Chrome's captions and the App's capture both stopped.
 assert.equal(stopped.ok,true);
 assert.equal(t.appCapturing(),false,'the App no longer captures, so no floating window');
 assert.equal((await t.health()).running,false);
 assert.equal((await t.health()).translationOn,false);
 assert.equal(t.tabMessages.at(-1).item,null);
 assert.equal(t.stored.ytCcEnabled,true,'YouTube CC stays remembered for next time');
});

test('stopping a tab-audio session from the page leaves the App alone',async()=>{
 const t=load({captionInput:'audio',answer:()=>({role:'browser'})});await settle();
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7},frameId:0});await settle();
 await t.call({type:'subtitle-control',action:'stop'},{tab:{id:7},frameId:0});await settle();
 assert.equal(t.requests.some(r=>r.op==='translation'&&r.action==='off'),false);
 assert.equal((await t.health()).running,false);
});

test('with YouTube CC off, a tab-audio Start that joined the App stays when the viewer switches tabs',async()=>{
 const t=load({captionInput:'audio'});await settle();
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:10},frameId:0});await settle();
 assert.equal((await t.health()).running,true);
 t.setActive(8);t.navigate(8,'https://www.youtube.com/watch?v=b');await settle();
 assert.equal((await t.health()).running,true,'routing leaves captions it did not start');
});

test('a tab-audio Start that joined the App stops when its tab closes, and never moves to another YouTube tab',async()=>{
 const t=load({captionInput:'audio',ytCc:true});await settle();
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7},frameId:0});await settle();
 assert.equal((await t.health(7)).running,true);
 t.activate(8);await settle();
 assert.equal((await t.health(7)).captureHere,true,'stays in the tab where Start was pressed');
 t.close(7);await settle();
 assert.equal((await t.health(8)).running,false);
});

test('the toolbar switch stops Chrome\'s captions even when the App is busy with them',async()=>{
 const t=load({captionInput:'audio',answer:op=>op==='translation'?{on:true,busy:true}:{role:'browser'}});await settle();
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7},frameId:0});await settle();
 const off=await t.call({type:'translation',on:false},{});await settle();
 assert.equal(off.ok,true);
 assert.equal((await t.health()).running,false);
});

test('without a reachable App, the toolbar switch starts and stops captions in the focused tab',async()=>{
 const t=load({captionInput:'audio',answer:op=>{if(op==='translation')throw new Error('Unsupported operation');return {role:'browser'};}});await settle();
 t.setActive(7);await settle();
 const on=await t.call({type:'translation',on:true},{});await settle();
 assert.equal(on.ok,true,on.error);
 assert.equal((await t.health()).running,true);
 const off=await t.call({type:'translation',on:false},{});await settle();
 assert.equal(off.ok,true,off.error);
 assert.equal((await t.health()).running,false);
});

test('captions moved to the floating window with the App\'s shortcut stay there until a switch changes',async()=>{
 const t=load({ytCc:true});await settle();
 await t.call({type:'translation',on:true},{});
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 const session=t.requests.filter(r=>r.op==='browser-claim').at(-1).subscription;
 t.desktopEvent({event:'shared-ended',subscription:session,reason:'desktop-window'});await settle();
 assert.equal((await t.health()).running,false);
 // Focus and tab events do not pull them back into the player.
 t.setActive(8);t.navigate(8,'https://www.youtube.com/watch?v=b');await settle();
 assert.equal((await t.health()).running,false);
 // YouTube CC switched on again: the player takes them back.
 await t.call({type:'youtube-cc',enabled:true},{});await settle();
 assert.equal((await t.health()).running,true);
});

test('a live line with a noisy language label is skipped instead of ending the captions',async()=>{
 const t=load();await settle();
 await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
 const session=t.requests.find(r=>r.op==='system-capture').subscription;
 t.desktopEvent({event:'shared-caption',subscription:session,result:{text:'OK',translated:'',interim:true,timestamp:5,sourceLanguage:'en',targetLanguage:'zh'}});await settle();
 assert.equal((await t.health()).running,true);
 assert.doesNotMatch(String((await t.health()).lastError||''),/語言已變更/);
});

test('translation off, from the toolbar or the floating window close button: capture stops and nothing shows; YouTube CC stays remembered',async()=>{
 const t=load({ytCc:true});await settle();
 await t.call({type:'translation',on:true},{});
 t.setActive(7);t.navigate(7,'https://www.youtube.com/watch?v=a');await settle();
 // Toolbar button.
 const off=await t.call({type:'translation',on:false},{});await settle();
 assert.equal(off.text.on,false);
 assert.equal(t.appCapturing(),false);
 assert.equal((await t.health()).running,false);
 assert.equal((await t.health()).translationOn,false);
 assert.equal(t.tabMessages.at(-1).running,false);
 assert.equal(t.tabMessages.at(-1).item,null);
 // Nothing comes back by itself while translation is off.
 t.navigate(7,'https://www.youtube.com/watch?v=b');await settle();
 assert.equal((await t.health()).running,false);
 // On again, then the floating window's close button turns it off in the App.
 await t.call({type:'translation',on:true},{});await settle();
 assert.equal((await t.health()).running,true);
 t.appOff();
 t.desktopEvent({event:'translation-state',on:false});
 t.desktopEvent({event:'shared-ended',subscription:t.requests.filter(r=>r.op==='browser-claim').at(-1).subscription});await settle();
 assert.equal((await t.health()).running,false);
 assert.equal((await t.health()).translationOn,false);
 assert.equal(t.stored.ytCcEnabled,true);
});
