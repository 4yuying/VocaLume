import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';
import {RecordingQueue} from '../recording-queue.mjs';
import {ResultGate} from '../stream-core.mjs';
import {CueCursor} from '../cue-cursor.mjs';
import {TranslationMemo,validateTranslation} from '../translation-policy.mjs';
import {youtubeGlossaryPrefix} from '../youtube-glossary.mjs';

const source=readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
const original='明日は朝から雨が降るので、出かけるときは傘を持っていってください。';
const translation='明天從早上就會開始下雨，所以出門的時候請記得帶傘。';
for(const [initial,next,translated,advanceMs] of [[1,1,'',1000],[1,6,translation,1000],[6,6,'',2000]]){
 test('queued desktop caption, hold '+initial+' to '+next+' seconds',async()=>{
  let now=12000,receive;
  const listeners=[],timers=[];
  const saved={speechMode:'desktop',subtitleSettings:{captionMode:'realtime',holdSeconds:initial}};
  const chrome={
   storage:{local:{get:async()=>saved,set:async()=>{}},onChanged:{addListener:fn=>listeners.push(fn)}},
   tabs:{sendMessage:async()=>{},onRemoved:{addListener(){}}},
   tabCapture:{getMediaStreamId:async()=>'stream'},offscreen:{hasDocument:async()=>true},
   runtime:{getURL:file=>'extension-test/'+file,onMessage:{addListener:fn=>receive=fn},sendMessage:async()=>({ok:true})}
  };
  const replies=[{text:original,translated},{text:'ありがとう。',translated:''}];
  class NativeClient {
   async request(op){
    if(op==='init')return {role:'desktop'};
    assert.equal(op,'decode');
    const cue=replies.shift();
    return cue.translated?cue:{...cue,transcriptionOnly:true,translationEnabled:false};
   }
  }
  vm.runInNewContext(source,{chrome,NativeClient,RecordingQueue,ResultGate,CueCursor,TranslationMemo,validateTranslation,
   youtubeGlossaryPrefix,Date:{now:()=>now},setTimeout:(fn,ms)=>timers.push({fn,ms}),AbortController,AbortSignal});
  const call=(msg,sender={})=>new Promise(resolve=>receive(msg,sender,resolve));
  const current=async()=>(await call({type:'subtitles'},{tab:{id:7}})).text.items[0];
  const decode=segment=>call({type:'desktop-request',op:'decode',segment,speechAt:now,audioEndAt:now,final:true},
   {url:chrome.runtime.getURL('offscreen.html')});
  assert.equal((await call({type:'subtitle-control',action:'start',tabId:7})).ok,true);
  assert.equal((await decode('first')).ok,true);
  const first=await current();
  assert.equal(first.translated,translated);
  assert.equal(first.expiresAt,12+initial);
  now+=250;
  for(const listener of listeners)listener({subtitleSettings:{newValue:{...saved.subtitleSettings,holdSeconds:next}}},'local');
  assert.equal((await decode('next')).ok,true);
  assert.equal((await current()).original,original);
  assert.equal(timers.length,1);
  assert.equal(timers[0].ms,advanceMs-250);
  now+=timers[0].ms;
  timers[0].fn();
  const second=await current();
  assert.equal(second.original,'ありがとう。');
  assert.equal(second.expiresAt,now/1000+next);
 });
}
