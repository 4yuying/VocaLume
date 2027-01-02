import { pipeline, env } from './whisper-runtime.js';
import {CaptionTokenStream} from './token-stream.mjs';
env.allowLocalModels = false;
env.useBrowserCache = true;
// The runtime treats cache errors as misses. Retry a failed lookup locally
// before requesting the same model again. A real miss needs no retry.
if (typeof caches !== 'undefined') {
  let pending;
  const unreadable = new Set();
  const open = () => pending ??= caches.open(env.cacheKey);
  env.customCache = {
    async match(key) {
      for (let i = 0; i < 2; i++) {
        let current;
        try {
          current = open();
          const hit = await (await current).match(key);
          if (!hit) unreadable.delete(key);
          return hit;
        } catch {
          if (pending === current) pending = undefined;
        }
      }
      // A second lookup before put must not reject an already downloaded buffer.
      unreadable.add(key);
    },
    async put(key, response) {
      if (unreadable.has(key)) throw new Error('Whisper cache entry could not be checked');
      return (await open()).put(key, response);
    }
  };
  env.useCustomCache = true;
}
env.backends.onnx.wasm.wasmPaths = new URL('./ort/', import.meta.url).href;
const supportedLanguages=new Set(['ja','en','zh','ko','es','fr','de','pt','it','ru','th','vi','id','ar']);
let model, sourceLanguage;
// Transformers reports each file separately, including cache reads. A
// tokenizer at 100% says nothing about either ONNX model or GPU readiness.
function loadProgress(){
 const parts=new Map();
 return p=>{
  if(p.status!=='progress')return;
  const name=/(?:^|\/)(encoder_model|decoder_model_merged)(?:_fp16)?\.onnx$/.exec(p.file||'')?.[1];
  if(name&&p.total>0&&Number.isFinite(p.total)&&Number.isFinite(p.loaded)){
   const loaded=Math.min(p.total,Math.max(parts.get(name)?.loaded||0,p.loaded));
   parts.set(name,{loaded,total:p.total});
  }
  // Keep the watchdog alive while the total is still unknown.
  let progress;
  if(parts.size===2){
   const [a,b]=parts.values();
   progress=Math.floor(100*(a.loaded+b.loaded)/(a.total+b.total));
  }
  postMessage({type:'progress',progress});
 };
}
self.onmessage = async ({data}) => {
  try {
    if (data.type === 'init') {
      if (!supportedLanguages.has(data.sourceLanguage)) throw new Error('瀏覽器語音模型不支援這個來源語言');
      sourceLanguage=data.sourceLanguage;
      const modelId=['whisper-tiny','whisper-base','whisper-small'].includes(data.model)?data.model:'whisper-small';
      const device=data.device==='wasm'?'wasm':'webgpu';
      let dtype='fp32',fallback=false;
      if(device==='webgpu'&&data.profile==='small-fp16'){
        let adapter;
        try{adapter=await globalThis.navigator?.gpu?.requestAdapter();}catch{/* Use the established profile. */}
        if(adapter?.features.has('shader-f16'))dtype='fp16';
        else fallback=true;
      }
      try{
        model=await pipeline('automatic-speech-recognition','onnx-community/'+modelId,{
          device,dtype,progress_callback:loadProgress()
        });
      }catch(error){
        if(dtype!=='fp16')throw error;
        // The host restarts in a clean worker before allocating FP32 buffers.
        postMessage({type:'profile-fallback',error:String(error?.message||error)});
        return;
      }
      postMessage({type:'ready',model:modelId,dtype,fallback,device});
    } else if (data.type === 'decode') {
      const streamer=data.stream===false?undefined:new CaptionTokenStream(model.tokenizer,text=>postMessage({type:'partial',id:data.id,text}));
      const result = await model(data.audio, {language:sourceLanguage, task:'transcribe', max_new_tokens:128,streamer});
      postMessage({type:'result', id:data.id, text:result.text || ''});
    }
  } catch(error) { postMessage({type:'error',error:String(error?.message||error)}); }
};
