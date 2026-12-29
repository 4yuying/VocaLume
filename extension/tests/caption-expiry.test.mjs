import * as youtubeGlossary from '../youtube-glossary.mjs';
import {NativeCueTimeline} from '../youtube-cue.mjs';
import * as cloudApi from '../cloud-api.mjs';
import * as taiwanChinese from '../taiwan-chinese.mjs';
import {RecordingQueue} from '../recording-queue.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {CueCursor} from '../cue-cursor.mjs';
import {ResultGate} from '../stream-core.mjs';
import * as policy from '../translation-policy.mjs';
test('identical ASR does not extend expiry; later utterance can repeat; native end clears pending results',async()=>{
 let listener,session,now=Date.now(),finish;const updates=[];
 class Clock extends Date{static now(){return now;}}
 const chrome={storage:{local:{set:async()=>{},get:async()=>({subtitleSettings:{holdSeconds:3,captionMode:'realtime'}})}},tabs:{sendMessage:async(id,m)=>updates.push(m),onRemoved:{addListener(){}}},offscreen:{hasDocument:async()=>true},tabCapture:{getMediaStreamId:async()=> 'stream'},runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listener=f},sendMessage:async m=>{if(m.type==='offscreen-start')session=m.session;return{ok:true};}}};
 const fetch=()=>new Promise(resolve=>finish=()=>resolve({ok:true,json:async()=>[[['今天的天氣']]]}));
 const src=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(src,{...cloudApi,...youtubeGlossary,...taiwanChinese,RecordingQueue,chrome,ResultGate,CueCursor,NativeCueTimeline,...policy,URLSearchParams,AbortSignal,AbortController,Date:Clock,console,fetch});
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));const flush=()=>new Promise(r=>setTimeout(r,0));
 const say=(id,final=false)=>listener({type:'speech-result',session,id,final,text:'こんにちは'},{url:'chrome-extension://test/offscreen.html'},()=>{});
 const current=async()=> (await call({type:'subtitles'},{tab:{id:7}})).text.items;
 await call({type:'subtitle-control',action:'start',tabId:7});say(1);await flush();
 const first=(await current())[0];assert.equal(first.expiresAt,now/1000+3);
 now+=2000;say(1);await flush();assert.equal((await current())[0].expiresAt,first.expiresAt);
 now+=1000;assert.equal((await current()).length,0,'silence clears after three seconds');
 const before=updates.length;
 say(1,true);await flush();
 assert.equal(updates.length,before,'confirming the same translated pair cannot reopen it');
 assert.equal((await current()).length,0);
 say(2);await flush();assert.equal((await current()).length,1,'a new utterance may repeat the same word');
 const sender={tab:{id:7},frameId:0,url:'https://www.youtube.com/watch?v=test'};
 await call({type:'native-caption',cue:{key:'cue-1',language:'ja',text:'今日の天気ですね',startAt:now-200,observedAt:now}},sender);await flush();
 await call({type:'native-caption',cue:null},sender);finish();await flush();
 assert.equal((await current()).some(item=>item.source==='native'),false,'late translation cannot resurrect ended native cue');
 now+=800;
 await call({type:'native-caption',cue:{key:'cue-2',language:'ja',text:'今日の天気ですね',startAt:now-200,observedAt:now}},sender);await flush();
 assert.equal((await current())[0]?.original,'今日の天気ですね','the same CC can return after an explicit gap');
 now+=700;finish();await flush();
 assert.ok((await current())[0]?.translated,'the new occurrence accepts its own translation');
 await call({type:'subtitle-control',action:'stop'});
});

async function browserCaptions(){
 let listener,session;const requests=[],updates=[],deadlines=[];
 let now=Date.now();
 class Clock extends Date{static now(){return now;}}
 const signalTools={any:signals=>AbortSignal.any(signals),timeout:ms=>{
  const controller=new AbortController();
  deadlines.push({ms,controller});
  return controller.signal;
 }};
 const chrome={
  storage:{local:{set:async()=>{},get:async()=>({subtitleSettings:{captionMode:'realtime'}})}},
  tabs:{sendMessage:async(_id,message)=>updates.push(message),onRemoved:{addListener(){}}},
  offscreen:{hasDocument:async()=>true},tabCapture:{getMediaStreamId:async()=> 'stream'},
  runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listener=f},
   sendMessage:async m=>{if(m.type==='offscreen-start')session=m.session;return{ok:true};}},
 };
 const fetch=async(_url,{signal})=>new Promise((resolve,reject)=>{
  requests.push({signal,complete:()=>resolve({ok:true,json:async()=>[[['今天下雨了']]]})});
  signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
 });
 const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(source,{...cloudApi,...youtubeGlossary,...taiwanChinese,RecordingQueue,chrome,ResultGate,CueCursor,NativeCueTimeline,
  ...policy,URLSearchParams,AbortSignal:signalTools,AbortController,Date:Clock,console,fetch});
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 const cue=(id,text,extra)=>call({type:'speech-result',session,id,text,audioEndAt:now-10,
  speechEndAt:now-500,...extra},{url:'chrome-extension://test/offscreen.html'});
 await call({type:'subtitle-control',action:'start',tabId:7});
 return {call,cue,requests,updates,deadlines,tick,advance:ms=>{now+=ms;}};
}

test('a changed ASR word retires only superseded previews, including one waiting for a slot',async()=>{
 const {call,cue,requests,updates,tick}=await browserCaptions();
 const preview=async(id,text)=>{await cue(id,text,{provisional:true,stableText:text});await tick();};
 await preview(1,'今朝は晴れました。');
 await preview(2,'今日は晴れ');
 await preview(2,'今日は晴れていた');
 assert.equal(requests.length,2);
 assert.equal(requests[1].signal.aborted,false,'a growing prefix remains useful');
 const correction='今日は雨が降っていました。';
 await cue(2,correction,{partial:true,provisional:true});await tick();
 assert.equal(requests[1].signal.aborted,false,'a partial token stream cannot revoke a full reading');
 await cue(2,correction,{provisional:true,stableText:'今日は'});await tick();
 assert.equal(requests[0].signal.aborted,false);
 assert.equal(requests[1].signal.aborted,true);
 assert.equal(requests.length,2,'the contradicted waiting revision never starts');
 assert.equal(updates.at(-1).item.original,correction);
 await cue(2,correction,{final:true});await tick();
 assert.equal(requests.length,3);
 requests[2].complete();await tick();
 assert.equal(updates.at(-1).item.translated,'今天下雨了');
 await call({type:'subtitle-control',action:'stop'});
});

test('a waiting preview that has expired never starts a request',async()=>{
 const {call,cue,requests,tick,advance}=await browserCaptions();
 for(const text of ['今日は雨','今日は雨が降って','今日は雨が降っていました。']){
  await cue(1,text,{provisional:true,stableText:text});await tick();
 }
 assert.equal(requests.length,2);
 advance(3001);requests[0].complete();await tick();
 assert.equal(requests.length,2);
 await call({type:'subtitle-control',action:'stop'});
});

test('an expired browser preview stays hidden but its first final pair can still appear',async()=>{
 const {call,cue,requests,updates,tick,advance}=await browserCaptions();
 const text='今日は雨が降りました。';
 await cue(1,text,{provisional:true,stableText:text});await tick();
 const before=updates.length;
 advance(3001);requests[0].complete();await tick();
 assert.equal(updates.length,before);
 await cue(1,text,{final:true});await tick();
 assert.equal(requests.length,1,'reuse the completed translation');
 assert.equal(updates.at(-1).item.translated,'今天下雨了');
 assert.equal(updates.at(-1).item.final,true);
 await call({type:'subtitle-control',action:'stop'});
});

test('browser token drafts do not compete with finals, including an identical promoted cue',async()=>{
 const {call,cue,requests,updates,deadlines,tick}=await browserCaptions();
 const draft='今日は雨が降っていました。';
 await cue(1,draft,{partial:true,provisional:true});await tick();
 assert.equal(requests.length,0);
 assert.equal(updates.at(-1).item.original,draft);
 await cue(1,draft,{final:true});await tick();
 assert.equal(requests.length,1);
 requests[0].complete();await tick();
 const health=(await call({type:'health'})).text.diagnostics;
 assert.equal(health.browserFinals.received,1);
 assert.equal(health.browserFinals.translated,1);
 assert.equal(health.deliveryMetrics.speechEndToTranslationMs.count,1);
 assert.equal(updates.at(-1).item.translated,'今天下雨了');

 for(const [id,text] of [[2,'明日の東京は晴れるでしょう。'],[3,'今夜は雪が降るでしょう。'],[4,'今日は夕方に雨が降っていました。']]){
  await cue(id,text,{provisional:true,stableText:text});await tick();
 }
 assert.equal(requests.length,3,'the third preview is waiting');
 await cue(4,'今日は夕方に雨が降っていました。',{final:true});await tick();
 assert.equal(requests[1].signal.aborted,true);
 assert.equal(requests[2].signal.aborted,true);
 assert.equal(requests.length,4,'the promoted final bypasses the waiting preview');
 requests[3].complete();await tick();
 assert.equal(updates.at(-1).item.speechId,4);

 await cue(5,'今朝は大雨でした。',{final:true});await tick();
 assert.equal(requests.length,5);
 deadlines.findLast(d=>d.ms===3000).controller.abort(new DOMException('Deadline reached','TimeoutError'));
 await tick();assert.equal(requests.length,6,'a timed-out final gets one independent attempt');
 assert.equal(requests[5].signal.aborted,false);
 requests[5].complete();await tick();
 assert.equal(updates.at(-1).item.speechId,5);
 assert.equal((await call({type:'health'})).text.diagnostics.browserFinals.failed,0);

 await cue(6,'山の近くは雨です。',{final:true});await tick();
 await cue(7,'海の近くは雨でした。',{final:true});await tick();
 assert.equal(requests.length,8,'both final requests run concurrently');
 requests[7].complete();await tick();
 assert.equal(updates.at(-1).item.speechId,5,'a faster reply waits for the preceding final');
 const beforeOrderedDelivery=updates.length;
 requests[6].complete();await tick();
 assert.deepEqual(updates.slice(beforeOrderedDelivery).map(message=>message.item.speechId),[6,7]);
 assert.equal((await call({type:'health'})).text.diagnostics.browserFinals.superseded,0);
 await call({type:'subtitle-control',action:'stop'});
});
