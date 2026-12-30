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

async function browserCaptions(timers={}){
 let listener,session;const requests=[],updates=[],deadlines=[],changes=[];
 let now=Date.now();
 class Clock extends Date{static now(){return now;}}
 const signalTools={any:signals=>AbortSignal.any(signals),timeout:ms=>{
  const controller=new AbortController();
  deadlines.push({ms,controller});
  return controller.signal;
 }};
 const chrome={
  storage:{onChanged:{addListener:f=>changes.push(f)},local:{set:async()=>{},get:async()=>({subtitleSettings:{captionMode:'realtime'}})}},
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
  ...policy,URLSearchParams,AbortSignal:signalTools,AbortController,Date:Clock,console,fetch,...timers});
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 const cue=(id,text,extra)=>call({type:'speech-result',session,id,text,audioEndAt:now-10,
  speechEndAt:now-500,...extra},{url:'chrome-extension://test/offscreen.html'});
 await call({type:'subtitle-control',action:'start',tabId:7});
 const current=async()=> (await call({type:'subtitles'},{tab:{id:7}})).text.items;
 const power=on=>changes.forEach(f=>f({translationEnabled:{newValue:on}},'local'));
 return {call,cue,requests,updates,deadlines,tick,current,power,Clock,storage:chrome.storage.local,advance:ms=>{now+=ms;}};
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

async function rollingDraft(){
 const browser=await browserCaptions();
 const {cue,requests,updates,tick,advance}=browser;
 const text='今日は雨が降りました。',twice=text+text;
 await cue(1,text,{provisional:true,stableText:text});await tick();
 requests[0].complete();await tick();
 const first=updates.at(-1).item;
 assert.equal(first.translated,'今天下雨了');
 advance(3001);
 const before=updates.length;
 await cue(1,text,{partial:true,provisional:true});await tick();
 assert.equal(updates.length,before,'a token alone cannot reopen the first pair');
 await cue(1,twice,{provisional:true,stableText:text});await tick();
 const draft=updates.at(-1).item;
 assert.notEqual(draft.id,first.id);
 assert.equal(draft.original,text);
 assert.equal(draft.translated,'');
 return {...browser,text,twice,first,draft};
}

test('a rolling final can repeat a delivered sentence once without reviving the old pair',async()=>{
 const {call,cue,requests,updates,tick,text,twice,first,draft}=await rollingDraft();
 await cue(1,text,{partial:true,provisional:true});await tick();
 assert.equal(updates.at(-1).item.id,draft.id,'tokens cannot retract a full draft');
 await cue(1,twice,{final:true});await tick();
 const second=updates.at(-1).item;
 assert.notEqual(second.id,first.id);
 assert.equal(second.id,draft.id,'the final promotes the same new occurrence');
 assert.equal(second.speechId,first.speechId);
 assert.equal(second.original,text);
 assert.equal(second.translated,first.translated);
 assert.equal(second.final,true);
 assert.ok(second.expiresAt>first.expiresAt);
 const shown=updates.length;
 await cue(1,twice,{final:true});await tick();
 assert.equal(updates.length,shown);
 assert.equal(requests.length,1,'the second occurrence reuses the translation');
 await call({type:'subtitle-control',action:'stop'});
});

test('retracting a repeated draft clears it without replaying the expired pair',async()=>{
 const {call,cue,current,updates,tick,text,draft,first}=await rollingDraft();
 const before=updates.length;
 await cue(1,text,{final:true});await tick();
 assert.equal(updates.at(-1).item,null);
 assert.equal(updates.slice(before).some(m=>m.item),false);
 assert.equal((await current()).length,0);
 await cue(1,text,{final:true});await tick();
 assert.equal((await current()).length,0);
 await cue(2,text,{final:true});await tick();
 const [next]=await current();
 assert.ok(next.id>draft.id);
 assert.equal(next.speechId,2);
 assert.equal(next.translated,first.translated);
 await call({type:'subtitle-control',action:'stop'});
});

test('a retraction also cancels the pending cache hit for a repeated preview',async()=>{
 const {call,cue,current,updates,tick,text,twice}=await rollingDraft();
 const before=updates.length;
 await Promise.all([cue(1,twice,{provisional:true,stableText:twice}),cue(1,text,{final:true})]);
 await tick();
 assert.equal(updates.slice(before).some(m=>m.item),false);
 assert.equal((await current()).length,0);
 await call({type:'subtitle-control',action:'stop'});
});

test('a published clipped prefix cannot renew or duplicate an earlier pair',async()=>{
 for(const repeat of [false,true]){
  const {call,cue,current,requests,tick,advance,text,twice}=await rollingDraft();
  await cue(1,twice,{provisional:true,stableText:twice});await tick();
  const [second]=await current();
  advance(100);
  const prefix=(repeat?text:'')+'今日は雨が';
  await cue(1,prefix,{provisional:true,stableText:prefix});await tick();
  requests[1].complete();await tick();
  assert.equal((await current())[0].original,prefix);
  await cue(1,repeat?twice:text,{final:true});await tick();
  assert.equal(requests.length,2);
  const rows=await current();
  if(repeat){
   assert.equal(rows[0].id,second.id);
   assert.equal(rows[0].expiresAt,second.expiresAt);
   assert.equal(rows[0].final,true);
  }else assert.equal(rows.length,0);
  await call({type:'subtitle-control',action:'stop'});
 }
});

test('a deadline crossed during retraction clears the superseded preview',async()=>{
 const {call,cue,current,requests,updates,tick,advance,Clock}=await browserCaptions();
 const a='今日は雨が降りました。';
 await cue(1,a,{provisional:true,stableText:a});await tick();
 requests[0].complete();await tick();
 advance(500);
 await cue(1,a+a,{provisional:true,stableText:a+a});await tick();
 assert.ok((await current())[0].translated);
 advance(2498);
 let now=Clock.now();
 Clock.now=()=>now++;
 await cue(1,a,{final:true});await tick();
 assert.equal(updates.at(-1).item,null);
 assert.equal((await current()).length,0);
 await call({type:'subtitle-control',action:'stop'});
});

test('only restorable pairs remain linked until final confirmation',()=>{
 const c=new CueCursor(),a='今日は雨が降りました。',p='今日は雨が',first={},second={};
 c.select(p,1);c.markDelivered(1,p,p,{});c.markDelivered(1,a,a,first);
 assert.equal(c.delivered.previous,null);
 c.markDelivered(1,a+a,a,second);
 assert.equal(c.delivered.previous.item,first);
 second.final=true;c.confirm(second);
 assert.equal(c.delivered.previous,null);
 assert.equal(c.resolve(a+a,1,true).confirmed,second);
});

test('a repeated preview already translated from cache can still be withdrawn',async()=>{
 const {call,cue,current,updates,tick,text,twice,draft}=await rollingDraft();
 await cue(1,twice,{provisional:true,stableText:twice});await tick();
 const [second]=await current();
 assert.equal(second.id,draft.id);
 assert.ok(second.translated);
 await cue(1,text,{partial:true,provisional:true});await tick();
 assert.equal((await current())[0].id,second.id,'a token alone cannot withdraw a translation');
 const before=updates.length;
 await cue(1,text,{final:true});await tick();
 assert.equal(updates.at(-1).item,null);
 assert.equal(updates.slice(before).some(m=>m.item),false);
 assert.equal((await current()).length,0);
 await call({type:'subtitle-control',action:'stop'});
});

test('retracting a translated suffix preserves the original pair and its deadline',async()=>{
 const {call,cue,current,requests,advance,tick}=await browserCaptions();
 const text='今日は雨が降りました。',full=text+'明日は晴れるでしょう。';
 await cue(1,text,{provisional:true,stableText:text});await tick();
 requests[0].complete();await tick();
 const [first]=await current();
 advance(500);
 await cue(1,full,{provisional:true,stableText:full});await tick();
 requests[1].complete();await tick();
 assert.notEqual((await current())[0].id,first.id);
 await cue(1,text,{final:true});await tick();
 const [restored]=await current();
 assert.equal(restored.id,first.id);
 assert.equal(restored.final,true);
 assert.equal(restored.expiresAt,first.expiresAt);
 advance(2500);
 assert.equal((await current()).length,0);
 await call({type:'subtitle-control',action:'stop'});
});

test('a translated third copy can retract to the second without translating the pair again',async()=>{
 const {call,cue,current,requests,advance,tick,text,twice}=await rollingDraft();
 await cue(1,twice,{provisional:true,stableText:twice});await tick();
 const [second]=await current();
 advance(200);
 const full=twice+text;
 await cue(1,full,{provisional:true,stableText:full});await tick();
 assert.ok((await current())[0].id>second.id);
 await cue(1,twice,{final:true});await tick();
 const [restored]=await current();
 assert.equal(restored.id,second.id);
 assert.equal(restored.expiresAt,second.expiresAt);
 assert.equal(restored.final,true);
 assert.equal(requests.length,1);
 await call({type:'subtitle-control',action:'stop'});
});

test('a third copy follows two delivered sentences in the same rolling result',async()=>{
 const {call,cue,current,advance,tick,text,twice,first,draft,requests}=await rollingDraft();
 await cue(1,twice,{provisional:true,stableText:twice});await tick();
 const [second]=await current();
 assert.equal(second.id,draft.id);
 assert.equal(second.translated,first.translated);
 advance(3001);
 await cue(1,twice+text,{final:true});await tick();
 const [third]=await current();
 assert.ok(third.id>second.id);
 assert.equal(third.original,text);
 assert.equal(third.translated,first.translated);
 assert.equal(requests.length,1);
 await call({type:'subtitle-control',action:'stop'});
});

test('disabling translation cancels a revised rolling suffix without restoring the draft',async()=>{
 const {call,cue,current,updates,tick,text,power,requests}=await rollingDraft();
 const suffix='明日は晴れるでしょう。'+text;
 await cue(1,text+suffix,{final:true});await tick();
 assert.equal(updates.at(-1).item.original,suffix);
 assert.equal(requests.length,2);
 power(false);await tick();
 assert.equal(requests[1].signal.aborted,true);
 assert.equal(updates.at(-1).item,null);
 const cleared=updates.length;
 requests[1].complete();await tick();
 assert.equal(updates.length,cleared);
 assert.equal((await current()).length,0);
 await call({type:'subtitle-control',action:'stop'});
});

test('a fresh ASR confirmation after translation stops keeps its source through polling',async()=>{
 for(const stage of ['draft','pending','translated','expired']){
  const {call,cue,current,requests,updates,tick,power,advance}=await browserCaptions();
  const text='今日は雨が降りました。';
  await cue(1,'きょうは雨が降りました。',{partial:true,provisional:true});
  await cue(1,text,{provisional:true,stableText:''});await tick();
  const stable={provisional:true,stableText:text};
  if(stage!=='draft'){await cue(1,text,stable);await tick();}
  if(stage==='translated'){requests[0].complete();await tick();}
  const prior=updates.at(-1).item;
  advance(stage==='expired'?3001:500);
  power(false);await tick();
  assert.equal(updates.at(-1).item,null);
  assert.equal((await current()).length,0);
  if(stage==='pending')assert.equal(requests[0].signal.aborted,true);
  await cue(1,text,stage==='draft'?stable:{final:true});await tick();
  if(stage!=='translated')requests[0]?.complete();
  await tick();
  const [row]=await current();
  if(stage==='expired'){
   assert.equal(row,undefined);
  }else{
   assert.ok(row,stage+' must survive the next poll');
   assert.equal(row.id,prior.id);
   assert.equal(row.original,text);
   assert.equal(row.translated,'');
   assert.equal(row.pending,false);
   assert.equal(row.final,stage!=='draft');
   assert.equal(row.expiresAt,prior.expiresAt);
   assert.equal(updates.at(-1).item.id,row.id);
   assert.equal(updates.at(-1).item.translated,'');
   advance(700);
   assert.equal((await current())[0].id,row.id);
   advance(1800);
   assert.equal((await current()).length,0);
  }
  assert.equal(requests.length,stage==='draft'?0:1);
  power(true);await tick();
  assert.equal((await current()).length,0);
  await call({type:'subtitle-control',action:'stop'});
 }
});

test('switching to source only does not give a withdrawn repetition a new deadline',async()=>{
 for(const delivered of [false,true]){
  const {call,cue,current,updates,tick,power,text,twice}=await rollingDraft();
  if(delivered){await cue(1,twice,{provisional:true,stableText:twice});await tick();}
  power(false);await tick();
  const cleared=updates.length;
  await cue(1,text,{final:true});await tick();
  assert.equal(updates.slice(cleared).some(m=>m.item),false);
  assert.equal((await current()).length,0);
  await cue(2,text,{final:true});await tick();
  const [next]=await current();
  assert.equal(next.speechId,2);
  assert.equal(next.original,text);
  assert.equal(next.translated,'');
  await call({type:'subtitle-control',action:'stop'});
 }
});

test('source-only confirmation cannot turn a delivered preview into a first translation again',async()=>{
 for(const delivered of [true,false]){
  const {call,cue,current,updates,tick,power,advance,requests}=await browserCaptions();
  const text='今日は雨が降りました。',twice=text+text;
  const stable={provisional:true,stableText:text};
  await cue(1,text,stable);await tick();
  if(delivered){requests[0].complete();await tick();}
  const first=updates.at(-1).item;
  advance(500);
  if(delivered){
   await cue(1,twice,stable);await tick();
   await cue(1,twice,{provisional:true,stableText:twice});await tick();
   assert.notEqual(updates.at(-1).item.id,first.id);
  }
  power(false);await tick();
  if(!delivered)assert.equal(requests[0].signal.aborted,true);
  await cue(1,text,stable);await tick();
  const [source]=await current();
  assert.equal(source.id,first.id);
  assert.equal(source.expiresAt,first.expiresAt);
  assert.equal(source.translated,'');
  power(true);await tick();
  const cleared=updates.length;
  await cue(1,text,{final:true});await tick();
  assert.equal(requests.length,delivered?1:2);
  advance(2600);
  if(delivered){
   assert.equal(updates.slice(cleared).some(m=>m.item),false);
   assert.equal((await current()).length,0);
   await cue(2,text,{final:true});await tick();
   assert.equal(requests.length,2);
  }
  requests[1].complete();await tick();
  const [row]=await current();
  assert.equal(row.speechId,delivered?2:1);
  assert.equal(row.translated,'今天下雨了');
  await call({type:'subtitle-control',action:'stop'});
 }
});

test('a late prefix cannot replace a confirmed reading after a rolling correction',async()=>{
 for(const repeat of [false,true]){
  const {call,cue,current,requests,updates,tick,advance}=await browserCaptions();
  const text='今日は雨が降りました。',prefix='今日は雨が';
  await cue(1,text,{provisional:true,stableText:text});await tick();
  requests[0].complete();await tick();
  advance(3001);
  if(repeat){
   const twice=text+text;
   await cue(1,twice,{provisional:true,stableText:text});await tick();
   await cue(1,twice,{provisional:true,stableText:twice});await tick();
   assert.ok((await current())[0].translated,'the repeated preview arrived first');
  }
  await cue(1,prefix,{provisional:true,stableText:prefix});await tick();
  assert.equal(requests.length,2);
  const pending=requests[1];
  assert.equal(pending.signal.aborted,false);
  await cue(1,text,{final:true});await tick();
  assert.equal(pending.signal.aborted,true);
  const before=updates.length;
  pending.complete();await tick();
  assert.equal(updates.length,before);
  assert.equal((await current()).some(item=>item.original===prefix),false);
  await call({type:'subtitle-control',action:'stop'});
 }
});

for(const outcome of ['ready','expired','disabled']){
 test('a completed browser final waits only while its predecessor can publish: '+outcome,async()=>{
  const timers=new Map();
  const {cue,requests,updates,tick,advance,call,power}=await browserCaptions({
   setTimeout(fn,ms){timers.set(fn,ms);return fn;},
   clearTimeout(fn){timers.delete(fn);}
  });
  const delivered=()=>updates.filter(m=>m.item?.final&&m.item.translated).map(m=>m.item.speechId);
  await cue(1,'山の近くは雨です。',{final:true});await tick();
  advance(1000);
  await cue(2,'海の近くは雨でした。',{final:true});await tick();
  advance(400);requests[1].complete();await tick();
  assert.deepEqual(delivered(),[]);
  assert.deepEqual([...timers.values()],[18600]);
  if(outcome==='ready'){
   advance(18599);requests[0].complete();await tick();
   assert.deepEqual(delivered(),[1,2]);
  }else if(outcome==='expired'){
   advance(18600);[...timers.keys()][0]();await tick();
   assert.deepEqual(delivered(),[2]);
   assert.equal(requests[0].signal.aborted,false);
   advance(1200);requests[0].complete();await tick();
   assert.deepEqual(delivered(),[2]);
   const counts=(await call({type:'health'})).text.diagnostics.browserFinals;
   assert.equal(counts.translated,1);
   assert.equal(counts.failed,1);
  }else{
   power(false);await tick();
   assert.deepEqual(delivered(),[]);
  }
  assert.equal(timers.size,0);
  await call({type:'subtitle-control',action:'stop'});
 });
}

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

const finalTexts=['春になると鳥が来ます。','散歩は公園から始めます。','会議室で話しましょう。','隣の町でお祭りがあります。','新幹線は北に向かいます。'];
async function sendFinal(h,id){
 await h.cue(id,finalTexts[id-1],{final:true});
 await h.tick();
}
const finalIds=h=>h.updates.filter(m=>m.item?.final&&m.item.translated).map(m=>m.item.speechId);

for(const burst of [4,5])test('speech finals survive a burst behind an out-of-order response, bounded at two waiting: '+burst,async()=>{
 const h=await browserCaptions();
 await sendFinal(h,1);await sendFinal(h,2);
 h.requests[1].complete();await h.tick();
 for(let id=3;id<=burst;id++)await sendFinal(h,id);
 await sendFinal(h,burst);
 assert.equal(h.requests.length,2);
 assert.deepEqual(finalIds(h),[]);
 h.requests[0].complete();await h.tick();
 assert.equal(h.requests.length,4);
 h.requests[3].complete();await h.tick();
 assert.deepEqual(finalIds(h),[1,2]);
 h.requests[2].complete();await h.tick();
 assert.deepEqual(finalIds(h),[1,2,burst-1,burst]);
 const {browserFinals:stats}=(await h.call({type:'health'})).text.diagnostics;
 assert.deepEqual([stats.received,stats.translated,stats.failed,stats.superseded],[burst,4,0,burst-4]);
 await h.call({type:'subtitle-control',action:'stop'});
});

test('the deadline for a queued final starts with its source, not its translation request',async()=>{
 const timers=new Map();
 const h=await browserCaptions({
  setTimeout(fn,ms){timers.set(fn,ms);return fn;},
  clearTimeout(fn){timers.delete(fn);}
 });
 for(let i=1;i<=4;i++){
  if(i>1)h.advance(1000);
  await sendFinal(h,i);
 }
 h.advance(14100);h.requests[0].complete();await h.tick();
 h.advance(100);h.requests[1].complete();await h.tick();
 assert.equal(h.requests.length,4);
 h.advance(200);h.requests[3].complete();await h.tick();
 assert.deepEqual([...timers.values()],[4600]);
 h.advance(4600);[...timers.keys()][0]();await h.tick();
 assert.deepEqual(finalIds(h),[1,2,4]);
 h.advance(1600);h.requests[2].complete();await h.tick();
 assert.deepEqual(finalIds(h),[1,2,4]);
 assert.equal((await h.call({type:'health'})).text.diagnostics.browserFinals.failed,1);
 assert.equal(timers.size,0);
 await h.call({type:'subtitle-control',action:'stop'});
});

test('switching off retires two waiting speech finals and any late replies',async()=>{
 const h=await browserCaptions();
 for(let id=1;id<=4;id++)await sendFinal(h,id);
 h.power(false);h.power(true);await h.tick();
 assert.ok(h.requests.every(r=>r.signal.aborted));
 for(const r of h.requests)r.complete();
 await h.tick();assert.equal(h.requests.length,2);
 await sendFinal(h,5);assert.equal(h.requests.length,3);
 h.requests[2].complete();await h.tick();
 assert.deepEqual(finalIds(h),[5]);
 await h.call({type:'subtitle-control',action:'stop'});
});

test('a power toggle cannot reopen a queued final on replay, even after its old deadline',async()=>{
 const h=await browserCaptions();
 for(let id=1;id<=4;id++)await sendFinal(h,id);
 assert.equal(h.requests.length,2);
 h.power(false);h.power(true);await h.tick();
 h.advance(21000);
 await sendFinal(h,4);
 assert.equal(h.requests.length,2);
 assert.deepEqual(finalIds(h),[]);
 // Identical speech with a new ID is still a new utterance.
 await h.cue(5,finalTexts[3],{final:true});await h.tick();
 assert.equal(h.requests.length,3);
 h.requests[2].complete();await h.tick();
 assert.deepEqual(finalIds(h),[5]);
 const {browserFinals:stats}=(await h.call({type:'health'})).text.diagnostics;
 assert.deepEqual([stats.received,stats.translated,stats.failed,stats.superseded],[5,1,0,4]);
 await h.call({type:'subtitle-control',action:'stop'});
});

test('a queued speech final expiring during settings lookup leaves its slot to the last sentence',async()=>{
 const h=await browserCaptions();
 for(let id=1;id<=3;id++)await sendFinal(h,id);
 h.advance(1000);await sendFinal(h,4);
 assert.equal(h.requests.length,2);
 h.advance(18999);
 const get=h.storage.get;
 h.storage.get=async keys=>{
  h.storage.get=get;
  h.advance(2);
  return get(keys);
 };
 h.requests[0].complete();await h.tick();
 assert.equal(h.requests.length,3);
 h.advance(1);h.requests[1].complete();await h.tick();
 h.advance(600);h.requests[2].complete();await h.tick();
 assert.equal(h.requests.length,3);
 assert.equal(h.requests[2].signal.aborted,false);
 assert.deepEqual(finalIds(h),[1,4]);
 const {browserFinals:stats}=(await h.call({type:'health'})).text.diagnostics;
 assert.deepEqual([stats.received,stats.translated,stats.failed,stats.superseded],[4,2,2,0]);
 await h.call({type:'subtitle-control',action:'stop'});
});

for(const promoted of [true,false])test('power retires an in-flight preview only if already final: '+promoted,async()=>{
 const h=await browserCaptions();
 const text=finalTexts[0];
 await h.cue(1,text,{provisional:true,stableText:text});await h.tick();
 if(promoted)await sendFinal(h,1);
 assert.equal(h.requests.length,1);
 h.power(false);h.power(true);await h.tick();
 assert.equal(h.requests[0].signal.aborted,true);
 h.advance(21000);
 await sendFinal(h,1);
 assert.equal(h.requests.length,promoted?1:2);
 if(!promoted){h.requests[1].complete();await h.tick();}
 assert.deepEqual(finalIds(h),promoted?[]:[1]);
 await h.call({type:'subtitle-control',action:'stop'});
});
