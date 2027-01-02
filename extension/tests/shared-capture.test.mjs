import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as cloud from '../cloud-api.mjs';
import * as policy from '../translation-policy.mjs';
import * as taiwan from '../taiwan-chinese.mjs';
import * as youtubeGlossary from '../youtube-glossary.mjs';
import {RecordingQueue} from '../recording-queue.mjs';
import {ResultGate} from '../stream-core.mjs';
import {CueCursor} from '../cue-cursor.mjs';
import {NativeCueTimeline} from '../youtube-cue.mjs';

function setup(speechMode, respond, lifecycle={}) {
 let listener,client,removed,tabCaptures=0,requests=0;
 let created=0,closed=0,nativeClosed=0,exists=lifecycle.existing!==false;
 const timers=new Map();
 const captureTimer=(callback,delay)=>{
  if(!lifecycle.enabled||![10000,15000].includes(delay))return queueMicrotask(callback);
  const timer=Symbol();timers.set(timer,{delay,callback});return timer;
 };
 const operations=[],offscreen=[],updates=[],prepares=[],changes=[];
 const chrome={storage:{onChanged:{addListener:fn=>changes.push(fn)},local:{
   get:async()=>({speechMode,...(lifecycle.languages&&{languageSettings:lifecycle.languages}),subtitleSettings:{captionMode:'realtime',...lifecycle.settings}}),set:async values=>lifecycle.store?.(values)}},
  tabs:{get:async()=>({url:'https://www.youtube.com/watch?v=test'}),onRemoved:{addListener:fn=>removed=fn},sendMessage:async(_tab,event)=>updates.push(event)},
  offscreen:{hasDocument:async()=>exists,
   ...(lifecycle.enabled&&{createDocument:async()=>{if(lifecycle.create)await lifecycle.create();exists=true;created++;},closeDocument:async()=>{exists=false;closed++;}})},
  tabCapture:{getMediaStreamId:async()=>{tabCaptures++;if(lifecycle.failTabCapture)throw Error('Tab capture failed');return lifecycle.stream?.()??"stream";}},
  runtime:{getURL:path=>'chrome-extension://test/'+path,onMessage:{addListener:f=>listener=f},
   // Getting ready captures nothing and may happen before the App says who listens.
   sendMessage:async message=>{if(message.type==='offscreen-prepare')prepares.push(message);else offscreen.push(message);return {ok:true};}}};
 class NativeClient{
  constructor(){client=this;}
  async request(op,fields){if(lifecycle.enabled)this.port={};operations.push({op,fields});return respond(this,op,fields);}
  cancelTranslations(){return this.request('cancel-translation',{launch:false});}
  close(){this.port=null;nativeClosed++;}
 }
 const source=readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(source,{...cloud,...policy,...taiwan,...youtubeGlossary,NativeClient,RecordingQueue,ResultGate,CueCursor,NativeCueTimeline,
  chrome,AbortSignal,AbortController,URLSearchParams,Date:lifecycle.clock??Date,console,setTimeout:captureTimer,clearTimeout:timer=>timers.delete(timer),
  fetch:async()=>{requests++;return {ok:true,json:async()=>[[['明天的廣播將於晚上9點開始。']]]};}});
 return {
  power:enabled=>changes.forEach(fn=>fn({translationEnabled:{newValue:enabled}},'local')),
  removeTab:id=>removed(id),operations,offscreen,updates,prepares,get created(){return created;},get closed(){return closed;},get nativeClosed(){return nativeClosed;},
  async runTimers(delay){for(const [id,timer] of [...timers])if(timer.delay===delay){timers.delete(id);timer.callback();}await Promise.resolve();await Promise.resolve();},
  get client(){return client;},get tabCaptures(){return tabCaptures;},get requests(){return requests;},
  call:(message,sender={})=>new Promise(resolve=>listener(message,sender,resolve))
 };
}

function finalCue(subscription, timestamp, translated, revision=0) {
 return {event:'shared-caption',subscription,result:{sourceLanguage:'ja',targetLanguage:'zh',
  text:'明日の配信',translated,timestamp,revision,correction:revision>0}};
}

for(const mode of ['desktop','browser']){
 test(mode+' reuses the matching App session, without a second audio or translation request',async()=>{
  let selected;
  const state=setup(mode,(client,op,fields)=>{
   if(op==='release-capture')return {stopped:true};
   if(op==='translate')return {text:'明天的廣播將於晚上9點開始。'};
   selected=fields.subscription;
   client.onEvent(finalCue(selected,100,'明天的直播'));
   return {role:'shared',subscription:selected};
  });
  const start=await state.call({type:'subtitle-control',action:'start',tabId:7});
  assert.equal(start.text.role,'shared');
  assert.equal(state.tabCaptures,0);
  assert.equal(state.offscreen.length,0);
  assert.equal(state.requests,0);
  assert.equal(state.updates.at(-1).item.translated,'明天的直播');
  const native=await state.call({type:'native-caption',rolling:true,nativeRevision:state.updates.at(-1).nativeRevision,text:'違う字幕です。'},
   {tab:{id:7},frameId:0,url:'https://www.youtube.com/watch?v=test'});
  assert.equal(native.ok,false);
  state.client.onEvent(finalCue(selected,100,'明天的直播修正',2));
  state.client.onEvent(finalCue(selected,100,'過期修正',1));
  state.client.onEvent(finalCue('old-session',101,'不能顯示'));
  assert.equal(state.updates.at(-1).item.translated,'明天的直播修正');
  const draft=await state.call({type:'make-draft',direction:'ja-zh',text:'明日の配信は午後九時に始まります。'});
  assert.equal(draft.ok,true,draft.error);
  assert.equal(draft.text.draft,'明天的直播將於晚上9點開始。');
  assert.equal(state.requests,0,'a draft uses the on-device model in both modes');
  await state.call({type:'subtitle-control',action:'stop'});
  assert.deepEqual(state.operations.map(item=>item.op),
   mode==='browser'?['browser-claim','translate','release-capture']:['init','translate','release-capture']);
  assert.equal(state.updates.at(-1).item,null);
 });
}

for(const [mode,speechSource,role] of [['desktop','yue','shared'],['browser','ja','shared'],['desktop','ja','incompatible']]){
 test(mode+' video sound only refuses a '+role+' App capture and can retry on another tab',async()=>{
  let appActive=true;
  const state=setup(mode,(client,op,{subscription})=>{
   if(op!=='init'&&op!=='browser-claim')return {stopped:true};
   if(!appActive)return {role:mode};
   if(role==='incompatible')return {role,reason:'audio-source'};
   const cue=finalCue(subscription,100,'另一個分頁');
   cue.result.sourceLanguage=speechSource;
   client.onEvent(cue);
   return {role,subscription};
  },{languages:{speechSource,speechTarget:'zh'},settings:{captionInput:'player',captionMode:'record'}});
  const start=tabId=>state.call({type:'subtitle-control',action:'start',tabId});
  const blocked=await start(7);
  assert.equal(blocked.ok,false);
  assert.match(blocked.error,/僅影片聲音/);
  assert.deepEqual(state.operations.map(m=>m.op),[mode==='desktop'?'init':'browser-claim','release-capture']);
  const [claim,release]=state.operations;
  assert.equal(claim.fields.sourceLanguage,speechSource);
  assert.ok(claim.fields.subscription);
  assert.equal(release.fields.subscription,claim.fields.subscription);
  assert.equal(state.updates.some(m=>m.item),false);
  assert.equal((await state.call({type:'recording-export'})).text.length,0);
  assert.equal(state.offscreen.length,0);
  appActive=false;
  assert.equal((await start(8)).ok,true);
  const opened=state.offscreen.find(m=>m.type==='offscreen-start');
  assert.ok(opened.playerAudio&&opened.tabId===8&&opened.sourceLanguage===speechSource);
  assert.notEqual(opened.session,claim.fields.subscription);
  assert.equal(state.tabCaptures,0);
  await state.call({type:'subtitle-control',action:'stop'});
 });
}

for(const captionMode of ['realtime','record'])test('YouTube navigation advances only the mirror view: '+captionMode,async()=>{
 const state=setup('desktop',(_client,op,{subscription})=>op==='init'?{role:'shared',subscription}:{},
  {settings:{captionMode}});
 const sender={tab:{id:7},frameId:0,url:'https://www.youtube.com/watch?v=new'};
 await state.call({type:'subtitle-control',action:'start',tabId:7});
 const {subscription}=state.operations[0].fields;
 const emit=(time,text,revision=0)=>state.client.onEvent(finalCue(subscription,time,text,revision));
 const rows=async()=>{
  const {items}=(await state.call({type:'subtitles'},sender)).text;
  return Array.from(captionMode==='record'?items[0].recordingRows:items,x=>x.translated);
 };
 for(let i=1;i<=4;i++)emit(i,'舊字幕'+i);
 assert.equal((await rows()).length,captionMode==='record'?4:1);
 const revision=state.updates.at(-1).nativeRevision+1;
 const reset=await state.call({type:'subtitle-reset',nativeRevision:revision},sender);
 assert.equal(reset.text.nativeRevision,revision);
 assert.equal(state.updates.at(-1).nativeRevision,revision);
 assert.deepEqual(await rows(),[]);
 emit(4,'過期更正',1);
 assert.deepEqual(await rows(),[]);
 emit(5,'新的字幕');
 assert.equal(state.updates.at(-1).nativeRevision,revision);
 assert.deepEqual(await rows(),['新的字幕']);
 assert.equal((await state.call({type:'subtitle-reset',nativeRevision:revision},sender)).ok,false);
 if(captionMode==='record'){
  const saved=(await state.call({type:'recording-export'})).text;
  assert.equal(saved.length,5);assert.equal(saved[3].translated,'過期更正');
 }
 await state.call({type:'subtitle-control',action:'stop'});
 assert.equal(state.tabCaptures,0);assert.equal(state.offscreen.length,0);
 assert.deepEqual(state.operations.map(m=>m.op),['init','release-capture']);
 assert.equal(state.operations.at(-1).fields.subscription,subscription);
});

test('a stopped tab cannot stop twice when it closes or when the next tab starts',async()=>{
 let hidden=0;
 const state=setup('browser',()=>({role:'browser',coordinated:true}),{
  enabled:true,store:values=>{if(values.captionsHidden)hidden++;}
 });
 await state.call({type:'subtitle-control',action:'start',tabId:7});
 await state.call({type:'subtitle-control',action:'stop'});
 assert.equal((await state.call({type:'health'})).text.captureTabId,null);
 state.removeTab(7);
 await state.call({type:'subtitle-control',action:'start',tabId:8});
 assert.equal(hidden,1);
 assert.equal(state.updates.filter(m=>m.running===false).length,1);
 assert.equal(state.operations.filter(m=>m.op==='release-capture').length,1);
 assert.equal((await state.call({type:'health'})).text.captureTabId,8);
 await state.call({type:'subtitle-control',action:'stop'});
 assert.equal(hidden,2);
});

test('a completed App claim skips VAD preparation when the document opens late',async()=>{
 let release;
 const pending=new Promise(resolve=>release=resolve);
 const t=setup('desktop',(_client,op,{subscription})=>op==='init'?{role:'shared',subscription}:{},
  {enabled:true,existing:false,create:()=>pending});
 assert.equal((await t.call({type:'subtitle-control',action:'start',tabId:7})).text.role,'shared');
 release();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(t.prepares.length,0);assert.equal(t.tabCaptures,0);
 assert.equal(t.created,1);assert.equal(t.closed,1);
 await t.call({type:'subtitle-control',action:'stop'});
});

test('a rejected claim can finish opening its document after the next tab starts CC',async()=>{
 let release;
 const pending=new Promise(resolve=>release=resolve);
 const settings={captionInput:'audio'};
 const t=setup('browser',(_client,op)=>op==='browser-claim'?{role:'incompatible',reason:'audio-source'}:{},
  {enabled:true,existing:false,settings,create:()=>pending});
 const start=tabId=>t.call({type:'subtitle-control',action:'start',tabId});
 assert.equal((await start(7)).ok,false);
 await t.runTimers(10000);
 settings.captionInput='youtube';
 assert.equal((await start(8)).ok,true);
 release();await new Promise(resolve=>setImmediate(resolve));
 await t.runTimers(10000);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(t.created,1);assert.equal(t.closed,1);assert.equal(t.prepares.length,0);
 assert.equal((await t.call({type:'health'})).text.captureTabId,8);
 await t.call({type:'subtitle-control',action:'stop'});
});

test('an idle capture document closes even if YouTube CC is now running',async()=>{
 const settings={captionInput:'audio'};
 const t=setup('browser',()=>({role:'browser'}),{enabled:true,existing:false,settings});
 const action=action=>t.call({type:'subtitle-control',action,tabId:7});
 assert.equal((await action('start')).ok,true);await action('stop');
 settings.captionInput='youtube';
 assert.equal((await action('start')).ok,true);await t.runTimers(10000);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(t.created,1);assert.equal(t.closed,1);assert.equal(t.prepares.length,1);
 assert.equal((await t.call({type:'health'})).text.captureRole,'youtube');
 await action('stop');
});

for(const captionMode of ['realtime','record'])test('mirror translation resumes once without replaying previous rows: '+captionMode,async()=>{
 let enabled=true;
 const t=setup('desktop',(_client,op,fields)=>{
  if(op==='init')return {role:'shared',subscription:fields.subscription};
  if(op==='cancel-translation')enabled=false;
  if(op==='resume-shared'){enabled=true;return {resumed:true};}
  return {};
 },{enabled:true,settings:{captionMode}});
 const action=action=>t.call({type:'subtitle-control',action,tabId:7});
 assert.equal((await action('start')).text.role,'shared');
 const {subscription}=t.operations[0].fields;
 const emit=i=>t.client.onEvent(finalCue(subscription,i,enabled?'譯文'+i:''));
 const rows=async()=>{
  const {items}=(await t.call({type:'subtitles'},{tab:{id:7}})).text;
  return Array.from(captionMode==='record'?items[0].recordingRows:items,x=>x.translated);
 };
 emit(1);assert.deepEqual(await rows(),['譯文1']);
 t.power(false);assert.deepEqual(await rows(),[]);
 emit(2);assert.deepEqual(await rows(),['']);
 const before=t.updates.length;
 t.power(true);t.power(true);await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(await rows(),[]);
 assert.ok(t.updates.slice(before).every(m=>m.item===null));
 emit(3);assert.deepEqual(await rows(),['譯文3']);
 assert.deepEqual(t.operations.map(m=>m.op),['init','cancel-translation','resume-shared']);
 const resume=t.operations.at(-1).fields;
 assert.ok(resume.subscription===subscription&&resume.translationEnabled===true&&resume.launch===false);
 assert.equal(t.tabCaptures,0);assert.equal(t.offscreen.length,0);
 if(captionMode==='record')assert.equal((await t.call({type:'recording-export'})).text.length,3);
 await action('stop');
 assert.equal(t.operations.filter(m=>m.op==='release-capture').length,1);
});

for(const captionMode of ['realtime','record'])test('the App can transcribe while the extension translation switch stays on: '+captionMode,async()=>{
 const t=setup('desktop',(_client,op,{subscription})=>op==='init'?{role:'shared',subscription}:{},
  {settings:{captionMode}});
 assert.equal((await t.call({type:'subtitle-control',action:'start',tabId:7})).text.role,'shared');
 const {subscription}=t.operations[0].fields;
 const cue=finalCue(subscription,100,'');
 const before=t.updates.length;
 t.client.onEvent(cue);
 assert.equal(t.updates.length,before);
 cue.result.transcriptionOnly=true;
 t.client.onEvent(cue);
 t.client.onEvent(cue);
 assert.equal(t.updates.length,before+1);
 const current=()=>captionMode==='record'?t.updates.at(-1).item.recordingRows.at(-1):t.updates.at(-1).item;
 assert.equal(current().original,cue.result.text);assert.equal(current().translated,'');
 t.client.onEvent(finalCue(subscription,101,'明天的直播'));
 assert.equal(current().translated,'明天的直播');
 if(captionMode==='record')assert.equal((await t.call({type:'recording-export'})).text.length,2);
 assert.equal(t.tabCaptures,0);assert.equal(t.requests,0);
 assert.deepEqual(t.operations.map(m=>m.op),['init']);
 await t.call({type:'subtitle-control',action:'stop'});
});

test('the browser can finish a pending mirror claim across off/on without claiming twice',async()=>{
 let responded,deliver;
 const sent=new Promise(resolve=>responded=resolve);
 const t=setup('browser',(_client,op,{subscription})=>{
  if(op==='browser-claim')return new Promise(resolve=>{
   deliver=()=>resolve({role:'shared',subscription});
   responded();
  });
  if(op==='resume-shared')return {resumed:true};
  return {};
 },{enabled:true});
 const start=t.call({type:'subtitle-control',action:'start',tabId:7});
 await sent;
 t.power(false);t.power(true);
 deliver();
 assert.equal((await start).text.role,'shared');
 assert.deepEqual(t.operations.map(m=>m.op),['browser-claim','cancel-translation','resume-shared']);
 assert.equal(t.operations.at(-1).fields.subscription,t.operations[0].fields.subscription);
 assert.equal(t.tabCaptures,0);
 await t.call({type:'subtitle-control',action:'stop'});
 assert.equal(t.operations.filter(m=>m.op==='release-capture').length,1);
});

test('a late mirror resume rejection cannot stop the next tab',async()=>{
 let reject;
 const pending=new Promise((_,fail)=>reject=fail);
 const t=setup('desktop',(_client,op,fields)=>{
  if(op==='init')return {role:'shared',subscription:fields.subscription};
  if(op==='resume-shared')return pending;
  return {};
 },{enabled:true});
 const action=(action,tabId)=>t.call({type:'subtitle-control',action,tabId});
 assert.equal((await action('start',7)).text.role,'shared');
 t.power(false);t.power(true);
 await action('stop',7);
 assert.equal((await action('start',8)).text.role,'shared');
 reject(Error('old mirror'));await new Promise(resolve=>setImmediate(resolve));
 const h=(await t.call({type:'health'})).text;
 assert.ok(h.running&&h.captureTabId===8&&!h.lastError);
 assert.equal(t.operations.filter(m=>m.op==='release-capture').length,1);
 await action('stop',8);
});

test('an incompatible companion cannot leave a silent mirror running',async()=>{
 const t=setup('desktop',(_client,op,fields)=>{
  if(op==='init')return {role:'shared',subscription:fields.subscription};
  if(op==='resume-shared')throw Error('Unsupported operation');
  return {};
 },{enabled:true});
 await t.call({type:'subtitle-control',action:'start',tabId:7});
 t.power(false);t.power(true);await new Promise(resolve=>setImmediate(resolve));
 const h=(await t.call({type:'health'})).text;
 assert.equal(h.running,false);assert.match(h.lastError,/請更新桌面 App/);
 assert.equal(t.operations.filter(m=>m.op==='release-capture').length,1);
 assert.equal(t.tabCaptures,0);assert.equal(t.offscreen.length,0);
});

test('startup waits for the App claim, and an incompatible source never starts browser audio',async()=>{
 let attempt=0;
 const state=setup('browser',(_client,op)=>{
  if(op==='release-capture')return {stopped:true};
  return ++attempt===1?{role:'starting'}:{role:'incompatible',reason:'audio-source'};
 });
 const result=await state.call({type:'subtitle-control',action:'start',tabId:7});
 assert.equal(result.ok,false);
 assert.match(result.error,/系統音訊/u);
 assert.equal(state.tabCaptures,0);
 assert.equal(state.offscreen.length,0);
 assert.deepEqual(state.operations.map(item=>item.op),['browser-claim','browser-claim','release-capture']);
});

test('shared corrections update in place but cannot renew an expired caption',async()=>{
 let now=100000;
 const clock=class extends Date{static now(){return now;}};
 const state=setup('desktop',(_client,op,{subscription})=>op==='init'?{role:'shared',subscription}:{},{clock});
 await state.call({type:'subtitle-control',action:'start',tabId:7});
 const {subscription}=state.operations[0].fields;
 const emit=(time,value,revision)=>state.client.onEvent(finalCue(subscription,time,value,revision));
 emit(100,'第一版',0);
 const deadline=state.updates.at(-1).item.expiresAt;
 now+=2000;emit(100,'第二版',1);
 assert.equal(state.updates.at(-1).item.translated,'第二版');
 assert.equal(state.updates.at(-1).item.expiresAt,deadline);
 const before=state.updates.length;
 now+=1100;emit(100,'已過期',2);
 assert.equal(state.updates.length,before);
 assert.equal((await state.call({type:'subtitles'},{tab:{id:7}})).text.items.length,0);
 emit(101,'第二版',0);
 assert.equal(state.updates.at(-1).item.id,101);
 await state.call({type:'subtitle-control',action:'stop'});
});

test('unavailable native host preserves standalone browser capture',async()=>{
 const state=setup('browser',()=>{throw Error('Specified native messaging host not found.');});
 assert.equal((await state.call({type:'subtitle-control',action:'start',tabId:7})).text.running,true);
 assert.equal(state.tabCaptures,1);
 assert.equal(state.offscreen[0].type,'offscreen-start');
 assert.equal(state.offscreen[0].mode,'browser');
 await state.call({type:'subtitle-control',action:'stop'});
 assert.deepEqual(state.operations.map(item=>item.op),['browser-claim']);
 assert.equal(state.offscreen[1].type,'offscreen-stop');
});

test('closing the App mirror clears the tab without stopping App or starting a fallback decoder',async()=>{
 let selected;
 const state=setup('browser',(_client,_op,fields)=>{selected=fields.subscription;return {role:'shared',subscription:selected};});
 await state.call({type:'subtitle-control',action:'start',tabId:7});
 state.client.onEvent({event:'shared-ended',subscription:selected});
 assert.equal((await state.call({type:'health'})).text.running,false);
 assert.equal(state.updates.at(-1).item,null);
 assert.equal(state.tabCaptures,0);
 assert.equal(state.offscreen.length,0);
 assert.deepEqual(state.operations.map(item=>item.op),['browser-claim']);
});

test('a pair change ends the mirror without sending a caption or starting another decoder',async()=>{
 let selected;
 const state=setup('desktop',(_client,_op,fields)=>{selected=fields.subscription;return {role:'shared',subscription:selected};});
 await state.call({type:'subtitle-control',action:'start',tabId:7});
 state.client.onEvent({event:'shared-ended',subscription:selected,reason:'language'});
 const status=(await state.call({type:'health'})).text;
 assert.equal(status.running,false);
 assert.match(status.lastError,/語言已變更/u);
 assert.equal(state.tabCaptures,0);
 assert.equal(state.updates.at(-1).item,null);
});

test('a rapid restart retains offscreen and native resources, then an idle stop releases them',async()=>{
 const t=setup('browser',(_client,op)=>op==='browser-claim'?{role:'browser',coordinated:true}:{}, {enabled:true,existing:false});
 const start=()=>t.call({type:'subtitle-control',action:'start',tabId:7});
 const stop=()=>t.call({type:'subtitle-control',action:'stop'});
 assert.equal((await start()).text.running,true);
 assert.equal(t.created,1);
 await stop();assert.equal(t.closed,0);assert.equal(t.nativeClosed,0);
 assert.equal((await start()).text.running,true);
 await t.runTimers(10000);await t.runTimers(15000);
 assert.equal(t.created,1);assert.equal(t.closed,0);assert.equal(t.nativeClosed,0);
 await stop();
 await t.runTimers(10000);await t.runTimers(15000);
 assert.equal(t.closed,1);assert.equal(t.nativeClosed,1);
});

test('a document created after the failed claim and the idle timeout is retired without preloading',async()=>{
 let release;
 const pending=new Promise(resolve=>release=resolve);
 const t=setup('browser',(_client,op)=>op==='browser-claim'?{role:'incompatible',reason:'audio-source'}:{},
  {enabled:true,existing:false,create:()=>pending});
 assert.equal((await t.call({type:'subtitle-control',action:'start',tabId:7})).ok,false);
 await t.runTimers(10000);
 assert.equal(t.created,0);assert.equal(t.closed,0);
 release();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(t.created,1);assert.equal(t.prepares.length,0);
 await t.runTimers(10000);
 assert.equal(t.closed,1);
});

test('a restarted worker or a failed tab capture reclaims the orphaned offscreen document',async()=>{
 const orphan=setup('browser',()=>({}),{enabled:true});
 await Promise.resolve();await orphan.runTimers(10000);assert.equal(orphan.closed,1);
 const failed=setup('browser',()=>({role:'browser'}),{enabled:true,existing:false,failTabCapture:true});
 assert.equal((await failed.call({type:'subtitle-control',action:'start',tabId:7})).ok,false);
 assert.equal(failed.created,1);
 assert.ok(failed.prepares[0].owner);
 assert.equal(failed.offscreen.find(m=>m.type==='offscreen-stop').owner,failed.prepares[0].owner);
 await failed.runTimers(10000);await failed.runTimers(15000);
 assert.equal(failed.closed,1);assert.equal(failed.nativeClosed,1);
});

test('stop and seek keep the audio owner distinct from the rotating caption session',async()=>{
 const state=setup('browser',()=>{throw Error('Specified native messaging host not found.');});
 await state.call({type:'subtitle-control',action:'start',tabId:8});
 const original=state.offscreen.at(-1).session;
 assert.ok(original);
 assert.equal((await state.call({type:'subtitle-reset'},{tab:{id:8},frameId:1})).ok,false);
 assert.equal(state.offscreen.at(-1).type,'offscreen-start');
 for(let i=0;i<2;i++){
  const result=await state.call({type:'subtitle-reset'},{tab:{id:8}});
  assert.ok(result.ok);
  const change=state.offscreen.at(-1);
  assert.equal(change.type,'offscreen-reset');
  assert.equal(change.owner,original);
  assert.notEqual(change.session,original);
 }
 await state.call({type:'subtitle-control',action:'stop'});
 assert.equal(state.offscreen.at(-1).owner,original);
 await state.call({type:'subtitle-control',action:'start',tabId:9});
 assert.notEqual(state.offscreen.at(-1).session,original);
 await state.call({type:'subtitle-control',action:'stop'});
});

test('closing the tab while its stream ID is pending cannot revive the released capture',async()=>{
 let resolveStream,notify;
 const entered=new Promise(resolve=>notify=resolve);
 const state=setup('browser',()=>({role:'browser',coordinated:true}),{enabled:true,
  stream:()=>new Promise(resolve=>{resolveStream=resolve;notify();})});
 const start=state.call({type:'subtitle-control',action:'start',tabId:7});
 await entered;
 state.removeTab(7);
 resolveStream('late');
 assert.equal((await start).ok,false);
 assert.equal(state.offscreen.some(m=>m.type==='offscreen-start'),false);
 assert.equal(state.operations.filter(m=>m.op==='release-capture').length,1);
});

test('a seek releases the original browser claim so the next start is not busy',async()=>{
 let held;
 const state=setup('browser',(_client,op,{subscription})=>{
  if(op==='browser-claim'){
   if(held&&held!==subscription)return {role:'busy'};
   held=subscription;return {role:'browser',coordinated:true};
  }
  if(op==='release-capture'&&held===subscription)held=null;
  return {stopped:true};
 });
 const control=action=>state.call({type:'subtitle-control',action,tabId:7});
 assert.equal((await control('start')).ok,true);
 const original=held;
 for(let i=0;i<2;i++)await state.call({type:'subtitle-reset'},{tab:{id:7}});
 assert.notEqual(state.offscreen.at(-1).session,original);
 await control('stop');
 assert.equal(state.operations.at(-1).fields.subscription,original);
 assert.equal(held,null);
 assert.equal((await control('start')).ok,true);
 await control('stop');
});

test('a pending then rejected display write cannot block audio teardown',async()=>{
 let rejectWrite,notify;
 const entered=new Promise(resolve=>notify=resolve);
 const state=setup('desktop',()=>({role:'desktop'}),{enabled:true,
  store:values=>values.captionsHidden?new Promise((_,reject)=>{rejectWrite=reject;notify();}):undefined});
 assert.equal((await state.call({type:'subtitle-control',action:'start',tabId:7})).text.running,true);
 const owner=state.offscreen.at(-1).session;
 const stop=state.call({type:'subtitle-control',action:'stop'});
 await entered;
 const sent=state.offscreen.filter(m=>m.type==='offscreen-stop');
 rejectWrite(Error('storage unavailable'));
 await stop;
 assert.deepEqual(sent.map(m=>m.owner),[owner]);
 assert.equal(state.operations.filter(m=>m.op==='stop').length,1);
});
