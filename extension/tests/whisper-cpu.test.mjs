import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {translateUiText} from '../ui-language.mjs';

const src=fs.readFileSync(new URL('../speech-worker.js',import.meta.url),'utf8')
 .replace(/^import .*;\n/gm,'').replace("new URL('./ort/', import.meta.url).href","'local-ort/'");

function run(fault=''){
 const out=[],calls=[],env={backends:{onnx:{wasm:{}}}},self={};
 let progress;
 let adapters=0;
 const navigator={gpu:{requestAdapter:async()=>{adapters++;return{features:new Set(['shader-f16'])};}}};
 const pipeline=async(task,id,config)=>{
  progress=config.progress_callback;
  calls.push({task,id,device:config.device,dtype:config.dtype});
  if(fault==='load')throw new Error('WebGPU validation failed');
  return async(_,opts)=>{
   if(fault==='decode')throw 'failed to call OrtRun(). WebGPU validation failed.';
   calls.push({language:opts.language,task:opts.task});
   return {text:'テスト'};
  };
 };
 vm.runInNewContext(src,{self,pipeline,navigator,env,postMessage:m=>out.push(m)});
 return{out,calls,env,adapters:()=>adapters,progress:p=>progress(p),send:data=>self.onmessage({data})};
}

test('file progress is byte-weighted across both ONNX files, never the tokenizer percentage',async()=>{
 const w=run();
 await w.send({type:'init',sourceLanguage:'ja'});
 const part=(file,loaded,total)=>w.progress({status:'progress',file,loaded,total,progress:100*loaded/total});
 part('tokenizer.json',3,3);
 assert.equal(w.out.at(-1).progress,undefined);
 part('onnx/encoder_model.onnx',20,20);
 assert.equal(w.out.at(-1).progress,undefined);
 part('onnx/decoder_model_merged.onnx',4,80);
 assert.equal(w.out.at(-1).progress,24);
 part('onnx/decoder_model_merged.onnx',0,80);
 assert.equal(w.out.at(-1).progress,24);
 part('onnx/decoder_model_merged.onnx',80,80);
 assert.equal(w.out.at(-1).progress,100);
});

test('fallback uses the local WASM runtime and full precision without requesting another GPU',async()=>{
 const w=run();
 await w.send({type:'init',sourceLanguage:'ja',profile:'small-fp16',device:'wasm',model:'whisper-base'});
 assert.deepEqual(w.calls,[{task:'automatic-speech-recognition',id:'onnx-community/whisper-base',device:'wasm',dtype:'fp32'}]);
 assert.equal(w.env.backends.onnx.wasm.wasmPaths,'local-ort/');
 assert.equal(w.env.useBrowserCache,true);
 assert.equal(w.adapters(),0);
 assert.equal(w.out[0].device,'wasm');
 await w.send({type:'decode',id:7,audio:new Float32Array(16),stream:false});
 assert.deepEqual(w.calls.at(-1),{language:'ja',task:'transcribe'});
 assert.equal(w.out.at(-1).text,'テスト');
 assert.equal(w.out.at(-1).id,7);
});

test('default GPU, supported FP16, language validation and non-requested devices are unchanged',async()=>{
 for(const device of [undefined,'webgpu','remote','webnn']){
  const w=run();
  await w.send({type:'init',sourceLanguage:'en',profile:'small-fp16',device});
  assert.equal(w.calls[0].device,'webgpu');
  assert.equal(w.calls[0].dtype,'fp16');
  assert.equal(w.adapters(),1);
 }
 const w=run();
 await w.send({type:'init',sourceLanguage:'invalid',device:'wasm'});
 assert.equal(w.calls.length,0);
 assert.equal(w.out[0].type,'error');
});

test('GPU failure detail reaches the host for both FP16 initialization and streaming decode',async()=>{
 const a=run('load');
 await a.send({type:'init',sourceLanguage:'ja',profile:'small-fp16'});
 assert.equal(a.out[0].type,'profile-fallback');
 assert.match(a.out[0].error,/WebGPU validation failed/);
 const b=run('decode');
 await b.send({type:'init',sourceLanguage:'ja'});
 await b.send({type:'decode',id:9,stream:false});
 assert.equal(b.out.at(-1).type,'error');
 assert.match(b.out.at(-1).error,/WebGPU validation failed/);
});

test('fallback is localized and the CPU remains visible once ready',()=>{
 const status='WebGPU 無法使用，改用本機 CPU 辨識。首次載入 Whisper Base 需下載約 294 MB。';
 const labels=new Set();
 for(const language of ['zh-TW','zh-CN','en','ja','ko']){
  const label=translateUiText(status,language);
  assert.match(label,/WebGPU.*CPU/);
  labels.add(label);
  const ready=translateUiText('whisper-small fp32 (CPU) 已就緒，等待人聲',language);
  assert.match(ready,/whisper-small fp32 \(CPU\)/);
  if(language!=='zh-TW')assert.ok(!ready.includes('已就緒'));
 }
 assert.equal(labels.size,5);
});
