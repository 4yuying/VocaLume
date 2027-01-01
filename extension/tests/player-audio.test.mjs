// Player frame and capture mocks, replacement, ad and disconnect cases adapted
// from humanNoC3, PR #74 (1f37408), for the 5.0 player port and track lifecycle.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {SpeechResultFilter,cleanText} from '../stream-core.mjs';
import {Agreement,DecodeQueue,Measurements} from '../streaming.mjs';
import {PreviewBudget} from '../preview-budget.mjs';
const read=f=>fs.readFileSync(new URL('../'+f,import.meta.url),'utf8');
const flush=()=>new Promise(r=>setImmediate(r));
function page(){
 const ctx={document:{querySelector:()=>null},btoa,addEventListener(){},setTimeout,chrome:{runtime:{id:'vl',onMessage:{addListener(){}}}}};
 ctx.window=ctx;ctx.top=ctx;vm.runInNewContext(read('player-audio.js'),ctx);return ctx.VocaLumePlayerAudio;
}
function host(){
 let listen,connect,captured=0;const sent=[],vad=[],speech=[],timers=[];
 const chrome={runtime:{id:'vl',getURL:p=>p,sendMessage:async m=>{sent.push(m);return {ok:true};},onMessage:{addListener:f=>listen=f},onConnect:{addListener:f=>connect=f}}};
 class Worker{constructor(url){this.url=String(url);}postMessage(m){if(this.url.startsWith('vad'))vad.push([this,m]);else speech.push([this,m]);}terminate(){}}
 let now=1000;const D=class extends Date{static now(){return now;}};
 vm.runInNewContext(read('offscreen.js').replace(/^import .*;\n/gm,''),{chrome,Worker,DesktopWorker:Worker,atob,Date:D,
  navigator:{mediaDevices:{getUserMedia:async()=>{captured++;throw Error('must not capture');}}},SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,
  performance:{now:()=>0},setTimeout:(f,ms)=>{timers.push([f,ms]);return timers.length;},clearTimeout:i=>{if(timers[i-1])timers[i-1][0]=()=>{};},setInterval:(f,ms)=>{timers.push([f,ms]);return timers.length;},clearInterval:i=>{if(timers[i-1])timers[i-1][0]=()=>{};}});
 const port=(session='A',o={})=>{const p={name:'player-audio:'+session,sender:{id:'vl',tab:{id:9},frameId:0,...o},open:true,got:[],postMessage(m){p.got.push(m);},onMessage:{addListener:f=>p.data=f},onDisconnect:{addListener:f=>p.gone=f},disconnect(){p.open=false;}};connect(p);return p;};
 return {sent,vad,speech,timers,port,tick:ms=>now+=ms,captured:()=>captured,call:m=>new Promise(r=>listen(m,{},r)),
  start(){return this.call({type:'offscreen-start',playerAudio:true,mode:'browser',session:'A',tabId:9});},
  ready(){const [w]=vad[0];w.onmessage({data:{type:'ready'}});}};
}
test('resamples stereo to 16 kHz mono without drift and encodes 16-bit frames',()=>{
 const P=page();
 for(const rate of [16000,44100,48000]){
  const out=[];const feed=P.mixer(f=>out.push(f));
  for(let n=0;n<rate*4;n+=480){const a=new Float32Array(480).fill(.5),b=new Float32Array(480).fill(-.1);feed([a,b],rate);}
  assert.ok(Math.abs(out.length*2048-64000)<=2048+480,rate+' '+out.length);
  assert.ok(out.every(f=>f.every(v=>Math.abs(v-.2)<1e-6)));
 }
 assert.equal(P.encode(new Float32Array(2048)).length,5464);
});
test('rate changes preserve the waveform across partial samples and packet boundaries',()=>{
 const out=[],feed=page().mixer(packet=>out.push(packet));
 const low=Float32Array.from({length:1024},(_,i)=>(i%8-4)/4);
 const tail=Float32Array.from({length:4095},(_,i)=>(3-i%7)/4);
 feed([Float32Array.of(1)],32000); // half an output sample
 feed([low.subarray(0,511)],8000);
 feed([low.subarray(511)],8000);
 assert.equal(out.length,1);
 feed([tail],32000);
 assert.equal(out.length,2);
 // Each low-rate value spans half a window, a full window and half the next.
 for(let i=0;i<low.length;i++){
  assert.equal(out[0][2*i],((i?low[i-1]:1)+low[i])/2);
  assert.equal(out[0][2*i+1],low[i]);
 }
 assert.equal(out[1][0],(low.at(-1)+tail[0])/2);
 for(let i=1;i<2048;i++)assert.equal(out[1][i],(tail[2*i-1]+tail[2*i])/2);
});

test('48 kHz to 44.1 kHz and back keeps both fractional boundaries in the same packet',()=>{
 const out=[],feed=page().mixer(packet=>out.push(packet));
 const middle=new Float32Array(441).fill(-.5);middle[440]=.5;
 feed([Float32Array.of(1)],48000);
 feed([middle],44100); // exactly 160 output samples, starting one third into a window
 feed([new Float32Array(5663).fill(-.25)],48000);
 assert.equal(out.length,1);
 assert.ok(Math.abs(out[0][0])<1e-6);
 assert.equal(out[0][1],-.5);
 assert.ok(Math.abs(out[0][160])<1e-6);
 assert.equal(out[0][2047],-.25);
});

for(const [missed,readFirst,byId] of [[false,false,false],[true,false,false],[true,true,false],[true,true,true]])test('same-video replacement releases a live reader, missed removetrack='+missed+', read first='+readFirst+', ID lookup='+byId,async()=>{
 const watches=new Set(),listeners=new Set(),sent=[],stopped=[],closed=[];
 const track=id=>({id:String(id),readyState:'live',stop:()=>stopped.push(id)});
 const old=track(1),next=track(2);
 let selected=old,tries=0,deliver,cancels=0,lists=0;
 const video={closest:()=>null,captureStream(){
  tries++;
  return {getAudioTracks:()=>{lists++;return [selected];},getTracks:()=>[selected],
   getTrackById:byId?id=>selected.id===id?selected:null:undefined,
   addEventListener(name,f){if(name==='removetrack')listeners.add(f);},
   removeEventListener(name,f){if(name==='removetrack')listeners.delete(f);}};
 }};
 class Processor{constructor(){
  this.readable={getReader:()=>({read:()=>new Promise(resolve=>deliver=resolve),
   cancel:async()=>{cancels++;deliver({done:true});}})};
 }}
 const data=v=>({value:{numberOfChannels:1,numberOfFrames:6144,sampleRate:48000,
  copyTo:p=>p.fill(v),close:()=>closed.push(v)}});
 const ctx={btoa,document:{querySelector:()=>video},MediaStreamTrackProcessor:Processor,addEventListener(){},
  setInterval(fn){watches.add(fn);return fn;},clearInterval:fn=>watches.delete(fn),
  setTimeout(){throw Error('unexpected retry delay');},
  chrome:{runtime:{id:'vl',onMessage:{addListener(){}},connect:()=>({
   onDisconnect:{addListener(){}},onMessage:{addListener(){}},postMessage:m=>sent.push(m),disconnect(){}
  })}}};
 ctx.window=ctx;ctx.top=ctx;vm.runInNewContext(read('player-audio.js'),ctx);
 const api=ctx.VocaLumePlayerAudio;
 api.start('owner');
 const [removed]=listeners,[watch]=watches;
 removed({track:next});watch();assert.equal(cancels,0);
 selected=next;
 if(missed){
  deliver(data(-.5)); // resolved just before cancellation, not yet consumed
  if(readFirst)await flush();
  watch();
 }else{
  removed({track:old});watch();
 }
 await flush();
 assert.equal(cancels,1);assert.equal(tries,2);assert.deepEqual(stopped,[1]);
 assert.equal(listeners.has(removed),false);assert.equal(watches.has(watch),false);
 assert.deepEqual(closed,missed?[-.5]:[]);assert.equal(sent.length,0);
 deliver(data(.25));await flush();
 assert.equal(sent.length,1);assert.equal(sent[0].pcm,api.encode(new Float32Array(2048).fill(.25)));
 api.stop();await flush();
 if(byId)assert.equal(lists,tries,'only enumerate once per new stream');
 assert.deepEqual(stopped,[1,2]);assert.equal(watches.size,0);assert.equal(listeners.size,0);
});

/** Sound frames the way MediaStreamTrackProcessor gives them. */
function frame(channels, rate = 48000) {
 return {numberOfFrames: channels[0].length, numberOfChannels: channels.length, sampleRate: rate, closed: false,
  copyTo(target, {planeIndex}) { target.set(channels[planeIndex]); }, close() { this.closed = true; }};
}
function fakePage(){
 const page = {captured: 0, cancelled: 0, posted: [], disconnected: 0, framesSeen: [], trackStopped: 0};
 const video = {captureStream() {
  page.captured++;
  const track = {readyState: 'live', stop() { page.trackStopped++; }};
  page.track=track;
  return {getAudioTracks:()=>[track],getTracks:()=>[track]};
 }};
 page.video = video;
 video.closest=selector=>selector==='.ad-showing'&&page.ad;
 class Processor{
  constructor({track}){
   let cancelled=false;
   this.readable = {getReader: () => ({
    read:()=>cancelled?Promise.resolve({done:true}):new Promise(resolve=>track.deliver=resolve),
    cancel:async()=>{cancelled=true;page.cancelled++;track.deliver({done:true});}
   })};
  }
 }
 page.runtime={id:'vl',onMessage:{addListener(){}},connect:({name})=>{
  const port={postMessage:message=>page.posted.push({name,...message}),disconnect:()=>{page.disconnected++;},
   onMessage:{addListener:f=>port.control=f},onDisconnect:{addListener:f=>port.drop=f}};
  page.port=port;return port;
 }};
 page.lookups=0;
 const ctx={btoa,chrome:{runtime:page.runtime},document:{querySelector:()=>{page.lookups++;return page.video;}},
  MediaStreamTrackProcessor:Processor,addEventListener(){},setInterval(){},clearInterval(){},
  setTimeout(){throw Error('unexpected retry delay');}};
 ctx.window=ctx;ctx.top=ctx;vm.runInNewContext(read('player-audio.js'),ctx);
 page.player=ctx.VocaLumePlayerAudio;
 page.push=async(v,samples=2048)=>{
  const item=frame([new Float32Array(samples*3).fill(v)]);
  page.framesSeen.push(item);page.track.deliver({value:item});await flush();
 };
 page.player.start('A');
 return page;
}

for(const change of ['new element','ended track still in the stream'])test('no stale PCM before the poll: '+change,async()=>{
 const page=fakePage(),before=page.lookups;
 assert.equal(page.captured, 1);
 await page.push(.25,1024);
 assert.equal(page.lookups,before,'no player lookup for a partial packet');
 if(change==='new element')page.video={...page.video};
 else page.track.readyState='ended';
 // Two full packets from the old reader and half a packet left over.
 await page.push(.25,4096);
 assert.equal(page.posted.length,0);
 assert.equal(page.captured, 2);
 assert.equal(page.cancelled, 1);
 assert.equal(page.trackStopped, 1, 'the copy ends; the video itself is untouched');
 assert.ok(page.framesSeen.every(item=>item.closed));
 const lookups=page.lookups;
 await page.push(.5,1024);assert.equal(page.posted.length,0);
 await page.push(.5,1024);assert.equal(page.posted.length,1);
 assert.equal(page.lookups,lookups+1,'one player lookup for two reads forming a packet');
 assert.equal(page.posted[0].pcm,page.player.encode(new Float32Array(2048).fill(.5)));
 page.player.stop();await flush();
});

for(const kind of ['ad','disabled track','seek'])test('skips player audio and resumes after interruption: '+kind,async()=>{
 const page=fakePage();
 await page.push(.25);
 if(kind==='ad')page.ad=true;
 if(kind==='disabled track'){await page.push(.125,1024);page.track.enabled=false;}
 if(kind==='seek'){page.video.seeking=true;page.port.control({type:'reset',timeline:1});}
 await page.push(.75);
 assert.equal(page.posted.length,1);
 assert.equal(page.posted[0].timeline,0);
 page.ad=false;page.track.enabled=true;page.video.seeking=false;
 await page.push(.5);
 assert.equal(page.posted.length,2);
 assert.equal(page.posted[1].timeline,kind==='seek'?1:0);
 assert.equal(page.posted[1].pcm,page.player.encode(new Float32Array(2048).fill(.5)));
 assert.ok(page.framesSeen.every(item => item.closed), 'held-back frames are released too');
 page.player.stop();await flush();
});

test('an ad splits the PCM stream without losing or repeating the next half-packet',async()=>{
 const page=fakePage();
 await page.push(.125);await page.push(.25,1024);
 page.ad=true;await page.push(.75,4096);
 page.ad=false;await page.push(-.25,1024);
 assert.equal(page.posted.length,1,'only the complete packet before the ad was sent');
 await page.push(.5);await page.push(-.5,1024);
 assert.equal(page.posted.length,3);
 for(const [i,a,b] of [[0,.125,.125],[1,-.25,.5],[2,.5,-.5]]){
  const expected=new Float32Array(2048).fill(a).fill(b,1024);
  assert.ok(page.posted[i].pcm===page.player.encode(expected),'packet '+i);
 }
 assert.equal(page.captured,1);assert.ok(page.framesSeen.every(item=>item.closed));
 page.player.stop();await flush();
});

for(const n of [1,3072])test('an ad clears a '+n+'-sample remainder before the next full packet',async()=>{
 const page=fakePage(),partial=frame([new Float32Array(n).fill(.25)]);
 page.track.deliver({value:partial});await flush();
 page.ad=true;await page.push(.75);
 page.ad=false;await page.push(-.5);
 assert.equal(page.posted.length,1);
 assert.ok(page.posted[0].pcm===page.player.encode(new Float32Array(2048).fill(-.5)));
 assert.ok(partial.closed);assert.equal(page.captured,1);
 page.player.stop();await flush();
});

for(const exit of ['stop','disconnect','invalid context','new owner'])test('a resolved read cannot post after '+exit,async()=>{
 const page=fakePage(),old=page.port;
 await page.push(.25);
 assert.equal(page.posted.length,1);
 const pending=page.push(.75,4096);
 if(exit==='stop')page.player.stop();
 if(exit==='disconnect')old.drop();
 if(exit==='invalid context')page.runtime.id=undefined;
 if(exit==='new owner'){page.player.start('B');old.control({type:'reset',timeline:9});old.drop();}
 await pending;
 assert.equal(page.posted.length,1);
 assert.equal(page.posted[0].pcm,page.player.encode(new Float32Array(2048).fill(.25)));
 assert.ok(page.framesSeen[1].closed);
 assert.equal(page.cancelled, 1);
 assert.equal(page.disconnected,1);assert.equal(page.trackStopped,1);
 if(exit==='new owner'){
  await page.push(.5);assert.equal(page.posted.length,2);assert.equal(page.posted[1].timeline,0);
  assert.equal(page.posted[1].name,'player-audio:B');
  assert.equal(page.posted[1].pcm,page.player.encode(new Float32Array(2048).fill(.5)));
  page.player.stop();await flush();
 }
});

test('a seek discards both buffered player PCM and a partial resampling window',async()=>{
 const h=host();await h.start();h.ready();
 const p=h.port(),track={readyState:'live',stop(){}};
 const video={closest:()=>null,captureStream:()=>({getAudioTracks:()=>[track],getTracks:()=>[track]})};
 let deliver,control;const packets=[];
 const ctx={btoa,document:{querySelector:()=>video},addEventListener(){},setInterval(){},clearInterval(){},clearTimeout(){},
  MediaStreamTrackProcessor:class{constructor(){this.readable={getReader:()=>({
   read:()=>new Promise(r=>deliver=r),cancel:async()=>deliver({done:true})})};}},
  chrome:{runtime:{id:'vl',onMessage:{addListener(){}},connect:()=>({
   onDisconnect:{addListener(){}},onMessage:{addListener:f=>control=f},postMessage:m=>packets.push(m),disconnect(){}})}}};
 ctx.window=ctx;ctx.top=ctx;vm.runInNewContext(read('player-audio.js'),ctx);
 p.postMessage=m=>control(m);ctx.VocaLumePlayerAudio.start('A');
 const part=async(n,v,rate)=>{
  deliver({value:{numberOfChannels:1,numberOfFrames:n,sampleRate:rate,copyTo:x=>x.fill(v),close(){}}});
  await flush();
 };
 await part(2048,.125,16000);p.data(packets.shift());
 h.vad[0][0].onmessage({data:{type:'processed',epoch:1}});
 await part(2048,.5,16000); // complete but still in the port at the seek
 await part(5762,.75,48000);
 await h.call({type:'offscreen-reset',owner:'A',session:'B'});
 p.data(packets.shift());
 assert.equal(h.vad.filter(([,m])=>m.type==='audio').length,1);
 await part(2048,-.25,16000);p.data(packets.shift());
 const m=h.vad.at(-1)[1];
 assert.equal(m.epoch,2);assert.equal(m.batch[0].length,2048);
 assert.ok(m.batch[0].every(x=>x===-.25));
 ctx.VocaLumePlayerAudio.stop();await h.call({type:'offscreen-stop'});
});

test('player disconnect still flushes received recording audio',async()=>{
 const h=host();
 await h.call({type:'offscreen-start',playerAudio:true,mode:'browser',session:'A',recording:true,tabId:9});h.ready();
 const p=h.port(),vad=h.vad[0][0];
 p.data({pcm:page().encode(new Float32Array(2048).fill(.25))});
 vad.onmessage({data:{type:'processed',epoch:1}});p.gone();
 const stopping=h.call({type:'offscreen-stop',owner:'A',drain:true});
 assert.equal(h.vad.at(-1)[1].type,'flush');
 vad.onmessage({data:{type:'flushed',epoch:1}});
 assert.equal((await stopping).ok,false);
 assert.equal(h.sent.filter(m=>m.type==='speech-error').length,1);
});

test('a player error followed by disconnect drains once and rejects a late port',async()=>{
 const h=host();
 await h.call({type:'offscreen-start',playerAudio:true,mode:'browser',sourceLanguage:'ko',session:'A',recording:true,tabId:9});
 h.ready();
 const p=h.port(),vad=h.vad[0][0],worker=h.speech[0][0];
 await worker.onmessage({data:{type:'ready'}});
 p.data({pcm:page().encode(new Float32Array(2048).fill(.25))});
 vad.onmessage({data:{type:'segment',job:{epoch:1,id:1,utteranceId:1,final:true,utteranceEnd:true,
  voicedSeconds:.5,sampleCount:8000,audio:new Float32Array(32).fill(.25),audioEndAt:1000}}});
 vad.onmessage({data:{type:'processed',epoch:1}});
 p.data({error:'protected'});p.gone();
 const stop=()=>h.call({type:'offscreen-stop',owner:'A',drain:true});
 let settled=0;
 const wait=Promise.all([stop(),stop()].map(promise=>promise.then(r=>{settled++;return r;})));
 assert.equal(h.port().open,false);
 assert.equal(h.vad.filter(([,m])=>m.type==='flush').length,1);
 for(let i=0;i<2;i++)vad.onmessage({data:{type:'flushed',epoch:1}});
 await flush();assert.equal(settled,0);
 await worker.onmessage({data:{type:'result',id:1,text:'PCM1'}});
 for(const result of await wait){assert.equal(result.ok,false);assert.match(result.error,/版權保護/);}
 assert.equal(h.sent.filter(m=>m.type==='speech-error').length,1);
 assert.equal(h.sent.filter(m=>m.type==='speech-result'&&m.final).length,1);
});

test('delayed player packets do not refresh stale speech when the idle timer was also blocked',async()=>{
 const h=host();await h.start();h.ready();
 const vad=h.vad[0][0],worker=h.speech[0][0],p=h.port();
 worker.onmessage({data:{type:'ready',model:'fixture'}});
 const pcm=page().encode(new Float32Array(2048).fill(.25));
 const packet=()=>{p.data({pcm});vad.onmessage({data:{type:'processed',epoch:1,probability:1,vadMs:1}});};
 const final=(id,end)=>vad.onmessage({data:{type:'segment',job:{id,epoch:1,final:true,
  speechAt:end-128,speechEndAt:end,audioEndAt:end,audio:Float32Array.of(.25)}}});
 packet();h.tick(6400);
 packet();final(1,1128);
 for(let i=0;i<10;i++)packet();
 final(2,1256);
 h.timers.find(t=>t[1]===1000)[0]();
 assert.equal(h.sent.at(-1).expired,2);
 assert.equal(h.speech.some(([,m])=>m.type==='decode'),false);
 await h.call({type:'offscreen-stop',owner:'A'});
});

test('only the owning page may supply sound; no tab capture is opened',async()=>{
 const h=host();assert.equal((await h.start()).ok,true);h.ready();
 for(const bad of [h.port('B'),h.port('A',{tab:{id:8}}),h.port('A',{frameId:3}),h.port('A',{id:'other'})])assert.equal(bad.open,false);
 const good=h.port(),second=h.port();assert.equal(good.open,true);assert.equal(second.open,false);assert.equal(h.captured(),0);
 const before=h.vad.length;good.data({pcm:'AAAA'});good.data({pcm:7});assert.equal(h.vad.length,before);
});
test('a connected player waiting for PCM cannot fill the recording queue during VAD startup',async()=>{
 const h=host();
 assert.equal((await h.call({type:'offscreen-start',playerAudio:true,mode:'desktop',session:'A',tabId:9,recording:true})).ok,true);
 const p=h.port();
 p.data({pcm:'invalid'});
 for(let i=0;i<150;i++){h.tick(128);h.timers.find(t=>t[1]===128)?.[0]();}
 assert.equal(h.sent.some(m=>m.type==='speech-error'),false);
 assert.equal(h.timers.some(t=>t[1]===128),false);
 h.timers.find(t=>t[1]===1000)[0]();
 assert.equal(h.sent.at(-1).frames,0);
 p.data({pcm:page().encode(new Float32Array(2048).fill(.25))});
 h.ready();
 const audio=h.vad.filter(([,m])=>m.type==='audio');
 assert.equal(audio.length,1);
 assert.equal(audio[0][1].batch.length,1);
 assert.ok(audio[0][1].batch[0].every(v=>Math.abs(v-.25)<.0001));
 await h.call({type:'offscreen-stop',owner:'A'});
});
test('a paused video becomes silence so the last sentence can end',async()=>{
 const h=host();await h.start();h.ready();const p=h.port();
 p.data({pcm:page().encode(new Float32Array(2048).fill(.25))});
 const [w,m]=h.vad.at(-1);
 assert.equal(m.type,'audio');
 w.onmessage({data:{type:'processed',epoch:m.epoch,probability:1,vadMs:1}});
 const health=h.timers.find(t=>t[1]===1000)[0];
 health();const level=h.sent.at(-1).level;assert.ok(level>0);
 const frame=h.timers.find(t=>t[1]===128);
 assert.ok(frame);h.tick(1000);
 const speech=h.sent.length;frame[0]();assert.equal(h.sent.length,speech);
 assert.equal(h.vad.filter(([,msg])=>msg.type==='audio').length,2);
 assert.ok(h.vad.at(-1)[1].batch[0].every(v=>v===0));
 health();assert.equal(h.sent.at(-1).level,0);
 w.onmessage({data:{type:'processed',epoch:m.epoch,probability:0,vadMs:1}});
 p.data({pcm:page().encode(new Float32Array(2048).fill(.25))});
 health();assert.equal(h.sent.at(-1).level,level);assert.equal(h.sent.at(-1).frames,3);
 await h.call({type:'offscreen-stop',owner:'A'});assert.equal(p.open,false);
});
test('a protected player reports only the error and closes its port',async()=>{
 const page=fakePage();
 page.player.stop();await flush();
 const closed=page.disconnected;
 page.video={captureStream(){throw Object.assign(new Error('EME'),{name:'NotSupportedError'});}};
 page.player.start('B');await flush();
 assert.deepEqual(page.posted,[{name:'player-audio:B',error:'protected'}]);
 assert.equal(page.disconnected,closed+1);
});
test('protected video, reload and missing page each end with a clear message',async()=>{
 for(const [act,text] of [[(h,p)=>p.data({error:'protected'}),/版權保護/],[(h,p)=>p.data({error:'x'}),/語音辨識/],[(h,p)=>p.gone(),/重新載入/]]){
  const h=host();await h.start();h.ready();act(h,h.port());await flush();
  assert.match(h.sent.find(m=>m.type==='speech-error').error,text);
 }
 const h=host();await h.start();h.timers.find(t=>t[1]===8000)[0]();await flush();
 assert.match(h.sent.find(m=>m.type==='speech-error').error,/未連線/);
});
test('floating captions close with the capture and never touch YouTube',()=>{
 const js=read('float-caption.js'),bg=read('background.js');
 assert.match(js,/m\.running===false\)close\(\)/);
 const body=bg.slice(bg.indexOf('async function showFloatingCaptions'),bg.indexOf('async function startCapture'));
 assert.ok(body.indexOf('youtube')<body.indexOf('insertCSS'));
});

test('stop cancels the unattached player retry and an invalid extension cannot keep polling',async()=>{
 const timers=new Map();let attempts=0,disconnected=0;
 const runtime={id:'vl',onMessage:{addListener(){}},connect:()=>({
  onDisconnect:{addListener(){}},onMessage:{addListener(){}},disconnect(){disconnected++;}
 })};
 const video={captureStream(){attempts++;return {getAudioTracks:()=>[],getTracks:()=>[]};}};
 const ctx={chrome:{runtime},document:{querySelector:()=>video},addEventListener(){},MediaStreamTrackProcessor:class{},
  setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout:fn=>timers.delete(fn)};
 ctx.window=ctx;ctx.top=ctx;vm.runInNewContext(read('player-audio.js'),ctx);
 const api=ctx.VocaLumePlayerAudio;
 api.start('one');assert.equal(timers.size,1);api.stop();assert.equal(timers.size,0);
 api.start('two');await flush();
 assert.equal(attempts,2);assert.equal(timers.size,1);
 const [[next,ms]]=timers;assert.equal(ms,700);
 runtime.id=undefined;timers.delete(next);next();await flush();
 assert.equal(disconnected,2);assert.equal(attempts,2);assert.equal(timers.size,0);
});

for(const exit of ['pagehide','reload'])test('player releases unused capture copies on every retry and '+exit,async()=>{
 const stopped=[],timers=[],watches=new Set(),errors=[];
 const copy=id=>({stop:()=>stopped.push(id)});
 const audio=copy('selected'),extra=copy('extra'),bad=copy('bad');
 let pagehide,attempt=0,closed=0,finish;
 const video={volume:.6,captureStream(){
  const tracks=[[],[audio,extra],[bad]][attempt++];
  const picture=copy('picture'+attempt);
  return {getAudioTracks:()=>tracks,getTracks:()=>[picture,...tracks]};
 }};
 class Processor{
  constructor({track}){
   if(track===bad)throw Error('processor unavailable');
   this.readable={getReader:()=>({
    read:()=>new Promise(resolve=>finish=resolve),
    cancel:async()=>finish({done:true})
   })};
  }
 }
 const ctx={document:{querySelector:()=>video},MediaStreamTrackProcessor:Processor,
  addEventListener(name,fn){if(name==='pagehide')pagehide=fn;},
  setTimeout(fn,ms){timers.push({fn,ms});},
  setInterval(fn){watches.add(fn);return fn;},clearInterval:fn=>watches.delete(fn),
  chrome:{runtime:{id:'vl',onMessage:{addListener(){}},connect:()=>({
   onDisconnect:{addListener(){}},onMessage:{addListener(){}},
   disconnect(){closed++;},postMessage:m=>errors.push(m.error)
  })}}};
 ctx.window=ctx;ctx.top=ctx;
 vm.runInNewContext(read('player-audio.js'),ctx);
 const player=ctx.VocaLumePlayerAudio;
 player.start('first');
 assert.deepEqual(stopped,['picture1']);
 assert.equal(timers[0].ms,700);
 timers.shift().fn();await flush();
 assert.deepEqual(stopped,['picture1','picture2','extra']);
 assert.equal(watches.size,1);
 if(exit==='pagehide')pagehide();
 else{ctx.chrome.runtime.id=undefined;for(const tick of watches)tick();}
 await flush();
 assert.equal(watches.size,0);
 assert.equal(stopped.at(-1),'selected');
 ctx.chrome.runtime.id='vl';
 player.start('second');await flush();
 assert.deepEqual(stopped,['picture1','picture2','extra','selected','picture3','bad']);
 assert.deepEqual(errors,['unsupported']);
 assert.equal(closed,2);
 assert.equal(video.volume,.6);
 assert.equal(timers.length,0);
});

test('player packet encoding matches signed little-endian PCM, including clipped values',()=>{
 const src=Float32Array.from({length:2048},(_,i)=>Math.sin(i/7)*1.08);
 src.set([-Infinity,-1,-.5,-0,0,.5,1,Infinity,NaN]);
 const reference=Buffer.alloc(src.length*2);
 src.forEach((x,i)=>reference.writeInt16LE(Math.round(Math.max(-1,Math.min(x,1))*32767),i*2));
 assert.equal(page().encode(src),reference.toString('base64'));
});

test('all signed input values reach the detector unchanged and keep the same meter reading',async()=>{
 const h=host();await h.start();h.ready();const port=h.port();
 const meter=h.timers.find(t=>t[1]===1000)[0];
 for(let left=-32768;left<32768;left+=2048){
  const bytes=Buffer.alloc(4096);
  for(let i=0;i<2048;i++)bytes.writeInt16LE(left+i,2*i);
  port.data({pcm:bytes.toString('base64')});
  const [worker,packet]=h.vad.at(-1);
  assert.equal(packet.type,'audio');
  assert.equal(packet.batch.length,1);
  const frame=packet.batch[0];
  assert.equal(frame.length,2048);
  let energy=0;
  for(let i=0;i<2048;i++){
   const value=(left+i)/32768;
   assert.equal(frame[i],value);energy+=value*value;
  }
  meter();assert.equal(h.sent.at(-1).level,Math.sqrt(energy/frame.length));
  worker.onmessage({data:{type:'processed',epoch:packet.epoch,probability:.9,vadMs:1}});
 }
 assert.equal(h.sent.at(-1).frames,32);
 await h.call({type:'offscreen-stop',owner:'A'});
});

test('wrong length or malformed player PCM cannot start the clock, block a later frame, or become silence',async()=>{
 const h=host();await h.start();h.ready();const port=h.port();
 const valid=Buffer.alloc(4096,45).toString('base64');
 for(const pcm of ['!'.repeat(5462)+'==','A'.repeat(5464),'A'.repeat(5463)+'=',valid.slice(0,10)+'    '+valid.slice(14)]){
  assert.equal(pcm.length,5464);
  assert.doesNotThrow(()=>port.data({pcm}));
 }
 assert.equal(h.timers.some(t=>t[1]===128),false);
 assert.equal(h.vad.filter(([,m])=>m.type==='audio').length,0);
 port.data({pcm:valid});
 assert.equal(h.vad.at(-1)[1].batch[0][0],0x2d2d/32768);
 assert.equal(h.vad.filter(([,m])=>m.type==='audio').length,1);
 await h.call({type:'offscreen-stop',owner:'A'});
});
