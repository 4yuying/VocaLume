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
const turn=()=>new Promise(resolve=>setImmediate(resolve));
const first='橋を渡ります。',second='橋を渡りますか。',zh='要過橋了。';
const ready=(text=first,translated=zh)=>({text,translated,targetLanguage:'zh',final:true});
const pending=text=>({text,translated:'',pending:true});

async function fixture(mode,translate=async()=>zh,persisted=false){
 let now=44000,receive,client,next,seq=0;
 const timers=new Map(),jobs=new Map(),pushes=[];
 const settings={speechMode:'desktop',subtitleSettings:{captionMode:mode,holdSeconds:3},
  languageSettings:{speechSource:'ja',speechTarget:'zh'},recordedCaptions:[]};
 const chrome={
  storage:{local:{get:async()=>settings,set:async()=>{}}},
  tabs:{onRemoved:{addListener(){}},sendMessage:async(_,m)=>{if(m.type==='subtitle-update')pushes.push(m.item);}},
  tabCapture:{getMediaStreamId:async()=>'stream'},offscreen:{hasDocument:async()=>true},
  runtime:{getURL:f=>'extension-test/'+f,onMessage:{addListener:fn=>receive=fn},sendMessage:async()=>({ok:true})}
 };
 class NativeClient{
  constructor(){client=this;}
  async request(op,fields){
   if(op==='init')return {role:'desktop'};
   if(op!=='decode')return {};
   const {id,answer,confirm}=next;
   jobs.set(id,fields.segment);
   if(confirm)this.onEvent({event:'source',segment:fields.segment,text:confirm});
   if(answer instanceof Error)throw answer;
   return answer;
  }
 }
 const disk=new Map();
 const history=persisted?{
  restore:async()=>({entries:[],failed:0}),
  write:async rows=>{for(const row of rows)disk.set(row.key,{...row});},
  failedEntries:async()=>[...disk.values()].filter(r=>r.state==='failed'),
  export:async()=>[...disk.values()]
 }:null;
 class Journal extends RecordingQueue{
  constructor(options){super({...options,translate,history});}
 }
 vm.runInNewContext(source,{chrome,NativeClient,RecordingQueue:Journal,ResultGate,CueCursor,TranslationMemo,
  validateTranslation,youtubeGlossaryPrefix,AbortController,AbortSignal,Date:{now:()=>now},
  setTimeout(fn,ms){timers.set(++seq,{fn,at:now+ms});return seq;},clearTimeout:id=>timers.delete(id)});
 const call=(msg,sender={})=>new Promise(resolve=>receive(msg,sender,resolve));
 const asTab={tab:{id:7}};
 const decode=(id,answer,confirm='',final=true)=>{
  next={id,answer,confirm};
  return call({type:'desktop-request',op:'decode',segment:String(id),final,speechAt:now-200,audioEndAt:now},
   {url:chrome.runtime.getURL('offscreen.html')});
 };
 const emitAt=(segment,result)=>client.onEvent({event:'caption',segment,result});
 const emit=(id,result)=>emitAt(jobs.get(id),result);
 const current=async()=>(await call({type:'subtitles'},asTab)).text.items[0];
 const start=await call({type:'subtitle-control',action:'start',tabId:7});
 assert.equal(start.ok,true);
 return {decode,emit,emitAt,current,pushes,jobs,
  rows:async()=>(await current())?.recordingRows??[],
  journal:async()=>(await call({type:'recording-export'})).text,
  health:async()=>(await call({type:'health'})).text,
  retry:async()=>{assert.equal((await call({type:'recording-retry'})).ok,true);await turn();},
  seek:async()=>{assert.equal((await call({type:'subtitle-reset'},asTab)).ok,true);},
  advance(ms){now+=ms;for(const [id,t] of timers)if(now>=t.at){timers.delete(id);t.fn();}}
 };
}

for(const [name,reply] of [
 ['empty',{text:'',translated:''}],
 ['wrong language',{text:first,translated:'The bridge.',targetLanguage:'en'}],
 ['invalid translation',{text:first,translated:'<think>未完成',targetLanguage:'zh'}],
 ['connection error',new Error('disconnected')]
]){
 test('confirmed source survives '+name+' and is retryable once',async()=>{
  let calls=0;
  const f=await fixture('record',async(text,entry)=>{
   calls++;assert.equal(text,first);assert.equal(entry.direction,'ja-zh');return zh;
  });
  await f.decode(1,reply,first);
  const before=(await f.rows())[0];
  assert.equal(before.original,first);assert.equal(before.failed,1);
  assert.equal(before.translated,'');assert.equal(before.pending,0);
  assert.equal((await f.health()).recordingFailed,1);
  await f.retry();await f.retry();
  assert.equal(calls,1);assert.equal((await f.health()).recordingFailed,0);
  const journal=await f.journal();assert.equal(journal.length,1);
  assert.equal(journal[0].original,first);assert.equal(journal[0].translated,zh);
  assert.equal(journal[0].state,'done');assert.equal((await f.rows())[0].translated,zh);
 });
}

test('same words on separate segments keep their own records and drafts',async()=>{
 const f=await fixture('record');
 await f.decode(1,ready());
 f.advance(150);
 await f.decode(2,pending(first),first);
 const rows=await f.rows();
 assert.equal(rows.length,2);assert.notEqual(rows[0].id,rows[1].id);
 assert.equal(rows[0].translated,zh);assert.equal(rows[1].translated,'');assert.equal(rows[1].pending,1);
 f.emit(2,ready());assert.deepEqual(Array.from(await f.rows(),r=>r.translated),[zh,zh]);
 f.advance(120);await f.decode(3,pending(first),first);
 f.emit(3,ready(second,'要過橋嗎？'));
 assert.deepEqual(Array.from(await f.journal(),r=>r.original),[first,first,second]);
 assert.equal(new Set((await f.journal()).map(r=>r.key)).size,3);
});

test('single display keeps the second identical final and rotates on its own deadline',async()=>{
 const f=await fixture('realtime');
 await f.decode(1,ready());const a=await f.current();
 f.advance(150);await f.decode(2,pending(first),first);f.emit(2,ready());
 assert.equal((await f.current()).id,a.id);
 f.advance(850);const b=await f.current();
 assert.notEqual(b.id,a.id);assert.equal(b.translated,zh);
 assert.equal(b.expiresAt-a.expiresAt,1);
 f.emit(1,{...ready(first,'前句修訂'),correction:true,revision:1});
 assert.equal((await f.current()).translated,zh);
 f.advance(3000);assert.equal(await f.current(),undefined);
});

test('duplicate failures cannot erase a finished manual retry or poison identical neighbours',async()=>{
 const f=await fixture('record');
 await f.decode(1,new Error('delayed'),first);f.advance(20);await f.decode(2,ready());
 await f.retry();
 assert.equal((await f.journal())[0].translated,zh);
 const before=(await f.current()).expiresAt;
 f.advance(100);
 f.emit(1,{text:first,translated:'',final:true,error:'late failure'});
 assert.equal((await f.health()).recordingFailed,0);
 assert.deepEqual(Array.from(await f.rows(),r=>r.translated),[zh,zh]);
 assert.deepEqual(Array.from(await f.journal(),r=>r.state),['done','done']);
 assert.equal((await f.current()).expiresAt,before);
});

test('a late same-source failure does not interrupt an active retry',async()=>{
 let finish;
 const f=await fixture('record',()=>new Promise(resolve=>{finish=resolve;}));
 await f.decode(1,new Error('delayed'),first);await f.retry();
 assert.equal((await f.journal())[0].state,'working');
 f.emit(1,{text:'',translated:'',final:true});
 finish(zh);await turn();
 assert.equal((await f.journal())[0].translated,zh);
 assert.equal((await f.health()).recordingFailed,0);
});

test('genuine recovery, source changes and explicit corrections remain authoritative',async()=>{
 const f=await fixture('record');
 await f.decode(1,new Error('delayed'),first);
 f.emit(1,{text:second,translated:'',final:true});
 assert.equal((await f.journal())[0].original,second);
 f.emit(1,ready(second,'要過橋嗎？'));
 assert.equal((await f.journal())[0].translated,'要過橋嗎？');
 f.emit(1,{...ready(second,'過橋嗎？'),correction:true,revision:2});
 assert.equal((await f.journal())[0].translated,'過橋嗎？');
});

test('explicit transcription after an unsuccessful final removes the retry state',async()=>{
 const f=await fixture('record');
 await f.decode(1,new Error('delayed'),first);
 f.emit(1,{text:first,translated:'',final:true,transcriptionOnly:true,translationEnabled:false});
 assert.equal((await f.journal())[0].state,'done');
 assert.equal((await f.health()).recordingFailed,0);
});

test('a late earlier session cannot replace the latest repeat',async()=>{
 const f=await fixture('record');
 await f.decode(1,pending(first),first);const key=f.jobs.get(1);await f.seek();
 f.advance(40);await f.decode(2,ready());
 f.emit(1,ready(first,'上一場。'));
 assert.notEqual(key,f.jobs.get(2));
 const rows=await f.rows();assert.equal(rows.length,1);assert.equal(rows[0].translated,zh);
 assert.deepEqual(Array.from(await f.journal(),r=>r.translated),['上一場。',zh]);
});

test('same time, same text, different segments keep independent successes and failures',async()=>{
 const f=await fixture('record',undefined,true);
 await f.decode(1,new Error('delayed'),first);await f.retry();
 await f.decode(2,pending(first),first);
 f.emit(1,{...ready(first,''),timestamp:400});
 let list=await f.journal();
 assert.equal(list[0].createdAt,list[1].createdAt);assert.notEqual(list[0].key,list[1].key);
 assert.deepEqual(Array.from(list,r=>r.state),['done','streaming']);
 f.emit(2,{...ready(first,''),timestamp:400});
 assert.deepEqual(Array.from(await f.journal(),r=>r.state),['done','failed']);
 f.emit(2,{...ready(first,'我過橋了。'),timestamp:410});
 assert.deepEqual(Array.from(await f.rows(),r=>r.translated),[zh,'我過橋了。']);
});

test('same raw segment in a new session is independent of a late reply',async()=>{
 const f=await fixture('record',undefined,true);
 await f.decode(1,new Error('delayed'),first);const old=f.jobs.get(1);
 await f.retry();await f.seek();
 await f.decode(1,pending(first),first);
 assert.notEqual(f.jobs.get(1),old);
 f.emitAt(old,{...ready(first,''),timestamp:5});
 const rows=await f.rows();
 assert.equal(rows.length,1);assert.equal(rows[0].id,f.jobs.get(1));assert.equal(rows[0].pending,1);
 assert.deepEqual(Array.from(await f.journal(),r=>r.state),['done','streaming']);
 f.emit(1,ready(first,'早已過橋。'));
 assert.deepEqual(Array.from(await f.journal(),r=>r.translated),[zh,'早已過橋。']);
});

test('a revision for a manually recovered caption edits only the addressed record',async()=>{
 const f=await fixture('record');
 await f.decode(1,new Error('delayed'),first);await f.retry();
 f.advance(100);await f.decode(2,ready());
 f.emit(1,{...ready(first,''),timestamp:650});
 f.emit(1,{...ready(first,'我會過橋。'),revision:3,correction:true,timestamp:660});
 f.emit(1,{...ready(first,'過時譯文。'),revision:2,correction:true,timestamp:670});
 assert.deepEqual(Array.from(await f.journal(),r=>r.translated),['我會過橋。',zh]);
 assert.equal((await f.health()).recordingFailed,0);
});

test('a recovered record stays exported once the rolling journal has compacted',async()=>{
 const f=await fixture('record',undefined,true);
 await f.decode(1,new Error('delayed'),first);await f.retry();
 for(let i=2;i<=83;i++){f.advance(20);await f.decode(i,ready(second,'要過橋嗎？'));}
 const visible=Array.from(await f.rows(),r=>r.id);
 f.emit(1,{...ready(first,''),timestamp:44000});
 const list=await f.journal();
 assert.equal(list.length,83);assert.equal(list[0].translated,zh);assert.equal(list[0].state,'done');
 assert.equal(visible.length,4);assert.deepEqual(Array.from(await f.rows(),r=>r.id),visible);
});

test('a real recovered final can finish a manual retry early',async()=>{
 let finish;
 const f=await fixture('record',()=>new Promise(resolve=>{finish=resolve;}));
 await f.decode(1,new Error('delayed'),first);await f.retry();
 f.emit(1,ready(first,'我會過橋。'));
 finish(zh);await turn();
 assert.equal((await f.journal())[0].translated,'我會過橋。');
 assert.equal((await f.health()).recordingFailed,0);
});

test('a single failed pair shows only its own original and accepts a real recovery',async()=>{
 const f=await fixture('realtime');
 await f.decode(1,ready(first,''),first);
 const item=await f.current();
 assert.equal(item.original,first);assert.ok(item.error);assert.equal(item.translated,'');
 f.emit(1,ready());assert.equal((await f.current()).translated,zh);
 f.advance(100);await f.decode(2,ready(second,'過橋嗎？'));
 f.advance(900);assert.equal((await f.current()).original,second);
 f.emit(1,ready(first,''));assert.equal((await f.current()).translated,'過橋嗎？');
});

for(const priorCorrection of [false,true]){
 test('duplicate failures cannot consume correction numbers after '+(priorCorrection?'a correction':'a failure'),async()=>{
  const f=await fixture('record');
  await f.decode(1,priorCorrection?ready():new Error('delayed'),first);
  if(priorCorrection)f.emit(1,{...ready(first,''),revision:7,correction:true});
  assert.equal((await f.journal())[0].state,'failed');
  await f.retry();
  f.emit(1,{...ready(first,''),revision:Number.MAX_SAFE_INTEGER});
  if(priorCorrection)f.emit(1,{...ready(first,'過時修訂。'),revision:6,correction:true});
  assert.equal((await f.journal())[0].translated,zh);
  f.emit(1,{...ready(first,'正確修訂。'),revision:priorCorrection?8:1,correction:true});
  assert.equal((await f.journal())[0].translated,'正確修訂。');
 });
}

test('a real correction may fail and may subsequently change the original',async()=>{
 const f=await fixture('record');
 await f.decode(1,new Error('delayed'),first);await f.retry();
 f.emit(1,{...ready(first,''),revision:1,correction:true});
 assert.equal((await f.journal())[0].state,'failed');
 f.emit(1,{...ready(second,'要過橋嗎？'),revision:2,correction:true});
 const [row]=await f.journal();
 assert.equal(row.state,'done');assert.equal(row.original,second);assert.equal(row.translated,'要過橋嗎？');
});
