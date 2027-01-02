import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,webcrypto} from 'node:crypto';
import vm from 'node:vm';
import {RecordingQueue} from '../recording-queue.mjs';
import {ResultGate} from '../stream-core.mjs';
import {CueCursor} from '../cue-cursor.mjs';
import {NativeCueTimeline} from '../youtube-cue.mjs';
import {TranslationMemo,validateTranslation} from '../translation-policy.mjs';
import {youtubeGlossaryPrefix} from '../youtube-glossary.mjs';

const source=readFileSync(new URL('../desktop-worker.js',import.meta.url),'utf8').replace('export class','globalThis.DesktopWorker=class');
const encoded=view=>Buffer.from(view.buffer,view.byteOffset,view.byteLength).toString('base64');
function samples(n){
 const pcm=new Float32Array(n+4).subarray(3,n+3);
 for(let i=0;i<n;i++)pcm[i]=i===1?-0:i===2?2**-149:(i%13-6)/16;
 return pcm;
}
function packet(n,changes={}){
 return {type:'decode',id:2,owner:'one',session:'first',segment:'0:2',utterance:'0:1',audio:samples(n),
  final:false,guided:true,speechSeconds:n/16000,speechEndSample:n,captureStartSample:17,captureEndSample:17+n,...changes};
}

async function adapter({offer=true,installed=true,sourceLanguage='ja',digest=webcrypto.subtle.digest.bind(webcrypto.subtle)}={}){
 let now=0,active=true,hashes=0,reply,seq=0;
 const sent=[];
 const scope={crypto:{randomUUID:()=> 'worker',subtle:digest&&{digest(...args){hashes++;return digest(...args);}}},
  performance:{now:()=>now},Float32Array,Uint8Array,btoa,
  chrome:{runtime:{onMessage:{addListener(){},removeListener(){}},async sendMessage(fields){
   sent.push(fields);
   if(fields.op==='init')return {ok:true,text:installed?{audioWindow:1}:{}};
   if(reply)return reply(fields);
   return {ok:true,text:{audioAck:++seq,audioEpoch:0}};
  }}}};
 vm.runInNewContext(source,scope);
 const worker=new scope.DesktopWorker();
 if(offer)worker.isCurrentPreview=()=>active;
 worker.heardPreview=()=>true;
 const post=data=>new Promise(resolve=>{worker.onmessage=e=>resolve(e.data);worker.postMessage(data);});
 await post({type:'init',sourceLanguage,owner:'one'});
 return {worker,post,sent,get hashes(){return hashes;},end:()=>{active=false;},age:()=>{now+=1001;},respond:fn=>{reply=fn;}};
}

test('only a negotiated, fresh growing window sends a detached suffix and exact full proof',async()=>{
 const x=await adapter(),a=packet(510),b=packet(515,{glance:true});
 const first=x.post(a);
 assert.equal(x.sent.at(-1).audio,encoded(a.audio)); // No asynchronous wait for the first packet.
 await first;
 assert.equal(x.hashes,0);
 await x.post(b);
 const tail=x.sent.at(-1);
 assert.equal('audio'in tail,false);
 assert.equal(tail.audioTail,encoded(b.audio.subarray(510)));
 assert.equal(tail.audioProof,createHash('sha256').update(b.audio).digest('base64'));
 assert.equal(tail.audioRef,1);assert.equal(tail.audioEpoch,0);assert.equal(tail.glance,true);
 assert.equal(x.hashes,1);
 assert.equal('audio'in x.worker.audioAck,false);assert.equal('audioProof'in x.worker.audioAck,false);
 const finish=packet(511,{final:true});
 await x.post(finish);
 assert.equal(x.sent.at(-1).audio,encoded(finish.audio));
 assert.equal('audioWindow'in x.sent.at(-1),false);assert.equal(x.hashes,1);
});

test('legacy app, another language, no extension support or unavailable WebCrypto keep the original shape',async()=>{
 for(const option of [{installed:false},{sourceLanguage:'ko'},{digest:null},{offer:false}]){
  const x=await adapter(option);
  await x.post(packet(8));await x.post(packet(16));
  for(const m of x.sent.slice(1)){
   assert.equal(m.audio,encoded(samples(m.captureEndSample-17)));
   assert.deepEqual(Object.keys(m).filter(k=>/^audio[A-Z]/.test(k)&&k!=='audioEndAt'),[]);
  }
  assert.equal(x.hashes,0);
 }
});

test('same length, shrink, reset, new owner, seek, disabled, blank and expired packets avoid hashing',async()=>{
 for(const changes of [{segment:'0:3'},{owner:'other'},{session:'next'},{guided:false},{speechSeconds:0},{speechEndSample:0},
  {captureStartSample:18,captureEndSample:34},{captureEndSample:0},{captureEndSample:17},'same','earlier','expired','switch','reset','empty']){
  const x=await adapter();await x.post(packet(8));
  if(changes==='expired')x.age();
  if(changes==='switch')x.worker.glanceRevision=2;
  if(changes==='reset')x.worker.audioAck=undefined;
  const next=packet(changes==='empty'?0:changes==='earlier'?7:changes==='same'?8:16,typeof changes==='object'?changes:{});
  await x.post(next);
  assert.equal(x.hashes,0,JSON.stringify(changes));
  assert.equal(x.sent.at(-1).audio,encoded(next.audio));
 }
});

test('a changed same-time prefix can replay once only on the matching unadmitted miss',async()=>{
 const x=await adapter();await x.post(packet(8));
 const b=packet(16);b.audio[2]=1;
 x.respond(()=>({ok:true,text:{audioNeedFull:{base:1,id:3},audioEpoch:0}}));
 await x.post(b);
 assert.equal(x.sent.length,4);
 assert.equal(x.sent[2].audioTail,encoded(b.audio.subarray(8)));
 assert.equal(x.sent[3].audio,encoded(b.audio));assert.equal(x.sent[3].audioRetry,3);
 assert.equal(x.worker.audioAck,undefined);
});

test('a stale, busy or failed native reply never grants a retry or future suffix',async()=>{
 for(const action of ['timeout','disconnect','busy','cancelled','wrong-base','wrong-epoch','wrong-id','disabled','error']){
  const x=await adapter();await x.post(packet(8));
  x.respond(()=>{
   if(action==='timeout'||action==='disconnect')throw new Error(action);
   if(action==='busy')return {ok:true,text:{busy:true}};
   if(action==='cancelled')x.end();
   if(action==='disabled')x.worker.glanceRevision=1;
   return {ok:action!=='error',text:{audioEpoch:action==='wrong-epoch'?1:0,
    audioNeedFull:{base:action==='wrong-base'?2:1,id:action==='wrong-id'?1:2}}};
  });
  await x.post(packet(16));
  assert.equal(x.sent.length,3,action);assert.equal(x.worker.audioAck,undefined);
 }
});

test('a reply without admission, a refused preview and a closed boundary all require the next whole packet',async()=>{
 for(const reply of [{},{busy:true},{audioAck:1},{audioAck:1,audioEpoch:0,guide:{endSample:25}}]){
  const x=await adapter();x.respond(()=>({ok:true,text:reply}));
  await x.post(packet(8));await x.post(packet(18));assert.equal(x.hashes,0);
 }
});

test('capture changes while hashing never release stale bytes',async()=>{
 for(const action of ['deactivate','switch','terminate','reset']){
  let resolve;
  const x=await adapter({digest:()=>new Promise(r=>resolve=r)});
  await x.post(packet(8));
  const waiting=x.post(packet(16));
  if(action==='terminate')x.worker.terminate();
  if(action==='deactivate')x.end();
  if(action==='switch')x.worker.glanceRevision=1;
  if(action==='reset')x.worker.serial++;
  resolve(new ArrayBuffer(32));
  if(action==='terminate')await new Promise(r=>setImmediate(r));else assert.equal((await waiting).busy,true);
  assert.equal(x.sent.length,2,action);
 }
});

test('digest failure falls back to exactly one ordinary full request if still live',async()=>{
 const x=await adapter({digest:async()=>{throw new Error('unavailable');}});
 await x.post(packet(8));await x.post(packet(16));assert.equal(x.hashes,1);
 assert.equal(x.sent.length,3);assert.equal(x.sent[2].audio,encoded(samples(16)));
 assert.equal('audioTail'in x.sent[2],false);
});

test('consecutive empty hypotheses and the first readable result stay on the immediate full path',async()=>{
 const x=await adapter();
 x.worker.heardPreview=()=>false;
 for(const n of [8,16,24]){
  const pending=x.post(packet(n));assert.equal(x.sent.at(-1).audio,encoded(samples(n)));
  await pending;
 }
 assert.equal(x.hashes,0);
 x.worker.heardPreview=()=>true;
 await x.post(packet(32));assert.equal(x.hashes,1);
});

const background=readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
async function capture({record=false,installed=true}={}){
 let receive;
 const calls=[];
 const chrome={
  storage:{local:{get:async()=>({}),set:async()=>{}},onChanged:{addListener(){}}},
  tabs:{onRemoved:{addListener(){}},sendMessage:async()=>{}},
  runtime:{id:'unit',getURL:file=>'unit/'+file,onMessage:{addListener:f=>receive=f},sendMessage:async()=>({ok:true})}
 };
 const context=vm.createContext({chrome,RecordingQueue,ResultGate,CueCursor,NativeCueTimeline,TranslationMemo,
  validateTranslation,youtubeGlossaryPrefix,AbortSignal,AbortController,Date,setTimeout(){},clearTimeout(){}});
 vm.runInContext(background,context);
 await vm.runInContext('powerReady',context);
 const client={port:{},pageTexts:1,async request(op,fields){
  if(op==='init')return installed?{glances:true,audioWindow:1}:{};
  assert.equal(op,'decode');
  calls.push(fields);return {text:'',pending:true};
 }};
 const setup=vm.runInContext(`(client,record)=>{
  desktopClient=client;running=true;captureRole=engineMode='desktop';speechFrom='ja';captionInput='audio';
  captionMode=record?'record':'realtime';audioOwner='graph';gate.session='timeline';captureTabId=17;
  recording.updateExternal=async()=>{};viewPaused=true;
  return {event:desktopEvent,session:()=>gate.session};
 }`,context)(client,record);
 const send=fields=>new Promise(resolve=>{
  const pending=receive({type:'desktop-request',owner:'graph',workerToken:'worker',audioWindow:1,...fields},
   {id:'unit',url:chrome.runtime.getURL('offscreen.html')},resolve);
  if(pending!==true)resolve();
 });
 const init=()=>send({op:'init'});
 await init();
 const decode=async(segment='1:2',fields={})=>{
  const before=calls.length;
  await send({op:'decode',session:setup.session(),segment,final:false,guided:true,captureStartSample:0,
   captureEndSample:4,speechSeconds:4/16000,speechEndSample:4,audio:'AAAAAAAAAAAAAAAAAAAAAA==',...fields});
  assert.ok(calls.length<=before+1);
  return calls[before];
 };
 const heard=(row,result)=>setup.event(result?{event:'caption',segment:row.segment,result}:
  {event:'source',segment:row.segment,text:'おはよう'});
 return {decode,heard,init,change:code=>vm.runInContext(code,context)};
}

test('a hidden local page may finish only after this connection produced words, including in another cue',async()=>{
 for(const record of [false,true]){
  const h=await capture({record});
  const first=await h.decode('1:1',{finishPage:true});
  assert.equal('finishPage'in first,false);
  assert.equal('finishPage'in await h.decode('1:1'),false);
  h.heard(first);
  const next=await h.decode();
  assert.equal(next.finishPage,true);
  assert.equal(next.audioWindow,1);
  h.change('viewPaused=false');
  const visible=await h.decode();
  assert.equal('finishPage'in visible,false);
  const {finishPage,...rest}=next;
  assert.deepEqual(rest,{...visible});
  h.change('viewPaused=true;desktopClient.pageTexts=0');
  assert.equal('finishPage'in await h.decode(),false);
  h.change('desktopClient.pageTexts=1;captionInput="auto"');
  assert.equal((await h.decode()).finishPage,true);
 }
});

test('a whole first final can establish readiness but no final, glance or unverified packet gets the hint',async()=>{
 const h=await capture();
 const first=await h.decode('1:1',{final:true,audioWindow:undefined});
 assert.equal('finishPage'in first,false);
 h.heard(first,{text:'おはよう',translated:'早安',final:true});
 assert.equal((await h.decode()).finishPage,true);
 for(const flags of [{glance:true},{final:true},{guided:false},{audioWindow:undefined},
  {workerToken:'old'},{owner:'old'},{session:'old'},{captureEndSample:undefined}]){
  const row=await h.decode('1:3',{finishPage:true,...flags});
  assert.equal('finishPage'in (row||{}),false,JSON.stringify(flags));
 }
});

test('a rejected source, old worker, legacy receiver or prior timeline cannot establish readiness',async()=>{
 for(const result of [{text:''},{text:'仮',translationEnabled:false,transcriptionOnly:true},
  {text:'仮',final:true,error:'failed'},{text:'仮',correction:true}]){
  const h=await capture();
  h.heard(await h.decode('1:1'),result);
  assert.equal('finishPage'in await h.decode(),false);
 }
 const old=await capture({installed:false});
 old.heard(await old.decode('1:1'));
 assert.equal('finishPage'in await old.decode(),false);
 const h=await capture(),row=await h.decode('1:1');
 h.heard(row);
 await h.init();
 h.heard(row);
 const after=await h.decode();
 assert.equal('finishPage'in after,false);
 h.heard(after);
 h.change('gate.session="another"');
 const next=await h.decode('2:1');
 assert.equal('finishPage'in next,false);
 h.heard(next);
 assert.equal((await h.decode('2:2')).finishPage,true);
});

test('the live request rechecks page, capture, power and transport ownership without accepting a caller hint',async()=>{
 for(const change of ['captionInput="player"','captionInput="youtube"','speechFrom="ko"','speechTo="en"',
  'captionMode="record"','desktopClient.port={}','desktopPaused=true','translationEpoch++',
  'masterEnabled=false','translationEnabled=false','captureRole="shared"','captureTabId=21',
  'drainingSession=gate.session','tabWatch={restoring:true}','desktopPerformance={previewsPaused:true}']){
  const h=await capture();
  h.heard(await h.decode('1:1'));
  h.change(change);
  const row=await h.decode('1:2',{finishPage:true});
  assert.equal('finishPage'in (row||{}),false,change);
 }
});
