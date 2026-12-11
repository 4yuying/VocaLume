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
import * as policy from '../translation-policy.mjs';

const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
const offscreen={url:'chrome-extension://test/offscreen.html'};
const tab={tab:{id:7}};

function load({settings,NativeClient,timers,clock,sendMessage=async()=>({ok:true}),updates=[]}){
 let listener;
 class Clock extends Date {static now(){return clock?clock.now:Date.now();}}
 const chrome={storage:{local:{get:async()=>({recordedCaptions:[],...settings}),set:async()=>{}}},
  tabs:{sendMessage:async(_,m)=>updates.push(structuredClone(m)),onRemoved:{addListener(){}}},
  offscreen:{hasDocument:async()=>true},tabCapture:{getMediaStreamId:async()=>'stream'},
  runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listener=f},sendMessage}};
 const context={...cloudApi,...taiwanChinese,...youtubeGlossary,chrome,RecordingQueue,ResultGate,CueCursor,...policy,
  URLSearchParams,AbortSignal,AbortController,Date:Clock,fetch:()=>new Promise(()=>{})};
 if(NativeClient)context.NativeClient=NativeClient;
 if(timers){
  let sequence=0;
  context.setTimeout=(fn,delay)=>{timers.set(++sequence,{fn,delay});return sequence;};
  context.clearTimeout=id=>timers.delete(id);
 }
 vm.runInNewContext(source,context);
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));
 return {call,updates};
}
const TIMER_DRIFT_MS=50;
const fire=(timers,delay)=>{
 // Delays are measured from real time, so a busy test run can arm one a few ms early.
 const entry=[...timers.entries()].find(([,timer])=>timer.delay<=delay&&timer.delay>delay-TIMER_DRIFT_MS);
 assert.ok(entry,`a ${delay} ms timer is armed (armed: ${[...timers.values()].map(t=>t.delay)})`);
 timers.delete(entry[0]);entry[1].fn();
};

test('record mode drops a partial preview when the recognizer rejects its final',async()=>{
 let session;
 const {call}=load({settings:{subtitleSettings:{captionMode:'record'}},
  sendMessage:async m=>{if(m.type==='offscreen-start')session=m.session;return {ok:true};}});
 await call({type:'subtitle-control',action:'start',tabId:7});
 await call({type:'speech-result',session,id:5,partial:true,text:'こんにちは'},offscreen);
 let rows=(await call({type:'subtitles'},tab)).text.items[0].recordingRows;
 assert.equal(rows.length,1);assert.equal(rows[0].pending,1);assert.equal(rows[0].original,'こんにちは');
 // A rejection for another job leaves the preview alone.
 await call({type:'speech-result',session,id:4,rejected:true,text:''},offscreen);
 assert.equal((await call({type:'subtitles'},tab)).text.items[0].recordingRows.length,1);
 await call({type:'speech-result',session,id:5,rejected:true,text:''},offscreen);
 rows=(await call({type:'subtitles'},tab)).text.items[0].recordingRows;
 assert.deepEqual(rows,[]);
 await call({type:'subtitle-control',action:'stop'});
});

test('record mode expires a partial preview that never receives a final',async()=>{
 let session;const clock={now:10_000};
 const {call}=load({settings:{subtitleSettings:{captionMode:'record'}},clock,
  sendMessage:async m=>{if(m.type==='offscreen-start')session=m.session;return {ok:true};}});
 await call({type:'subtitle-control',action:'start',tabId:7});
 await call({type:'speech-result',session,id:9,partial:true,text:'ありがとう'},offscreen);
 clock.now+=5000;
 assert.equal((await call({type:'subtitles'},tab)).text.items[0].recordingRows.length,1,'still shown while recent');
 clock.now+=2000;
 assert.deepEqual((await call({type:'subtitles'},tab)).text.items[0].recordingRows,[]);
 await call({type:'subtitle-control',action:'stop'});
});

function desktopClient(sourceFor){
 const state={segments:[]};
 state.NativeClient=class {
  constructor(){state.client=this;}
  async request(op,fields){
   if(op!=='decode')return {};
   state.segments.push(fields.segment);
   const text=sourceFor(state.segments.length);
   if(text)this.onEvent({event:'source',segment:fields.segment,text});
   return {text:text||'',pending:true};
  }
 };
 return state;
}
const decode=(call,i)=>call({type:'desktop-request',op:'decode',segment:String(i),utterance:String(i),audio:'test',
 speechAt:Date.now()+i,audioEndAt:Date.now(),final:true},offscreen);

test('single-caption desktop mode skips a stalled head after 8 s when later speech waits',async()=>{
 const timers=new Map(),desktop=desktopClient(n=>'日本語'+n);
 const {call,updates}=load({settings:{speechMode:'desktop',subtitleSettings:{captionMode:'realtime'}},NativeClient:desktop.NativeClient,timers});
 await call({type:'subtitle-control',action:'start',tabId:7});
 await decode(call,0);
 assert.equal(updates.at(-1).item.pending,true,'first sentence shows the pending placeholder');
 await decode(call,1);
 fire(timers,8000);
 const settled=updates.at(-1).item;
 assert.equal(settled.original,'日本語1');
 assert.equal(settled.pending,false,'the placeholder is replaced');
 assert.equal(settled.error,'翻譯未完成');
 fire(timers,2000);
 assert.equal(updates.at(-1).item.original,'日本語2');
 // The next head is watched in turn and has its translation shown when it arrives.
 desktop.client.onEvent({event:'caption',segment:desktop.segments[1],result:{text:'日本語2',translated:'第二句',final:true}});
 assert.equal(updates.at(-1).item.translated,'第二句');
 // A late translation of the skipped sentence does not replace the newer pair.
 desktop.client.onEvent({event:'caption',segment:desktop.segments[0],result:{text:'日本語1',translated:'第一句',final:true}});
 assert.equal(updates.at(-1).item.translated,'第二句');
 await call({type:'subtitle-control',action:'stop'});
 assert.equal(timers.size,0);
});

test('single-caption desktop mode settles a lone stalled sentence after the translation limit',async()=>{
 const timers=new Map(),desktop=desktopClient(()=>'一文だけ');
 const {call,updates}=load({settings:{speechMode:'desktop',subtitleSettings:{captionMode:'realtime'}},NativeClient:desktop.NativeClient,timers});
 await call({type:'subtitle-control',action:'start',tabId:7});
 await decode(call,0);
 assert.equal(updates.at(-1).item.pending,true);
 assert.ok(updates.at(-1).item.expiresAt-Date.now()/1000<=26,'a pending pair no longer lingers for two minutes');
 fire(timers,20000);
 assert.equal(updates.at(-1).item.pending,false);
 assert.equal(updates.at(-1).item.error,'翻譯未完成');
 // A recovered translation still completes it while it is on screen.
 desktop.client.onEvent({event:'caption',segment:desktop.segments[0],result:{text:'一文だけ',translated:'只有一句',final:true}});
 assert.equal(updates.at(-1).item.translated,'只有一句');
 assert.equal(updates.at(-1).item.error,'');
 await call({type:'subtitle-control',action:'stop'});
});

test('single-caption desktop mode skips a head segment that never produced text',async()=>{
 const timers=new Map(),desktop=desktopClient(n=>n===1?'':'次の文');
 const {call,updates}=load({settings:{speechMode:'desktop',subtitleSettings:{captionMode:'realtime'}},NativeClient:desktop.NativeClient,timers});
 await call({type:'subtitle-control',action:'start',tabId:7});
 await decode(call,0);await decode(call,1);
 assert.notEqual(updates.at(-1)?.item?.original,'次の文','the queue waits behind the silent head');
 fire(timers,8000);
 assert.equal(updates.at(-1).item.original,'次の文');
 await call({type:'subtitle-control',action:'stop'});
});

test('record mode desktop rows that never finish become retryable failures instead of pending',async()=>{
 const timers=new Map(),desktop=desktopClient(()=>'終わらない文');
 const {call}=load({settings:{speechMode:'desktop',subtitleSettings:{captionMode:'record'}},NativeClient:desktop.NativeClient,timers});
 await call({type:'subtitle-control',action:'start',tabId:7});
 await decode(call,0);
 let row=(await call({type:'subtitles'},tab)).text.items[0].recordingRows.at(-1);
 assert.equal(row.pending,1);
 fire(timers,30000);
 row=(await call({type:'subtitles'},tab)).text.items[0].recordingRows.at(-1);
 assert.equal(row.pending,0);assert.equal(row.failed,1);
 desktop.client.onEvent({event:'caption',segment:desktop.segments[0],result:{text:'終わらない文',translated:'結束了',final:true}});
 row=(await call({type:'subtitles'},tab)).text.items[0].recordingRows.at(-1);
 assert.equal(row.failed,0);assert.equal(row.translated,'結束了');
 await call({type:'subtitle-control',action:'stop'});
});
