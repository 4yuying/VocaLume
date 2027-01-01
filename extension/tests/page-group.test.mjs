import {matchingYoutubeGlossary} from '../youtube-glossary.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {protectNames,TranslationMemo} from '../translation-policy.mjs';
import {installReaderTools} from '../reader-background.mjs';
const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8');
const body=source.slice(source.indexOf('let translationEnabled=true'),source.indexOf('const publicTranslations=new Map'))+
 source.slice(source.indexOf('async function localTranslation('),source.indexOf('async function makeDraft('));
function harness(){
 const calls=[];
 const ctx={matchingYoutubeGlossary,settings:async()=>({writingQuality:'fast'}),localTranslationMemo:new TranslationMemo(),protectNames,checkedTranslation:x=>x,taiwanProviderOutput:(_text,_direction,output)=>output,desktop:{request:(kind,m,budget)=>new Promise((resolve,reject)=>calls.push({kind,m:{...m},budget,resolve,reject}))}};
 return {...vm.runInNewContext(body+';({localTranslation,off:()=>{translationEnabled=false;translationEpoch++}})',ctx),calls};
}
const flush=()=>new Promise(r=>setImmediate(r));
const ask=(h,id)=>h.localTranslation('A question for the travel agent.','en-zh',60000,[],false,false,undefined,id);
test('the same page text is read once for every run and document, apart from text outside a page',async()=>{
 const h=harness(), requests=['doc:1','doc:1','doc:2',undefined,'new:1'].map(id=>ask(h,id));
 await flush();
 assert.equal(h.calls.length,2);
 assert.equal(h.calls[0].m.pageRun,'doc:1');
 assert.equal(h.calls[1].m.pageRun,undefined);
 h.calls[1].resolve({text:'單句'});h.calls[0].resolve({text:'整頁'});
 assert.deepEqual(await Promise.all(requests),['整頁','整頁','整頁','單句','整頁']);
 assert.equal(await ask(h,'doc:3'),'整頁');
 assert.equal(h.calls.length,2);
});
test('a different reference is a different reading, and a failed one is asked again',async()=>{
 const h=harness(),read=(id,heading)=>h.localTranslation('A question for the travel agent.','en-zh',60000,[],false,false,undefined,id,heading);
 const requests=[read('doc:1','We booked the tour.'),read('doc:2','We booked the tour.'),read('doc:1','The train was late.')];
 await flush();
 assert.deepEqual(h.calls.map(call=>call.m.pageHeading),['We booked the tour.','The train was late.']);
 h.calls[0].reject(new Error('LOCAL_BUSY'));h.calls[1].resolve({text:'甲'});
 assert.deepEqual((await Promise.allSettled(requests)).map(r=>r.status),['rejected','rejected','fulfilled']);
 const again=read('doc:2','We booked the tour.');
 await flush();
 assert.equal(h.calls.length,3);
 h.calls[2].resolve({text:'乙'});
 assert.equal(await again,'乙');
});
test('an unavailable pair retries only once as a single operation on the same local connection',async()=>{
 const h=harness(),result=ask(h,'doc:1');
 await flush();h.calls[0].reject(new Error('PAGE_RETRY_SINGLE'));
 await flush();
 assert.equal(h.calls.length,2);
 const {pageRun,...first}=h.calls[0].m;
 assert.equal(pageRun,'doc:1');
 assert.deepEqual(first,h.calls[1].m);
 assert.ok(h.calls[1].budget<=h.calls[0].budget);
 h.calls[1].reject(new Error('PAGE_RETRY_SINGLE'));
 await assert.rejects(result,/PAGE_RETRY_SINGLE/);
 assert.equal(h.calls.length,2);
});
test('disabling while in flight forbids fallback and late final results',async()=>{
 for(const failure of [true,false]){
  const h=harness(),result=ask(h,'doc:2');
  await flush();h.off();
  if(failure)h.calls[0].reject(new Error('PAGE_RETRY_SINGLE'));
  else h.calls[0].resolve({text:'晚到'});
  await assert.rejects(result,/TRANSLATION_DISABLED/);
  assert.equal(h.calls.length,1);
 }
});
test('the browser supplies the document and selection requests are never tagged',async()=>{
 let listener;const calls=[];
 const inert={addListener(){}};
 installReaderTools({chrome:{contextMenus:{onClicked:inert},storage:{onChanged:inert},runtime:{id:'test',onMessage:{addListener:f=>listener=f}}},translate:async(...args)=>{calls.push(args);return '結果';}});
 for(const [documentId,pageRun,priority] of [['a',1,false],['b',1,false],['a',2,false],['a',1,true],['a','bad',false],[undefined,2,false]]){
  await new Promise(reply=>listener({type:'reader-translate',text:'Hello',direction:'en-zh',pageRun,priority,documentId:'ignored'},{id:'test',documentId},reply));
 }
 assert.deepEqual(calls.map(row=>row[6]),['a:1','b:1','a:2',undefined,undefined,undefined]);
});

test('the body deadline follows native validation, never the single fallback',async t=>{
 const {NativeClient}=await import('../native-client.mjs');
 let now=100000;
 t.mock.method(Date,'now',()=>now);
 const run='f3d00ca4-4804-4109-8deb-8b89c45bd6ae:4';
 for(const [direction,firstError] of [['ja-zh','PAGE_RETRY_SINGLE'],['en-zh','PAGE_RETRY_SINGLE'],
                                      ['en-zh','翻譯服務回傳格式不正確'],['en-zh','cancelled']]){
  const sent=[],start=now;
  const port={onMessage:{addListener:f=>port.receive=f},onDisconnect:{addListener(){}},postMessage:m=>{
   sent.push({...m});now+=40;
   const error=sent.length===1?firstError:'cancelled';
   queueMicrotask(()=>port.receive({id:m.id,ok:false,error}));
  }};
  const desktop=new NativeClient({connectNative:()=>port});
  const local=vm.runInNewContext(body+';localTranslation',{Date,desktop,matchingYoutubeGlossary,
   settings:async()=>({writingQuality:'fast'}),localTranslationMemo:new TranslationMemo(),protectNames});
  const ja=direction==='ja-zh',heading=ja?'運行予定':'Service schedule';
  await assert.rejects(local(ja?'今日は電車が遅れます。':'The train is running late.',direction,
   60000,[],false,false,undefined,run,heading,true,false),/cancelled/);
  assert.equal(sent.length,firstError==='cancelled'?1:2);
  assert.equal(sent[0].pageUntil,start+60000);
  assert.equal(sent[0].pageRun,run);
  assert.equal(sent[0].pageHeading,heading);
  assert.ok(sent.every(m=>m.op==='translate'&&m.pagePrompt===true));
  if(firstError==='PAGE_RETRY_SINGLE'){
   assert.ok(!('pageUntil' in sent[1])&&!('pageRun' in sent[1])&&!('pageHeading' in sent[1]));
   assert.equal(sent[1].pageRetryRun,ja?run:undefined);
  }else if(sent[1]){
   assert.equal(sent[1].pageUntil,start+60000);
   assert.equal(sent[1].pageRun,run);
  }
  assert.equal(desktop.pending.size,0);
 }
});
