// Frame and player mocks, video replacement, ad, disconnect and protected-video
// cases adapted from humanNoC3, PR #74 (1f37408), for the current PCM port.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {SpeechResultFilter,cleanText} from '../stream-core.mjs';
import {Agreement,DecodeQueue,Measurements} from '../streaming.mjs';
import {PreviewBudget} from '../preview-budget.mjs';
const read=f=>fs.readFileSync(new URL('../'+f,import.meta.url),'utf8');
const flush=()=>new Promise(r=>setImmediate(r));
function loadPage(extra={}){
 const ctx={document:{querySelector:()=>null},btoa,addEventListener(){},setTimeout,chrome:{runtime:{id:'vl',onMessage:{addListener(){}}}},...extra};
 ctx.window=ctx;ctx.top=ctx;vm.runInNewContext(read('player-audio.js'),ctx);return ctx.VocaLumePlayerAudio;
}
/** Sound frames the way MediaStreamTrackProcessor gives them. */
function frame(channels, rate = 48000) {
 return {numberOfFrames: channels[0].length, numberOfChannels: channels.length, sampleRate: rate, closed: false,
  copyTo(target, {planeIndex}) { target.set(channels[planeIndex]); }, close() { this.closed = true; }};
}
function fakePage() {
 const page = {captured: 0, cancelled: 0, posted: [], disconnected: 0, framesSeen: [], trackStopped: 0};
 const video = {captureStream() {
  page.captured++;
  const track = {readyState: 'live', stop() { page.trackStopped++; }};
  return {getAudioTracks: () => [track]};
 }};
 page.video = video;
 video.closest = selector => selector === '.ad-showing' && page.ad;
 const frames = [];
 let wake = null;
 class Processor {
  constructor() {
   let cancelled = false;
   this.readable = {getReader: () => ({
    read: () => cancelled ? Promise.resolve({done: true})
     : frames.length ? Promise.resolve({value: frames.shift(), done: false})
     : new Promise(resolve => { wake = () => { wake = null; resolve(frames.length ? {value: frames.shift(), done: false} : {done: true}); }; }),
    cancel: () => { cancelled = true; page.cancelled++; wake?.(); return Promise.resolve(); }
   })};
  }
 }
 const port = {postMessage: message => page.posted.push(message), disconnect: () => { page.disconnected++; },
  onMessage: {addListener() {}},
  onDisconnect: {addListener: listener => { page.dropPort = listener; }}};
 page.lookups = 0;
 page.player = loadPage({document: {querySelector: () => { page.lookups++; return page.video; }}, MediaStreamTrackProcessor: Processor,
  chrome: {runtime: {connect: () => port, onMessage: {addListener() {}}}},
  setInterval: task => { page.check = task; }, clearInterval: () => { page.check = null; },
  setTimeout: task => { page.retry = task; }});
 page.push = async (sample, size = 2048) => {
  const item = frame([new Float32Array(size * 3).fill(sample)]);
  frames.push(item); page.framesSeen.push(item); wake?.(); await flush();
 };
 return page;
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
 const P=loadPage();
 for(const rate of [16000,44100,48000]){
  const out=[];const feed=P.mixer(f=>out.push(f));
  for(let n=0;n<rate*4;n+=480){const a=new Float32Array(480).fill(.5),b=new Float32Array(480).fill(-.1);feed([a,b],rate);}
  assert.ok(Math.abs(out.length*2048-64000)<=2048+480,rate+' '+out.length);
  assert.ok(out.every(f=>f.every(v=>Math.abs(v-.2)<1e-6)));
 }
 assert.equal(P.encode(new Float32Array(2048)).length,5464);
});
test('follows YouTube to a new video element', async () => {
 const page = fakePage();
 page.player.start('A');
 assert.equal(page.captured, 1);
 const lookups = page.lookups;
 await page.push(0.25, 1024);
 assert.equal(page.lookups, lookups, 'a partial packet needs no player lookup');
 page.video = {...page.video};
 // Complete one old packet before the poll and leave half of another buffered.
 await page.push(0.25);
 assert.equal(page.posted.length, 0, 'a late frame from the old player must not pass before the next check');
 assert.ok(page.framesSeen[1].closed);
 page.check?.(); await flush();
 assert.equal(page.trackStopped, 1);
 page.retry(); await flush();
 assert.equal(page.captured, 2);
 await page.push(0.5, 1024);
 assert.equal(page.posted.length, 0, 'the new player must not complete the old half-packet');
 await page.push(0.5, 1024);
 assert.equal(page.posted.length, 1);
 const pcm = Buffer.from(page.posted[0].pcm, 'base64');
 for (let i = 0; i < 2048; i++) assert.equal(pcm.readInt16LE(i * 2), 16384);
 page.player.stop();
});
test('skips a YouTube ad between two parts of one PCM frame', async () => {
 const page = fakePage();
 page.player.start('A');
 await page.push(0.25, 1024);
 page.ad = true;
 await page.push(0.75);
 assert.equal(page.posted.length, 0, 'not during an ad');
 page.ad = false;
 await page.push(0.5, 1024);
 assert.equal(page.posted.length, 1);
 const pcm = Buffer.from(page.posted[0].pcm, 'base64');
 for (let i = 0; i < 2048; i++) assert.equal(pcm.readInt16LE(i * 2), i < 1024 ? 8192 : 16384);
 assert.ok(page.framesSeen.every(item => item.closed), 'held-back frames are released too');
 page.player.stop();
});
test('stops when the extension goes away', async () => {
 const page = fakePage();
 page.player.start('A');
 await page.push(0.25);
 assert.equal(page.posted.length, 1);
 // Disconnect after read() resolves, before the player can forward the frame.
 const pending = page.push(0.5);
 page.dropPort();
 await pending;
 assert.ok(page.framesSeen[1].closed);
 assert.equal(page.posted.length, 1);
 assert.equal(page.cancelled, 1);
 assert.equal(page.trackStopped, 1, 'the copy ends; the video itself is untouched');
});
test('a protected player reports only the error and closes the port', async () => {
 const page = fakePage();
 page.video = {captureStream() { const error = new Error('Stream capture not supported with EME'); error.name = 'NotSupportedError'; throw error; }};
 page.player.start('A');
 await flush();
 assert.equal(JSON.stringify(page.posted), '[{"error":"protected"}]');
 assert.equal(page.disconnected, 1);
});
test('only the owning page may supply sound; no tab capture is opened',async()=>{
 const h=host();assert.equal((await h.start()).ok,true);h.ready();
 for(const bad of [h.port('B'),h.port('A',{tab:{id:8}}),h.port('A',{frameId:3}),h.port('A',{id:'other'})])assert.equal(bad.open,false);
 const good=h.port(),second=h.port();assert.equal(good.open,true);assert.equal(second.open,false);assert.equal(h.captured(),0);
 const before=h.vad.length;good.data({pcm:'AAAA'});good.data({pcm:7});assert.equal(h.vad.length,before);
});
test('a paused video becomes silence so the last sentence can end',async()=>{
 const h=host();await h.start();h.ready();const p=h.port(),frame=h.timers.find(t=>t[1]===128);
 assert.ok(frame);h.tick(1000);
 const speech=h.sent.length;frame[0]();assert.equal(h.sent.length,speech);
 await h.call({type:'offscreen-stop',owner:'A'});assert.equal(p.open,false);
});
test('protected video, reload and missing page each end with a clear message',async()=>{
 for(const [act,text] of [[(h,p)=>p.data({error:'protected'}),/版權保護/],[(h,p)=>p.data({error:'x'}),/語音辨識/],[(h,p)=>p.gone(),/重新載入/]]){
  const h=host();await h.start();h.ready();act(h,h.port());await flush();
  assert.match(h.sent.find(m=>m.type==='speech-error').error,text);
  assert.equal(h.captured(),0);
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
