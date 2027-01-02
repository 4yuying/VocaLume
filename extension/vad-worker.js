import * as ort from './reader/vendor/ort/ort.wasm.min.mjs';
import {Resampler,SpeechWindows,SpeechGain} from './streaming.mjs?v=4.6.8';
ort.env.wasm.wasmPaths=new URL('./reader/vendor/ort/',import.meta.url).href;
ort.env.wasm.numThreads=1;
// Assemble the frame directly in Silero's [previous 64 | current 512] input.
// The message chain serializes writes and every inference is awaited.
const contextual=new Float32Array(576);
const context=contextual.subarray(0,64),frame=contextual.subarray(64),tail=frame.subarray(448);
let session,state,sr,input,resampler,windows,gain,filled=0,epoch=0,origin=0;
let pristine=false,rate,playerAudio,speechLowpass;
function reset(m){
 epoch=m.epoch;origin=m.origin;
 const filtered=m.speechLowpass===true&&m.desktop===true&&!m.playerAudio&&m.rate===48000;
 // The first packet establishes its own clock after init. Consecutive seeks
 // can also arrive before any input. Only the clock changes in an unused VAD.
 if(pristine&&rate===m.rate&&playerAudio===!!m.playerAudio&&windows.shortCues===!!m.desktop&&speechLowpass===filtered)return;
 context.fill(0);filled=0;rate=m.rate;playerAudio=!!m.playerAudio;speechLowpass=filtered;
 // Player PCM is already 16 kHz mono, decoded from signed 16-bit samples.
 // processFrames copies each slice into the detector before applying gain.
 resampler=m.playerAudio&&m.rate===16000?null:new Resampler(m.rate,{speechLowpass});
 if(windows?.shortCues===!!m.desktop)windows.reset();
 else windows=new SpeechWindows({shortCues:!!m.desktop});
 windows.sentenceMode=true;gain=new SpeechGain();
 state?.dispose();state=new ort.Tensor('float32',new Float32Array(256),[2,1,128]);
 pristine=true;
}
function publish(job){
 if(!job)return;
 job.epoch=epoch;job.speechAt=origin+job.speechStartSample/16;job.audioEndAt=origin+job.endSample/16;job.speechEndAt=origin+job.lastSpeechSample/16;
 postMessage({type:'segment',job},[job.audio.buffer]);
}
async function processFrame(interval,allowPreview,opening=false,glance=0){
 gain.push(frame,frame);
 const out=await session.run({input,state,sr});
 // The completed input is no longer in use. Preserve the gained tail
 // before any part of the next frame overwrites it.
 context.set(tail);
 state.dispose();state=out.stateN;
 const probability=Number(out.output.data[0]);out.output.dispose();
 publish(windows.push(frame,probability,interval,allowPreview,opening,glance));
 return probability;
}
async function processFrames(samples,interval,allowPreview,opening,glance){
 let probability=0;
 for(let offset=0;offset<samples.length;){
  const count=Math.min(frame.length-filled,samples.length-offset);
  frame.set(samples.subarray(offset,offset+count),filled);
  offset+=count;filled+=count;
  if(filled===frame.length){probability=await processFrame(interval,allowPreview,opening,glance);filled=0;}
 }
 return probability;
}
let model;
const loadModel=()=>model??=ort.InferenceSession.create(new URL('./vendor/silero/silero_vad_v5.onnx',import.meta.url).href,{executionProviders:['wasm']});
let chain=Promise.resolve();
self.onmessage=({data:m})=>{
 chain=chain.then(async()=>{
  // Loaded before there is a capture. A failure is reported by the init that needs the model.
  if(m.type==='load'){await loadModel().catch(()=>{model=undefined;});return;}
  if(m.type==='init'){
   session=await loadModel();
   sr=new ort.Tensor('int64',BigInt64Array.from([16000n]),[]);input=new ort.Tensor('float32',contextual,[1,576]);
   reset(m);postMessage({type:'ready',epoch});return;
  }
  if(m.type==='reset'){reset(m);return;}
  // Even an incomplete packet can have changed the resampler or frame.
  if(m.epoch===epoch)pristine=false;
  if(m.type==='transcript'&&m.epoch===epoch){publish(windows.hint(m.text,m.utteranceId,m.id,m.sampleCount,m.guide));return;}
  if(m.type==='refused'&&m.epoch===epoch){windows.refused(m.utteranceId,m.id);return;}
  if(m.type==='flush'&&m.epoch===epoch){
   if(filled){frame.fill(0,filled);await processFrame(.65,false);filled=0;}
   publish(windows.finish());postMessage({type:'flushed',epoch});return;
  }
  if(m.type!=='audio'||m.epoch!==epoch){if(m.type==='audio')postMessage({type:'processed',epoch,probability:0,vadMs:0});return;}
  const began=performance.now();
  let probability=0;
  const batch=m.batch||[m.audio];
  for(const audio of batch){
   // processFrames copies even a partial tail into frame before the next push.
   probability=await processFrames(resampler?resampler.push(audio,true):audio,m.interval,m.allowPreview!==false,m.opening===true,m.glance);
  }
  postMessage({type:'processed',epoch,probability,vadMs:(performance.now()-began)/batch.length});
 }).catch(error=>postMessage({type:'error',error:error.message,epoch}));
};
