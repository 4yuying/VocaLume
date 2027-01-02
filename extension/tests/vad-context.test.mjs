import {test} from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import fs from 'node:fs';
test('Silero input carries previous 64 samples and clears context on reset',async()=>{
 const inputs=[];const self={};const ort={env:{wasm:{}},Tensor:class{constructor(type,data,dims){this.data=data;this.dims=dims;}dispose(){}},InferenceSession:{create:async()=>({run:async({input})=>{inputs.push({data:Array.from(input.data),dims:input.dims});return{stateN:{dispose(){}},output:{data:[.9],dispose(){}}};}})}};
 const source=fs.readFileSync(new URL('../vad-worker.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replaceAll('import.meta.url',"'https://example.test/vad-worker.js'");
 vm.runInNewContext(source,{ort,self,URL,Float32Array,BigInt64Array,performance,postMessage(){},Resampler:class{push(x){return x;}},SpeechGain:class{push(x){return x;}},SpeechWindows:class{push(){return null;}}});
 const send=async(data)=>{self.onmessage({data});await new Promise(r=>setTimeout(r,0));};
 await send({type:'init',epoch:0,origin:0,rate:16000});
 await send({type:'audio',epoch:0,batch:[new Float32Array(512).fill(.2),new Float32Array(512).fill(.4)],allowPreview:false});
 assert.equal(inputs.length,2,'each queued block keeps its frame order');
 assert.equal(inputs[0].data.length,576);assert.ok(inputs[0].data.slice(0,64).every(x=>x===0));assert.ok(inputs[1].data.slice(0,64).every(x=>Math.abs(x-.2)<1e-6));
 await send({type:'reset',epoch:1,origin:0,rate:16000});await send({type:'audio',epoch:1,audio:new Float32Array(512)});assert.ok(inputs[2].data.every(x=>x===0));
});

test('flush preserves voiced tail without requiring silence and ignores stale sessions',async()=>{
 const {SpeechWindows}=await import('../streaming.mjs');const messages=[],self={};
 const ort={env:{wasm:{}},Tensor:class{constructor(type,data,dims){this.data=data;}dispose(){}},InferenceSession:{create:async()=>({run:async()=>({stateN:{dispose(){}},output:{data:[.9],dispose(){}}})})}};
 const source=fs.readFileSync(new URL('../vad-worker.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replaceAll('import.meta.url',"'https://example.test/vad-worker.js'");
 vm.runInNewContext(source,{ort,self,URL,Float32Array,BigInt64Array,performance,postMessage:m=>messages.push(m),Resampler:class{push(x){return x;}},SpeechGain:class{push(x){return x;}},SpeechWindows});
 const send=async data=>{self.onmessage({data});await new Promise(r=>setTimeout(r,0));};
 await send({type:'init',epoch:4,origin:1000,rate:16000});
 await send({type:'audio',epoch:4,audio:new Float32Array(8192+128).fill(.1)});
 await send({type:'flush',epoch:3});assert.equal(messages.some(m=>m.type==='flushed'),false);
 await send({type:'flush',epoch:4});
 const finals=messages.filter(m=>m.type==='segment'&&m.job.final);assert.equal(finals.length,1);
 assert.equal(finals[0].job.audio.length,8704);assert.equal(finals[0].job.utteranceEnd,true);
 assert.equal(messages.at(-1).type,'flushed');assert.equal(messages.at(-1).epoch,4);
 await send({type:'flush',epoch:4});assert.equal(messages.filter(m=>m.type==='segment'&&m.job.final).length,1);
});

test('fragmented VAD frames preserve gained PCM, context, reset and flush byte for byte',async()=>{
 const {SpeechGain}=await import('../streaming.mjs');
 const inputs=[],received=[],messages=[],self={};
 const bytes=view=>Buffer.from(new Uint8Array(view.buffer,view.byteOffset,view.byteLength));
 let modifiedDuringRun=false;
 const ort={env:{wasm:{}},Tensor:class{constructor(type,data){this.data=data;}dispose(){}},
  InferenceSession:{create:async()=>({run:async({input})=>{
   const saved=bytes(input.data);inputs.push(saved);
   await Promise.resolve();
   if(!saved.equals(bytes(input.data)))modifiedDuringRun=true;
   return {stateN:{dispose(){}},output:{data:[.75],dispose(){}}};
  }})}};
 const source=fs.readFileSync(new URL('../vad-worker.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replaceAll('import.meta.url',"'file:///vad-worker.js'");
 const drained=vm.runInNewContext(source+'\n;()=>chain',{ort,self,URL,Float32Array,BigInt64Array,performance,
  postMessage:m=>messages.push(m),Resampler:class{push(x){return x;}},SpeechGain,
  SpeechWindows:class{push(frame){received.push(bytes(frame));}reset(){}finish(){return null;}}});
 const send=data=>self.onmessage({data});
 const pcm=Float32Array.from({length:1536},(_,i)=>((i*13)%97-48)/2048);
 pcm[454]=-0;
 send({type:'init',epoch:1,origin:0,rate:16000});
 send({type:'audio',epoch:1,batch:[pcm.subarray(0,17),pcm.subarray(17,996),pcm.subarray(996,1259)]});
 send({type:'flush',epoch:1});
 send({type:'audio',epoch:1,audio:pcm.subarray(0,473)});
 send({type:'reset',epoch:2,origin:0,rate:16000});
 send({type:'audio',epoch:1,audio:pcm});
 send({type:'audio',epoch:2,batch:[pcm.subarray(512,1025),pcm.subarray(1025)]});
 send({type:'flush',epoch:2});
 await drained();
 assert.equal(messages.some(m=>m.type==='error'),false);
 assert.equal(modifiedDuringRun,false);
 assert.equal(inputs.length,5);assert.equal(received.length,5);
 let index=0;
 for(const segment of [pcm.subarray(0,1259),pcm.subarray(512)]){
  const gain=new SpeechGain(),history=new Float32Array(64);
  for(let i=0;i<segment.length;i+=512){
   const raw=new Float32Array(512);raw.set(segment.subarray(i,i+512));
   const gained=gain.push(raw);
   assert.deepEqual(inputs[index],Buffer.concat([bytes(history),bytes(gained)]));
   assert.deepEqual(received[index++],bytes(gained));
   history.set(gained.subarray(448));
  }
 }
 assert.deepEqual(messages.filter(m=>m.type==='flushed').map(m=>m.epoch),[1,2]);
});

test('clock-only VAD resets reuse untouched state but never share a partial frame across seeks',async()=>{
 const {Resampler,SpeechGain}=await import('../streaming.mjs');
 const self={},sent=[],inputs=[];
 let models=0,states=0,disposed=0,resamplers=0,resets=0;
 class CountingResampler extends Resampler{constructor(rate){super(rate);resamplers++;}}
 class Windows{
  constructor({shortCues}){this.shortCues=shortCues;}
  reset(){resets++;}
  push(){return {audio:new Float32Array(1),speechStartSample:0,lastSpeechSample:512,endSample:512};}
 }
 class Tensor{
  constructor(type,data){this.data=data;if(data.length===256)states++;}
  dispose(){if(this.data.length===256)disposed++;}
 }
 const ort={env:{wasm:{}},Tensor,InferenceSession:{create:async()=>{
  models++;
  return {run:async({input})=>{
   inputs.push(input.data.slice());
   return {stateN:new Tensor('float32',new Float32Array(256)),output:new Tensor('float32',[0])};
  }};
 }}};
 const source=fs.readFileSync(new URL('../vad-worker.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replaceAll('import.meta.url',"'file:///vad-worker.js'");
 const drain=vm.runInNewContext(source+'\n;()=>chain',{ort,self,URL,Float32Array,BigInt64Array,performance,
  postMessage:m=>sent.push(m),Resampler:CountingResampler,SpeechWindows:Windows,SpeechGain});
 const send=data=>self.onmessage({data});
 const start=(epoch,rate=16000)=>send({type:epoch?'reset':'init',epoch,origin:1000*epoch,desktop:true,rate});
 send({type:'load'});start(0);
 for(let i=1;i<=8;i++)start(i);
 await drain();
 assert.deepEqual([models,states,disposed,resamplers,resets],[1,1,0,1,0]);
 const pcm=new Float32Array(512).fill(.125);
 send({type:'audio',epoch:7,audio:pcm});
 send({type:'audio',epoch:8,audio:pcm});
 start(9);send({type:'audio',epoch:9,audio:new Float32Array(511).fill(.5)});
 start(10);start(11);
 send({type:'audio',epoch:11,audio:new Float32Array(512)});
 await drain();
 assert.equal(inputs.length,2);
 assert.ok(inputs[0].subarray(0,64).every(x=>x===0));
 assert.ok(inputs[0].subarray(64).every(x=>x===.125));
 assert.ok(inputs[1].every(x=>x===0));
 assert.deepEqual(sent.filter(m=>m.type==='segment').map(m=>[m.job.epoch,m.job.speechAt]),[[8,8000],[11,11000]]);
 assert.equal(sent.filter(m=>m.type==='processed').length,4);
 assert.deepEqual([models,states,disposed,resamplers,resets],[1,5,4,3,2]);
 start(12);start(13,48000);await drain();
 assert.deepEqual([models,states,disposed,resamplers,resets],[1,7,6,5,4]);
 assert.equal(sent.some(m=>m.type==='error'),false);
});

test('player PCM bypasses only the identity resample and keeps every gained frame',async()=>{
 const {Resampler,SpeechGain}=await import('../streaming.mjs');
 const self={},messages=[],frames=[],rates=[],buffers=[];
 class CountingResampler extends Resampler{
  constructor(rate){super(rate);rates.push(rate);}
  push(...args){const out=super.push(...args);buffers.push(out.buffer);return out;}
 }
 const ort={env:{wasm:{}},Tensor:class{dispose(){}},InferenceSession:{create:async()=>({
  run:async()=>({stateN:{dispose(){}},output:{data:[0],dispose(){}}})
 })}};
 const source=fs.readFileSync(new URL('../vad-worker.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replaceAll('import.meta.url',"'file:///vad-worker.js'");
 const drained=vm.runInNewContext(source+'\n;()=>chain',{ort,self,URL,Float32Array,BigInt64Array,performance,
  postMessage:m=>messages.push(m),Resampler:CountingResampler,SpeechGain,
  SpeechWindows:class{push(frame){frames.push(frame.slice());}reset(){}finish(){return null;}}});
 const pcm=Float32Array.from({length:2048},(_,i)=>((i*97)%65536-32768)/32768);
 const original=pcm.slice();
 const send=data=>self.onmessage({data});
 for(const [epoch,playerAudio,rate] of [[1,false,16000],[2,true,16000],[3,true,16000],[4,true,48000]]){
  send({type:epoch===1?'init':'reset',epoch,playerAudio,rate,origin:0});
  send({type:'audio',epoch,batch:[pcm,new Float32Array(2048)]});
  send({type:'flush',epoch});
 }
 await drained();
 assert.equal(messages.some(m=>m.type==='error'),false);
 assert.deepEqual(rates,[16000,48000]);
 assert.equal(buffers.length,4);
 assert.equal(buffers[0],buffers[1]);
 assert.equal(buffers[2],buffers[3]);
 assert.notEqual(buffers[0],buffers[2]);
 assert.equal(frames.length,8*3+3);
 for(const i of [8,16])assert.deepEqual(frames.slice(i,i+8),frames.slice(0,8));
 assert.deepEqual(pcm,original);
});

test('borrowed resampling preserves bits and fractional carry across speech and silence',async()=>{
 const {Resampler}=await import('../streaming.mjs');
 const bits=x=>new Uint32Array(x.buffer,x.byteOffset,x.length);
 const pcm=Float32Array.from({length:23},(_,i)=>((i*7)%13-6)/8);
 pcm[4]=-0;
 const original=pcm.slice();
 for(const rate of [8000,16000,44100,48000]){
  const ref=new Resampler(rate),vad=new Resampler(rate);
  let scratch,owned;
  for(const packet of [pcm.subarray(1,20),new Float32Array(19),pcm.subarray(20),pcm.subarray(2,3)]){
   const expected=ref.push(packet),actual=vad.push(packet,true);
   assert.deepEqual(bits(actual),bits(expected));
   if(scratch)assert.equal(actual.buffer,scratch);
   assert.notEqual(expected.buffer,owned);
   scratch=actual.buffer;owned=expected.buffer;
  }
  vad.reset();
  assert.notEqual(vad.push(pcm.subarray(1,20),true).buffer,scratch);
 }
 assert.deepEqual(bits(pcm),bits(original));
});


test('a Japanese tab low pass never changes the worker clock or survives a source switch',async()=>{
 const {Resampler}=await import('../streaming.mjs');
 const self={},sent=[];
 class Windows{
  constructor({shortCues}){this.shortCues=shortCues;}
  reset(){}
  push(frame){return {audio:frame.slice(),speechStartSample:0,lastSpeechSample:512,endSample:512};}
  finish(){return null;}
 }
 const ort={env:{wasm:{}},Tensor:class{dispose(){}},InferenceSession:{create:async()=>({
  run:async()=>({stateN:{dispose(){}},output:{data:[.8],dispose(){}}})
 })}};
 const source=fs.readFileSync(new URL('../vad-worker.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replaceAll('import.meta.url',"'file:///vad-worker.js'");
 const drain=vm.runInNewContext(source+'\n;()=>chain',{ort,self,URL,Float32Array,BigInt64Array,performance,
  postMessage:m=>sent.push(m),Resampler,SpeechWindows:Windows,SpeechGain:class{push(f){return f;}}});
 const send=data=>self.onmessage({data});
 const reset=(epoch,more={})=>send({type:epoch?'reset':'init',epoch,origin:epoch*1000,desktop:true,rate:48000,...more});
 const audio=(epoch,samples)=>send({type:'audio',epoch,audio:samples});
 const wave=Float32Array.from({length:1536},(_,i)=>.25*Math.cos(i*Math.PI/2));
 // Toggle before the first packet, then leave two input samples in the decimator.
 reset(0);reset(1,{speechLowpass:true});audio(1,wave);audio(1,Float32Array.of(1,1));
 reset(2,{speechLowpass:true});audio(1,wave);audio(2,new Float32Array(1536));
 reset(3,{speechLowpass:true,playerAudio:true});audio(3,wave);
 reset(4,{speechLowpass:true,desktop:false});audio(4,wave);
 reset(5);audio(5,wave);
 reset(6,{speechLowpass:true,playerAudio:true,rate:16000});audio(6,wave.subarray(0,512));
 send({type:'flush',epoch:6});await drain();
 assert.equal(sent.some(m=>m.type==='error'),false);
 const jobs=sent.filter(m=>m.type==='segment').map(m=>m.job);
 assert.deepEqual(jobs.map(j=>[j.epoch,j.speechAt,j.speechEndAt,j.audioEndAt]),
  [1,2,3,4,5,6].map(i=>[i,1000*i,1000*i+32,1000*i+32]));
 assert.deepEqual(jobs[0].audio,new Resampler(48000,{speechLowpass:true}).push(wave));
 assert.ok(jobs[1].audio.every(x=>x===0));
 const base=new Resampler(48000).push(wave);
 for(const j of jobs.slice(2,5))assert.deepEqual(j.audio,base);
 assert.deepEqual(jobs[5].audio,wave.subarray(0,512));
});
