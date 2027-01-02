import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';

const path = new URL('../background.js', import.meta.url);
const source = fs.readFileSync(path, 'utf8');
const imports = [...source.matchAll(/^import \{([^}]+)\} from '([^']+)';$/gm)];
const bindings = Object.fromEntries((await Promise.all(imports.map(async ([, names, specifier]) => {
 const module = await import(new URL(specifier, path));
 return names.split(',').map(name => name.trim()).map(name => [name,module[name]]);
}))).flat());

function captureFixture({desktop = false, history, holdSeconds, subtitleSettings = {captionMode:history?'record':'realtime'}} = {}) {
 let listener, now = Date.now();
 const requests = [], updates = [], nativeOps = [], changes = [];
 class Clock extends Date {
  static now() { return now; }
 }
 const chrome = {
  storage:{onChanged:{addListener:f=>changes.push(f)},local:{get:async()=>({
   subtitleSettings:{holdSeconds,...subtitleSettings,captionInput:'youtube'},
   speechMode:desktop?'desktop':'browser'
  }),set:async()=>{}}},
  tabs:{
   get:async()=>({url:'https://www.youtube.com/watch?v=fixture'}),
   sendMessage:async(_,message)=>updates.push(structuredClone(message)),
   onRemoved:{addListener(){}}
  },
  runtime:{
   getURL:p=>'chrome-extension://test/'+p,
   onMessage:{addListener:f=>listener=f},
   sendMessage:async message=>{throw Error('Unexpected '+message.type);}
  }
 };
 class NativeClient {
  request(op,params){
   nativeOps.push({op,params});
   return Promise.resolve({text:'來看直播了，謝謝你。'});
  }
 }
 vm.runInNewContext(source.replace(/^import .*;\n/gm,''),{
  ...bindings,RecordingQueue:class extends bindings.RecordingQueue {
   constructor(options) { super({...options,history}); }
  },NativeClient,chrome,URLSearchParams,AbortSignal,AbortController,Date:Clock,
  setTimeout,clearTimeout,performance,console,
  fetch:(url,{signal})=>new Promise(resolve=>requests.push({
   source:new URL(url).searchParams.get('q'), signal,
   respond:text=>resolve({ok:true,json:async()=>[[[text]]]}),
  })),
 });
 const sender={tab:{id:7},frameId:0,url:'https://www.youtube.com/watch?v=fixture'};
 const call=(message,from=sender)=>new Promise(resolve=>listener(message,from,resolve));
 const settle=()=>new Promise(resolve=>setImmediate(resolve));
 const native=async (text,revision=updates.at(-1)?.nativeRevision,advance=0)=>{
  now+=advance;
  const result=await call({type:'native-caption',text,rolling:true,nativeRevision:revision});
  await settle();
  return result;
 };
 const power=enabled=>changes.forEach(f=>f({translationEnabled:{newValue:enabled}},'local'));
 return {call,native,nativeOps,requests,updates,settle,power,advance:ms=>{now+=ms;}};
}

test('an unset or unrecognized caption mode starts with the single pair shown in the popup',async()=>{
 for(const subtitleSettings of [{},{fontSize:28},{captionMode:'unknown'}]){
  const {call,native,power}=captureFixture({subtitleSettings});
  assert.equal((await call({type:'subtitle-control',action:'start',tabId:7})).ok,true);
  assert.equal((await call({type:'health'})).text.captionMode,'realtime');
  power(false);
  await native('前の動画です。');
  const [item]=(await call({type:'subtitles'})).text.items;
  assert.equal(item.original,'前の動画です。');
  assert.equal(item.recordingRows,undefined);
  await call({type:'subtitle-control',action:'stop'});
 }
});

for(const record of [false,true])test('a CC heartbeat across translation switches is not a new cue: '+(record?'record':'realtime'),async()=>{
 const saved=new Map();
 const history=record?{
  restore:async()=>({entries:[],failed:0}),
  write:async rows=>{for(const row of rows)saved.set(row.key,{...row});return rows.length;},
  export:async()=>[...saved.values()]
 }:undefined;
 const {call,native,power,requests,settle}=captureFixture({history,holdSeconds:1});
 const rows=async()=>{
  const items=(await call({type:'subtitles'})).text.items;
  return Array.from(record?items[0].recordingRows:items,row=>row.original);
 };
 const text='前の動画です。';
 assert.equal((await call({type:'subtitle-control',action:'start',tabId:7})).ok,true);
 await native(text);
 assert.deepEqual(await rows(),[text]);
 assert.equal(requests.length,1);
 for(const enabled of [false,true]){
  power(enabled);
  await native(text,undefined,700);
  assert.deepEqual(await rows(),[]);
 }
 requests[0].respond('舊字幕。');
 await settle();
 assert.equal(requests.length,1);
 assert.deepEqual(await rows(),[]);
 if(record)assert.equal((await call({type:'recording-export'})).text.length,1);
 await native('');
 await native(text,undefined,700);
 assert.deepEqual(await rows(),[text]);
 if(record)assert.equal((await call({type:'recording-export'})).text.length,2);
 requests[1]?.respond('重新說的同一句。');
 await settle();
 await call({type:'subtitle-control',action:'stop'});
});

test('rolling capture sends one translation for a growing cue and discards old work after a timeline reset',async()=>{
 const fixture=captureFixture();
 const {call,native,requests,updates,settle}=fixture;
 assert.equal((await call({type:'subtitle-control',action:'start',tabId:7})).ok,true);
 const initialRevision=updates.at(-1).nativeRevision;
 for(const text of ['配信に','配信に来て','配信に来てくれて'])await native(text,initialRevision,200);
 assert.equal(requests.length,0);
 await native('配信に来てくれてありがとう。',initialRevision,200);
 await native('配信に来てくれてありがとう。',initialRevision,700);
 assert.deepEqual(requests.map(request=>request.source),['配信に来てくれてありがとう。']);
 const old=requests[0];

 const revision=initialRevision+1;
 assert.equal((await call({type:'subtitle-reset',nativeRevision:revision})).ok,true);
 assert.equal(updates.at(-1).item,null);
 assert.equal(updates.at(-1).nativeRevision,revision);
 assert.equal((await native('前の動画です。',initialRevision)).ok,false);
 await native('新しい動画です。',revision);
 assert.equal(requests.length,2);
 requests[1].respond('這是新影片。');
 await settle();
 old.respond('這是上一部影片。');
 await settle();
 const current=(await call({type:'subtitles'})).text.items[0];
 assert.equal(current.translated,'這是新影片。');
 assert.equal(updates.some(update=>update.nativeRevision===revision&&update.item?.translated==='這是上一部影片。'),false);
 await call({type:'subtitle-control',action:'stop'});
});

test('desktop YouTube CC translates text without starting or stopping a desktop audio session',async()=>{
 const {call,native,nativeOps}=captureFixture({desktop:true});
 assert.equal((await call({type:'subtitle-control',action:'start',tabId:7})).ok,true);
 assert.deepEqual(nativeOps,[]);
 await native('配信に来てくれてありがとう。');
 assert.equal((await call({type:'subtitles'})).text.items[0].translated,'來看直播了，謝謝你。');
 await call({type:'subtitle-control',action:'stop'});
 assert.deepEqual(nativeOps.map(call=>call.op),['translate']);
 assert.equal(nativeOps[0].params.liveCaption,true);
});

test('record mode follows a YouTube seek while late translations stay in the export only',async()=>{
 const saved=new Map();
 const history={
  restore:async()=>({entries:[],failed:0}),
  write:async rows=>{for(const row of rows)saved.set(row.key,{...row});return rows.length;},
  export:async()=>[...saved.values()]
 };
 const {call,native,updates,requests,settle}=captureFixture({history});
 assert.equal((await call({type:'subtitle-control',action:'start',tabId:7})).ok,true);
 const first=updates.at(-1).nativeRevision;
 const rows=async()=> (await call({type:'subtitles'})).text.items[0].recordingRows;
 await native('前の動画です。',first);
 assert.equal((await rows())[0].original,'前の動画です。');
 assert.equal((await call({type:'subtitle-reset',nativeRevision:first+1})).ok,true);
 assert.equal((await rows()).length,0);
 assert.equal((await native('古い動画です。',first)).ok,false);
 await native('新しい動画です。',first+1);
 requests[0].respond('這是上一部影片。');
 await settle();
 requests[1].respond('這是新影片。');
 await settle();
 const visible=await rows();
 assert.deepEqual(Array.from(visible,r=>r.translated),['這是新影片。']);
 assert.deepEqual((await call({type:'recording-export'})).text.map(r=>r.translated),['這是上一部影片。','這是新影片。']);
 await call({type:'subtitle-control',action:'stop'});
});

test('record overlay expires independently of history, polling and late translations',async()=>{
 const saved=new Map();
 const history={
  restore:async()=>({entries:[],failed:0}),
  write:async rows=>{for(const row of rows)saved.set(row.key,{...row});return rows.length;},
  export:async()=>[...saved.values()]
 };
 const {call,native,advance,requests,settle}=captureFixture({history,holdSeconds:6});
 await call({type:'subtitle-control',action:'start',tabId:7});
 const view=async()=> (await call({type:'subtitles'})).text.items[0];
 await native('前の動画です。');
 const first=await view();
 assert.equal(first.recordingRows.length,1);
 advance(5900);
 assert.equal((await view()).expiresAt,first.expiresAt);
 advance(101);
 assert.equal((await view()).recordingRows.length,0);
 requests[0].respond('上一部影片。');
 await settle();
 assert.equal((await view()).recordingRows.length,0);
 await native('新しい動画です。');
 assert.deepEqual(Array.from((await view()).recordingRows,r=>r.original),['新しい動画です。']);
 requests[1].respond('新影片。');
 await settle();
 assert.equal((await call({type:'recording-export'})).text.length,2);
 await call({type:'subtitle-control',action:'stop'});
 assert.equal(await view(),undefined);
});

for(const delay of [700,1001,20001])test('translation after a CC gap respects its display deadline while still running: '+delay,async()=>{
 const {call,native,requests,settle,updates,advance}=captureFixture({holdSeconds:1});
 await call({type:'subtitle-control',action:'start',tabId:7});
 await native('前の動画です。');
 await native('');
 const view=async()=> (await call({type:'subtitles'})).text.items[0];
 const shown=await view();
 assert.equal(shown.original,'前の動画です。');
 assert.equal(requests.length,1);
 advance(delay);
 const before=updates.length;
 if(delay>=1000)assert.equal(await view(),undefined);
 requests[0].respond('上一部影片。');
 await settle();
 if(delay<1000){
  assert.equal((await view()).translated,'上一部影片。');
 }else{
  assert.equal(await view(),undefined);
  assert.equal(updates.length,before);
 }
 const health=(await call({type:'health'})).text;
 assert.equal(health.running,true);
 if(delay>=20000)assert.match(health.lastError,/逾時/u);
 await call({type:'subtitle-control',action:'stop'});
});

test('single caption expires while pending even with repeated CC, and stop rejects late delivery',async()=>{
 const {call,native,requests,settle,updates,advance}=captureFixture({holdSeconds:1});
 await call({type:'subtitle-control',action:'start',tabId:7});
 await native('前の動画です。');
 const view=async()=> (await call({type:'subtitles'})).text.items[0];
 assert.ok(await view());
 await native('前の動画です。',undefined,800);
 advance(201);
 assert.equal(await view(),undefined);
 await call({type:'subtitle-control',action:'stop'});
 requests[0].respond('上一部影片。');
 await settle();
 assert.equal(await view(),undefined);
 assert.equal(updates.at(-1).item,null);
});
