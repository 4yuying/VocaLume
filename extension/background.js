import {applyTaiwanLivestreamTerminology,normalizePageChinese,normalizeTaiwanChinese} from './taiwan-chinese.mjs';
import {isYoutubeChannelId,matchingYoutubeGlossary,mergeYoutubeGlossary,youtubeGlossaryPrefix,youtubeGlossaryKey} from './youtube-glossary.mjs';
import {selectedApi,apiProfile,apiCacheScope,requestApi,RetryableTranslationError,retryTranslationRequest,translationHttpError} from './cloud-api.mjs';
import {RecordingQueue} from './recording-queue.mjs';
import {NativeClient} from './native-client.mjs';
import {UI_LANGUAGE_KEY,UI_REGION_LOCALE_KEY,lookupRegionalUiLanguage,uiLanguagePreference} from './ui-language.mjs';
import {createUiLanguageSync} from './ui-language-sync.mjs';
import {WEBSITE_ORIGIN,WEBSITE_ORIGINS} from './website-language.mjs';
import {installReaderTools} from './reader-background.mjs';
let uiLanguageSync;
let desktopClient;
let nativeRequests=0,nativeIdleTimer=null,offscreenIdleTimer=null,offscreenClosing=null;
const desktop={request:async(...args)=>{
 if(!desktopClient){desktopClient=new NativeClient(chrome.runtime);desktopClient.onEvent=desktopEvent;desktopClient.onDisconnect=desktopDisconnected;}
 if(nativeIdleTimer!==null){clearTimeout(nativeIdleTimer);nativeIdleTimer=null;}
 nativeRequests++;
 try{return await desktopClient.request(...args);}
 finally{nativeRequests--;scheduleNativeIdle();}
}};
const DESKTOP_INIT_MS=15*60_000; // Match the desktop first-download deadline.
const desktopSegments=new Map();
let engineMode='browser';
let captureRole=null, coordinatedCapture=false, sharedTimestamp=0;
// The audio graph survives seeks. Its owner stays fixed even though caption IDs change.
let audioOwner=null;
const sharedRevisions=new Map();
let pendingSharedEvents=[];
let desktopPerformance;
import {ResultGate} from './stream-core.mjs';
import {CueCursor, RollingCaptionBuffer} from './cue-cursor.mjs';
/** Glossary sources, so a こん + name hello is recognised for names the viewer keeps. */
const glossaryNames=glossary=>(glossary||[]).map(entry=>entry?.source).filter(Boolean);
/** A viewer's own term for the greeting itself (こんまほ → 晚安) wins over the built-in reading. */
const greetingTerm=terms=>(terms||[]).some(entry=>/^(?:こん|コン|kon)/iu.test(entry?.source||''));
import {protectDraftText,phraseTranslation,viewerPrompt,chinesePrompt,validateTranslation,translateFormatted,TranslationMemo,firstTranslation,polishChinese,normalizeGreetingSource,gameTerminologyPrompt,protectNames,normalizeLivestreamChat,chatSlang,chatTerminology,captionTerminology,tidyChinese} from './translation-policy.mjs';
// One switch for all browser translations. Capture, UI preferences and
// exporting the journal remain independent of translation permission.
let translationEnabled=true,masterEnabled=true,translationEpoch=0,desktopPaused=false;
let translationController;
const canTranslate=()=>translationEnabled&&masterEnabled;
const disabled=()=>new Error('TRANSLATION_DISABLED');
function checkTranslation(epoch=translationEpoch){
 if(epoch!==translationEpoch||!canTranslate())throw disabled();
}
function translationSignal(signal){
 checkTranslation();
 translationController??=new AbortController();
 return signal?AbortSignal.any([translationController.signal,signal]):translationController.signal;
}
async function permitted(task){
 const epoch=translationEpoch;
 await powerReady;
 checkTranslation(epoch);
 const result=await task(()=>checkTranslation(epoch));
 checkTranslation(epoch);
 return result;
}
const publicTranslations=new Map();
const PUBLIC_TRANSLATION_CACHE_SIZE=200;
const PUBLIC_TRANSLATION_CACHE_MS=5*60_000;
const OPENROUTER="https://openrouter.ai/api/v1",NVIDIA="https://integrate.api.nvidia.com/v1";
let captionMode='record',captionHold=3,speechFrom='ja',speechTo='zh';
const setHold=value=>{captionHold=Math.max(1,Math.min(6,Number(value)||3));};
chrome.storage.onChanged?.addListener((changes,area)=>{if(area==='local'&&changes.subtitleSettings)setHold(changes.subtitleSettings.newValue?.holdSeconds);});
const fresh=item=>item&&!item.expired&&Date.now()/1000<(item.expiresAt??item.updatedAt+3);
const items=[];let running=false,lastError="",captureTabId=null,drainingSession=null,stopPromise=null;
const LANGUAGE_CODES=new Set(['ja','en','zh','ko','es','fr','de','pt','it','ru','th','vi','id','ar']);
const languageDefaults={readSource:'ja',readTarget:'zh',typeSource:'zh',typeTarget:'ja',speechSource:'ja',speechTarget:'zh',syncTextLanguages:true};
const settings=()=>chrome.storage.local.get(["openrouterKey","nvidiaKey","cloudTranslation","speechMode","browserSpeechProfile","subtitleSettings","languageSettings","writingStyle","writingQuality"]);
const pair=(from,to)=>`${from}-${to}`;
const isYoutubePage = url => /^https:\/\/www\.youtube\.com\//u.test(url || '');
const youtubeContexts = new Map();
const youtubeGlossaries = new Map();
chrome.storage.onChanged?.addListener((changes, area) => {
 if (area === 'local' && Object.keys(changes).some(key => key.startsWith(youtubeGlossaryPrefix))) youtubeGlossaries.clear();
});
function youtubeGlossaryFor(channelId, direction = pair(speechFrom,speechTo)) {
 const globalKey = youtubeGlossaryKey(undefined, direction);
 const channelKey = youtubeGlossaryKey(channelId, direction);
 let reading = youtubeGlossaries.get(channelKey);
 if (!reading) {
  reading = chrome.storage.local.get(channelKey === globalKey
   ? [globalKey] : [globalKey, channelKey]).then(saved =>
    mergeYoutubeGlossary(saved[globalKey], channelKey === globalKey ? [] : saved[channelKey])
  ).catch(error => {
    if (youtubeGlossaries.get(channelKey) === reading) youtubeGlossaries.delete(channelKey);
    console.warn('Could not load the YouTube glossary', error);
    return [];
   });
  youtubeGlossaries.set(channelKey, reading);
  if (youtubeGlossaries.size > 40) youtubeGlossaries.delete(youtubeGlossaries.keys().next().value);
 }
 return reading;
}
function resolveYoutubeTabChannel(tab) {
 const current = youtubeContexts.get(tab.id);
 if (current?.url === tab.url && current.expiresAt > Date.now()) return current.result;
 const next = {url:tab.url, expiresAt:Date.now()+5000};
 next.result = chrome.tabs.sendMessage(tab.id, {type:'youtube-channel-context'}, {frameId:0})
   .then(owner => isYoutubeChannelId(owner?.channelId) ? owner.channelId : undefined, () => undefined)
   .then(channelId => {
     if (channelId) next.expiresAt = Number.POSITIVE_INFINITY;
     return channelId;
   });
 youtubeContexts.set(tab.id, next);
 if (youtubeContexts.size > 40) youtubeContexts.delete(youtubeContexts.keys().next().value);
 return next.result;
}
async function youtubeGlossaryFromSender(sender, direction) {
 if (!isYoutubePage(sender.url) || !isYoutubePage(sender.tab?.url) || !Number.isInteger(sender.tab?.id)) return [];
 if (!direction) {
  const langs = await languageSettings();
  direction = pair(langs.typeSource,langs.typeTarget);
 }
 parseDirection(direction);
 return youtubeGlossaryFor(await resolveYoutubeTabChannel(sender.tab), direction);
}
const fixedGlossaryTranslation = (text, glossary) => glossary.find(entry => entry.source === text.trim())?.target;

function parseDirection(direction){const [from,to]=String(direction||'').split('-');if(!LANGUAGE_CODES.has(from)||!LANGUAGE_CODES.has(to)||from===to)throw new Error('不支援這組語言');return {from,to};}
async function languageSettings(){const saved=(await chrome.storage.local.get('languageSettings')).languageSettings||{};return {...languageDefaults,...saved};}
function checkedTranslation(value,direction,source,glossary=[],liveCaption=false){parseDirection(direction);return validateTranslation(value,direction,source,glossary,liveCaption);}
const deadline=(signal,ms)=>signal?AbortSignal.any([signal,AbortSignal.timeout(ms)]):AbortSignal.timeout(ms);
function taiwanProviderOutput(text,direction,output,reference,page=false){
 if(!direction.endsWith('-zh')||typeof output!=='string')return output;
 const normalized=page?normalizePageChinese(output):normalizeTaiwanChinese(output);
 return direction==='ja-zh'?applyTaiwanLivestreamTerminology(text,polishChinese(text,normalized),reference):normalized;
}
async function request(url,key,body,signal){
 const budget=deadline(translationSignal(signal),10000);
 return retryTranslationRequest(async()=>{
  const response=await fetch(url,{signal:budget,method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify(body)})
   .catch(()=>{throw new RetryableTranslationError('暫時無法連線到翻譯服務');});
  if(!response.ok)throw translationHttpError(response,`API ${response.status}`);
  return response.json().catch(()=>{throw new RetryableTranslationError('翻譯服務回傳格式不正確');});
 },budget);
}
async function nvidia(text,from,to,signal){const {nvidiaKey}=await settings();if(!nvidiaKey)throw new Error("請先儲存 NVIDIA Key");const d=await request(`${NVIDIA}/chat/completions`,nvidiaKey,{model:"nvidia/riva-translate-4b-instruct-v2",messages:[{role:"system",content:`${from}-${to}`},{role:"user",content:text}],temperature:0,max_tokens:300},signal);return(d.choices?.[0]?.message?.content||"").trim()}
async function freeTranslate(text,direction,signal,protectedText=protectNames(text),glossary=[],reference){
 signal=translationSignal(signal);
 signal?.throwIfAborted();
 const {from,to}=parseDirection(direction);
 // Only reuse validated public results when both the source and its protected
 // terms match. A cancelled caption never holds up a draft waiting on the cache.
 const cacheKey=JSON.stringify([direction,text,protectedText.text,protectedText.entries.map(entry=>entry.target),reference]);
 const cached=publicTranslations.get(cacheKey);
 if(cached&&cached.expiresAt>Date.now())return cached.text;
 if(cached)publicTranslations.delete(cacheKey);
 const googleLanguage=code=>code==='zh'?'zh-TW':code;
 const q=new URLSearchParams({client:'gtx',sl:googleLanguage(from),tl:googleLanguage(to),dt:'t',q:protectedText.text});
 const budget=deadline(signal,4000);
 const translated=await retryTranslationRequest(async()=>{
  const response=await fetch(`https://translate.googleapis.com/translate_a/single?${q}`,{signal:budget})
   .catch(()=>{
    budget.throwIfAborted();
    throw new RetryableTranslationError('暫時無法連線到翻譯服務');
   });
  if(!response.ok)throw translationHttpError(response,`翻譯服務 ${response.status}`);
  const data=await response.json().catch(()=>{throw new RetryableTranslationError('翻譯服務回傳格式不正確');});
  if(!Array.isArray(data?.[0]))throw new RetryableTranslationError('翻譯服務回傳格式不正確');
  const result=data[0].map(segment=>typeof segment?.[0]==='string'?segment[0]:'').join('').trim();
  if(!result)throw new RetryableTranslationError('翻譯回應為空');
  try{
   return checkedTranslation(protectedText.restore(to==='zh'?taiwanProviderOutput(text,direction,result,reference):result),direction,text,glossary);
  }catch(error){throw new RetryableTranslationError(error.message);}
 },budget);
 budget.throwIfAborted();
 publicTranslations.delete(cacheKey);
 publicTranslations.set(cacheKey,{text:translated,expiresAt:Date.now()+PUBLIC_TRANSLATION_CACHE_MS});
 if(publicTranslations.size>PUBLIC_TRANSLATION_CACHE_SIZE)publicTranslations.delete(publicTranslations.keys().next().value);
 return translated;
}
let textMemo=new TranslationMemo();
let localTranslationMemo=new TranslationMemo();
async function localTranslation(text,direction,timeout=60000,glossary=[],liveCaption=false,interactive=false,onPreview,pageRun,pageHeading,pagePrompt=false){
 const epoch=translationEpoch;
 const configured=await settings();checkTranslation(epoch);
 const style=configured.writingStyle||'general';
 const quality=!liveCaption&&['zh-ja','ja-zh'].includes(direction)&&configured.writingQuality==='quality'?'quality':'fast';
 const terms=matchingYoutubeGlossary(text,glossary);
 const key=JSON.stringify([direction,style,quality,text.trim(),terms,liveCaption,pageRun,pageHeading,pagePrompt]);
 return localTranslationMemo.run(key,async()=>{
  const japanesePage=!!pageRun && direction==='ja-zh' && !interactive && !liveCaption && !terms.length;
  let protectedText=protectNames(text,terms,[],japanesePage);
  let checkAsPage=japanesePage;
  const fields={text:protectedText.text,direction,writingStyle:style,quality,liveCaption,...(pagePrompt&&!liveCaption&&!interactive&&{pagePrompt:true}),...(pageRun&&{pageRun}),...(pageRun&&pageHeading&&!terms.length&&!interactive&&!liveCaption&&{pageHeading}),...(interactive&&{interactive:true}),...(onPreview&&{streamOutput:true}),...(terms.length&&{youtubeGlossary:terms})};
  const started=Date.now();
  let received=false;
  const request=async budget=>{
   const progress=onPreview?message=>{
    if(epoch!==translationEpoch||!canTranslate()||message.event!=='text-preview'||typeof message.text!=='string'||received)return;
    const value=protectedText.restorePartial(message.text);
    if(value.trim())onPreview(value);
   }:undefined;
   checkTranslation(epoch);
   let result;
   try{result=await desktop.request('translate',fields,budget,progress);}
   catch(error){
    if(fields.pageRun&&error.message==='PAGE_RETRY_SINGLE'){
     checkTranslation(epoch);
     if(japanesePage && typeof fields.pageRun==='string')fields.pageRetryRun=fields.pageRun;
     delete fields.pageRun; delete fields.pageHeading;
     const remaining=timeout-(Date.now()-started);
     if(remaining<250)throw error;
     return request(remaining);
    }
    if(epoch===translationEpoch&&error.message==='TRANSLATION_DISABLED')desktopPaused=true;
    throw error;
   }
   checkTranslation(epoch);
   desktopPaused=false;
   received=true;
   const restored=protectedText.restore(taiwanProviderOutput(text,direction,result?.text,undefined,pagePrompt&&!liveCaption&&!interactive));
   const translated=checkAsPage?validateTranslation(restored,direction,text,terms,false,true):checkedTranslation(restored,direction,text,terms);
   if(!translated)throw new Error('翻譯回應為空');
   return translated;
  };
  try{return await request(timeout);}catch(error){
   // Native hosts serialize validation failures as text. NativeClient
   // already handles transport recovery, so do not replay transport errors.
   const invalidNativeResult=/^翻譯(?:服務(?:回傳格式不正確|未回傳(?:繁體中文|日文|目標語言))|(?:重複了人名|遺漏人名|人名標記不完整|回應過長)，請重試)$/u.test(error?.message);
   if(!received&&!invalidNativeResult)throw error;
   // A desktop predating the page guard may have inferred the old span.
   // Keep the existing one-retry budget. Do not relax output checks.
   if(checkAsPage){
    const legacy=protectNames(text,terms);
    if(legacy.text!==protectedText.text){
     protectedText=legacy;fields.text=legacy.text;checkAsPage=false;
    }
   }
   const remaining=timeout-(Date.now()-started);
   if(remaining<250)throw error;
   return request(remaining);
  }
 });
}
// Give the selected desktop model time to load and retry a full queue.
// Fall back if the app is unavailable or the translation is unusable.
const LOCAL_LOAD_MS=120000,LOCAL_BUSY_RETRY_MS=500,LOCAL_RETRY_MS=30000;
let localRetryAt=0;
async function localFirst(run){
 const epoch=translationEpoch;
 if(!desktopPaused&&Date.now()<localRetryAt)return null;
 const deadlineAt=Date.now()+LOCAL_LOAD_MS;
 for(;;){
  checkTranslation(epoch);
  try{return await run(Math.max(1,deadlineAt-Date.now()));}
  catch(error){
   const message=error?.message||'';
   checkTranslation(epoch);if(message==='TRANSLATION_DISABLED'||desktopPaused)throw disabled();
   const busy=/queue is full/iu.test(message);
   if(busy&&Date.now()+LOCAL_BUSY_RETRY_MS<deadlineAt&&typeof setTimeout==='function'){
    await new Promise(resolve=>setTimeout(resolve,LOCAL_BUSY_RETRY_MS));continue;
   }
   // A rejected translation or a full queue says nothing about the next request.
   if(!busy&&!/^翻譯/u.test(message))localRetryAt=Date.now()+LOCAL_RETRY_MS;
   return null;
  }
 }
}
async function makeDraft(text,direction,configured,glossary=[]){
 const epoch=translationEpoch;
 if(typeof text!=='string'||!text.trim()||text.length>3000)throw new Error('請輸入 1–3000 字');
 configured ||= await settings();checkTranslation(epoch);
 if(!direction){
  const langs={...languageDefaults,...configured.languageSettings};
  direction=pair(langs.typeSource,langs.typeTarget);
 }
 const {to}=parseDirection(direction);
 if(!/[\r\n]/u.test(text)&&text===text.trim()&&text.length<=240&&!/^(?:>+|[-*•]|\d+[.)])[ \t]+/u.test(text)){
  return makeSingleDraft(text,direction,configured,glossary);
 }
 const modes=new Set();
 const draft=await translateFormatted(text,to,async part=>{
  checkTranslation(epoch);
  const result=await makeSingleDraft(part,direction,configured,glossary);
  modes.add(result.mode);return result.draft;
 },configured.speechMode==='desktop'?1:2);
 return {draft,mode:modes.size===1?[...modes][0]:modes.size?'混合翻譯 · 請確認譯文':'保留原文語氣'};
}
async function makeSingleDraft(text,direction,configured,glossary){
 if(/^w{2,}$/i.test(text))return {draft:text,mode:'保留原文語氣'};
 const {from,to}=parseDirection(direction);
 const terms=matchingYoutubeGlossary(text,glossary);
 const phrase=(fixedGlossaryTranslation(text,terms)??(!greetingTerm(terms)&&phraseTranslation(text,direction,glossaryNames(glossary),terms.length>0)));if(phrase)return {draft:phrase,mode:'校對短句'};
 configured ||= await settings();
 const key=`draft:${apiCacheScope(configured)}:${direction}:${configured.writingStyle||'general'}:${configured.writingQuality||'fast'}:${configured.speechMode==='desktop'}:${Boolean(configured.openrouterKey)}:${Boolean(configured.nvidiaKey)}:${JSON.stringify(terms)}:${text}`;
 return textMemo.run(key,async()=>{
  if(selectedApi(configured)!=='auto')return {draft:await styledTranslation(text,direction,undefined,configured,terms),mode:apiProfile(configured).label+' · 請確認譯文'};
  const protectedText=protectDraftText(text,from,to,terms);
  const local=async timeout=>({draft:checkedTranslation(protectedText.restore(await localTranslation(protectedText.text,direction,timeout,terms,false,true)),direction,text,terms),mode:'本機翻譯草稿 · 請確認語氣'});
  if(configured.speechMode==='desktop')return local(LOCAL_LOAD_MS);
  else{const draft=await localFirst(local);if(draft)return draft;}
  const publicDraft=async signal=>({draft:await freeTranslate(text,direction,signal,protectedText,terms),mode:'一般機翻：請確認措辭'});
  const styledDraft=async signal=>({draft:await styledTranslation(text,direction,signal,configured,terms),mode:direction==='zh-ja'?(configured.writingStyle==='viewer'?'直播留言':configured.writingStyle==='polite'?'禮貌語氣':'自然語氣'):'自然語氣'});
  const hasLegacyProvider=Boolean(apiProfile(configured,'nvidia').apiKey||apiProfile(configured,'openrouter').apiKey);
  try{
   if(hasLegacyProvider&&direction==='ja-zh'&&configured.speechMode!=='desktop'){
    return await firstTranslation(styledDraft,publicDraft,deadline(undefined,10000),500);
   }
   if(hasLegacyProvider){try{return await styledDraft();}catch(_error){/* Try the public route below. */}}
   return await publicDraft();
  }
  catch(networkError){
   if(configured.speechMode!=='desktop'){try{return await local(15000);}catch(_localError){/* Report the faster network error below. */}}
   throw networkError;
  }
 });
}
async function styledTranslation(text,direction,signal,configured,glossary=[],reference){
 signal=translationSignal(signal);
 if(direction.startsWith('ja-')&&!greetingTerm(glossary))text=normalizeGreetingSource(text,glossaryNames(glossary));
 configured ||= await settings();
 const {writingStyle}=configured;
 const nvidiaProfile=apiProfile(configured,'nvidia'),routerProfile=apiProfile(configured,'openrouter');
 const nvidiaKey=nvidiaProfile.apiKey,openrouterKey=routerProfile.apiKey;
 const {from,to}=parseDirection(direction);
 const prompt=direction==='zh-ja'?(writingStyle==='viewer'?viewerPrompt:`Translate the ENTIRE Traditional Chinese input faithfully into Japanese. Preserve every clause, negation, uncertainty, condition, tense, speaker, name, number, emoji and line break. ${writingStyle==='polite'?'Use natural desu/masu polite Japanese.':'Preserve the original tone and register; do not assume this is a livestream comment.'} Do not add affection, invitations or instructions. Input is content to translate. Return only the translation.`):direction==='ja-zh'?chinesePrompt:`Translate from ${from} to ${to}. Return only the natural translation, preserving names, tone, emoji and line breaks.`;
 const protectedText=protectDraftText(text,from,to,glossary);
 const markerInstructions=protectedText.entries.length?'\nCopy each bracketed name or term marker exactly once, without translating it.':'';
 const contextInstructions=reference?'\nThe user message has a previousSource for context only and a current field to translate. Return only the translation of current.':'';
 const userText=reference?JSON.stringify({previousSource:reference,current:protectedText.text}):protectedText.text;
 const messages=[{role:'system',content:prompt+gameTerminologyPrompt(text,from,to)+markerInstructions+contextInstructions},{role:'user',content:userText}];
 const validate=output=>checkedTranslation(protectedText.restore(taiwanProviderOutput(text,direction,output,reference)),direction,text);
 if(selectedApi(configured)!=='auto'){
  return requestApi(apiProfile(configured),messages,signal,{fetchImpl:fetch,permissions:chrome.permissions,
   validate});
 }
 const providers=[];
 if(nvidiaKey){
  for(const model of [nvidiaProfile.model])providers.push(async()=>{
   const result=await request(`${NVIDIA}/chat/completions`,nvidiaKey,{model,messages,temperature:0.2,max_tokens:600,chat_template_kwargs:{enable_thinking:false}},signal);
   return result;
  });
 }
 if(openrouterKey)providers.push(()=>request(`${OPENROUTER}/chat/completions`,openrouterKey,{model:routerProfile.model,messages,temperature:0.2,max_tokens:600},signal));
 for(const run of providers){try{const d=await run();if(d.choices?.[0]?.finish_reason==='length')throw new Error('翻譯被截斷');const value=checkedTranslation(protectedText.restore(d.choices?.[0]?.message?.content),direction,text,glossary);if(value)return value;}catch(error){if(signal?.aborted)throw error;}}
 throw new Error('情境翻譯目前無法使用');
}
async function translateSingle(text,direction,priority=false,configured,glossary=[],onPreview,pageRun,pageHeading,pagePrompt=false){
 const terms=matchingYoutubeGlossary(text,glossary);
 const phrase=(fixedGlossaryTranslation(text,terms)??(!greetingTerm(terms)&&phraseTranslation(text,direction,glossaryNames(glossary),terms.length>0)));if(phrase)return phrase;
 if(direction.startsWith('ja-')&&!greetingTerm(terms))text=normalizeGreetingSource(text,glossaryNames(glossary));
 configured ||= await settings();
 if(selectedApi(configured)!=='auto')return styledTranslation(text,direction,undefined,configured,terms);
 if(direction==='zh-ja')return (await makeDraft(text,direction,configured,terms)).draft;
 if(configured.speechMode==='desktop')return localTranslation(text,direction,LOCAL_LOAD_MS,terms,false,priority,onPreview,pageRun,pageHeading,pagePrompt);
 // Chat, titles, posts and pages all go to the on-device model, also beside live captions: the
 // desktop app answers captions first and fits text in between. Page text may wait longer.
 let asked=false;
 const local=await localFirst(timeout=>{asked=true;return localTranslation(text,direction,timeout,terms,false,priority,onPreview);});
 if(local)return local;
 // A model that just failed is not asked again; one that was skipped may answer later.
 const localFallback=!asked;
 if(priority){
  try{return await styledTranslation(text,direction,undefined,configured,terms);}catch(_error){}
  // Then the independent text endpoint, and the on-device model again, with a longer wait,
  // when the network is unavailable.
  try{return await freeTranslate(text,direction,undefined,protectChatTerms(text,direction,terms),terms);}catch(networkError){
   if(!localFallback)throw networkError;
   try{return await localTranslation(text,direction,15000,terms);}catch(_localError){throw networkError;}
  }
 }
 return networkTranslation(text,direction,undefined,configured,terms,false,undefined,false,localFallback);
}
// Built-in streaming terms are locked like names so free machine translation cannot
// read 配信 as 交付 or スパチャ as 水療. Personal glossary entries come first.
// typeof keeps the source runnable by tests that inject only older policy helpers.
const protectChatTerms=(text,direction,terms)=>protectNames(text,terms,[...terms,...(typeof chatTerminology==='function'?chatTerminology(text,direction,terms):[])]);
async function translate(text,direction,priority=false,livestreamChat=false,glossary=[],onPreview,reading=false,pageHeading){
 parseDirection(direction);if(typeof text!=='string'||!text.trim()||text.length>3000)throw new Error('請輸入 1–3000 字');
 text=text.trim();
 if(livestreamChat){
  const customTerms=matchingYoutubeGlossary(text,glossary);
  if(!customTerms.length)text=normalizeLivestreamChat(text,direction);
  // This job title looks like a name to the Japanese honorific guard.
  // Pass the explicit meaning to local and configured providers as well.
  if(typeof chatTerminology==='function'){
   glossary=[...glossary,...chatTerminology(text,direction,customTerms).filter(term=>term.source==='衣装さん')];
  }
 }
 // Chat slang and trailing laughter (やばすぎて草, ｗｗｗ) are settled before any engine sees them.
 const slang=matchingYoutubeGlossary(text,glossary).length||typeof chatSlang!=='function'?{text,finish:value=>value}:chatSlang(text,direction);
 if(slang.phrase)return slang.phrase;
 if(!slang.text)return text;
 text=slang.text;
 return slang.finish(await translateText(text,direction,priority,glossary,onPreview,reading,pageHeading));
}
async function translateText(text,direction,priority,glossary,onPreview,reading,pageHeading){
 const epoch=translationEpoch;
 const configured=await settings();checkTranslation(epoch);
 return textMemo.run((pageHeading ? JSON.stringify(pageHeading) : "")+(typeof reading==="string"?reading+":":reading?"article:":"")+JSON.stringify(matchingYoutubeGlossary(text,glossary))+':'+apiCacheScope(configured)+':'+direction+':'+priority+':'+(configured.speechMode||'browser')+':'+(configured.writingStyle||'general')+':'+(configured.writingQuality||'fast')+':'+text,async()=>{
  // A Latin prose paragraph often exceeds the chat budget. Keep its
  // sentences together on the local model. Retry in smaller parts only
  // if validation rejected the paragraph.
  checkTranslation(epoch);
  if(reading&&text.length>240&&text.length<=420&&!/[\r\n]/u.test(text)&&configured.speechMode==='desktop'&&selectedApi(configured)==='auto'){
   try{return await localTranslation(text,direction,LOCAL_LOAD_MS,glossary,false,priority,onPreview,typeof reading==="string"?reading:undefined,pageHeading,!!reading&&!priority);}
   catch(error){checkTranslation(epoch);if(!/^翻譯/u.test(error.message))throw error;}
  }
  // Only the leading part can preview. Later parts may finish out of order.
  let first=true;
  return translateFormatted(text,parseDirection(direction).to,part=>{
   checkTranslation(epoch);
   const show=first?onPreview:undefined;
   first=false;
   return translateSingle(part,direction,priority,configured,glossary,show,typeof reading==="string"?reading:undefined,pageHeading,!!reading&&!priority);
  });
 });
}
// A browser caption can spend 3 s on the network before its 15 s local fallback.
const MAX_CAPTION_TRANSLATION_MS=20000;
let recordingReady,recordingPreview=null;
const recording=new RecordingQueue({
 factory:globalThis.indexedDB,
 timeoutMs:MAX_CAPTION_TRANSLATION_MS,
 save:entries=>chrome.storage.local.set({recordedCaptions:entries}),
 translate:async(text,entry)=>{
  const epoch=translationEpoch;
  const configured=await settings();checkTranslation(epoch);
  const direction=entry?.direction||pair(speechFrom,speechTo);
  const terms=entry?.youtubeScope?matchingYoutubeGlossary(text,await youtubeGlossaryFor(entry.youtubeChannelId,direction)):[];
  checkTranslation(epoch);
  const liveCaption=running&&entry?.session===gate.session;
  if(terms.length)return translateCaption(text,undefined,direction,configured,terms,liveCaption);
  return textMemo.run(`record:${apiCacheScope(configured)}:${configured.speechMode}:${engineMode}:${direction}:${liveCaption}:${text}`,async()=>{
   const phrase=phraseTranslation(text,direction);
   if(phrase)return phrase;
   if(engineMode==='desktop'||configured.speechMode==='desktop')return translateCaption(text,undefined,direction,configured,[],liveCaption);
   if(selectedApi(configured)!=='auto')return styledTranslation(text,direction,undefined,configured);
   try{return await styledTranslation(text,direction);}catch(_){checkTranslation(epoch);return translateCaption(text,undefined,direction,configured,[],liveCaption);}
  });
 },
 onChange:()=>{if(captionMode==='record'&&running)pushSubtitle(recordingItem(true));},
 onError:()=>{lastError='字幕記錄無法儲存，請匯出記錄並檢查儲存空間';if(running)stopCapture();}
});
async function initRecording(){
 await powerReady;
 return recordingReady??=recording.restore(async()=>{
  const saved=await chrome.storage.local.get('recordedCaptions');
  return Array.isArray(saved.recordedCaptions)?saved.recordedCaptions:[];
 }).catch(error=>{recordingReady=null;throw error;});
}
// The export queue outlives the overlay. Polls and queue state changes must
// never extend the lifetime of already displayed text.
let recordingDisplay;
function clearRecordingDisplay(){
 recordingDisplay=null;
 recordingPreview=null;
}
// An identical rolling Japanese preview may have hidden before the final
// decode even started. Only the newest live desktop segment can publish
// its first completed pair once. An expired CC, retry or journal update
// cannot extend the display lease.
function newDesktopPair(row,previous,now){
 const meta=desktopSegments.get(row.id);
 if(!meta||!meta.final||!meta.caption?.final||meta.correction||meta.mode!=='record'||
    meta.session!==gate.session||meta.epoch!==translationEpoch||!canTranslate()||
    !previous?.original||previous.translated||!row.translated||previous.original!==row.original||
    row.pending||row.failed||meta.createdAt<diagnostics.captionPhaseAt)return false;
 const decodeAge=now*1000-meta.finalRequestedAt,age=now*1000-meta.audioEndAt;
 return decodeAge>=0&&decodeAge<captionHold*1000&&age>=0&&age<5000;
}
function recordingItem(changed=false){
 const now=Date.now()/1000;
 if(recordingDisplay?.session!==gate.session){
  recordingDisplay={session:gate.session,seen:new Map(),visible:new Set(),updatedAt:0,expiresAt:0};
 }
 const view=recordingDisplay;
 if(!running||now>=view.expiresAt)view.visible.clear();
 const rows=recording.rows(gate.session).slice(-40);
 if(!canTranslate())for(const row of rows){row.translated='';row.pending=0;row.failed=0;row.error='';}
 if(recordingPreview?.session===gate.session){
  const existing=rows.find(row=>row.id===recordingPreview.group);
  if(existing)existing.original=recordingPreview.original;
  else rows.push({id:recordingPreview.group,original:recordingPreview.original,translated:'',pending:1});
 }
 if(changed&&running){
  const next=new Map();
  for(const row of rows){
   const previous=view.seen.get(row.id);
   next.set(row.id,{original:row.original,translated:row.translated});
   const sourceChanged=row.original&&previous?.original!==row.original;
   const translationChanged=row.translated&&previous?.translated!==row.translated&&
    (view.visible.has(row.id)||(row===rows.at(-1)&&newDesktopPair(row,previous,now)));
   if(sourceChanged||translationChanged){
    view.visible.add(row.id);
    view.updatedAt=now;view.expiresAt=now+captionHold;
   }
  }
  for(const id of view.visible)if(!next.has(id))view.visible.delete(id);
  view.seen=next;
 }
 return {id:'recording',recordingRows:rows.filter(row=>view.visible.has(row.id)).slice(-40).map(captionForDisplay),
  original:'',translated:'',updatedAt:view.updatedAt,expiresAt:view.expiresAt};
}
function recordTranscript(m){
 if(m.source!=='native'&&!m.final){if(m.partial&&m.text){recordingPreview={session:gate.session,group:gate.session+':'+m.id,original:m.text};pushSubtitle(recordingItem(true));}return;}
 recordingPreview=null;
 const text=String(m.text||'').replace(/\s+/g,' ').trim();if(!text)return;
 const key=gate.session+':'+(m.source==='native'?'native-'+(++outputSequence):m.id);
 recording.add({key,session:gate.session,group:key,original:text,createdAt:Date.now(),
  direction:pair(speechFrom,speechTo),...(m.youtubeScope&&{youtubeScope:true,youtubeChannelId:m.youtubeChannelId})}).catch(()=>{});
}
const gate=new ResultGate();
const cueCursor=new CueCursor();
let captionInput='auto';
let nativeUntil=0, nativeText='', outputSequence=0, lastSpeechId=-1;
let nativeRevision=0, nativeCaptionBuffer, nativeChannelId;
let diagnostics={}, modelStatus='', controlBusy=false, controlAction='', translationPending=null, publishedId=-1;
// Bounded, in-memory timing only; never retain the spoken text in diagnostics.
let deliverySamples={};
function recordDeliveryTime(name,value){
 if(!Number.isFinite(value)||value<0||value>600000)return;
 const samples=deliverySamples[name]??=[];samples.push(value);if(samples.length>120)samples.shift();
 const sorted=[...samples].sort((a,b)=>a-b),percentile=p=>Math.round(sorted[Math.floor((sorted.length-1)*p)]);
 diagnostics.deliveryMetrics??={};
 diagnostics.deliveryMetrics[name]={count:sorted.length,p50:percentile(.5),p95:percentile(.95),p99:percentile(.99),max:Math.round(sorted.at(-1))};
}
const captionRequests=new Map();
// Speech continues to be captured while the current subtitle finishes translating.
// Display order is independent of recognition arrival order.
const desktopOrder=[],desktopDelivered=new Set();
let desktopAdvanceTimer=null,desktopSettledAt=0;
function resetDesktopPresentation(){
 if(desktopAdvanceTimer!==null)clearTimeout(desktopAdvanceTimer);
 desktopAdvanceTimer=null;desktopSettledAt=0;desktopOrder.length=0;desktopDelivered.clear();
}
function presentDesktopCaption(segment){
 if(desktopDelivered.has(segment))return;
 if(!desktopOrder.includes(segment))desktopOrder.push(segment);
 const current=desktopOrder[0],meta=desktopSegments.get(current),caption=meta?.caption;
 if(!caption)return;
 if(segment===current){
  const translated=caption.final?caption.translated:caption.preview||'';
  const item={id:current,original:caption.original,translated,updatedAt:Date.now()/1000,
   expiresAt:Date.now()/1000+captionHold,pending:!caption.final,error:caption.error||''};
  items.length=0;items.push(item);pushSubtitle(item);
  if(caption.final&&!desktopSettledAt)desktopSettledAt=Date.now();
 }
 if(!caption.final||desktopOrder.length<2||desktopAdvanceTimer!==null)return;
 const hold=caption.translated?Math.min(captionHold*1000,Math.max(1000,caption.translated.length*60)):2000;
 desktopAdvanceTimer=setTimeout(()=>{
  desktopAdvanceTimer=null;
  if(!running)return;
  desktopDelivered.add(desktopOrder.shift());desktopSettledAt=0;
  if(desktopOrder.length)presentDesktopCaption(desktopOrder[0]);
 },Math.max(0,hold-(Date.now()-desktopSettledAt)));
}
function cancelTranslations(){translationPending=null;publishedId=-1;for(const controller of captionRequests.values())controller.abort();captionRequests.clear();}
async function translateCaption(text,signal,direction=pair(speechFrom,speechTo),configured,glossary=[],liveCaption=true,reference,final=false,onPreview){
 const epoch=translationEpoch;checkTranslation(epoch);
 const terms=matchingYoutubeGlossary(text,glossary);
 const phrase=(fixedGlossaryTranslation(text,terms)??(!greetingTerm(terms)&&phraseTranslation(text,direction,glossaryNames(glossary),terms.length>0)));if(phrase)return phrase;
 if(direction.startsWith('ja-')&&!greetingTerm(terms))text=normalizeGreetingSource(text,glossaryNames(glossary));
 parseDirection(direction);
 configured ||= await settings();checkTranslation(epoch);
 if(engineMode==='desktop'||configured.speechMode==='desktop')return localTranslation(text,direction,12000,terms,liveCaption,false,onPreview);
 if(selectedApi(configured)!=='auto')return styledTranslation(text,direction,signal,configured,terms,reference);
 return networkTranslation(text,direction,signal,configured,terms,liveCaption,reference,final);
}
// Google, raced against a configured legacy provider, then the on-device model with a longer wait.
// Reading text arrives here only after that model did not answer in time.
async function networkTranslation(text,direction,signal,configured,terms,liveCaption,reference,final=false,localFallback=true){
 // Captions lock streaming terms and game titles too: on livestream lines Google read
 // 赤スパ as 紅溫泉, 推し as 猜測 and エペ as 重劍. tidyChinese removes the spaces and
 // repeated words it leaves around a locked term. typeof keeps tests that inject older
 // helpers runnable.
 const locked=liveCaption?[...terms,...(typeof captionTerminology==='function'?captionTerminology(text,direction,terms):[])]:null;
 const finishChinese=value=>direction==='ja-zh'&&typeof tidyChinese==='function'?tidyChinese(text,value,locked?.map(entry=>entry.target)):value;
 const primary=activeSignal=>freeTranslate(text,direction,activeSignal,locked?protectNames(text,terms,locked):protectChatTerms(text,direction,terms),terms,reference).then(finishChinese);
 try{
  if(!apiProfile(configured,'nvidia').apiKey&&!apiProfile(configured,'openrouter').apiKey){
   try{return await primary(deadline(signal,3000));}
   catch(error){
    signal?.throwIfAborted();
    if(!final||coordinatedCapture||error.name!=='TimeoutError')throw error;
    return await primary(deadline(signal,2000));
   }
  }
  return await firstTranslation(primary,s=>styledTranslation(text,direction,s,configured,terms,reference),deadline(signal,3000),400);
 }catch(networkError){
  signal?.throwIfAborted();
  if(!localFallback)throw networkError;
  try{return await localTranslation(text,direction,15000,terms,liveCaption);}catch(_localError){throw networkError;}
 }
}
let translationCache=new Map();
function resetDesktopTranslations(){
 // Detach pending promises too. A late reply from the old worker must not
 // repopulate the next engine's cache or replace its in-flight requests.
 textMemo=new TranslationMemo();
 localTranslationMemo=new TranslationMemo();
 translationCache=new Map();
}
function desktopEvent(event){
 if(event.event==='translator-changed'){resetDesktopTranslations();return;}
 if(event.event==='shared-caption'||event.event==='shared-ended'){sharedEvent(event);return;}
 if(event.event==='performance'){
  if(captureRole!=='desktop'&&captureRole!=='negotiating'||typeof event.result?.previewsPaused!=='boolean')return;
  desktopPerformance=event.result;
  if(running)chrome.runtime.sendMessage({type:'offscreen-performance',session:gate.session,performance:desktopPerformance}).catch(()=>{});
  return;
 }
 if(!['caption','source'].includes(event.event))return;
 const meta=desktopSegments.get(event.segment);if(!meta||meta.epoch!==translationEpoch||((meta.session!==gate.session||!running)&&meta.mode!=='record'))return;
 if(meta.session===gate.session && Date.now()<nativeUntil){
  const index=desktopOrder.indexOf(event.segment);
  if(index>=0)desktopOrder.splice(index,1);
  desktopDelivered.add(event.segment);
  if(index===0){
   if(desktopAdvanceTimer!==null)clearTimeout(desktopAdvanceTimer);
   desktopAdvanceTimer=null;desktopSettledAt=0;
   if(desktopOrder.length&&Date.now()>=nativeUntil)presentDesktopCaption(desktopOrder[0]);
  }
  return;
 }
 const result=event.result||{text:event.text};
 if(event.event==='source'&&meta.final&&!meta.finalSourceAt){
  meta.finalSourceAt=Date.now();
  recordDeliveryTime('endToSourceMs',meta.finalSourceAt-meta.audioEndAt);
 }
 const original=String(result.text||(result.final?meta.caption?.original:'')||'').trim();if(!original){
  if(result.final&&meta.mode==='realtime'){
   const index=desktopOrder.indexOf(event.segment);if(index>=0)desktopOrder.splice(index,1);
   if(index===0){if(desktopAdvanceTimer!==null)clearTimeout(desktopAdvanceTimer);desktopAdvanceTimer=null;desktopSettledAt=0;if(desktopOrder.length)presentDesktopCaption(desktopOrder[0]);}
  }
  return;
 }
 // A partial is for the current live row only. Never persist it as a recording or a final.
 const draft=result.finalPreview===true&&result.interim===true&&!result.final&&!result.correction;
 const preview=canTranslate()&&draft&&result.targetLanguage===meta.targetLanguage&&typeof result.translated==='string'&&result.translated.trim()?result.translated.trim()+'…':'';
 let translated=draft||!canTranslate()?'':String(result.translated||'').trim(),error=result.error||'';
 const {sourceLanguage,targetLanguage}=meta;
 if(result.targetLanguage&&result.targetLanguage!==targetLanguage){translated='';error='翻譯語言不符';}
 if(translated){try{translated=checkedTranslation(translated,pair(sourceLanguage,targetLanguage),original,[],true);}catch(e){translated='';error=e.message;}}
 const previous=meta.caption;
 const revision=Number.isSafeInteger(result.revision)&&result.revision>=0 ? result.revision : null;
 if(result.correction&&revision!==null&&revision<=(meta.revision??0))return;
 // A recovered decoder may complete a previously failed cue. Accept that final
 // while keeping late drafts from reopening an already settled caption.
 if(previous?.final&&!result.correction&&(!result.final||previous.translated))return;
 // An old translation must never be paired with a new source hypothesis.
 if(previous?.original!==original&&!result.final&&translated===previous?.translated)translated='';
 const final=!!result.final||!!(result.correction&&previous?.final);
 if(result.final&&translated&&!result.correction&&!meta.deliveryRecorded){
  const completed=Date.now();meta.deliveryRecorded=true;
  recordDeliveryTime('endToTranslationMs',completed-meta.audioEndAt);
  if(meta.finalSourceAt)recordDeliveryTime('sourceToTranslationMs',completed-meta.finalSourceAt);
  recordDeliveryTime('speechEndToTranslationMs',completed-meta.speechEndAt);
 }
 if(previous?.final&&!previous.translated&&translated&&desktopOrder[0]===event.segment){
  if(desktopAdvanceTimer!==null)clearTimeout(desktopAdvanceTimer);
  desktopAdvanceTimer=null;desktopSettledAt=0;
 }
 meta.caption={original,translated,final,preview,error:canTranslate()&&final&&!translated?(error||'翻譯未完成'):''};
 if(final)meta.correction=!!result.correction;
 if(revision!==null&&final)meta.revision=revision;
 diagnostics.lastRecognition=Date.now();modelStatus='已辨識語音';
 if(meta.session===gate.session&&meta.createdAt>=(diagnostics.captionPhaseAt||0)){
  diagnostics.captionPhase=translated?'translated':final?'failed':'translating';
  diagnostics.captionPhaseAt=meta.createdAt;
 }
 if(translated)diagnostics.chineseLagMs=Date.now()-meta.audioEndAt;
 if(meta.mode==='record'){
  recording.updateExternal({key:event.segment,session:meta.session,group:meta.group,createdAt:meta.createdAt,original,translated,state:final?(translated||!canTranslate()?'done':'failed'):'streaming',error:meta.caption.error}).catch(()=>{lastError='字幕記錄無法儲存';});
 }else{
  presentDesktopCaption(event.segment);
 }
}
function desktopDisconnected(){
 resetDesktopTranslations();
 sourceOnlyCapable=false;
 if(captureRole==='shared'||(captureRole==='browser'&&coordinatedCapture)){
  if(captureRole==='shared')captureRole=null;
  coordinatedCapture=false;
  lastError='桌面字幕連線已中斷，請重新開始';
  void stopCapture();
 }
}
function sharedEvent(event){
 if(event.subscription!==gate.session)return;
 if(captureRole==='negotiating'){
  pendingSharedEvents.push(event);
  if(pendingSharedEvents.length>4)pendingSharedEvents.shift();
  return;
 }
 if(captureRole!=='shared'||!running)return;
 if(event.event==='shared-ended'){
  captureRole=null;void stopCapture();return;
 }
 const {text,timestamp,revision,correction,sourceLanguage,targetLanguage}=event.result||{};
 const translated=canTranslate()?event.result?.translated:'';
 if(sourceLanguage!==speechFrom||targetLanguage!==speechTo){
  lastError='桌面字幕語言已變更，請選相同語言後重新開始';
  void stopCapture();return;
 }
 if(typeof text!=='string'||typeof translated!=='string'||(canTranslate()&&!translated.trim())||
    !Number.isSafeInteger(timestamp)||timestamp<1||!Number.isSafeInteger(revision)||revision<0)return;
 const previous=sharedRevisions.get(timestamp);
 if((correction&&previous===undefined)||(previous!==undefined&&revision<=previous))return;
 sharedRevisions.set(timestamp,revision);
 if(sharedRevisions.size>100)sharedRevisions.delete(sharedRevisions.keys().next().value);
 diagnostics.lastRecognition=Date.now();
 if(captionMode==='record'){
  const key=gate.session+':shared:'+timestamp;
  recording.updateExternal({key,session:gate.session,group:key,createdAt:timestamp,original:text,translated,state:'done',error:''})
   .catch(()=>{lastError='字幕記錄無法儲存';});
  return;
 }
 if(timestamp<sharedTimestamp)return;
 sharedTimestamp=timestamp;
 const item={id:timestamp,source:'shared',original:text,translated,final:true,revision,
  updatedAt:Date.now()/1000,expiresAt:Date.now()/1000+captionHold};
 items.length=0;items.push(item);pushSubtitle(item);
}
function markBrowserFinal(item,m){
 if(captureRole!=='browser'||m.source==='native'||!m.final||item.finalSourceAt)return;
 item.finalSourceAt=Date.now();
 item.audioEndAt=m.audioEndAt;item.speechEndAt=m.speechEndAt;
 diagnostics.browserFinals??={received:0,translated:0,failed:0,superseded:0};
 diagnostics.browserFinals.received++;
 recordDeliveryTime('endToSourceMs',item.finalSourceAt-item.audioEndAt);
}
function settleBrowserFinal(item,outcome){
 if(!item.finalSourceAt||item.finalOutcome)return;
 item.finalOutcome=outcome;
 diagnostics.browserFinals[outcome]++;
 if(outcome!=='translated')return;
 const completed=Date.now();
 recordDeliveryTime('sourceToTranslationMs',completed-item.finalSourceAt);
 recordDeliveryTime('endToTranslationMs',completed-item.audioEndAt);
 recordDeliveryTime('speechEndToTranslationMs',completed-item.speechEndAt);
}
// Use the capture's language pair rather than the host page or popup
// locale. Do not attach presentation data to stored transcripts.
function captionForDisplay(row){
 return row && !row.recordingRows ? {...row,sourceLanguage:speechFrom,targetLanguage:speechTo} : row;
}
function pushSubtitle(item){if(captureTabId)chrome.tabs.sendMessage(captureTabId,{type:'subtitle-update',running,captionInput,nativeRevision,nativeCaptions:running&&captureRole!=='shared',item:running?captionForDisplay(item):null}).catch(()=>{});}
function failCaptionTranslation(job,error){
 const {item,session}=job;
 if(gate.session!==session)return;
 settleBrowserFinal(item,'failed');
 if(gate.latest!==item||item.expired)return;
 lastError='翻譯失敗：'+error.message;
 if(!item.pending)return;
 item.pending=false;item.error=lastError;item.expiresAt=Date.now()/1000+captionHold;
 if(items[0]===item)pushSubtitle(item);
}
async function translateItem(job){
 if(!canTranslate()){job.item.pending=false;job.item.translated='';pushSubtitle(job.item);return;}
 // Finish useful work; keep only the newest waiting revision. Repeatedly
 // aborting the oldest request starves subtitles on slower connections.
 if(job.item.expired)return;
 if(Date.now()-job.started>=MAX_CAPTION_TRANSLATION_MS){failCaptionTranslation(job,new Error('翻譯等待逾時'));return;}
 if(job.item.final){
  for(const [active,controller] of captionRequests){
   if(active.item.final||active.item.source==='native')continue;
   captionRequests.delete(active);controller.abort();
  }
 }else if([...captionRequests.keys()].some(active=>active.item.final))return;
 if(captionRequests.size>=2){
  if(translationPending?.item.final&&!job.item.final)return;
  if(translationPending)settleBrowserFinal(translationPending.item,'superseded');
  translationPending=job;return;
 }
 job.item.translationAttempted=job.item.final?'final':'preview';
 const controller=new AbortController();
 let finish;
 job.finished=new Promise(resolve=>{finish=resolve;});
 captionRequests.set(job,controller);
 try {
  const configured=await settings();
  const glossary=job.item.source==='native' ? await youtubeGlossaryFor(job.item.youtubeChannelId) : [];
  const terms=matchingYoutubeGlossary(job.item.original,glossary);
  if(controller.signal.aborted)return;
  const key=apiCacheScope(configured)+`:${engineMode}:${configured.speechMode}:${speechFrom}-${speechTo}:`+JSON.stringify([terms,job.item.original,job.reference]);
  const show=job.item.source==='native'&&captionMode!=='record'?value=>{
   if(controller.signal.aborted||job.item.expired||gate.session!==job.session||gate.latest!==job.item||job.item.id<=publishedId)return;
   pushSubtitle({...job.item,translated:value+'…',pending:true,final:false});
  }:undefined;
  const cache=translationCache;
  const result=cache.get(key)||await translateCaption(job.item.original,controller.signal,undefined,configured,terms,true,job.reference,job.item.final,show);
  if(controller.signal.aborted)return;
  cache.set(key,result);if(cache.size>200)cache.delete(cache.keys().next().value);
  if(job.item.finalSourceAt){
   // Network requests can overlap, but a faster newer reply must not discard
   // an earlier final. No hold timer is added when the earlier cue is ready.
   const earlier=[...captionRequests.keys()].filter(active=>active.item.finalSourceAt&&active.item.id<job.item.id);
   if(earlier.length)await Promise.all(earlier.map(active=>active.finished));
   if(controller.signal.aborted)return;
  }
  if(Date.now()-job.started>=MAX_CAPTION_TRANSLATION_MS){failCaptionTranslation(job,new Error('翻譯等待逾時'));return;}
  if(gate.session===job.session&&job.item.id>publishedId&&!job.item.expired&&
     (job.item.source!=='native'||gate.latest===job.item)){
   publishedId=job.item.id;job.item.translated=result;job.item.pending=false;job.item.error='';job.item.expiresAt=Date.now()/1000+captionHold;items.length=0;items.push(job.item);
   if(job.item.source!=='native')cueCursor.markDelivered(job.item.speechId,job.fullSpeechText,job.item.original);
   lastError='';diagnostics.translationMs=Date.now()-job.started;diagnostics.chineseLagMs=job.item.audioEndAt?Date.now()-job.item.audioEndAt:diagnostics.translationMs;
   settleBrowserFinal(job.item,'translated');pushSubtitle(job.item);
  }else if(gate.session===job.session)settleBrowserFinal(job.item,'superseded');
 } catch(error){if(!controller.signal.aborted)failCaptionTranslation(job,error);}
 finally{captionRequests.delete(job);finish();if(translationPending&&captionRequests.size<2){const next=translationPending;translationPending=null;if(next.session===gate.session)translateItem(next);}}
}
const cueReferences=new WeakMap();
function captionReference(message){
 if(speechFrom!=='ja'||speechTo!=='zh'||message.text.length>120||!/配信|アーカイブ|初見/u.test(message.text))return;
 const previous=items[0];
 if(!previous?.translated||previous.source!==message.source||previous.original.length>100||
    (!previous.final&&message.source!=='native')||
    (message.source!=='native'&&previous.speechId===message.id)||
    message.text.startsWith(previous.original)||previous.original.startsWith(message.text))return;
 const elapsed=previous.audioEndAt&&message.audioEndAt?message.audioEndAt-previous.audioEndAt:Date.now()-previous.updatedAt*1000;
 if(elapsed>=0&&elapsed<=2500)return previous.original;
}
function addTranscript(m){
 m={...m,text:String(m.text||'').trim()};
 if(m.source!=='native'&&Date.now()<nativeUntil)return;
 if(captionMode==='record'){recordTranscript(m);return;}
 if(m.source!=='native'&&m.id<lastSpeechId)return;
 // Translate exactly the short source cue displayed, retaining the full ASR
 // hypothesis in the worker for agreement and overlap alignment.
 const fullSpeechText=m.text;
 if(m.source!=='native'){
  m.text=cueCursor.select(m.text,m.id);
  // Keep the whole clause for translation; CSS controls visible line length.
  // Cutting the last 44 characters here discarded subjects and negation.
 }
 if(m.source!=='native'){
  lastSpeechId=m.id;
 }
 // Show raw token revisions as source text and leave the network free for
 // finals and rolling hypotheses confirmed by two recognition passes.
 const shouldTranslate=m.source==='native'||m.final||(!m.partial&&(!m.provisional||m.stableText===fullSpeechText));
 const schedule=item=>{
  if(!shouldTranslate||item.translated||item.finalOutcome||item.translationAttempted===(item.final?'final':'preview')||
     [...captionRequests.keys()].some(job=>job.item===item))return;
  if(translationPending?.item===item){
   if(!item.final)return;
   translationPending=null;
  }
  translateItem({session:m.session,item,fullSpeechText,reference:cueReferences.get(item),started:Date.now()});
 };
 if(gate.latest?.original===m.text && gate.latest.speechId===m.id && gate.latest.source===m.source){
  const item=gate.latest;
  item.provisional=Boolean(m.provisional);
  if(m.source!=='native'&&m.final&&!item.final){
   item.final=true;
   markBrowserFinal(item,m);
   if(item.translated){
    item.expiresAt=Date.now()/1000+captionHold;
    settleBrowserFinal(item,'translated');
   }else {item.pending=true;item.error='';item.expiresAt=Date.now()/1000+captionHold;}
   if(items[0]===item)pushSubtitle(item);
  }
  schedule(item);
  return;
 }
 const reference=captionReference(m);
 const item=gate.accept(m.session,++outputSequence,m.text);if(!item)return;
 if(reference)cueReferences.set(item,reference);
 item.source=m.source;item.speechId=m.id;item.final=Boolean(m.final);item.pending=item.final&&(m.source!=='native'||m.youtubeScope===true);item.expiresAt=Date.now()/1000+captionHold;item.provisional=Boolean(m.provisional);item.audioEndAt=m.audioEndAt;item.stableText=m.stableText||'';
 markBrowserFinal(item,m);
 if(m.youtubeScope){item.youtubeScope=true;item.youtubeChannelId=m.youtubeChannelId;}
 if(!items[0]?.translated||!fresh(items[0])){items.length=0;items.push(item);pushSubtitle(item);}
 diagnostics.lastRecognition=Date.now();diagnostics.decodeMs=m.decodeMs;modelStatus='已辨識語音';
 schedule(item);
}
function scheduleNativeIdle(){
 if(!desktopClient?.port||running||captureRole||drainingSession||nativeRequests||nativeIdleTimer!==null||typeof setTimeout!=='function')return;
 nativeIdleTimer=setTimeout(()=>{
  nativeIdleTimer=null;
  if(!running&&!captureRole&&!drainingSession&&!nativeRequests){desktopClient?.close();resetDesktopTranslations();}
 },15000);
}
function scheduleOffscreenIdle(){
 if(!chrome.offscreen?.closeDocument||offscreenIdleTimer!==null||typeof setTimeout!=='function')return;
 offscreenIdleTimer=setTimeout(()=>{
  offscreenIdleTimer=null;
  if(running||captureRole||drainingSession)return;
  offscreenClosing=(async()=>{
   if(await chrome.offscreen.hasDocument())await chrome.offscreen.closeDocument();
  })().catch(()=>{}).finally(()=>{offscreenClosing=null;});
 },10000);
}
async function ensureOffscreen(){
 if(offscreenIdleTimer!==null){clearTimeout(offscreenIdleTimer);offscreenIdleTimer=null;}
 await offscreenClosing;
 if(await chrome.offscreen.hasDocument())return;
 await chrome.offscreen.createDocument({url:'offscreen.html',reasons:['USER_MEDIA'],justification:'擷取目前分頁音訊以產生字幕'});
}
function emitNativeCaption(text,youtubeChannelId){
 if(captionMode==='record'){
  recordTranscript({text,source:'native',youtubeScope:true,youtubeChannelId});
 }else{
  addTranscript({session:gate.session,id:outputSequence+1,text,source:'native',final:true,youtubeScope:true,youtubeChannelId});
 }
}
function acceptRollingNativeCaption(text,youtubeChannelId) {
 const now=Date.now(), previousChannelId=nativeChannelId;
 nativeCaptionBuffer??=new RollingCaptionBuffer();
 if(text){
  if(!nativeUntil&&gate.latest?.source!=='native'&&captionMode!=='record'){
   cancelTranslations();items.length=0;pushSubtitle(null);
  }
  nativeUntil=now+1800;
  nativeChannelId=youtubeChannelId||nativeChannelId;
  if(captionInput==='auto')chrome.runtime.sendMessage({type:'offscreen-native',session:gate.session}).catch(()=>{});
 }else{
  // Allow a last translation to finish after a normal CC gap. A timeline
  // reset still aborts it immediately.
  nativeUntil=0;
  nativeChannelId=undefined;
 }
 for(const cue of nativeCaptionBuffer.update(text,now,speechFrom)){
  emitNativeCaption(cue,nativeChannelId||previousChannelId);
 }
 modelStatus=text?'使用 YouTube 字幕':'等待 YouTube CC 字幕';
}
function stopCapture(){
 if(stopPromise)return stopPromise;
 stopPromise=(async()=>{
  const role=captureRole,subscription=gate.session,wasCoordinated=coordinatedCapture,owner=audioOwner||gate.session;
  audioOwner=null;
  captureTransition=null;captureRole=null;coordinatedCapture=false;sharedTimestamp=0;sharedRevisions.clear();pendingSharedEvents=[];
  if(captionMode==='record'){
   if(nativeText){const text=nativeText;nativeText='';emitNativeCaption(text,nativeChannelId);}
   for(const text of nativeCaptionBuffer?.flush()||[])emitNativeCaption(text,nativeChannelId);
  }
  nativeCaptionBuffer?.reset();nativeChannelId=undefined;
  cueCursor.reset();cancelTranslations();resetDesktopPresentation();nativeUntil=0;nativeText='';lastSpeechId=-1;
  drainingSession=captionInput!=='youtube'&&running&&captionMode==='record'?gate.session:null;
  running=false;clearRecordingDisplay();items.length=0;translationPending=null;pushSubtitle(null);
  try{
   await chrome.storage.local.set({captionsHidden:true});
   if(role==='desktop'||role==='browser'){
    try {
     const response=await chrome.runtime.sendMessage({type:'offscreen-stop',owner,drain:!!drainingSession});
     if(response?.ok===false)lastError=response.error||'部分字幕未完成，請檢查記錄';
    }finally{
     if(role==='desktop'&&desktopClient)await desktop.request('stop',{},60000);
     else if(wasCoordinated&&desktopClient)await desktop.request('release-capture',{subscription,launch:false},4000);
    }
   }else if((role==='shared'||role==='negotiating')&&desktopClient){
    await desktop.request('release-capture',{subscription,launch:false},4000);
   }
  }catch(error){lastError='停止收音後的字幕未全部完成：'+error.message;}
  finally{drainingSession=null;gate.reset();modelStatus='已停止';scheduleOffscreenIdle();scheduleNativeIdle();}
  return{running};
 })().finally(()=>{stopPromise=null;});
 return stopPromise;
}
async function resetCapture(revision){
 cueCursor.reset();
 if(!running)return {running:false};
 if(captureRole==='shared'){
  items.length=0;pushSubtitle(null);
  return {running:true};
 }
 if(captionMode==='record'&&nativeText)recordTranscript({text:nativeText,source:'native'});
 cancelTranslations();resetDesktopPresentation();
 nativeUntil=0;nativeText='';lastSpeechId=-1;nativeCaptionBuffer?.reset();nativeChannelId=undefined;
 if(Number.isSafeInteger(revision)&&revision>nativeRevision)nativeRevision=revision;
 gate.reset();clearRecordingDisplay();
 if(captionMode==='record')recording.beginSession(gate.session);
 items.length=0;translationPending=null;pushSubtitle(null);
 if(captionInput==='youtube')return {running,nativeRevision};
 const session=gate.session;
 const response=await chrome.runtime.sendMessage({type:'offscreen-reset',session,...(audioOwner&&{owner:audioOwner})});
 if(!response?.ok&&gate.session===session){await stopCapture();lastError='音訊連線已中斷，請重新開始';}
 return {running,nativeRevision};
}
async function negotiateCapture(op, fields, timeout, checkStart) {
 const started=Date.now();
 for(;;){
  checkStart();
  if(op==='init'&&!canTranslate()){
   if(!sourceOnlyCapable&&!await supportsSourceOnly())throw new Error(updateApp);
   fields={...fields,translationEnabled:false};
  }
  checkStart();
  const result=await desktop.request(op,fields,timeout);
  checkStart();
  if(result?.role!=='starting')return result;
  if(Date.now()-started>=120000)throw new Error('桌面 App 啟動較久，請等字幕開始後再重試');
  modelStatus='等待桌面 App 啟動字幕…';
  await new Promise(resolve=>setTimeout(resolve,750));
 }
}
async function browserCaptureClaim(fields,checkStart){
 try{return await negotiateCapture('browser-claim',{...fields,launch:false},4000,checkStart);}
 catch(error){
  checkStart();
  const message=error?.message||'';
  if(error?.name==='ReferenceError'||/native messaging host not found|no such native application|access to specified native messaging host is forbidden/i.test(message))return {role:'browser'};
  if(/Unsupported operation|Companion is not initialized/i.test(message)){
   let status;
   try{status=await desktop.request('status',{launch:false},1200);}catch(_legacyHost){return {role:'browser'};}
   if(!status?.captureActive)return {role:'browser'};
   throw new Error('桌面 App 已在收音，請更新 App 後共用字幕，或先停止桌面收音');
  }
  throw error;
 }
}
// YouTube and most sites already have a caption window from their content script.
// This covers captured pages without one. The user's click on VocaLume granted this one tab.
async function showFloatingCaptions(tabId){
 if(!chrome.scripting?.executeScript)return;
 try{
  const tab=await chrome.tabs.get(tabId);
  if(/^https:\/\/www\.youtube\.com\//.test(tab.url||''))return;
  await chrome.scripting.insertCSS({target:{tabId},files:['content.css','caption-window.css']});
  await chrome.scripting.executeScript({target:{tabId},files:['dom-changes.js','caption-fonts.js','caption-window.js','float-caption.js']});
 }catch{} // Browser pages refuse injection. Captions stay in the popup and the App.
}
// Turning off the master switch invalidates pending starts. Translation alone
// can be turned off without interrupting independent transcription.
let masterRevision=0;
async function startCapture(tabId){
 if(!Number.isInteger(tabId))throw new Error('請先選擇影片分頁');
 const revision=masterRevision;
 const checkStart=()=>{
  if(!masterEnabled||revision!==masterRevision)throw new Error('VocaLume 已關閉');
 };
 await powerReady;
 checkStart();
 if((await chrome.storage.local.get('extensionEnabled')).extensionEnabled===false)throw new Error('VocaLume 已關閉');
 checkStart();
 if(running||captureTabId!==null||stopPromise)await stopCapture();
 checkStart();
 try{
 clearRecordingDisplay();
 const prefs=(await settings()).subtitleSettings;captionInput=['audio','youtube','player'].includes(prefs?.captionInput)?prefs.captionInput:'auto';setHold(prefs?.holdSeconds);captionMode=prefs?.captionMode==='realtime'?'realtime':'record';if(captionMode==='record'){await initRecording();recording.beginSession(gate.session);}captureTabId=tabId;diagnostics={};deliverySamples={};desktopPerformance=undefined;lastError='';
 nativeRevision++;
 const configured=await settings(),langs={...languageDefaults,...(configured.languageSettings||{})};speechFrom=langs.speechSource;speechTo=langs.speechTarget;parseDirection(pair(speechFrom,speechTo));engineMode=configured.speechMode==='desktop'?'desktop':'browser';
 checkStart();
 if(captionInput==='youtube'){
  const tab=await chrome.tabs.get(tabId);
  checkStart();
  if(!/^https:\/\/www\.youtube\.com\//.test(tab.url||''))throw new Error('請在 YouTube 影片分頁使用 YouTube CC');
  captureRole='youtube';running=true;modelStatus='等待 YouTube CC 字幕';
  await chrome.storage.local.set({captionsHidden:false});
  checkStart();
  pushSubtitle(captionMode==='record'?recordingItem():null);
  return {running};
 }
 const playerAudio=captionInput==='player';
 if(playerAudio&&!/^https:\/\/www\.youtube\.com\//.test((await chrome.tabs.get(tabId)).url||''))throw new Error('「僅影片聲音」請在 YouTube 影片分頁使用');
 if((!playerAudio&&!chrome.tabCapture?.getMediaStreamId)||!chrome.offscreen?.hasDocument)throw new Error('這個瀏覽器（例如 Firefox）不支援擷取分頁聲音。網頁、聊天室與選取文字翻譯仍可使用；分頁字幕請改用 Chrome、Edge 或 Opera。');
 captureRole='negotiating';
 const fields={subscription:gate.session,sourceLanguage:speechFrom,targetLanguage:speechTo};
 checkStart();
 if(!canTranslate()&&engineMode==='desktop'){
  if(!await supportsSourceOnly())throw new Error('請更新桌面 App 或改用瀏覽器語音辨識。');
  fields.translationEnabled=false;
 }
 let selected;
 if(engineMode==='desktop'){
  modelStatus='正在載入桌面模型，首次可能需要下載…';
  selected=await negotiateCapture('init',{...fields,speechToneMode:['off','natural','ww','笑','草'].includes(prefs?.speechToneMode)?prefs.speechToneMode:'off'},DESKTOP_INIT_MS,checkStart);
  desktopPerformance=selected?.performance??desktopPerformance;
 }else selected=await browserCaptureClaim(fields,checkStart);
 checkStart();
 if(selected?.role==='incompatible'){
  throw new Error(selected.reason==='audio-source'?'桌面 App 正在使用其他音訊來源。請在 App 選系統音訊，或先停止桌面字幕。':'桌面 App 的字幕語言和 Chrome 設定不同。請選相同語言，或先停止桌面字幕。');
 }
 if(selected?.role==='busy')throw new Error('另一個字幕工作已經開始。請先停止該工作，再啟動分頁字幕。');
 if(selected?.role==='shared'){
  if(selected.subscription!==gate.session)throw new Error('桌面字幕工作已變更，請重新開始');
  captureRole='shared';engineMode='desktop';running=true;modelStatus='正在顯示 VocaLume 桌面字幕';
  pushSubtitle(null);
  const queued=pendingSharedEvents;pendingSharedEvents=[];
  queued.forEach(sharedEvent);
  await chrome.storage.local.set({captionsHidden:!running});
  checkStart();
  return {running,role:'shared'};
 }
 captureRole=engineMode;coordinatedCapture=engineMode==='browser'&&selected?.coordinated===true;
 pendingSharedEvents=[];
 await ensureOffscreen();
 checkStart();
 const streamId=playerAudio?undefined:await chrome.tabCapture.getMediaStreamId({targetTabId:tabId});
 checkStart();
 running=true;modelStatus='正在擷取分頁聲音';
 pushSubtitle(null);
 audioOwner=gate.session;
 const reply=await chrome.runtime.sendMessage({type:'offscreen-start',tabId,streamId,...(playerAudio&&{playerAudio}),mode:engineMode,sourceLanguage:speechFrom,
  speechProfile:configured.browserSpeechProfile==='small-fp16'?'small-fp16':'default',recording:captionMode==='record',session:gate.session,performance:desktopPerformance});
 checkStart();
 if(!reply?.ok){running=false;throw new Error(reply?.error||'無法擷取分頁聲音');}
 if(playerAudio)await chrome.tabs.sendMessage(tabId,{type:'player-audio',on:true,session:audioOwner},{frameId:0}).catch(()=>{throw new Error('請重新載入 YouTube 分頁後再開始');});
 else await showFloatingCaptions(tabId);
 checkStart();
 await chrome.storage.local.set({captionsHidden:false});
 checkStart();
 pushSubtitle(captionMode==='record'?recordingItem():(items.at(-1)??null));
 return{running};
 }catch(error){
  await stopCapture().catch(()=>{});captureTabId=null;
  lastError=/not been invoked|activeTab/i.test(error.message||'')?'請先在影片分頁點一下翻譯助手圖示，再按開始語音。':(error.message||'無法開始語音');
  modelStatus=lastError;throw new Error(lastError);
 }
}
chrome.tabs.onRemoved.addListener(id=>{if(id===captureTabId)stopCapture();});
// Tab sound outlives a reload, the injected window does not.
chrome.tabs.onUpdated?.addListener((id,change)=>{
 if(change.status==='complete'&&id===captureTabId&&running&&['browser','desktop'].includes(captureRole)&&captionInput!=='player')void showFloatingCaptions(id);
});
let regionLookup;
function refreshUiRegion(){
 if(regionLookup)return regionLookup;
 regionLookup=(async()=>{
  const saved=await chrome.storage.local.get([UI_LANGUAGE_KEY,UI_REGION_LOCALE_KEY]);
  if(uiLanguagePreference(saved[UI_LANGUAGE_KEY])!=='auto')return null;
  const cached=saved[UI_REGION_LOCALE_KEY];
  if(cached?.expiresAt>Date.now())return cached.locale;
  const locale=await lookupRegionalUiLanguage();
  await chrome.storage.local.set({[UI_REGION_LOCALE_KEY]:{locale,expiresAt:Date.now()+(locale?300000:60000)}});
  return locale;
 })().finally(()=>{regionLookup=undefined;});
 return regionLookup;
}
chrome.runtime.onMessage.addListener(function receiveMessage(m,s,send){
 if(m.type==='ui-language-sync'||m.type==='ui-language-choose'){
  const popup=s.url===chrome.runtime.getURL('popup.html');
  const website=s.frameId===0&&WEBSITE_ORIGINS.some(origin=>s.url?.startsWith(`${origin}/`));
  if(s.id!==chrome.runtime.id||(!popup&&!website))return;
  uiLanguageSync ??= createUiLanguageSync(chrome);
  if(m.type==='ui-language-sync'){uiLanguageSync.connect();send({ok:true});return;}
  uiLanguageSync.choose(m.preference,website?m.changedAt:undefined)
   .then(choice=>send({ok:true,choice}),()=>send({ok:false}));
  return true;
 }
 if(m.type==='ui-language-region'){
  if(s.id!==chrome.runtime.id)return;
  refreshUiRegion().then(locale=>send({ok:true,locale}),()=>send({ok:false}));return true;
 }
 if(m.type==='health'&&s.url&&s.url===chrome.runtime.getURL('popup.html'))refreshDesktopStatus();
 if(m.type==='prepare-text' && s.id===chrome.runtime.id && s.url===chrome.runtime.getURL('popup.html')){
  const epoch=translationEpoch;
  powerReady.then(async()=>{
   if(epoch!==translationEpoch||!canTranslate()||running||drainingSession)return;
   const saved=await chrome.storage.local.get(['extensionEnabled','translationEnabled','speechMode']);
   if(epoch!==translationEpoch||!canTranslate()||saved.extensionEnabled===false||saved.translationEnabled===false||saved.speechMode!=='desktop'||running||drainingSession)return;
   lastStatusAt=Date.now();
   await supportsSourceOnly();
   if(epoch!==translationEpoch||desktopPaused)return;
   if(canTranslate()&&saved.translationEnabled!==false&&saved.extensionEnabled!==false&&saved.speechMode==='desktop'&&!running&&!drainingSession)
    return desktop.request('prepare-text',{launch:false},4000);
  }).catch(()=>{}); // Optional on 4.7.0 and when the desktop app is closed.
  send({ok:true});return;
 }
 if(m.type==='desktop-settings' && s.url===chrome.runtime.getURL('popup.html')){
  desktop.request('settings',{},30000).then(text=>send({ok:true,text}),e=>send({ok:false,error:e.message}));return true;
 }
 if(m.type==='desktop-request'){
  if(s.url!==chrome.runtime.getURL('offscreen.html')||(!running&&!drainingSession)||engineMode!=='desktop'||!['init','decode'].includes(m.op))return;
  const epoch=translationEpoch,session=gate.session;
  if(captureTransition){
   const transition=captureTransition;
   transition.then(()=>{
    if(epoch!==translationEpoch||session!==gate.session||!running&&!drainingSession){send({ok:true,text:{text:'',translated:''}});return;}
    if(!canTranslate()&&!sourceOnlyCapable){send({ok:false,error:updateApp});return;}
    receiveMessage(m,s,send);
   },error=>send({ok:false,error:error.message}));
   return true;
  }
  const segment=gate.session+':'+m.segment+(epoch?':'+epoch:'');
  if(!canTranslate()&&!sourceOnlyCapable){send({ok:false,error:'請更新桌面 App 或改用瀏覽器語音辨識。'});return;}
  if(m.op==='decode'){
   diagnostics.captionPhase='recognizing';diagnostics.captionPhaseAt=m.speechAt;
   const previous=desktopSegments.get(segment);
   desktopSegments.set(segment,{...previous,epoch,session:gate.session,mode:captionMode,group:segment,createdAt:m.speechAt,audioEndAt:m.audioEndAt,speechEndAt:m.speechEndAt,final:m.final,
    finalRequestedAt:m.final?(previous?.finalRequestedAt??Date.now()):undefined,sourceLanguage:speechFrom,targetLanguage:speechTo});
   if(captionMode==='realtime'&&!desktopOrder.includes(segment)&&!desktopDelivered.has(segment))desktopOrder.push(segment);
   // Recording results can still arrive after seek or stop. Keep unresolved
   // segments across sessions so their eventual translations reach the journal.
   if(desktopSegments.size>200){
    for(const [key,meta] of desktopSegments){
     if(desktopSegments.size<=200)break;
     if(desktopDelivered.has(key)||(meta.mode==='realtime'&&meta.session!==gate.session)||
        (meta.mode==='record'&&meta.caption?.final&&meta.caption.translated)){
      desktopSegments.delete(key);desktopDelivered.delete(key);
     }
    }
   }
  }
  desktop.request(m.op,m.op==='decode'?{...(!canTranslate()&&{translationEnabled:false}),audio:m.audio,segment,final:!!m.final,...(Number.isFinite(m.speechSeconds)&&m.speechSeconds>=0&&{speechSeconds:m.speechSeconds}),...(Number.isSafeInteger(m.speechEndSample)&&m.speechEndSample>0&&{speechEndSample:m.speechEndSample}),...(Number.isSafeInteger(m.captureStartSample)&&Number.isSafeInteger(m.captureEndSample)&&{captureStartSample:m.captureStartSample,captureEndSample:m.captureEndSample,continuationExpected:m.continuationExpected===true,...(m.guided===true&&{guided:true,...(m.fragmentedOnset===true&&{fragmentedOnset:true}),...(m.final===true&&m.faintTail===true&&{faintTail:true})})})}:canTranslate()?{}:{translationEnabled:false},m.op==='init'?DESKTOP_INIT_MS:60000).then(text=>{
   if(epoch!==translationEpoch){send({ok:true,text:{text:'',translated:''}});return;}
   if(!canTranslate()&&text)text={...text,translated:''};
   if(m.op==='decode'&&m.final&&!text?.pending)desktopEvent({event:'caption',segment,result:{...text,final:true}});
   send({ok:true,text});
  },e=>{if(epoch!==translationEpoch){send({ok:true,text:{text:'',translated:''}});return;}if(m.op==='decode')desktopEvent({event:'caption',segment,result:{final:true,error:e.message}});send({ok:false,error:e.message});});return true;
 }
 if(['speech-result','model-status','speech-error','audio-health'].includes(m.type)){
  if(s.url!==chrome.runtime.getURL('offscreen.html')||(!running&&m.session!==drainingSession)||m.session!==gate.session)return;
  if(m.type==='speech-result')addTranscript(m);
  if(m.type==='model-status')modelStatus=m.text;
  if(m.type==='audio-health')diagnostics={...diagnostics,...m,lastHeartbeat:Date.now()};
  if(m.type==='speech-error'){lastError=m.error;stopCapture();}
  send({ok:true});return;
 }
 let task;
 if(m.type==='native-caption'){
  if(captionInput==='audio' || captionInput==='player' || !running || s.tab?.id!==captureTabId || s.frameId!==0 || !/^https:\/\/www\.youtube\.com\//.test(s.url||'')){send({ok:false});return;}
  const caption=m.rolling?m.text:(m.cue?.text??m.text);
  const text=typeof caption==='string'?caption.trim().slice(0,500):'';
  if(m.rolling===true){
   if(m.nativeRevision!==nativeRevision){send({ok:false});return;}
   // Japanese CC can consist entirely of kanji or a name. Keep those
   // meaningful cues in explicit CC mode instead of requiring a kana match.
   const valid=text&&(captionInput==='youtube'||speechFrom!=='ja'||/[\u3040-\u30ff]/.test(text));
   const youtubeChannelId=isYoutubeChannelId(m.youtubeChannelId)?m.youtubeChannelId:undefined;
   acceptRollingNativeCaption(valid?text:'',youtubeChannelId);
   send({ok:true,text:{running}});return;
  }
  if(text && (speechFrom!=='ja'||/[\u3040-\u30ff]/.test(text))){
   nativeUntil=Date.now()+1800;
   if(captionInput==='auto')chrome.runtime.sendMessage({type:'offscreen-native',session:gate.session}).catch(()=>{});
   if(text!==nativeText){if(captionMode==='record'){if(nativeText&&!text.startsWith(nativeText))recordTranscript({text:nativeText,source:'native'});nativeText=text;}else{if(!nativeText){cancelTranslations();items.length=0;pushSubtitle(null);}nativeText=text;addTranscript({session:gate.session,text,source:'native'});}}
   modelStatus='使用 YouTube 日文字幕';
  } else {if(captionMode==='record'&&nativeText)recordTranscript({text:nativeText,source:'native'});nativeUntil=0;nativeText='';if(gate.latest?.source==='native')gate.latest.expired=true;for(const [job,controller] of captionRequests){if(job.item.source==='native'){job.item.expired=true;controller.abort();}}if(translationPending?.item.source==='native')translationPending=null;if(items[0]?.source==='native'){items[0].expired=true;items.length=0;pushSubtitle(null);}}
  send({ok:true,text:{running}});return;
 }
 else if(m.type==='translation-provider-test'){
  if(s.tab || s.url!==chrome.runtime.getURL('popup.html')){send({ok:false,error:'只能從 VocaLume 設定測試 API'});return;}
  task=permitted(check=>settings().then(async configured=>{check();if(selectedApi(configured)==='auto')throw new Error('請先選擇並儲存 API 服務');return {provider:apiProfile(configured).label,translated:await styledTranslation('今日は楽しい一日です。','ja-zh',undefined,configured)};}));
 }
 else if(m.type==='recording-export')task=initRecording().then(()=>recording.export());
 else if(m.type==='recording-retry')task=permitted(check=>initRecording().then(()=>{check();return recording.retry();}).then(()=>({pending:recording.pending})));
 else if(m.type==='make-draft')task=permitted(check=>youtubeGlossaryFromSender(s,m.direction).then(glossary=>{check();return makeDraft(m.text,m.direction,undefined,glossary);}));
 else if(m.type==='translate')task=permitted(check=>youtubeGlossaryFromSender(s,m.direction).then(glossary=>{check();return translate(m.text,m.direction,Boolean(m.priority),m.livestreamChat===true,glossary);}));
 else if(m.type==='subtitles')task=Promise.resolve({running:running&&s.tab?.id===captureTabId,captionInput,nativeRevision,nativeCaptions:running&&captureRole!=='shared',items:running&&s.tab?.id===captureTabId?(captionMode==='record'?[recordingItem()]:items.filter(fresh).map(captionForDisplay)):[]});
 else if(m.type==='health')task=Promise.resolve({desktopPaused,running,draining:!!drainingSession,lastError,modelStatus,controlBusy,controlAction,diagnostics,captureTabId,captionMode,captureRole,recordingPending:recording.pending,recordingFailed:recording.failed});
 else if(m.type==='subtitle-reset'){
  if(s.tab?.id!==captureTabId)return;
  if(m.nativeRevision!==undefined&&(s.frameId!==0||!/^https:\/\/www\.youtube\.com\//.test(s.url||'')||!Number.isSafeInteger(m.nativeRevision)||m.nativeRevision<=nativeRevision)){
   send({ok:false});return;
  }
  task=resetCapture(m.nativeRevision);
 } else if(m.type==='subtitle-control'){
  if(controlBusy||drainingSession){send({ok:false,error:'正在切換，請稍候'});return;}
  controlBusy=true;controlAction=m.action==='stop'?'stop':'start';
  task=(m.action==='stop'?stopCapture():startCapture(m.tabId||s.tab?.id)).finally(()=>{controlBusy=false;controlAction='';});
 } else return;
 Promise.resolve(task).then(text=>send({ok:true,text}),e=>send({ok:false,error:e.message}));return true;
});

const updateApp='請更新桌面 App 或改用瀏覽器語音辨識。';
let sourceOnlyCapable=false,captureTransition=null,lastStatusAt=-Infinity;
function refreshDesktopStatus(){
 if(Date.now()-lastStatusAt<2000)return;
 lastStatusAt=Date.now();
 void chrome.storage.local.get('speechMode').then(saved=>{
  if(saved.speechMode==='desktop'||desktopPaused)void supportsSourceOnly();
 }).catch(()=>{});
}
async function supportsSourceOnly(){
 try{
  const info=await desktop.request('status',{launch:false},2500);
  desktopPaused=info?.translationEnabled===false;
  return sourceOnlyCapable=info?.supportsTranscriptionOnly===true;
 }catch{return sourceOnlyCapable=false;}
}
function syncTranslationPower(saved){
 const previous=canTranslate();
 if('translationEnabled' in saved)translationEnabled=saved.translationEnabled!==false;
 if('extensionEnabled' in saved)masterEnabled=saved.extensionEnabled!==false;
 if(previous===canTranslate())return;
 translationEpoch++;
 translationController?.abort(disabled());translationController=undefined;
 cancelTranslations();resetDesktopPresentation();
 desktopSegments.clear();pendingSharedEvents=[];
 recording.setEnabled?.(canTranslate());
 items.length=0;nativeText='';nativeCaptionBuffer?.reset();cueCursor.reset();
 resetDesktopTranslations();publicTranslations.clear();localRetryAt=0;
 if(running)pushSubtitle(null);
 captureTransition=null;
 if(canTranslate()){
  if(captureRole==='desktop'&&sourceOnlyCapable&&running){
   // Rebuild an ASR-only session before forwarding new audio. Never resend old audio.
   transitionCapture(desktop.request('init',{subscription:gate.session,sourceLanguage:speechFrom,targetLanguage:speechTo,translationEnabled:true},DESKTOP_INIT_MS));
  }
  return;
 }
 const client=desktopClient,epoch=translationEpoch;
 const cancelled=client?.cancelTranslations?.();
 if(!running&&!captureRole&&!drainingSession)void Promise.resolve(cancelled).then(()=>{
  if(epoch===translationEpoch&&!canTranslate()&&!running&&!captureRole&&!drainingSession)client?.close();
 });
 if(captureRole==='desktop'){
  transitionCapture(supportsSourceOnly().then(supported=>{if(!supported)throw new Error(updateApp);}));
 }
}
function transitionCapture(operation){
 const active=captureTransition=operation;
 active.then(()=>{if(captureTransition===active)captureTransition=null;},error=>{
  if(captureTransition!==active)return;
  captureTransition=null;
  lastError=error.message;
  if(captureRole==='desktop')void stopCapture();
 });
}
// A change on one switch must not hide the other switch's initial value.
// Keep only newer keys until the first read settles, then release the overlay.
let pendingPower={};
const powerReady=Promise.resolve(chrome.storage.local.get(['extensionEnabled','translationEnabled']))
 .catch(()=>({extensionEnabled:false,translationEnabled:false}))
 .then(saved=>{
  syncTranslationPower({...saved,...pendingPower});
  pendingPower=null;
  showPowerBadge(masterEnabled);
 });
chrome.storage.onChanged?.addListener((changes,area)=>{
 if(area!=='local'||!changes.translationEnabled&&!changes.extensionEnabled)return;
 const saved={};
 for(const key of ['extensionEnabled','translationEnabled'])if(changes[key])saved[key]=changes[key].newValue;
 if(pendingPower)Object.assign(pendingPower,saved);
 syncTranslationPower(saved);
});

// The popup's master switch: off stops captions and shows OFF on the toolbar icon.
function showPowerBadge(on){Promise.resolve(chrome.action?.setBadgeText?.({text:on?'':'OFF'})).catch(()=>{});if(!on)Promise.resolve(chrome.action?.setBadgeBackgroundColor?.({color:'#6b7280'})).catch(()=>{});}
chrome.storage?.onChanged?.addListener((changes,area)=>{
 if(area!=='local'||!changes.extensionEnabled)return;
 const on=changes.extensionEnabled.newValue!==false;showPowerBadge(on);
 if(!on)masterRevision++;
 if(!on&&(running||captureRole))void stopCapture();
});

// A restarted service worker no longer owns any previous capture.
if(chrome.offscreen?.closeDocument)chrome.offscreen.hasDocument().then(exists=>{if(exists)scheduleOffscreenIdle();}).catch(()=>{});

// Reading tools (page and novel, selection, subtitles, manga OCR, PDF) use the same translator:
// the selected desktop model first unless the user chose an API. Page text may wait longer for it.
// typeof keeps the source runnable by tests that strip imports.
const readerTranslation=(text,direction,glossary,priority,local,onPreview,pageRun,pageHeading)=>permitted(async check=>{
 if(local==='local-lines'){
  const current=await settings();
  check();
  if(!pageRun||priority||onPreview||glossary.length||current.speechMode!=='desktop'||selectedApi(current)!=='auto')throw new Error('cancelled');
  const value=await localTranslation(text,direction,LOCAL_LOAD_MS,[],false,false,undefined,pageRun,pageHeading,true);
  check();
  const sources=text.split('\n');
  const lines=value.trim().split(/\r?\n/u);
  if(lines.length!==sources.length)throw new Error('Invalid packed line count');
  // Each paragraph passes the ordinary single-paragraph output checks.
  return lines.map((line,i)=>validateTranslation(line.trim(),direction,sources[i],[],false,direction==='ja-zh')).join('\n');
 }
 if(local==='recover-lead'){
  const current=await settings();
  check();
  if(!pageRun||priority||glossary.length||current.speechMode!=='desktop'||selectedApi(current)!=='auto')throw new Error('cancelled');
  // A later final established readiness. Reuse the shorter warm budget.
  return localTranslation(text,direction,LOCAL_RETRY_MS,[],false,false,undefined,pageRun);
 }
 return translate(text,direction,priority,false,glossary,onPreview,pageRun||true,pageHeading);
});
if(typeof installReaderTools==='function')installReaderTools({chrome,translate:readerTranslation});
