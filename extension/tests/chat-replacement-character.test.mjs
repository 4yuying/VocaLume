import * as youtubeGlossary from '../youtube-glossary.mjs';
import {NativeCueTimeline} from '../youtube-cue.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as cloudApi from '../cloud-api.mjs';
import * as taiwanChinese from '../taiwan-chinese.mjs';
import * as policy from '../translation-policy.mjs';
import {RecordingQueue} from '../recording-queue.mjs';
import {ResultGate} from '../stream-core.mjs';
import {CueCursor} from '../cue-cursor.mjs';

// PLaMo 3 Translate 0.8B (Q4_K_M, greedy) answers "I LOVE THIS VIDEOOOO" en→zh with
// "我超愛這支影片的啦啦" and then the first byte of another character before its
// end-of-generation token, so the decoded text ends in U+FFFD. Clark saw it in Twitch chat
// in the 4.7.0 preview as 「中：我超愛這支影片的啦啦�」 (中： is the row's language label).
function setup(nativeOutput) {
 const saved={speechMode:'browser'};
 let listener;const native=[],google=[];
 const chrome={permissions:{contains:async()=>true},storage:{local:{get:async()=>saved,set:async()=>{}}},tabs:{sendMessage:async()=>{},onRemoved:{addListener(){}}},offscreen:{hasDocument:async()=>true},tabCapture:{getMediaStreamId:async()=>'stream'},runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listener=f},sendMessage:async()=>({ok:true})}};
 class NativeClient {async request(op,fields){native.push({op,...fields});return op==='translate'?{text:nativeOutput}:{model:'test'};}close(){}}
 const fetch=async url=>{google.push(url);return {ok:true,json:async()=>[[['我超愛這部影片']]]};};
 const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(source,{...cloudApi,...youtubeGlossary,...taiwanChinese,...policy,NativeClient,RecordingQueue,ResultGate,CueCursor,NativeCueTimeline,chrome,URLSearchParams,AbortSignal,AbortController,Date,console,setTimeout,clearTimeout,fetch});
 return {native,google,call:message=>new Promise(resolve=>listener(message,{tab:{id:7,url:'https://www.twitch.tv/minchu3150'},url:'https://www.twitch.tv/minchu3150'},resolve))};
}

for(const direction of ['en-zh','ko-zh']){
 test(`a chat line whose PLaMo 3 answer ends in a cut-off character shows the answer without U+FFFD (${direction})`,async()=>{
  const t=setup('我超愛這支影片的啦啦�');
  const result=await t.call({type:'translate',text:'I LOVE THIS VIDEOOOO',direction,livestreamChat:true});
  assert.equal(result.ok,true,result.error);
  assert.equal(result.text,'我超愛這支影片的啦啦');
  assert.equal(t.native.length,1,'the desktop PLaMo 3 answer is kept');
  assert.equal(t.google.length,0);
 });
}

test('a PLaMo 3 answer with a broken character inside is not shown; another service answers',async()=>{
 const t=setup('我超�這支影片');
 const result=await t.call({type:'translate',text:'I LOVE THIS VIDEO',direction:'en-zh',livestreamChat:true});
 assert.equal(result.ok,true,result.error);
 assert.doesNotMatch(result.text,/�/u);
 assert.equal(t.native.length>0,true);
 assert.equal(t.google.length>0,true);
});

test('the translation check removes a trailing U+FFFD and rejects one inside the text',()=>{
 assert.equal(policy.validateTranslation('我超愛這支影片的啦啦��','en-zh','I LOVE THIS VIDEOOOO'),'我超愛這支影片的啦啦');
 assert.equal(policy.validateTranslation('我太喜歡這段影片了�','ko-zh','I LOVE THIS VIDEOOOO'),'我太喜歡這段影片了');
 assert.throws(()=>policy.validateTranslation('我超�這支影片','en-zh','I LOVE THIS VIDEO'),/^TranslationValidationError: 翻譯/u);
 assert.throws(()=>policy.validateTranslation('�','en-zh','I LOVE THIS VIDEO'),/^TranslationValidationError: 翻譯/u);
});
