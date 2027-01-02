import * as youtubeGlossary from '../youtube-glossary.mjs';
import {NativeCueTimeline} from '../youtube-cue.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as cloudApi from '../cloud-api.mjs';
import * as taiwanChinese from '../taiwan-chinese.mjs';
import * as policy from '../translation-policy.mjs';
import {RecordingQueue} from '../recording-queue.mjs';
import {ResultGate} from '../stream-core.mjs';
import {CueCursor} from '../cue-cursor.mjs';

function setup(speechMode='desktop',waits={},boot) {
 const saved={speechMode,subtitleSettings:{captionMode:'record'},cloudTranslation:cloudApi.apiSettingsUpdate({}, {provider:'openai',model:'configured-model',apiKey:'test-key'})};
 let listener;const calls=[],native=[],changes=[];const state={status:200};
 const chrome={permissions:{contains:async()=>true},storage:{onChanged:{addListener:f=>changes.push(f)},local:{get:async()=>saved,set:async()=>{}}},tabs:{sendMessage:async()=>{},onRemoved:{addListener(){}}},offscreen:{hasDocument:async()=>true},tabCapture:{getMediaStreamId:async()=> 'stream'},runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listener=f},sendMessage:async()=>({ok:true})}};
 class NativeClient {async request(op,fields,timeout){native.push({op,...fields,timeout});if(op==='status')return state.info||{};if(state.paused&&op==='translate')throw Error('TRANSLATION_DISABLED');if(state.nativeDown)throw new Error('Desktop companion disconnected');if(state.nativeGate)await state.nativeGate;return op==='translate'?{text:fields.direction==='zh-ja'?'明日は配信を休みます。':'本機譯文。'}:{model:'test',...(op==='init'&&state.init)};}close(){}}
 const fetch=async(url,options)=>{
  if(new URL(url).hostname==='translate.googleapis.com'){
   calls.push({url,options});
   const query=new URL(url).searchParams;
   const output=state.outputs?.shift()??(query.get('tl')==='en'?'There will be no stream tomorrow.':
    query.get('q').includes('[NAME0]')?'明天不會直播。[NAME0]':'明天不會直播。');
   return {ok:true,json:async()=>[[[output]]]};
  }
  calls.push({url,options,body:JSON.parse(options.body)});
  if(state.waitForPublicFallback){
   await new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));
  }
  const status=state.statuses?.shift()??state.status;
  const content=state.outputs?.shift()??(options.body.includes('明天我')?'明日は配信を休みます。':'明天不會直播。');
  return {ok:status===200,status,json:async()=>({choices:[{finish_reason:'stop',message:{content}}]})};
 };
 if(boot){
  Object.assign(saved,boot.initial);
  boot.offscreen=[];
  chrome.runtime.sendMessage=async m=>{boot.offscreen.push(m.type);return {ok:true};};
  chrome.tabCapture.getMediaStreamId=async()=>{boot.streams.push('request');await boot.streamWait;return 'synthetic';};
  chrome.tabs.get=async()=>{await boot.tabWait;return {url:'https://www.youtube.com/watch?v=synthetic'};};
  chrome.action={setBadgeText:({text})=>boot.badges.push(text)};
  chrome.storage.local.get=async keys=>{
   const snapshot={...saved};
   if(keys==='extensionEnabled'||(Array.isArray(keys)&&keys.length===2&&keys.includes('extensionEnabled')&&keys.includes('translationEnabled'))){
    await boot.wait;
    if(boot.error)throw Error('storage unavailable');
   }
   return snapshot;
  };
  boot.change=patch=>{
   Object.assign(saved,patch);
   const diff=Object.fromEntries(Object.entries(patch).map(([key,newValue])=>[key,{newValue}]));
   for(const notify of changes)notify(diff,'local');
  };
 }
 const source=Object.entries(waits).reduce((text,[name,ms])=>text.replace(new RegExp(`\\b${name}=\\d+`),`${name}=${ms}`),fs.readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,''));
 const internals=vm.runInNewContext(source+'\n({translateCaption,readerTranslation});',{...cloudApi,...youtubeGlossary,...taiwanChinese,...policy,NativeClient,RecordingQueue,ResultGate,CueCursor,NativeCueTimeline,chrome,URLSearchParams,AbortSignal,AbortController,Date,console,setTimeout,clearTimeout,fetch});
 const toggle=value=>{saved.translationEnabled=value;for(const notify of changes)notify({translationEnabled:{newValue:value}},'local');};
 return {toggle,saved,calls,native,state,chrome,...internals,call:(message,sender={})=>new Promise(resolve=>listener(message,sender,resolve))};
}

function coldStart(initial={},error=false){
 const boot={initial,error,badges:[],streams:[]};
 boot.hold=key=>new Promise(resolve=>{boot[key]=resolve;});
 boot.wait=new Promise(resolve=>{boot.release=resolve;});
 const t=setup('desktop',{},boot);
 return {...t,...boot,boot,start:()=>t.call({type:'subtitle-control',action:'start',tabId:7}),
  translate:()=>t.call({type:'translate',text:'明日は配信を休みます。',direction:'ja-zh'}),
  prepare:()=>t.call({type:'prepare-text'},{url:'chrome-extension://test/popup.html'})};
}
const settled=()=>new Promise(resolve=>setImmediate(resolve));
for(const key of ['translationEnabled','extensionEnabled']){
 const other=key==='extensionEnabled'?'translationEnabled':'extensionEnabled';
 test('worker startup keeps a disabled '+key+' when the other switch changes twice',async()=>{
  const t=coldStart({[key]:false});
  t.change({[other]:false});t.change({[other]:true});
  const request=t.translate();
  t.release();
  assert.equal((await request).error,'TRANSLATION_DISABLED');
  assert.equal(t.calls.length,0);assert.equal(t.native.length,0);
  t.change({[key]:true});assert.equal((await t.translate()).ok,true);
  assert.equal(t.calls.length,1);
 });
 test('worker startup honors newer enablement of '+key+' even before the first storage reply',async()=>{
  const t=coldStart({[key]:false});
  t.change({[key]:true});t.release();await settled();
  assert.equal(t.badges.at(-1),'');
  assert.equal((await t.translate()).ok,true);
 });
}
test('a stale startup snapshot cannot clear OFF from the toolbar',async()=>{
 const t=coldStart();
 t.change({extensionEnabled:false});t.release();await settled();
 assert.equal(t.badges.at(-1),'OFF');
 assert.equal((await t.translate()).error,'TRANSLATION_DISABLED');
});
test('popup preparation waits for both switches and drops a cancelled startup',async()=>{
 const t=coldStart();
 await t.prepare();await settled();
 const pending=t.native.length;
 t.change({extensionEnabled:false});t.change({extensionEnabled:true});t.release();await settled();
 assert.equal(pending,0);assert.equal(t.native.length,0);
 await t.prepare();await settled();
 assert.equal(t.native.filter(n=>n.op==='prepare-text').length,1);
});
test('failed power lookup never assumes the master is enabled',async()=>{
 const t=coldStart({},true);
 t.change({translationEnabled:true});t.release();await settled();
 t.change({translationEnabled:false});t.change({translationEnabled:true});
 assert.equal((await t.translate()).error,'TRANSLATION_DISABLED');
 assert.equal(t.calls.length,0);
 t.change({extensionEnabled:true});
 assert.equal((await t.translate()).ok,true);
});
test('master disabled and re-enabled during startup cancels the old capture request',async()=>{
 const t=coldStart();
 const start=t.start();
 t.change({extensionEnabled:false});t.change({extensionEnabled:true});t.release();
 assert.equal((await start).ok,false);
 assert.equal(t.native.some(x=>x.op==='init'),false);
 assert.equal(t.streams.length,0);
 assert.equal((await t.start()).ok,true);
 await t.call({type:'subtitle-control',action:'stop'});
});
for(const phase of ['desktop','stream','youtube']){
 test('disabling master in the '+phase+' handshake cannot start late audio or CC',async()=>{
  const t=coldStart();t.release();await settled();
  const wait=t.hold('resume');
  if(phase==='desktop')t.state.nativeGate=wait;
  if(phase==='stream')t.boot.streamWait=wait;
  if(phase==='youtube'){t.saved.subtitleSettings.captionInput='youtube';t.boot.tabWait=wait;}
  const start=t.start();await settled();
  if(phase==='desktop')assert.ok(t.native.some(x=>x.op==='init'));
  if(phase==='stream')assert.equal(t.streams.length,1);
  t.change({extensionEnabled:false});t.change({extensionEnabled:true});t.boot.resume();
  assert.equal((await start).ok,false);
  assert.equal(t.offscreen.includes('offscreen-start'),false);
  if(phase==='desktop')assert.equal(t.streams.length,0);
  assert.equal((await t.call({type:'health'})).text.running,false);
  assert.equal((await t.start()).ok,true);
  await t.call({type:'subtitle-control',action:'stop'});
 });
}
test('explicit provider handles reading and writing even with desktop speech selected; no native/cloud fallback',async()=>{
 const t=setup();
 for(const priority of [false,true]){
  const result=await t.call({type:'translate',text:'明日は配信を休みます。',direction:'ja-zh',priority});
  assert.equal(result.ok,true,result.error);assert.equal(result.text,'明天不會直播。');
 }
 const draft=await t.call({type:'make-draft',text:'明天我不會直播。',direction:'zh-ja'});
 assert.equal(draft.ok,true,draft.error);assert.equal(draft.text.draft,'明日は配信を休みます。');assert.match(draft.text.mode,/OpenAI/);
 assert.equal(t.native.length,0);assert(t.calls.every(c=>c.url==='https://api.openai.com/v1/chat/completions'));
});

test('Japanese messages and Japanese drafts use the on-device model first',async()=>{
 const t=setup('browser');
 delete t.saved.cloudTranslation;
 for(const priority of [false,true]){
  const read=await t.call({type:'translate',text:'明日は配信を休みます。',direction:'ja-zh',priority});
  assert.equal(read.text,'本機譯文。',read.error);
 }
 const draft=await t.call({type:'make-draft',text:'明天我不會直播。',direction:'zh-ja'});
 assert.equal(draft.text.draft,'明日は配信を休みます。',draft.error);
 assert.match(draft.text.mode,/本機/);
 assert.equal(t.calls.length,0,'nothing leaves the device');
});

test('messages fall back at once, and stop asking, while the desktop app is unavailable',async()=>{
 const t=setup('browser');
 delete t.saved.cloudTranslation;
 t.state.nativeDown=true;t.state.outputs=['明天有會議。','明天也有會議。'];
 const first=await t.call({type:'translate',text:'明日は会議があります。',direction:'ja-zh'});
 assert.equal(first.text,'明天有會議。',first.error);
 const asked=t.native.length;
 assert(asked>0);
 const second=await t.call({type:'translate',text:'明日も会議があります。',direction:'ja-zh'});
 assert.equal(second.text,'明天也有會議。',second.error);
 assert.equal(t.native.length,asked);
});

test('other language pairs ask the on-device model first and use Google when its answer is unusable',async()=>{
 // Arrange: the test model answers in Chinese, which an English reading cannot use.
 const t=setup('browser');
 delete t.saved.cloudTranslation;

 // Act
 const result=await t.call({type:'translate',text:'明日は配信を休みます。',direction:'ja-en'});

 // Assert
 assert.equal(result.ok,true,result.error);
 assert.equal(result.text,'There will be no stream tomorrow.');
 assert(t.native.length>0);
 assert(t.native.every(request=>request.direction==='ja-en'));
 assert.equal(t.calls.length,1);
 assert.equal(new URL(t.calls[0].url).searchParams.get('tl'),'en');
});

test('pages, titles and subtitles use the on-device model first in both speech modes',async()=>{
 for(const speechMode of ['browser','desktop']){
  // Arrange
  const t=setup(speechMode);
  delete t.saved.cloudTranslation;

  // Act
  const page=await t.readerTranslation('明日は配信を休みます。','ja-zh',[],false);
  const subtitle=await t.readerTranslation('来週も配信します。','ja-zh',[],true);
  const title=await t.call({type:'translate',text:'今夜は雑談します。',direction:'ja-zh',priority:true});

  // Assert
  assert.equal(page,'本機譯文。');
  assert.equal(subtitle,'本機譯文。');
  assert.equal(title.text,'本機譯文。',title.error);
  assert.equal(t.calls.length,0,'nothing leaves the device');
 }
});

test('a slow on-device model is waited for instead of sending reading text elsewhere',async()=>{
 // Arrange
 const t=setup('browser');
 delete t.saved.cloudTranslation;
 let loaded;t.state.nativeGate=new Promise(resolve=>{loaded=resolve;});

 // Act
 const message=t.call({type:'translate',text:'明日は会議があります。',direction:'ja-zh'});
 const draft=t.call({type:'make-draft',text:'今夜は雑談します。',direction:'ja-zh'});
 await new Promise(resolve=>setTimeout(resolve,20));
 loaded();

 // Assert
 assert.equal((await message).text,'本機譯文。');
 await draft;
 assert.equal(t.native.length,2);
});

test('desktop local mode reports failure without sending page text or drafts to a public service',async()=>{
 // Arrange
 const t=setup('desktop');
 delete t.saved.cloudTranslation;
 t.state.nativeDown=true;t.state.outputs=['明天有會議。'];

 // Act
 await assert.rejects(t.readerTranslation('明日は会議があります。','ja-zh',[],false),/disconnected/);
 const draft=await t.call({type:'make-draft',text:'明天我不會直播。',direction:'zh-ja'});
 assert.equal(draft.ok,false);
 assert.equal(t.calls.length,0);
});

test('changing the chosen model invalidates reading and draft caches; API failure stays visible',async()=>{
 const t=setup();const message={type:'translate',text:'明日は配信を休みます。',direction:'ja-zh'};
 await t.call(message);await t.call(message);assert.equal(t.calls.length,1);
 t.saved.cloudTranslation=cloudApi.apiSettingsUpdate(t.saved,{provider:'openai',model:'another-model',apiKey:''});
 await t.call(message);assert.equal(t.calls.length,2);assert.equal(t.calls[1].body.model,'another-model');
 t.state.status=401;
 const bad=await t.call({...message,text:'来週の配信はお休みです。'});
 assert.equal(bad.ok,false);assert.match(bad.error,/401/);assert.equal(t.native.length,0);assert.equal(t.calls.length,3);
});

test('a temporary failure or invalid output is retried with the same selected provider',async()=>{
 for(const failure of [{statuses:[503,200]},{outputs:['wrong language','明天不會直播。']}]){
  const t=setup();Object.assign(t.state,failure);
  const message={type:'translate',text:'明日は配信を休みます。',direction:'ja-zh'};
  const result=await t.call(message);
  assert.equal(result.ok,true,result.error);assert.equal(result.text,'明天不會直播。');
  assert.equal(t.calls.length,2);
  assert(t.calls.every(call=>call.url==='https://api.openai.com/v1/chat/completions'));
  assert.equal(t.native.length,0);
 }
});

test('browser caption translation uses the selected provider but desktop speech keeps its local route',async()=>{
 const browser=setup('browser');assert.equal(await browser.translateCaption('明日は配信を休みます。',undefined,'ja-zh'),'明天不會直播。');assert.equal(browser.calls.length,1);
 const desktop=setup('desktop');assert.equal(await desktop.translateCaption('明日は配信を休みます。',undefined,'ja-zh'),'本機譯文。');assert.equal(desktop.calls.length,0);assert.equal(desktop.native.length,1);
});

test('a browser draft reuses a validated public caption without another network or native request',async()=>{
 const t=setup('browser');
 delete t.saved.cloudTranslation;
 t.state.nativeDown=true;
 const source='明日は配信を休みます。';
 assert.equal(await t.translateCaption(source,undefined,'ja-zh'),'明天不會直播。');
 const draft=await t.call({type:'make-draft',text:source,direction:'ja-zh'});
 assert.equal(draft.ok,true,draft.error);
 assert.equal(draft.text.draft,'明天不會直播。');
 assert.equal(t.calls.length,1);
 for(const call of t.calls){
  const url=new URL(call.url);
  assert.equal(url.hostname,'translate.googleapis.com');
  assert.equal(url.searchParams.get('sl'),'ja');
  assert.equal(url.searchParams.get('tl'),'zh-TW');
  assert.equal(url.searchParams.get('q'),source);
  assert(call.options.signal instanceof AbortSignal);
 }
});

test('the public cache does not bypass draft protection for standalone laughter',async()=>{
 const t=setup('browser');
 delete t.saved.cloudTranslation;
 const source='明日は配信を休みます。ww';
 await t.translateCaption(source,undefined,'ja-zh');
 const draft=await t.call({type:'make-draft',text:source,direction:'ja-zh'});
 assert.equal(draft.ok,true,draft.error);
 assert.equal(draft.text.draft,'明天不會直播。ww');
 assert.equal(t.calls.length,2);
 assert.equal(new URL(t.calls[0].url).searchParams.get('q'),source);
 assert.equal(new URL(t.calls[1].url).searchParams.get('q'),'明日は配信を休みます。[NAME0]');
});

test('an automatic Japanese draft can finish through public fallback while a legacy provider stalls',async()=>{
 const t=setup('browser');
 delete t.saved.cloudTranslation;
 t.saved.nvidiaKey='test-key';
 t.state.waitForPublicFallback=true;
 t.state.nativeDown=true;
 const draft=await t.call({type:'make-draft',text:'明日は配信を休みます。',direction:'ja-zh'});
 assert.equal(draft.ok,true,draft.error);
 assert.equal(draft.text.draft,'明天不會直播。');
 assert.match(draft.text.mode,/一般機翻/);
 assert.equal(t.calls.length,2);
 assert.equal(new URL(t.calls[0].url).hostname,'integrate.api.nvidia.com');
 assert.equal(new URL(t.calls[1].url).hostname,'translate.googleapis.com');
 assert.equal(t.calls[0].options.signal.aborted,true);
});

test('connection test accepts only the popup and uses fixed sample text without taking page input',async()=>{
 const t=setup();const message={type:'translation-provider-test',text:'private page content'};
 for(const sender of [{url:'https://page.example'},{url:'chrome-extension://test/popup.html',tab:{id:1}}]){
  const result=await t.call(message,sender);assert.equal(result.ok,false);assert.equal(t.calls.length,0);
 }
 const result=await t.call(message,{url:'chrome-extension://test/popup.html'});assert.equal(result.ok,true,result.error);
 assert.equal(t.calls.length,1);assert.equal(t.calls[0].body.messages[1].content,'今日は楽しい一日です。');
});

test('explicit and public Japanese drafts both normalize to Taiwan Traditional Chinese',async()=>{
 for(const provider of ['explicit','public']){
  const t=setup('browser');
  if(provider==='public')delete t.saved.cloudTranslation;
  t.state.nativeDown=true;
  t.state.outputs=['明天的广播晚上九点开始。'];
  const result=await t.call({type:'make-draft',text:'明日の配信は夜九時から始まります。',direction:'ja-zh'});
  assert.equal(result.ok,true,result.error);
  assert.equal(result.text.draft,'明天的直播晚上九點開始。');
  assert.equal(t.calls.length,1);
 }
});

test('public captions isolate reference-dependent results from an identical source without context',async()=>{
 const t=setup('browser');
 delete t.saved.cloudTranslation;
 t.state.outputs=['稍後廣播。','稍後廣播。'];
 const source='あとで配信します。';
 const reference='YouTubeのライブ配信を見てください。';
 assert.equal(await t.translateCaption(source,undefined,'ja-zh',t.saved,[],true,reference),'稍後直播。');
 assert.equal(await t.translateCaption(source,undefined,'ja-zh',t.saved),'稍後廣播。');
 assert.equal(await t.translateCaption(source,undefined,'ja-zh',t.saved,[],true,reference),'稍後直播。');
 assert.equal(t.calls.length,2);
 assert(t.calls.every(call=>new URL(call.url).searchParams.get('q')===source));
});

test('configured cloud receives a separate caption reference and only translates the current source',async()=>{
 const t=setup('browser');
 t.state.outputs=['稍後直播。'];
 const current='あとで配信します。',previousSource='YouTubeで生配信を始めます。';
 assert.equal(await t.translateCaption(current,undefined,'ja-zh',t.saved,[],true,previousSource),'稍後直播。');
 const messages=t.calls[0].body.messages;
 assert.match(messages[0].content,/Return only the translation of current/);
 assert.deepEqual(JSON.parse(messages[1].content),{previousSource,current});
});

test('browser captions lock streaming terms for public translation and tidy the Chinese',async()=>{
 // Arrange: Google reads an unlocked 赤スパ as 紅溫泉 and leaves the thanks after a marker.
 const t=setup('browser');
 delete t.saved.cloudTranslation;
 t.state.outputs=['[NAME0] 謝謝'];
 // Act
 const result=await t.translateCaption('赤スパありがとう',undefined,'ja-zh');
 // Assert
 assert.equal(new URL(t.calls[0].url).searchParams.get('q'),'[NAME0]ありがとう');
 assert.equal(result?.text??result,'謝謝紅色SC');
});

test('browser captions leave a bare 配信 unlocked for the livestream wording',async()=>{
 // Arrange
 const t=setup('browser');
 delete t.saved.cloudTranslation;
 // Act
 await t.translateCaption('明日は配信を休みます。',undefined,'ja-zh');
 // Assert
 assert.equal(new URL(t.calls[0].url).searchParams.get('q'),'明日は配信を休みます。');
});

test('desktop pause never routes to another provider and a fresh request can recover',async()=>{
 for(const engine of ['browser','desktop']){
  const t=setup(engine);delete t.saved.cloudTranslation;t.state.paused=true;
  const msg={type:'translate',text:'明日は海まで行きます。',direction:'ja-zh'};
  assert.equal((await t.call(msg)).error,'TRANSLATION_DISABLED');
  assert.equal((await t.call({type:'health'})).text.desktopPaused,true);
  assert.equal(t.calls.length,0);
  t.state.paused=false;
  assert.equal((await t.call(msg)).text,'本機譯文。');
  assert.equal((await t.call({type:'health'})).text.desktopPaused,false);
 }
});
test('off aborts network and invalidates a pending native call across off-on',async()=>{
 const t=setup('desktop');delete t.saved.cloudTranslation;
 let done;t.state.nativeGate=new Promise(resolve=>done=resolve);
 const msg={type:'translate',text:'ここで集合しましょう。',direction:'ja-zh'};
 const work=t.call(msg);await new Promise(resolve=>setImmediate(resolve));
 assert.equal(t.native.length,1);t.toggle(false);
 for(const type of ['translate','make-draft','recording-retry']){
  assert.equal((await t.call({...msg,type})).error,'TRANSLATION_DISABLED');
 }
 await assert.rejects(t.readerTranslation(msg.text,msg.direction,[],true),/TRANSLATION_DISABLED/);
 assert.equal(t.native.length,1);t.toggle(true);done();
 assert.equal((await work).error,'TRANSLATION_DISABLED');
 assert.equal((await t.call(msg)).text,'本機譯文。');
 const cloud=setup();cloud.state.waitForPublicFallback=true;
 const pending=cloud.call(msg);await new Promise(resolve=>setImmediate(resolve));
 cloud.toggle(false);assert.equal(cloud.calls[0].options.signal.aborted,true);
 assert.equal((await pending).ok,false);assert.equal(cloud.calls.length,1);
});
test('the capture document gets ready while the App answers, and closes when the App has its own captions',async()=>{
 for(const role of ['desktop','shared']){
  let release;const t=setup('desktop'),sent=[],closed=[];
  t.state.nativeGate=new Promise(resolve=>{release=resolve;});
  t.chrome.runtime.sendMessage=async m=>{if(m.type?.startsWith('offscreen-'))sent.push(m.type);return {ok:true};};
  t.chrome.offscreen.closeDocument=async()=>{closed.push(1);};
  Object.defineProperty(t.state,'init',{get:()=>({role,subscription:t.native.findLast(x=>x.op==='init').subscription})});
  const started=t.call({type:'subtitle-control',action:'start',tabId:7});
  for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(sent,['offscreen-prepare']);
  release();
  assert.equal((await started).ok,true);
  for(let i=0;i<4;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(sent.slice(0,2),role==='desktop'?['offscreen-prepare','offscreen-start']:['offscreen-prepare']);
  assert.equal(closed.length,role==='shared'?1:0);
 }
});
test('the popup keeps saying that models load until the recognizer is ready',async()=>{
 for(const loading of [true,false]){
  const t=setup('desktop');t.state.init=loading?{role:'desktop',loading:true}:{role:'desktop'};
  assert.equal((await t.call({type:'subtitle-control',action:'start',tabId:7})).ok,true);
  const status=async()=>(await t.call({type:'health'})).text.modelStatus;
  assert.match(await status(),loading?/正在載入桌面模型/:/正在擷取分頁聲音/);
  const session=(await t.call({type:'health'})).text;assert.equal(session.running,true);
 }
});
test('an old companion receives no ASR init or decode while off, a capable companion gets only original text',async()=>{
 for(const capable of [false,true]){
  const t=setup();delete t.saved.cloudTranslation;
  const sender={url:'chrome-extension://test/offscreen.html'};
  const decode=()=>t.call({type:'desktop-request',op:'decode',segment:'sample',final:true,audio:'synthetic'},sender);
  t.state.info=capable?{supportsTranscriptionOnly:true,translationEnabled:true}:{};
  t.toggle(false);
  const start=await t.call({type:'subtitle-control',action:'start',tabId:7});
  if(!capable){assert.match(start.error,/更新桌面/);assert.ok(!t.native.some(x=>['init','decode'].includes(x.op)));continue;}
  assert.equal(start.ok,true,start.error);
  assert.equal(t.native.find(x=>x.op==='init').translationEnabled,false);
  assert.equal((await decode()).text.translated,'');
  assert.equal(t.native.find(x=>x.op==='decode').translationEnabled,false);
  t.toggle(true);await decode();
  assert.equal(t.native.filter(x=>x.op==='init').at(-1).translationEnabled,true);
  assert.equal(t.native.filter(x=>x.op==='decode').length,2);
  // Only the first request may be answered before the models are loaded.
  assert.deepEqual(t.native.filter(x=>x.op==='init').map(x=>x.early),[true,undefined]);
  // A model may first download on resume, or during an offscreen restart.
  await t.call({type:'desktop-request',op:'init'},sender);
  assert.deepEqual(t.native.filter(x=>x.op==='init').map(x=>x.timeout),Array(3).fill(15*60_000));
  assert.deepEqual(t.native.filter(x=>x.op==='decode').map(x=>x.timeout),[60_000,60_000]);
  let release;t.state.nativeGate=new Promise(resolve=>release=resolve);
  const pending=decode();t.toggle(false);
  const fresh=decode();release();
  assert.equal((await pending).text.translated,'');
  await fresh;
  assert.equal(t.native.filter(x=>x.op==='decode').at(-1).translationEnabled,false);
  assert.equal(t.calls.length,0);
  await t.call({type:'subtitle-control',action:'stop'});
 }
});
