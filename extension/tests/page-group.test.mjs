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
test('page generation, untagged and other document do not share pending or complete results',async()=>{
 const h=harness(), requests=['doc:1','doc:1','doc:2',undefined,'new:1'].map(id=>ask(h,id));
 await flush();
 assert.equal(h.calls.length,4);
 for(const i of [3,1,2,0])h.calls[i].resolve({text:String(i)});
 assert.deepEqual(await Promise.all(requests),['0','0','1','2','3']);
 assert.equal(await ask(h,'doc:2'),'1');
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
