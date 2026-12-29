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

test('pending desktop acknowledgements keep Japanese open for late Chinese and retain row order',async()=>{
 let listener,client,speechTarget='zh';
 const segments=[];
 class NativeClient {
  constructor(){client=this;}
  async request(op,fields){
   if(op!=='decode')return {};
   segments.push(fields.segment);
   const text='日本語'+segments.length;
   this.onEvent({event:'source',segment:fields.segment,text});
   return {text,translated:'',pending:true};
  }
 }
 const chrome={storage:{local:{get:async()=>({speechMode:'desktop',subtitleSettings:{captionMode:'record'},languageSettings:{speechTarget},recordedCaptions:[]}),set:async()=>{}}},tabs:{sendMessage:async()=>{},onRemoved:{addListener(){}}},offscreen:{hasDocument:async()=>true},tabCapture:{getMediaStreamId:async()=> 'stream'},runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listener=f},sendMessage:async()=>({ok:true})}};
 const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(source,{...cloudApi,...taiwanChinese,...youtubeGlossary,chrome,NativeClient,RecordingQueue,ResultGate,CueCursor,...policy,URLSearchParams,AbortSignal,AbortController,Date});
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));
 await call({type:'subtitle-control',action:'start',tabId:7});
 for(let i=1;i<=5;i++)await call({type:'desktop-request',op:'decode',segment:String(i),utterance:'one-continuous-speech',final:true,audio:'test',speechAt:Date.now()+i,audioEndAt:Date.now()},{url:'chrome-extension://test/offscreen.html'});
 let entries=(await call({type:'recording-export'})).text;
 assert.equal(entries.length,5);
 const display=(await call({type:'subtitles'},{tab:{id:7}})).text.items.at(-1).recordingRows;
 assert.ok(display.length>0);
 assert.ok(display.every(r=>r.sourceLanguage==='ja'&&r.targetLanguage==='zh'));
 assert.ok(entries.every(r=>!('targetLanguage' in r)&&!('sourceLanguage' in r)));
 assert.equal(new Set(entries.map(e=>e.group)).size,5,'continuous speech stays in separate short caption rows');
 assert.equal(entries.filter(e=>e.state==='streaming').length,5);
 client.onEvent({event:'caption',segment:segments[0],result:{text:'日本語1',translated:'不能匯出的暫譯',interim:true,finalPreview:true,targetLanguage:'zh'}});
 assert.ok(!JSON.stringify((await call({type:'recording-export'})).text).includes('不能匯出的暫譯'));
 client.onEvent({event:'caption',segment:segments[0],result:{text:'日本語1',translated:'',final:true,error:'timeout'}});
 entries=(await call({type:'recording-export'})).text;
 assert.equal(entries[0].state,'failed');assert.equal(entries[0].error,'timeout');
 client.onEvent({event:'source',segment:segments[0],text:'古い草稿'});
 assert.equal((await call({type:'recording-export'})).text[0].state,'failed','late drafts cannot turn failure into infinite pending');
 client.onEvent({event:'caption',segment:segments[4],result:{text:'日本語5',translated:'',final:true,error:'timeout'}});
 assert.equal((await call({type:'health'})).text.diagnostics.captionPhase,'failed','terminal failure ends the waiting status');
 for(let i=0;i<5;i++)client.onEvent({event:'caption',segment:segments[i],result:{text:'日本語'+(i+1),translated:'中文第'+(i+1)+'句',final:true}});
 entries=(await call({type:'recording-export'})).text;
 assert.deepEqual(Array.from(entries,e=>e.translated),['中文第1句','中文第2句','中文第3句','中文第4句','中文第5句']);
 assert.equal(entries.filter(e=>e.state==='done').length,5);
 assert.equal(entries[0].error,'','a valid final after decoder recovery repairs the failed caption');
 const decode=segment=>call({type:'desktop-request',op:'decode',segment,final:true,audio:'test',speechAt:Date.now(),audioEndAt:Date.now()},{url:'chrome-extension://test/offscreen.html'});
 await decode('old-pending');
 const oldPending=segments.at(-1);
 await call({type:'subtitle-control',action:'stop'});
 speechTarget='en';
 await call({type:'subtitle-control',action:'start',tabId:7});
 for(let i=0;i<201;i++)await decode('new-'+i);
 client.onEvent({event:'caption',segment:oldPending,result:{text:'日本語6',translated:'中文第6句',targetLanguage:'zh',final:true}});
 entries=(await call({type:'recording-export'})).text;
 assert.equal(entries.find(entry=>entry.key===oldPending).translated,'中文第6句','retiring old completed metadata must leave a prior pending recording and its language intact');
 await call({type:'subtitle-control',action:'stop'});
});

test('single-pair mode waits for Chinese even when the next sentence has already arrived',async()=>{
 let listener,client;const segments=[],updates=[],timers=new Map();let sequence=0;
 class NativeClient {
  constructor(){client=this;}
  async request(op,fields){if(op!=='decode')return {};segments.push(fields.segment);this.onEvent({event:'source',segment:fields.segment,text:'日本語'+segments.length});return {text:'日本語'+segments.length,pending:true};}
 }
 const chrome={storage:{local:{get:async()=>({speechMode:'desktop',subtitleSettings:{captionMode:'realtime'}}),set:async()=>{}}},tabs:{sendMessage:async(_,m)=>updates.push(m),onRemoved:{addListener(){}}},offscreen:{hasDocument:async()=>true},tabCapture:{getMediaStreamId:async()=>'stream'},runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listener=f},sendMessage:async()=>({ok:true})}};
 vm.runInNewContext(fs.readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,''),{...cloudApi,...taiwanChinese,...youtubeGlossary,chrome,NativeClient,RecordingQueue,ResultGate,CueCursor,...policy,URLSearchParams,AbortSignal,AbortController,Date,setTimeout:fn=>{timers.set(++sequence,fn);return sequence;},clearTimeout:id=>timers.delete(id)});
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));
 await call({type:'subtitle-control',action:'start',tabId:7});
 for(let i=0;i<2;i++)await call({type:'desktop-request',op:'decode',segment:String(i),utterance:String(i),audio:'test',speechAt:Date.now()+i,audioEndAt:Date.now(),final:true},{url:'chrome-extension://test/offscreen.html'});
 assert.equal(updates.at(-1).item.original,'日本語1');
 assert.equal(updates.at(-1).item.sourceLanguage,'ja');
 assert.equal(updates.at(-1).item.targetLanguage,'zh');
 const restored=(await call({type:'subtitles'},{tab:{id:7}})).text.items.at(-1);
 assert.equal(restored.sourceLanguage,'ja');
 assert.equal(restored.targetLanguage,'zh');
 const partial=targetLanguage=>client.onEvent({event:'caption',segment:segments[0],result:{text:'日本語1',translated:'預覽文字',interim:true,finalPreview:true,targetLanguage}});
 partial('en');
 assert.notEqual(updates.at(-1).item.translated,'預覽文字…');
 partial('zh');
 assert.equal(updates.at(-1).item.translated,'預覽文字…');
 assert.equal(updates.at(-1).item.pending,true);
 client.onEvent({event:'caption',segment:segments[1],result:{text:'日本語2',translated:'第二句中文',final:true}});
 assert.equal(updates.at(-1).item.original,'日本語1');
 client.onEvent({event:'caption',segment:segments[0],result:{text:'日本語1',translated:'第一句中文',final:true}});
 partial('zh');
 assert.equal(updates.at(-1).item.translated,'第一句中文');
 const [id,advance]=[...timers.entries()][0];timers.delete(id);advance();
 assert.equal(updates.at(-1).item.translated,'第二句中文');
 // Late corrections to the earlier segment cannot replace the new pair.
 client.onEvent({event:'caption',segment:segments[0],result:{text:'日本語1',translated:'舊句修正',correction:true}});
 assert.equal(updates.at(-1).item.translated,'第二句中文');
 client.onEvent({event:'caption',segment:segments[1],result:{text:'日本語2',translated:'第二句新修正',correction:true,revision:2}});
 client.onEvent({event:'caption',segment:segments[1],result:{text:'日本語2',translated:'過時的修正',correction:true,revision:1}});
 assert.equal(updates.at(-1).item.translated,'第二句新修正');
 await call({type:'subtitle-control',action:'stop'});assert.equal(timers.size,0);
});

test('a refused preview with no source cannot block the next live final',async()=>{
 let listener,client,rejected;
 class NativeClient{
  constructor(){client=this;}
  async request(op,fields){
   if(op!=='decode')return {};
   if(fields.segment.endsWith(':1:2')){
    rejected=fields.segment;
    if(!fields.final)this.onEvent({event:'caption',segment:rejected,result:{text:'が',interim:true}});
    return {text:'',translated:''};
   }
   return fields.final?{text:'今日は晴れです。',translated:'今天是晴天。'}:{text:'',busy:true};
  }
 }
 const chrome={storage:{local:{get:async()=>({speechMode:'desktop',subtitleSettings:{captionMode:'realtime'}}),set:async()=>{}}},
  tabs:{sendMessage:async()=>{},onRemoved:{addListener(){}}},offscreen:{hasDocument:async()=>true},
  tabCapture:{getMediaStreamId:async()=>'stream'},runtime:{getURL:p=>'chrome-extension://test/'+p,
   onMessage:{addListener:f=>listener=f},sendMessage:async()=>({ok:true})}};
 const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(source,{...cloudApi,...taiwanChinese,...youtubeGlossary,chrome,NativeClient,RecordingQueue,ResultGate,CueCursor,...policy,URLSearchParams,AbortSignal,AbortController,Date});
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));
 await call({type:'subtitle-control',action:'start',tabId:7});
 const submit=(segment,final)=>call({type:'desktop-request',op:'decode',segment,final,audio:'test',
  speechAt:Date.now()-1000,audioEndAt:Date.now()},{url:'chrome-extension://test/offscreen.html'});
 assert.equal((await submit('1:1',false)).text.busy,true);
 const visible=async()=>(await call({type:'subtitles'},{tab:{id:7}})).text.items;
 await submit('1:2',false);
 assert.equal((await visible())[0].original,'が');
 await submit('1:2',true);
 assert.equal((await visible()).length,0);
 client.onEvent({event:'caption',segment:rejected,result:{text:'が',interim:true}});
 assert.equal((await visible()).length,0);
 await submit('2:1',true);
 assert.equal((await call({type:'subtitles'},{tab:{id:7}})).text.items[0].translated,'今天是晴天。');
 await call({type:'subtitle-control',action:'stop'});
});

test('desktop diagnostics measure final-source and final-translation delivery once per cue',async()=>{
 let listener,client,clock=2000,segment;
 class Clock extends Date {static now(){return clock;}}
 class NativeClient {
  constructor(){client=this;}
  async request(op,fields){
   if(op!=='decode')return {};
   segment=fields.segment;
   this.onEvent({event:'source',segment,text:'今日は遊びません。'});
   return {text:'今日は遊びません。',pending:true};
  }
 }
 const chrome={storage:{local:{get:async()=>({speechMode:'desktop',subtitleSettings:{captionMode:'record'},recordedCaptions:[]}),set:async()=>{}}},tabs:{sendMessage:async()=>{},onRemoved:{addListener(){}}},offscreen:{hasDocument:async()=>true},tabCapture:{getMediaStreamId:async()=> 'stream'},runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listener=f},sendMessage:async()=>({ok:true})}};
 const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(source,{...cloudApi,...taiwanChinese,...youtubeGlossary,chrome,NativeClient,RecordingQueue,ResultGate,CueCursor,...policy,URLSearchParams,AbortSignal,AbortController,Date:Clock});
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));
 await call({type:'subtitle-control',action:'start',tabId:7});
 await call({type:'desktop-request',op:'decode',segment:'1',final:true,audio:'test',speechAt:500,audioEndAt:1000},{url:'chrome-extension://test/offscreen.html'});
 clock=3500;
 client.onEvent({event:'caption',segment,result:{text:'今日は遊びません。',translated:'今天不玩。',final:true}});
 client.onEvent({event:'caption',segment,result:{text:'今日は遊びません。',translated:'今天不玩。',final:true}});
 const health=(await call({type:'health'})).text.diagnostics.deliveryMetrics;
 assert.equal(health.endToSourceMs.p50,1000);
 assert.equal(health.sourceToTranslationMs.p50,1500);
 assert.equal(health.endToTranslationMs.p95,2500);
 assert.equal(health.endToTranslationMs.count,1);
 await call({type:'subtitle-control',action:'stop'});
});

test('an expired audio preview may deliver the current final once, without reopening older or stale rows',async()=>{
 let listener,client,clock=100000;
 class Clock extends Date {static now(){return clock;}}
 const keys=new Map();
 class NativeClient {
  constructor(){client=this;}
  async request(op,fields){
   if(op!=='decode')return {};
   keys.set(fields.segment.split(':').at(-1),fields.segment);
   this.onEvent({event:'source',segment:fields.segment,text:'今日は晴れです。'});
   return {text:'今日は晴れです。',pending:true};
  }
 }
 const chrome={storage:{local:{get:async()=>({speechMode:'desktop',subtitleSettings:{captionMode:'record'},recordedCaptions:[]}),set:async()=>{}}},tabs:{sendMessage:async()=>{},onRemoved:{addListener(){}}},offscreen:{hasDocument:async()=>true},tabCapture:{getMediaStreamId:async()=> 'stream'},runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listener=f},sendMessage:async()=>({ok:true})}};
 const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(source,{...cloudApi,...taiwanChinese,...youtubeGlossary,chrome,NativeClient,RecordingQueue,ResultGate,CueCursor,...policy,URLSearchParams,AbortSignal,AbortController,Date:Clock});
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));
 await call({type:'subtitle-control',action:'start',tabId:7});
 const submit=(id,final=false,delay=0)=>call({type:'desktop-request',op:'decode',segment:id,final,audio:'test',
  speechAt:clock-4000,audioEndAt:clock-delay,speechEndAt:clock-delay-120},{url:'chrome-extension://test/offscreen.html'});
 const deliver=(id,other={})=>client.onEvent({event:'caption',segment:keys.get(id),result:{text:'今日は晴れです。',translated:'今天是晴天。',final:true,...other}});
 const rows=async()=>((await call({type:'subtitles'},{tab:{id:7}})).text.items[0]?.recordingRows??[]);
 await submit('1');
 assert.equal((await rows()).length,1);
 clock+=3050;
 assert.equal((await rows()).length,0);
 await submit('1',true,2900);
 clock+=120;
 deliver('1');
 assert.equal((await rows())[0]?.translated,'今天是晴天。');
 clock+=3050;
 assert.equal((await rows()).length,0);
 deliver('1');
 assert.equal((await rows()).length,0);
 deliver('1',{text:'今日は晴れです！',correction:true,revision:1});
 assert.equal((await rows()).length,0,'a source correction cannot reopen a hidden row');
 assert.equal((await call({type:'recording-export'})).text[0].original,'今日は晴れです！');
 await submit('2');clock+=3100;
 await submit('2',true,5100);
 deliver('2');
 assert.equal((await rows()).length,0,'long-expired audio is history only');
 await submit('3',true);clock+=3200;deliver('3');
 assert.equal((await rows()).length,0,'long-running final does not reopen on its own');
 await submit('4');clock+=3120;
 await submit('4',true,2800);clock+=50;await submit('5');
 deliver('4');
 assert.equal((await rows()).length,1);
 assert.equal((await rows())[0].translated,'','a newer row wins');
 clock+=3120;await submit('5',true,2900);
 await call({type:'subtitle-control',action:'stop'});
 const stopped=(await call({type:'health'})).text;
 const count=stopped.diagnostics.deliveryMetrics.endToTranslationMs.count;
 deliver('5');
 const late=(await call({type:'health'})).text;
 assert.equal(late.modelStatus,'已停止');
 assert.equal(late.diagnostics.deliveryMetrics.endToTranslationMs.count,count);
 assert.equal((await rows()).length,0);
 const values=(await call({type:'recording-export'})).text;
 assert.ok(values.every(row=>row.direction==='ja-zh'));
 assert.equal(values.filter(x=>x.translated==='今天是晴天。').length,5);
});

test('a corrected source with the same translation keeps both paused records complete',async()=>{
 let listener,client;const segments=[];
 class NativeClient {
  constructor(){client=this;}
  async request(op,fields){
   if(op!=='decode')return {};
   segments.push(fields.segment);
   return {text:'もう着いたよ',translated:'我已經到了。'};
  }
 }
 const chrome={storage:{local:{get:async()=>({speechMode:'desktop',subtitleSettings:{captionMode:'record'},languageSettings:{speechTarget:'zh'},recordedCaptions:[]}),set:async()=>{}}},tabs:{sendMessage:async()=>{},onRemoved:{addListener(){}}},offscreen:{hasDocument:async()=>true},tabCapture:{getMediaStreamId:async()=> 'stream'},runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listener=f},sendMessage:async()=>({ok:true})}};
 const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(source,{...cloudApi,...taiwanChinese,...youtubeGlossary,chrome,NativeClient,RecordingQueue,ResultGate,CueCursor,...policy,URLSearchParams,AbortSignal,AbortController,Date});
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));
 await call({type:'subtitle-control',action:'start',tabId:7});
 const at=Date.now()-3000;
 for(let i=0;i<2;i++)await call({type:'desktop-request',op:'decode',segment:String(i),utterance:String(i),final:true,audio:'test',speechAt:at+i*1600,audioEndAt:at+i*1600+800},{url:'chrome-extension://test/offscreen.html'});
 const send=result=>client.onEvent({event:'caption',segment:segments[0],result});
 send({text:'もう着いたよ。',translated:'我已經到了。',correction:true,revision:1});
 send({text:'途中',translated:'仍在路上',interim:true,finalPreview:true,targetLanguage:'zh'});
 send({text:'もう着いたよ',translated:'我已經到了。',final:true});
 const rows=(await call({type:'recording-export'})).text;
 assert.deepEqual(Array.from(rows,r=>[r.original,r.translated,r.state]),[
  ['もう着いたよ。','我已經到了。','done'],['もう着いたよ','我已經到了。','done']
 ]);
 await call({type:'subtitle-control',action:'stop'});
});
