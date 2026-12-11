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

/** A fake desktop App reached over native messaging. */
function load(answer){
 let listener,client;const requests=[],updates=[],captured=[];
 class NativeClient {
  constructor(){client=this;}
  async request(op,fields){requests.push({op,...fields});return answer(op,fields,requests);}
 }
 const chrome={
  storage:{local:{get:async()=>({speechMode:'browser',subtitleSettings:{captionMode:'realtime',captionInput:'system'},languageSettings:{speechSource:'ja',speechTarget:'zh'}}),set:async()=>{}}},
  tabs:{sendMessage:async(_,m)=>updates.push(structuredClone(m)),onRemoved:{addListener(){}},get:async id=>({id,url:'https://www.youtube.com/watch?v=x'})},
  offscreen:{hasDocument:async()=>true},
  tabCapture:{getMediaStreamId:async({targetTabId})=>{captured.push(targetTabId);throw new Error('Extension has not been invoked for the current page (see activeTab permission).');}},
  runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listener=f},sendMessage:async()=>({ok:true})}
 };
 vm.runInNewContext(source,{...cloudApi,...taiwanChinese,...youtubeGlossary,chrome,NativeClient,RecordingQueue,ResultGate,CueCursor,...policy,
  URLSearchParams,AbortSignal,AbortController,Date,setTimeout,clearTimeout});
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));
 return {call,requests,updates,captured,event:e=>client.onEvent(e)};
}

test('desktop system audio starts the App capture, shows its captions and never uses tab capture',async()=>{
 let subscription;
 const t=load((op,fields)=>{
  if(op==='system-capture'&&fields.action==='start'){subscription=fields.subscription;return {role:'system',started:true};}
  if(op==='browser-claim')return {role:'shared',subscription:fields.subscription,sourceLanguage:'ja',targetLanguage:'zh'};
  return {stopped:true};
 });
 const started=await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
 assert.equal(started.ok,true);
 assert.equal(started.text.role,'shared');
 assert.equal(t.captured.length,0,'chrome.tabCapture is not used');
 // Subtitle translation turns on in the App first; Chrome then shows its capture.
 assert.deepEqual(t.requests.map(r=>r.op),['translation','system-capture','browser-claim']);
 assert.equal(t.requests[0].action,'on');
 const start=t.requests[1];
 assert.equal(start.action,'start');
 assert.equal(start.sourceLanguage,'ja');assert.equal(start.targetLanguage,'zh');
 assert.equal((await t.call({type:'subtitles'},{tab:{id:7}})).text.running,true);
 // App captions reach this tab's in-player overlay.
 t.event({event:'shared-caption',subscription,result:{text:'こんにちは',translated:'你好。',sourceLanguage:'ja',targetLanguage:'zh',timestamp:10,revision:0}});
 assert.equal(t.updates.at(-1).item.translated,'你好。');
 await t.call({type:'subtitle-control',action:'stop'});
 const tail=t.requests.slice(-2).map(r=>`${r.op}:${r.action||''}`);
 assert.deepEqual(tail,['release-capture:','system-capture:stop'],'releases sharing, then stops the App capture it started');
});

test('a capture already running in the App is shared but not stopped by the extension',async()=>{
 const t=load((op,fields)=>{
  if(op==='system-capture'&&fields.action==='start')return {role:'system',started:false};
  if(op==='browser-claim')return {role:'shared',subscription:fields.subscription,sourceLanguage:'ja',targetLanguage:'zh'};
  return {};
 });
 assert.equal((await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}})).ok,true);
 await t.call({type:'subtitle-control',action:'stop'});
 assert.equal(t.requests.filter(r=>r.op==='system-capture'&&r.action==='stop').length,0);
});

test('desktop system audio never falls back to tab capture and says why it could not start',async()=>{
 const cases=[
  [op=>op==='system-capture'?{role:'incompatible',reason:'audio-source'}:{},'請在桌面 App 的音訊來源選「系統音訊」，再按開始。'],
  [op=>op==='system-capture'?{role:'incompatible',reason:'language'}:{},'桌面 App 的字幕語言和 Chrome 設定不同。請選相同語言後再按開始。'],
  [()=>{throw new Error('Unsupported operation');},'這版 VocaLume 桌面 App 不支援「桌面系統聲音」。請更新桌面 App，或在字幕來源改選其他方式。'],
  [()=>{throw new Error('Specified native messaging host not found.');},'找不到 VocaLume 桌面 App 的連線。請安裝並開啟桌面 App，完成擴充功能連線設定後再試。'],
  [()=>{throw new Error('Desktop audio capture did not start. Open VocaLume and check that System audio is selected.');},'桌面 App 沒有開始系統聲音收音，請開啟 VocaLume 桌面 App 檢查後重試。'],
  [()=>{throw new Error('system-capture timed out');},'VocaLume 桌面 App 沒有回應。請確認桌面 App 已開啟後再試。']
 ];
 for(const [answer,message] of cases){
  const t=load(answer);
  const refused=await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
  assert.equal(refused.ok,false);
  assert.equal(refused.error,message);
  assert.equal(t.captured.length,0,'chrome.tabCapture is never used: '+message);
  assert.equal(t.requests.some(r=>['init','browser-claim'].includes(r.op)),false);
  assert.equal((await t.call({type:'subtitles'},{tab:{id:7}})).text.running,false);
 }
});

test('a capture that started but could not be shared is stopped again, still without tab capture',async()=>{
 const t=load((op,fields)=>{
  if(op==='system-capture')return fields.action==='start'?{role:'system',started:true}:{stopped:true};
  if(op==='browser-claim')throw new Error('browser-claim timed out');
  return {};
 });
 const refused=await t.call({type:'subtitle-control',action:'start'},{tab:{id:7}});
 assert.equal(refused.error,'VocaLume 桌面 App 沒有回應。請確認桌面 App 已開啟後再試。');
 assert.equal(t.captured.length,0);
 assert.deepEqual(t.requests.filter(r=>r.op==='system-capture').map(r=>r.action),['start','stop']);
});
