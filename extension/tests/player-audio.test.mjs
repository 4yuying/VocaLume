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
 let listen,connect,captured=0;const sent=[],vad=[],timers=[];
 const chrome={runtime:{id:'vl',getURL:p=>p,sendMessage:async m=>{sent.push(m);return {ok:true};},onMessage:{addListener:f=>listen=f},onConnect:{addListener:f=>connect=f}}};
 class Worker{constructor(url){this.url=String(url);}postMessage(m){if(this.url.startsWith('vad'))vad.push([this,m]);}terminate(){}}
 let now=1000;const D=class extends Date{static now(){return now;}};
 vm.runInNewContext(read('offscreen.js').replace(/^import .*;\n/gm,''),{chrome,Worker,DesktopWorker:Worker,atob,Date:D,
  navigator:{mediaDevices:{getUserMedia:async()=>{captured++;throw Error('must not capture');}}},SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,
  performance:{now:()=>0},setTimeout:(f,ms)=>{timers.push([f,ms]);return timers.length;},clearTimeout:i=>{if(timers[i-1])timers[i-1][0]=()=>{};},setInterval:(f,ms)=>{timers.push([f,ms]);return timers.length;},clearInterval:i=>{if(timers[i-1])timers[i-1][0]=()=>{};}});
 const port=(session='A',o={})=>{const p={name:'player-audio:'+session,sender:{id:'vl',tab:{id:9},frameId:0,...o},open:true,got:[],postMessage(m){p.got.push(m);},onMessage:{addListener:f=>p.data=f},onDisconnect:{addListener:f=>p.gone=f},disconnect(){p.open=false;}};connect(p);return p;};
 return {sent,vad,timers,port,tick:ms=>now+=ms,captured:()=>captured,call:m=>new Promise(r=>listen(m,{},r)),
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
 const frame=h.timers.find(t=>t[1]===128);
 assert.ok(frame);h.tick(1000);
 const speech=h.sent.length;frame[0]();assert.equal(h.sent.length,speech);
 assert.equal(h.vad.filter(([,msg])=>msg.type==='audio').length,2);
 assert.ok(h.vad.at(-1)[1].batch[0].every(v=>v===0));
 await h.call({type:'offscreen-stop',owner:'A'});assert.equal(p.open,false);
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
