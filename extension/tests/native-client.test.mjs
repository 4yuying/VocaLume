import {test} from 'node:test';
import assert from 'node:assert/strict';
import {NativeClient} from '../native-client.mjs';
test('native responses correlate by ID; disconnect rejects pending work',async()=>{
 let response,disconnected;const sent=[];
 const port={onMessage:{addListener:f=>response=f},onDisconnect:{addListener:f=>disconnected=f},postMessage:m=>sent.push(m),disconnect(){}};
 const runtime={connectNative:()=>port},client=new NativeClient(runtime);
 const a=client.request('decode'),b=client.request('translate');
 response({id:sent[0].id,event:'source',text:'日本語'});
 assert.equal(client.pending.size,2);
 response({id:sent[1].id,ok:true,result:{text:'中文'}});
 response({id:sent[0].id,ok:true,result:{text:'日本語'}});
 assert.equal((await a).text,'日本語');assert.equal((await b).text,'中文');
 const c=client.request('decode');const rejection=assert.rejects(c,/disconnected/);
 disconnected();await rejection;assert.equal(client.pending.size,0);
});
test('a synchronous send failure invalidates the old port capability exactly once',async()=>{
 const ports=[];
 const client=new NativeClient({connectNative(){
  const port={onMessage:{addListener:f=>port.receive=f},onDisconnect:{addListener:f=>port.died=f},
   postMessage(m){port.sent.push(m);},disconnect(){},sent:[]};
  ports.push(port);return port;
 }});
 let capable=false,disconnects=0;
 client.onDisconnect=()=>{capable=false;disconnects++;};
 const status=client.request('status',{launch:false});
 const first=ports[0];
 first.receive({id:first.sent[0].id,ok:true,result:{supportsTranscriptionOnly:true}});
 capable=(await status).supportsTranscriptionOnly;
 first.postMessage=()=>{throw new Error('disconnected port');};
 await assert.rejects(client.request('decode',{translationEnabled:false}),/disconnected port/);
 assert.equal(capable,false);
 assert.equal(disconnects,1);
 assert.equal(client.pending.size,0);
 const probe=client.request('status',{launch:false});
 const next=ports[1];
 first.died();
 assert.equal(disconnects,1);
 assert.equal(client.port,next);
 assert.deepEqual(next.sent.map(m=>[m.op,m.launch]),[['status',false]]);
 next.receive({id:next.sent[0].id,ok:true,result:{supportsTranscriptionOnly:false}});
 assert.equal((await probe).supportsTranscriptionOnly,false);
 client.close();
});
test('late caption events remain observable after a decode response',async()=>{
 let receive;const port={onMessage:{addListener:f=>receive=f},onDisconnect:{addListener(){}},postMessage(){},disconnect(){}};
 const client=new NativeClient({connectNative:()=>port});const events=[];client.onEvent=e=>events.push(e);
 const pending=client.request('decode');receive({id:1,ok:true,result:{text:'魚'}});await pending;
 receive({event:'caption',segment:'one',result:{text:'魚',translated:'魚'}});
 assert.equal(events.length,1);assert.equal(client.pending.size,0);client.close();
});

test('a text request retries once on a fresh host, but never retries a logical error',async()=>{
 const ports=[];
 const runtime={lastError:{message:'Native host has exited.'},connectNative(){
  const port={onMessage:{addListener:f=>port.receive=f},onDisconnect:{addListener:f=>port.died=f},disconnect(){},postMessage(m){port.sent=m;}};
  ports.push(port);return port;
 }};
 const client=new NativeClient(runtime),reply=client.request('translate',{text:'今日は',direction:'ja-zh'},2000);
 ports[0].died();
 await new Promise(resolve=>setTimeout(resolve,240));
 assert.equal(ports.length,2);
 ports[0].receive({id:ports[0].sent.id,ok:true,result:{text:'stale'}});
 ports[1].receive({id:ports[1].sent.id,ok:true,result:{text:'今天'}});
 assert.equal((await reply).text,'今天');
 const logical=client.request('translate');
 ports[1].receive({id:ports[1].sent.id,ok:false,error:'Invalid text'});
 await assert.rejects(logical,/Invalid text/);assert.equal(ports.length,2);client.close();
});

test('a page text burst cannot consume the slots reserved for CC and audio',async()=>{
 const sent=[];
 const port={onMessage:{addListener:f=>port.receive=f},onDisconnect:{addListener(){}},postMessage:m=>sent.push(m),disconnect(){}};
 const client=new NativeClient({connectNative:()=>port});
 const queued=Array.from({length:12},()=>client.requestOnce('translate',{},5000));
 await assert.rejects(client.requestOnce('translate',{},5000),/queue is full/);
 const caption=client.requestOnce('translate',{liveCaption:true},5000);
 const audio=client.requestOnce('decode',{},5000);
 assert.equal(sent.length,14);
 for(const request of sent)port.receive({id:request.id,ok:true,result:'ok'});
 assert.deepEqual(await Promise.all([...queued,caption,audio]),Array(14).fill('ok'));
 client.close();
});

test('a busy text queue retries once on the same port and never replays audio',async()=>{
 let connects=0;const sent=[];
 const port={onMessage:{addListener:f=>port.receive=f},onDisconnect:{addListener(){}},disconnect(){},postMessage:m=>sent.push(m)};
 const client=new NativeClient({connectNative(){connects++;return port;}});
 const pending=client.request('translate',{text:'こんばんは'},2000);
 port.receive({id:sent[0].id,ok:false,error:'Desktop queue is full; please retry'});
 await new Promise(resolve=>setTimeout(resolve,450));assert.equal(sent.length,2);assert.equal(connects,1);
 port.receive({id:sent[1].id,ok:true,result:{text:'晚上好'}});assert.equal((await pending).text,'晚上好');
 const audio=client.request('decode',{},2000),rejected=assert.rejects(audio,/queue is full/);
 port.receive({id:sent[2].id,ok:false,error:'Desktop queue is full'});await rejected;
 assert.equal(sent.length,3);client.close();
});

test('busy retry remains bounded and respects a request budget too short for backoff',async()=>{
 let attempts=0;
 const port={onMessage:{addListener:f=>port.receive=f},onDisconnect:{addListener(){}},disconnect(){},postMessage:m=>{attempts++;queueMicrotask(()=>port.receive({id:m.id,ok:false,error:'Desktop queue is full'}));}};
 const client=new NativeClient({connectNative:()=>port});
 await assert.rejects(client.request('translate',{},2000),/queue is full/);assert.equal(attempts,2);
 await assert.rejects(client.request('translate',{},100),/queue is full/);assert.equal(attempts,3);
 client.close();
});

test('power off reaches a saturated port and a later stop still covers new page work',async()=>{
 const sent=[];
 const port={onMessage:{addListener:f=>port.receive=f},onDisconnect:{addListener(){}},postMessage:m=>sent.push(m),disconnect(){}};
 const client=new NativeClient({connectNative:()=>port});
 client.lanes=8;
 const controls=Array.from({length:16},()=>client.requestOnce('settings'));
 const jobs=Array.from({length:21},(_,i)=>assert.rejects(client.request('translate',
  {pagePrompt:true,pageRun:'doc'+(i%3)+':1',text:'p'+i}),/TRANSLATION_DISABLED/));
 assert.equal(client.turns.length,1);
 const first=client.cancelTranslations();
 assert.equal(client.turns.length,0);
 const fresh=assert.rejects(client.request('translate',{pagePrompt:true,pageRun:'doc1:2',text:'fresh'}),/TRANSLATION_DISABLED/);
 const second=client.cancelTranslations();
 const controlsLeft=client.pending.size;
 const full=assert.rejects(client.requestOnce('settings'),/queue is full/);
 for(const message of sent)port.receive({id:message.id,ok:true,result:'ok'});
 await Promise.all([...controls,...jobs,first,fresh,second,full]);
 assert.equal(controlsLeft,17);
 assert.deepEqual(sent.slice(-3).map(m=>m.op),['cancel-translation','translate','cancel-translation']);
 assert.equal(sent.filter(m=>m.op==='translate').length,21);
 assert.equal(client.pending.size,0);
 client.close();
});

test('power off cancels only on the open port, drops late results and tolerates an older companion',async()=>{
 let connects=0;const sent=[];
 const port={onMessage:{addListener:f=>port.receive=f},onDisconnect:{addListener(){}},postMessage:m=>sent.push(m),disconnect(){}};
 const client=new NativeClient({connectNative(){connects++;return port;}});
 await client.cancelTranslations();
 assert.equal(connects,0);
 const audio=client.request('decode'),text=client.request('translate');
 const rejected=assert.rejects(text,/TRANSLATION_DISABLED/);
 const cancel=client.cancelTranslations();
 assert.deepEqual(sent.at(-1),{op:'cancel-translation',id:3,launch:false});
 port.receive({id:3,ok:false,error:'Unsupported operation'});
 port.receive({id:2,ok:true,result:{text:'late'}});
 port.receive({id:1,ok:true,result:{text:'original'}});
 await Promise.all([cancel,rejected]);assert.equal((await audio).text,'original');
 const next=client.request('translate');
 port.receive({id:4,ok:true,result:{text:'fresh'}});
 assert.equal((await next).text,'fresh');assert.equal(connects,1);
 client.close();
});

test('body reads keep their original deadline across the native page queue',async t=>{
 const sent=[];
 const port={onMessage:{addListener:f=>port.receive=f},onDisconnect:{addListener(){}},postMessage:m=>sent.push(m)};
 const client=new NativeClient({connectNative:()=>port});
 let now=100000;
 t.mock.method(Date,'now',()=>now);
 const fields=Object.freeze({direction:'en-zh',pageRun:'f3d00ca4-4804-4109-8deb-8b89c45bd6ae:1',pagePrompt:true,text:'A sentence.'});
 const jobs=Array.from({length:13},()=>client.request('translate',fields,5000));
 assert.equal(sent.length,12);
 now+=900;
 port.receive({id:sent[0].id,ok:true,result:{text:'一句話。'}});
 assert.equal(sent.length,13);
 for(const {id} of sent.slice(1))port.receive({id,ok:true,result:{text:'一句話。'}});
 assert.equal((await Promise.all(jobs)).length,13);
 assert.equal(sent[0].pageUntil,105000);
 assert.equal(sent[12].pageUntil,105000);
 assert.equal('pageUntil' in fields,false);
 assert.equal(client.pending.size,0);
});
test('the live yield budget is local to an eligible page body request',async t=>{
 const sent=[];
 const port={onMessage:{addListener:f=>port.receive=f},onDisconnect:{addListener(){}},postMessage:m=>sent.push(m)};
 const client=new NativeClient({connectNative:()=>port});
 t.mock.method(Date,'now',()=>600000);
 const fields={direction:'ja-zh',pageRun:'f3d00ca4-4804-4109-8deb-8b89c45bd6ae:1',pagePrompt:true,text:'本日はお休みです。'};
 for(const [op,changes,ms,until] of [
  ['translate',{},120000,720000],['translate',{direction:'en-zh'},900,600900],
  ['translate',{liveCaption:true}],['translate',{opening:true}],['translate',{interactive:true}],
  ['translate',{pageRun:undefined}],['translate',{pageRetryRun:fields.pageRun}],['translate',{quality:'quality'}],
  ['translate',{pagePrompt:false,pageUntil:700000}],['translate',{direction:'ja-en'}],
  ['translate',{youtubeGlossary:[{source:'本日',target:'今天'}]}],['translate',{},120001],
  ['review',{}],['decode',{}],['settings',{}]
 ]){
  const request=client.requestOnce(op,{...fields,...changes},ms);
  const m=sent.at(-1);
  port.receive({id:m.id,ok:true,result:{text:'本日休息。'}});
  await request;
  assert.equal(m.pageUntil,until);
  if(until===undefined)assert.equal('pageUntil' in m,false);
 }
});

test('connecting the port cannot move a page deadline',async t=>{
 let now=401000,out;
 t.mock.method(Date,'now',()=>now);
 const port={onMessage:{addListener:f=>port.receive=f},onDisconnect:{addListener(){}},postMessage:m=>{out=m;}};
 const client=new NativeClient({connectNative(){now+=900;return port;}});
 const request=client.request('translate',{pagePrompt:true,pageRun:'f3d00ca4-4804-4109-8deb-8b89c45bd6ae:1',direction:'en-zh',text:'This page.'},4000);
 port.receive({id:out.id,ok:true,result:{text:'本頁。'}});
 await request;
 assert.equal(out.pageUntil,405000);
});
