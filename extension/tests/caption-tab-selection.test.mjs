import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source=name=>fs.readFileSync(new URL('../'+name+'.js',import.meta.url),'utf8');
const worker=source('background');
const imports=[...worker.matchAll(/^import \{([^}]+)\} from '([^']+)';$/gm)];
const bindings=Object.fromEntries((await Promise.all(imports.map(async ([,names,path])=>{
 const mod=await import(new URL('../'+path,import.meta.url));
 return names.split(',').map(n=>[n.trim(),mod[n.trim()]]);
}))).flat());
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function event(){
 const handlers=new Set();
 return {addListener:f=>handlers.add(f),removeListener:f=>handlers.delete(f),
  fire(...args){for(const f of handlers)f(...args);},size:()=>handlers.size};
}

// Run the real service worker with synthetic extension events and no real
// capture, network, native transport or model. Control all finishes explicitly.
async function capture({mode='realtime',input='auto',speech='browser',splitAPI=true}={}){
 const tab={id:7,windowId:4,active:true,splitViewId:-1,url:'https://www.youtube.com/watch?v=fixture'};
 const updates=[],operations=[],lookups=[],power=event(),messages=event();
 let now=10000,session,hold;
 class Clock extends Date{static now(){return now;}}
 const tabs={
  onActivated:event(),onUpdated:event(),onRemoved:event(),onAttached:event(),onDetached:event(),
  ...(splitAPI?{SPLIT_VIEW_ID_NONE:-1}:{}),
  async get(id){
   lookups.push(id);
   if(hold){const task=hold;hold=null;return task.promise;}
   return {...tab};
  },
  async sendMessage(id,msg){if(msg.type==='subtitle-update')updates.push({id,...structuredClone(msg)});}
 };
 const chrome={
  tabs,storage:{local:{get:async()=>({translationEnabled:speech==='desktop',speechMode:speech,
   subtitleSettings:{captionInput:input,captionMode:mode,holdSeconds:3}}),set:async()=>{}},onChanged:power},
  runtime:{getURL:s=>'chrome-extension://test/'+s,onMessage:messages,
   sendMessage:async m=>{operations.push(m.type);if(m.type==='offscreen-start')session=m.session;return {ok:true};}},
  tabCapture:{getMediaStreamId:async()=> 'stream'},offscreen:{hasDocument:async()=>true}
 };
 class NativeClient{
  async request(op){
   operations.push(op);
   if(op==='decode')return {text:'今朝は晴れです。',translated:'今天早上是晴天。'};
   return {role:speech};
  }
  close(){}
 }
 vm.runInNewContext(worker.replace(/^import .*;\n/gm,''),{...bindings,NativeClient,chrome,
  URLSearchParams,AbortController,AbortSignal,performance,console,Date:Clock,
  setTimeout:()=>1,clearTimeout(){},fetch:()=>assert.fail('No network')});
 const call=(msg,sender={})=>new Promise(resolve=>messages.fire(msg,sender,resolve));
 const control=async action=>{
  const result=await call({type:'subtitle-control',action,tabId:tab.id});
  assert.equal(result.ok,true,result.error);await tick();
 };
 await control('start');
 const status=async(id=tab.id)=>(await call({type:'subtitles'},{tab:{id}})).text;
 const say=async(id,text)=>{
  await call({type:'speech-result',session,id,text,final:true},{url:chrome.runtime.getURL('offscreen.html')});
  await tick();
 };
 const select=async(active,windowId=tab.windowId)=>{
  if(windowId===tab.windowId)tab.active=active;
  tabs.onActivated.fire({tabId:active?tab.id:8,windowId});await tick();
 };
 return {tab,tabs,control,say,status,updates,operations,lookups,select,Clock,
  decode:()=>call({type:'desktop-request',op:'decode',segment:'test',speechAt:now,audioEndAt:now,final:true},
   {url:chrome.runtime.getURL('offscreen.html')}),
  elapse:ms=>{now+=ms;},
  defer(){
   let resolve,reject;
   const promise=new Promise((done,fail)=>{resolve=done;reject=fail;});
   hold={promise,resolve,reject};return hold;
  },
  set(key,value){power.fire({[key]:{newValue:value}},'local');}};
}

// A real content-script message receiver with a pre-existing test overlay.
// The document remains visible throughout, including when the tab is inactive.
function overlay(Clock){
 const onMessage=event(),reads=[],timers=new Map(),seen=[];
 const body={},location=new URL('https://www.youtube.com/watch?v=fixture'),window={location};
 window.top=window;
 const box={isConnected:true,parentElement:body,dataset:{},classList:{remove(){},toggle(){}},
  setAttribute(){},captionWindow:{render:rows=>seen.push(Array.from(rows,row=>row.original))}};
 const player={classList:{toggle(){},remove(){}}};
 const document={body,documentElement:{},querySelector(q){
  return q==='#jtl-subtitles'?box:q==='#movie_player'?player:null;
 },querySelectorAll:()=>[],addEventListener(){}};
 const chrome={runtime:{id:'test',onMessage,sendMessage(m,reply){
  if(m.type==='subtitles')reads.push(reply);
 }},storage:{local:{get:async()=>({})},onChanged:event()}};
 vm.runInNewContext(['translation-guards','dom-changes','content'].map(source).join('\n'),{
  chrome,window,document,location,console,Date:Clock,MutationObserver:class{observe(){}disconnect(){}},
  setInterval(fn,ms){timers.set(ms,fn);return ms;},clearInterval(ms){timers.delete(ms);},
  setTimeout:()=>1,clearTimeout(){}
 });
 return {push:m=>onMessage.fire(m,{id:'test'}),last:()=>seen.at(-1),timers,
  poll(){timers.get(700)();const respond=reads.at(-1);return async data=>{respond({ok:true,text:data});await tick();};}};
}

for(const mode of ['realtime','record'])test('confirmed away clears the active '+mode+' view and rejects delayed packets',async()=>{
 const c=await capture({mode});
 const ui=overlay(c.Clock);
 const lines=['今朝は晴れです。','昼は雲が出ます。','夜は寒くなります。','明日は暖かいです。'];
 const expected=mode==='record'?lines:lines.slice(-1);
 for(const [i,line] of lines.entries())await c.say(i+1,line);
 const first=c.updates.at(-1);
 ui.push(first);
 assert.deepEqual(ui.last(),expected);
 const old=await c.status(),delayed=ui.poll();
 const deadline=first.item.expiresAt;
 c.elapse(500);
 await c.select(false);
 const away=c.updates.at(-1);
 assert.equal(away.running,true);
 assert.equal(away.item,null);
 ui.push(away);assert.deepEqual(ui.last(),[]);
 ui.push(first);await delayed(old);
 assert.deepEqual(ui.last(),[],'an old push or in-flight poll cannot redraw');
 const hidden=await c.status();
 assert.equal(hidden.running,true);
 assert.equal(hidden.items.length,0);
 assert.equal((await c.status(8)).running,false);
 assert.equal((await c.status(8)).captionView,undefined);
 const pausedPoll=ui.poll();
 await c.select(true);
 const back=c.updates.at(-1);
 assert.equal(back.item.expiresAt,deadline,'showing the tab must not renew a lease');
 ui.push(back);
 await pausedPoll(hidden);ui.push(away);
 assert.deepEqual(ui.last(),expected,'a late clear cannot erase a newer view');
 await c.select(false);ui.push(c.updates.at(-1));
 const count=c.updates.length;
 await c.say(5,'次の予定です。');
 assert.equal(c.updates.length,count,'speech while away cannot redraw');
 assert.equal(c.operations.includes('offscreen-stop'),false);
 assert.ok(c.updates.every(m=>m.id===7));
 assert.equal((await c.status()).items.length,0);
 await c.select(true);ui.push(c.updates.at(-1));
 assert.equal(ui.last().at(-1),'次の予定です。','capture continued in the same session');
 await c.select(false);ui.push(c.updates.at(-1));
 c.elapse(3100);
 await c.select(true);ui.push(c.updates.at(-1));
 assert.deepEqual(ui.last(),[],'expired words cannot return');
 await c.control('stop');
 ui.push(c.updates.at(-1));ui.push(first);
 assert.deepEqual(ui.last(),[]);assert.equal(ui.timers.size,0);
 assert.equal(c.tabs.onActivated.size(),0);
});

test('only the capture tab is read, never the other window or split pane',async()=>{
 const c=await capture();
 await c.say(1,'駅で待ちます。');
 const count=c.updates.length,reads=c.lookups.length;
 await c.select(false,99);
 assert.equal(c.lookups.length,reads);
 for(const split of [1,0,undefined]){
  c.tab.splitViewId=split;
  await c.select(false);
  assert.equal(c.updates.length,count);
  assert.equal((await c.status()).items.length,1);
 }
 c.tab.splitViewId=-1;
 await c.select(false);
 assert.equal(c.updates.at(-1).item,null);
 c.tab.splitViewId=1;
 c.tabs.onUpdated.fire(7,{splitViewId:1});await tick();
 assert.equal(c.updates.at(-1).item.original,'駅で待ちます。');
 assert.ok(c.lookups.every(id=>id===7));
 await c.control('stop');
});

test('late lookups cannot hide a returned or reattached tab, or outlive stop/restart',async()=>{
 const c=await capture();
 await c.say(1,'仕事を終えました。');
 const before=c.updates.length;
 for(const move of [false,true]){
  const slow=c.defer();
  await c.select(false);
  const previous={...c.tab};
  if(move){
   c.tabs.onDetached.fire(7,{oldWindowId:4});
   c.tab.windowId=9;c.tab.active=true;
   c.tabs.onAttached.fire(7,{newWindowId:9});
  }else await c.select(true);
  slow.resolve(previous);await tick();
  assert.equal(c.updates.length,before);
 }
 const old=c.defer();
 await c.select(false);
 const inactive={...c.tab};
 await c.control('stop');
 c.tab.active=true;await c.control('start');
 await c.say(2,'新しい開始です。');
 const count=c.updates.length;
 old.resolve(inactive);await tick();
 assert.equal(c.updates.length,count);
 assert.equal((await c.status()).items[0].original,'新しい開始です。');
 c.set('extensionEnabled',false);await tick();
 assert.equal(c.updates.at(-1).running,false);
 assert.equal(c.tabs.onActivated.size(),0);
 assert.equal(c.tabs.onAttached.size(),0);
 assert.equal(c.tabs.onDetached.size(),0);
});

test('missing split API and capture modes without tabCapture use the original path',async()=>{
 for(const options of [{splitAPI:false},{input:'player'},{input:'youtube'}]){
  const c=await capture(options);
  const count=c.updates.length;
  await c.select(false);
  assert.equal(c.updates.length,count);
  assert.equal(c.tabs.onActivated.size(),0);
  await c.control('stop');
 }
});

test('desktop translation remains available on return without another decode',async()=>{
 const c=await capture({speech:'desktop'});
 await c.select(false);
 assert.equal((await c.decode()).ok,true);
 assert.equal((await c.status()).items.length,0);
 assert.equal(c.updates.at(-1).item,null);
 await c.select(true);
 assert.equal(c.updates.at(-1).item.translated,'今天早上是晴天。');
 assert.equal(c.operations.filter(x=>x==='decode').length,1);
 assert.equal(c.operations.includes('stop'),false);
 await c.control('stop');
});

test('a failed read cannot hide the view or strand it on confirmed return',async()=>{
 const c=await capture();
 await c.say(1,'電車に乗ります。');
 const count=c.updates.length,reads=c.lookups.length;
 const missing=c.defer();
 await c.select(false);
 assert.equal(c.lookups.length,reads+1);
 missing.reject(new Error('unavailable'));await tick();
 assert.equal(c.updates.length,count);
 await c.select(false);
 assert.equal(c.updates.at(-1).item,null);
 const back=c.defer();
 await c.select(true);back.reject(new Error('unavailable'));await tick();
 assert.equal(c.updates.at(-1).item.original,'電車に乗ります。');
 await c.control('stop');
});

test('split entry or window move invalidates a previous pause even if lookup fails',async()=>{
 const c=await capture();
 await c.say(1,'朝に出発します。');
 for(const move of [false,true]){
  c.tab.splitViewId=-1;
  await c.select(false);
  assert.equal(c.updates.at(-1).item,null);
  const pending=c.defer();
  if(move){
   c.tabs.onDetached.fire(7,{oldWindowId:4});
   c.tab.windowId=9;c.tab.active=true;
   c.tabs.onAttached.fire(7,{newWindowId:9});
  }else{
   c.tab.splitViewId=2;
   c.tabs.onUpdated.fire(7,{splitViewId:2});
  }
  pending.reject(new Error('read denied'));await tick();
  assert.equal(c.updates.at(-1).item.original,'朝に出発します。');
 }
 await c.control('stop');
});

for(const edge of ['selected','split','reattached'])test('reload after '+edge+' cannot bury a valid return behind a failed lookup',async()=>{
 const c=await capture({speech:'desktop'});
 await c.select(false);
 assert.equal((await c.decode()).ok,true);
 assert.equal((await c.status()).items.length,0);
 const prior=c.defer();
 if(edge==='selected')await c.select(true);
 if(edge==='split'){
  c.tab.splitViewId=0;
  c.tabs.onUpdated.fire(7,{splitViewId:0});
 }
 if(edge==='reattached'){
  c.tabs.onDetached.fire(7,{oldWindowId:4});
  c.tab.windowId=9;c.tab.active=true;
  c.tabs.onAttached.fire(7,{newWindowId:9});
 }
 const later=c.defer();
 c.tabs.onUpdated.fire(7,{status:'complete'});
 later.reject(new Error('unavailable'));await tick();
 prior.resolve({...c.tab});await tick();
 const next=await c.status();
 assert.equal(next.running,true);
 assert.equal(next.items.length,1,'a new content script can poll without a second tab change');
 assert.equal((await c.decode()).ok,true);
 assert.equal(c.updates.at(-1).item?.translated,'今天早上是晴天。');
 assert.equal(c.operations.includes('stop'),false);
 assert.equal(c.operations.includes('offscreen-stop'),false);
 await c.control('stop');
});

test('reload while still away preserves the pause, return recovers in a fresh document',async()=>{
 const c=await capture();
 await c.say(1,'明日は晴れです。');
 await c.select(false);
 c.tabs.onUpdated.fire(7,{status:'complete'});await tick();
 const state=await c.status();
 assert.equal(state.running,true);
 assert.equal(state.items.length,0);
 const fresh=overlay(c.Clock);
 await c.select(true);
 fresh.push(c.updates.at(-1));
 assert.deepEqual(fresh.last(),['明日は晴れです。']);
 c.elapse(3100);
 await c.say(2,'電車が到着しました。');
 fresh.push(c.updates.at(-1));
 assert.deepEqual(fresh.last(),['電車が到着しました。']);
 assert.equal(c.operations.includes('offscreen-stop'),false);
 await c.control('stop');
});
