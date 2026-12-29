import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';
import {RecordingQueue} from '../recording-queue.mjs';
import {ResultGate} from '../stream-core.mjs';
import {CueCursor} from '../cue-cursor.mjs';
import {TranslationMemo} from '../translation-policy.mjs';

const source=readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
for(const mode of ['realtime','record'])for(const sourceOnly of [true,false]){
 test(mode+' desktop final without a translation, explicit transcription='+sourceOnly,async()=>{
  let receive;
  const saved={speechMode:'desktop',translationEnabled:true,subtitleSettings:{captionMode:mode,holdSeconds:6}};
  const chrome={
   storage:{local:{get:async()=>saved,set:async()=>{}}},
   tabs:{sendMessage:async()=>{},onRemoved:{addListener(){}}},
   tabCapture:{getMediaStreamId:async()=>'stream'},offscreen:{hasDocument:async()=>true},
   runtime:{getURL:file=>'extension-test/'+file,onMessage:{addListener:fn=>receive=fn},sendMessage:async()=>({ok:true})}
  };
  class NativeClient {
   async request(op){
    if(op==='init')return {role:'desktop'};
    assert.equal(op,'decode');
    return {text:'お元気ですか。',translated:'',...(sourceOnly&&{translationEnabled:false,transcriptionOnly:true})};
   }
  }
  vm.runInNewContext(source,{chrome,NativeClient,RecordingQueue,ResultGate,CueCursor,TranslationMemo,Date:{now:()=>12000},AbortController,AbortSignal});
  const call=(msg,sender={})=>new Promise(resolve=>receive(msg,sender,resolve));
  assert.equal((await call({type:'subtitle-control',action:'start',tabId:7})).ok,true);
  const reply=await call({type:'desktop-request',op:'decode',segment:'one',speechAt:12000,final:true},
   {url:chrome.runtime.getURL('offscreen.html')});
  assert.equal(reply.ok,true);
  const [item]=(await call({type:'subtitles'},{tab:{id:7}})).text.items;
  const row=mode==='record'?item.recordingRows[0]:item;
  assert.equal(row.original,'お元気ですか。');
  assert.equal(row.translated,'');
  assert.equal(Boolean(row.error),!sourceOnly);
  assert.equal(item.expiresAt-item.updatedAt,6);
  const status=(await call({type:'health'})).text;
  assert.equal(status.recordingFailed,mode==='record'&&!sourceOnly?1:0);
  assert.equal(status.diagnostics.captionPhase,sourceOnly?'transcribed':'failed');
 });
}
