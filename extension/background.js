import {applyTaiwanLivestreamTerminology,normalizeTaiwanChinese} from './taiwan-chinese.mjs';
import {isYoutubeChannelId,matchingYoutubeGlossary,mergeYoutubeGlossary,youtubeGlossaryPrefix,youtubeGlossaryKey} from './youtube-glossary.mjs';
import {streamGlossary} from './stream-names.mjs';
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
const desktopSegments=new Map();
let engineMode='browser';
let captureRole=null, coordinatedCapture=false, sharedTimestamp=0;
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
const publicTranslations=new Map();
const PUBLIC_TRANSLATION_CACHE_SIZE=200;
const PUBLIC_TRANSLATION_CACHE_MS=5*60_000;
const OPENROUTER="https://openrouter.ai/api/v1",NVIDIA="https://integrate.api.nvidia.com/v1";
// Caption preset (subtitleSettings.captionPreset). 'enhanced', the default,
// rolls two sentences with a readable hold, names the stream automatically,
// shows the App's live translations and follows the viewer to the next
// stream. 'original' keeps upstream VocaLume's single caption and pacing.
const ORIGINAL_PRESET='original',ENHANCED_PRESET='enhanced';
let captionPreset=ENHANCED_PRESET;
const captionPresetOf=prefs=>prefs?.captionPreset===ORIGINAL_PRESET?ORIGINAL_PRESET:ENHANCED_PRESET;
const enhancedCaptions=()=>captionPreset===ENHANCED_PRESET;
function setCaptionPreset(prefs){
 const next=captionPresetOf(prefs);
 if(next===captionPreset)return;
 captionPreset=next;
 if(enhancedCaptions())return;
 // Original keeps no automatic names: the App forgets this session's too.
 streamContext={key:'',terms:[]};
 if(streamTermsSent&&running&&desktopClient&&['desktop','shared'].includes(captureRole))
  desktop.request('stream-terms',{subscription:gate.session,terms:[],launch:false},4000).catch(()=>{});
 streamTermsSent='';sharedLiveText='';
}
// Names from the captured video's title, channel and description (stream-names.mjs), kept
// as written by translation. The page reports them with each caption poll.
let streamContext={key:'',terms:[]};
function noteStreamContext(title,channel,description){
 if(!enhancedCaptions())return;
 const page=JSON.stringify([title||'',channel||'',description||'',speechFrom,speechTo]);
 if(page===streamContext.page)return;
 const terms=typeof streamGlossary==='function'?streamGlossary(title,channel,speechFrom+'-'+speechTo,description):[];
 // Keyed on the names found, not the page text: YouTube fills and expands the
 // description later, and resending the same names would reset the App's translation state.
 const key=JSON.stringify([terms,speechFrom,speechTo]);
 streamContext=key===streamContext.key?{...streamContext,page}:{page,key,terms};
}
// The desktop App also uses the names, for recognition hints and its own
// translation, while a desktop or shared (system audio) session is live. It
// keeps them only for that session; this sends them once per session and change.
let streamTermsSent='';
function sendStreamTerms(){
 if(!enhancedCaptions()||!running||!desktopClient||!['desktop','shared'].includes(captureRole))return;
 const sent=gate.session+'|'+streamContext.key;
 if(sent===streamTermsSent)return;
 streamTermsSent=sent;
 desktop.request('stream-terms',{subscription:gate.session,terms:streamContext.terms,launch:false},4000).catch(()=>{});
}
// The viewer's own glossary wins over an automatic name with the same source.
const withStreamTerms=glossary=>!enhancedCaptions()?glossary:[...glossary,...streamContext.terms.filter(term=>!glossary.some(entry=>entry.source===term.source))];
// Pause between consecutive desktop captions that are already translated.
const DESKTOP_ADVANCE_MS=200;
let captionMode='record',captionHold=3,speechFrom='ja',speechTo='zh';
const setHold=value=>{captionHold=Math.max(1,Math.min(6,Number(value)||3));};
chrome.storage.onChanged?.addListener((changes,area)=>{if(area==='local'&&changes.subtitleSettings){setHold(changes.subtitleSettings.newValue?.holdSeconds);setCaptionPreset(changes.subtitleSettings.newValue);}});
Promise.resolve(chrome.storage.local.get?.('subtitleSettings')).then(saved=>setCaptionPreset(saved?.subtitleSettings)).catch(()=>{});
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
function taiwanProviderOutput(text,direction,output,reference){
 if(!direction.endsWith('-zh')||typeof output!=='string')return output;
 const normalized=normalizeTaiwanChinese(output);
 return direction==='ja-zh'?applyTaiwanLivestreamTerminology(text,polishChinese(text,normalized),reference):normalized;
}
async function request(url,key,body,signal){
 const budget=deadline(signal,10000);
 return retryTranslationRequest(async()=>{
  const response=await fetch(url,{signal:budget,method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify(body)})
   .catch(()=>{throw new RetryableTranslationError('暫時無法連線到翻譯服務');});
  if(!response.ok)throw translationHttpError(response,`API ${response.status}`);
  return response.json().catch(()=>{throw new RetryableTranslationError('翻譯服務回傳格式不正確');});
 },budget);
}
async function nvidia(text,from,to,signal){const {nvidiaKey}=await settings();if(!nvidiaKey)throw new Error("請先儲存 NVIDIA Key");const d=await request(`${NVIDIA}/chat/completions`,nvidiaKey,{model:"nvidia/riva-translate-4b-instruct-v2",messages:[{role:"system",content:`${from}-${to}`},{role:"user",content:text}],temperature:0,max_tokens:300},signal);return(d.choices?.[0]?.message?.content||"").trim()}
async function freeTranslate(text,direction,signal,protectedText=protectNames(text),glossary=[],reference){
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
const textMemo=new TranslationMemo();
const localTranslationMemo=new TranslationMemo();
async function localTranslation(text,direction,timeout=60000,glossary=[],liveCaption=false){
 const configured=await settings(),style=configured.writingStyle||'general';
 const quality=!liveCaption&&['zh-ja','ja-zh'].includes(direction)&&configured.writingQuality==='quality'?'quality':'fast';
 const terms=matchingYoutubeGlossary(text,glossary);
 const key=JSON.stringify([direction,style,quality,text.trim(),terms,liveCaption]);
 return localTranslationMemo.run(key,async()=>{
  const protectedText=protectNames(text,terms);
  const fields={text:protectedText.text,direction,writingStyle:style,quality,liveCaption,...(terms.length&&{youtubeGlossary:terms})};
  const started=Date.now();
  let received=false;
  const request=async budget=>{
   const result=await desktop.request('translate',fields,budget);
   received=true;
   const translated=checkedTranslation(protectedText.restore(taiwanProviderOutput(text,direction,result?.text)),direction,text,terms);
   if(!translated)throw new Error('翻譯回應為空');
   return translated;
  };
  try{return await request(timeout);}catch(error){
   // Native hosts serialize validation failures as text. NativeClient
   // already handles transport recovery, so do not replay transport errors.
   const invalidNativeResult=/^翻譯(?:服務(?:回傳格式不正確|未回傳(?:繁體中文|日文|目標語言))|(?:重複了人名|遺漏人名|人名標記不完整|回應過長)，請重試)$/u.test(error?.message);
   if(!received&&!invalidNativeResult)throw error;
   const remaining=timeout-(Date.now()-started);
   if(remaining<250)throw error;
   return request(remaining);
  }
 });
}
// Text read and written uses the on-device model (PLaMo 3 in VocaLume). A slow answer is waited for,
// usually while the app loads the model, and a full queue is asked again. Other services answer only
// when the app cannot be reached, which then skips it for a while, or when its answer is unusable.
const LOCAL_LOAD_MS=120000,LOCAL_BUSY_RETRY_MS=500,LOCAL_RETRY_MS=30000;
let localRetryAt=0;
async function localFirst(run){
 if(Date.now()<localRetryAt)return null;
 const deadlineAt=Date.now()+LOCAL_LOAD_MS;
 for(;;){
  try{return await run(Math.max(1,deadlineAt-Date.now()));}
  catch(error){
   const message=error?.message||'';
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
 if(typeof text!=='string'||!text.trim()||text.length>3000)throw new Error('請輸入 1–3000 字');
 configured ||= await settings();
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
  const local=async timeout=>({draft:checkedTranslation(protectedText.restore(await localTranslation(protectedText.text,direction,timeout,terms)),direction,text,terms),mode:'本機翻譯草稿 · 請確認語氣'});
  if(configured.speechMode==='desktop'){try{return await local(60000);}catch(_error){/* Continue through independent fallbacks. */}}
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
async function translateSingle(text,direction,priority=false,configured,glossary=[]){
 const terms=matchingYoutubeGlossary(text,glossary);
 const phrase=(fixedGlossaryTranslation(text,terms)??(!greetingTerm(terms)&&phraseTranslation(text,direction,glossaryNames(glossary),terms.length>0)));if(phrase)return phrase;
 if(direction.startsWith('ja-')&&!greetingTerm(terms))text=normalizeGreetingSource(text,glossaryNames(glossary));
 configured ||= await settings();
 if(selectedApi(configured)!=='auto')return styledTranslation(text,direction,undefined,configured,terms);
 if(direction==='zh-ja')return (await makeDraft(text,direction,configured,terms)).draft;
 // Chat, titles, posts and pages all go to the on-device model, also beside live captions: the
 // desktop app answers captions first and fits text in between. Page text may wait longer.
 let asked=false;
 const local=await localFirst(timeout=>{asked=true;return localTranslation(text,direction,timeout,terms);});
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
async function translate(text,direction,priority=false,livestreamChat=false,glossary=[]){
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
 return slang.finish(await translateText(text,direction,priority,glossary));
}
async function translateText(text,direction,priority,glossary){
 const configured=await settings();
 return textMemo.run(JSON.stringify(matchingYoutubeGlossary(text,glossary))+':'+apiCacheScope(configured)+':'+direction+':'+priority+':'+(configured.speechMode||'browser')+':'+(configured.writingStyle||'general')+':'+(configured.writingQuality||'fast')+':'+text,async()=>{
  return translateFormatted(text,parseDirection(direction).to,part=>translateSingle(part,direction,priority,configured,glossary));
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
  const configured=await settings();
  const direction=entry?.direction||pair(speechFrom,speechTo);
  const terms=entry?.youtubeScope?matchingYoutubeGlossary(text,await youtubeGlossaryFor(entry.youtubeChannelId,direction)):[];
  const liveCaption=running&&entry?.session===gate.session;
  if(terms.length)return translateCaption(text,undefined,direction,configured,terms,liveCaption);
  return textMemo.run(`record:${apiCacheScope(configured)}:${engineMode}:${direction}:${liveCaption}:${text}`,async()=>{
   const phrase=phraseTranslation(text,direction);
   if(phrase)return phrase;
   if(engineMode==='desktop')return translateCaption(text,undefined,direction,configured,[],liveCaption);
   if(selectedApi(configured)!=='auto')return styledTranslation(text,direction,undefined,configured);
   try{return await styledTranslation(text,direction);}catch(_){return translateCaption(text,undefined,direction,configured,[],liveCaption);}
  });
 },
 onChange:()=>{if(captionMode==='record'&&running)pushSubtitle(recordingItem());},
 onError:()=>{lastError='字幕記錄無法儲存，請匯出記錄並檢查儲存空間';if(running)stopCapture();}
});
function initRecording(){
 return recordingReady??=recording.restore(async()=>{
  const saved=await chrome.storage.local.get('recordedCaptions');
  return Array.isArray(saved.recordedCaptions)?saved.recordedCaptions:[];
 }).catch(error=>{recordingReady=null;throw error;});
}
// A partial preview whose final never arrives (rejected by the recognizer, or
// superseded by YouTube captions) must not stay on screen as a pending row.
const RECORDING_PREVIEW_MS=6000;
function clearRecordingPreview(group){
 if(!recordingPreview||(group!==undefined&&recordingPreview.group!==group))return;
 recordingPreview=null;
 if(captionMode==='record'&&running)pushSubtitle(recordingItem());
}
function recordingItem(){if(recordingPreview&&Date.now()-recordingPreview.at>RECORDING_PREVIEW_MS)recordingPreview=null;const rows=recording.rows(gate.session);if(recordingPreview?.session===gate.session){const existing=rows.find(r=>r.id===recordingPreview.group);if(existing)existing.original=recordingPreview.original;else rows.push({id:recordingPreview.group,original:recordingPreview.original,translated:recordingPreview.translated||'',pending:1});}return {id:'recording',recordingRows:rows.slice(-40),original:'',translated:'',updatedAt:Date.now()/1000};}
function recordTranscript(m){
 if(m.source!=='native'&&!m.final){if(m.partial&&m.text){recordingPreview={session:gate.session,group:gate.session+':'+m.id,original:m.text,at:Date.now()};pushSubtitle(recordingItem());}return;}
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
// Completed sentences waiting for a free translation slot, oldest first. Unlike
// previews (latest wins), they are never dropped: the overlay keeps earlier lines.
const finalQueue=[];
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
// The head segment gates single-caption display. If its translation stalls,
// skip it after DESKTOP_HEAD_WAIT_MS when later speech is waiting (or when it
// never produced any text), or after MAX_CAPTION_TRANSLATION_MS when alone.
const DESKTOP_HEAD_WAIT_MS=8000;
let desktopHeadTimer=null,desktopHeadSegment,desktopHeadSince=0,desktopHeadDelay=0;
function clearDesktopHeadTimer(){
 if(desktopHeadTimer!==null&&typeof clearTimeout==='function')clearTimeout(desktopHeadTimer);
 desktopHeadTimer=null;desktopHeadSegment=undefined;desktopHeadSince=0;desktopHeadDelay=0;
}
function watchDesktopHead(){
 const head=desktopOrder[0],caption=desktopSegments.get(head)?.caption;
 if(head===undefined||caption?.final||!running||typeof setTimeout!=='function'){clearDesktopHeadTimer();return;}
 const delay=desktopOrder.length>1||!caption?.original?DESKTOP_HEAD_WAIT_MS:MAX_CAPTION_TRANSLATION_MS;
 if(desktopHeadSegment===head&&desktopHeadDelay===delay)return;
 const since=desktopHeadSegment===head?desktopHeadSince:Date.now();
 if(desktopHeadTimer!==null)clearTimeout(desktopHeadTimer);
 desktopHeadSegment=head;desktopHeadSince=since;desktopHeadDelay=delay;
 desktopHeadTimer=setTimeout(()=>{desktopHeadTimer=null;desktopHeadSegment=undefined;skipDesktopHead(head);},Math.max(0,delay-(Date.now()-since)));
}
function skipDesktopHead(segment){
 if(!running||desktopOrder[0]!==segment)return;
 const meta=desktopSegments.get(segment),caption=meta?.caption;
 if(caption?.final)return;
 diagnostics.desktopHeadSkips=(diagnostics.desktopHeadSkips||0)+1;
 if(caption?.original){
  // Settle as an untranslated final so the placeholder becomes 翻譯未完成.
  // A late final translation is still accepted by desktopEvent.
  meta.caption={...caption,translated:'',final:true,error:caption.error||'翻譯未完成'};
  presentDesktopCaption(segment);
  return;
 }
 desktopOrder.shift();desktopDelivered.add(segment);
 if(desktopAdvanceTimer!==null)clearTimeout(desktopAdvanceTimer);
 desktopAdvanceTimer=null;desktopSettledAt=0;
 if(desktopOrder.length)presentDesktopCaption(desktopOrder[0]);
 else{
  watchDesktopHead();
  // Nothing replaces the stale pending pair: clear it.
  if(items[0]?.pending&&!items[0].translated){items.length=0;pushSubtitle(null);}
 }
}
// Record mode keeps rows that never receive a final from showing a pending
// placeholder forever; a late final can still complete them.
const DESKTOP_RECORD_WAIT_MS=30000,desktopRecordTimers=new Map();
function watchDesktopRecord(segment,meta){
 if(typeof setTimeout!=='function')return;
 if(meta.caption?.final){clearTimeout(desktopRecordTimers.get(segment));desktopRecordTimers.delete(segment);return;}
 if(desktopRecordTimers.has(segment))return;
 desktopRecordTimers.set(segment,setTimeout(()=>{
  desktopRecordTimers.delete(segment);
  const caption=meta.caption;
  if(!caption||caption.final)return;
  meta.caption={...caption,translated:'',final:true,error:'翻譯逾時，可重試'};
  recording.updateExternal({key:segment,session:meta.session,group:meta.group,createdAt:meta.createdAt,original:caption.original,translated:'',state:'failed',error:meta.caption.error}).catch(()=>{});
 },DESKTOP_RECORD_WAIT_MS));
}
function resetDesktopPresentation(){
 clearDesktopHeadTimer();
 if(desktopAdvanceTimer!==null)clearTimeout(desktopAdvanceTimer);
 desktopAdvanceTimer=null;desktopSettledAt=0;desktopOrder.length=0;desktopDelivered.clear();
}
function presentDesktopCaption(segment){
 if(desktopDelivered.has(segment))return;
 if(!desktopOrder.includes(segment))desktopOrder.push(segment);
 watchDesktopHead();
 const current=desktopOrder[0],meta=desktopSegments.get(current),caption=meta?.caption;
 if(!caption)return;
 if(segment===current){
  const translated=caption.final?caption.translated:'';
  const item={id:current,original:caption.original,translated,updatedAt:Date.now()/1000,
   expiresAt:Date.now()/1000+(caption.final?captionHold:MAX_CAPTION_TRANSLATION_MS/1000+5),pending:!caption.final,error:caption.error||''};
  items.length=0;items.push(item);pushSubtitle(item);
  if(caption.final&&!desktopSettledAt)desktopSettledAt=Date.now();
 }
 if(!caption.final||desktopOrder.length<2||desktopAdvanceTimer!==null)return;
 // The overlay holds each completed line (JtlCaptionBuffer), so the next
 // ready caption follows at once. Waiting here added up to captionHold per
 // caption and let the display fall further behind fast speech.
 // Original paces each caption for upstream's reading time, as it shows one at a time.
 const hold=!caption.translated?2000:enhancedCaptions()?DESKTOP_ADVANCE_MS:Math.min(captionHold*1000,Math.max(1000,caption.translated.length*60));
 desktopAdvanceTimer=setTimeout(()=>{
  desktopAdvanceTimer=null;
  if(!running)return;
  desktopDelivered.add(desktopOrder.shift());desktopSettledAt=0;
  if(desktopOrder.length)presentDesktopCaption(desktopOrder[0]);else watchDesktopHead();
 },Math.max(0,hold-(Date.now()-desktopSettledAt)));
}
function cancelTranslations(){translationPending=null;finalQueue.length=0;publishedId=-1;for(const controller of captionRequests.values())controller.abort();captionRequests.clear();}
async function translateCaption(text,signal,direction=pair(speechFrom,speechTo),configured,glossary=[],liveCaption=true,reference,final=false){
 const terms=matchingYoutubeGlossary(text,glossary);
 const phrase=(fixedGlossaryTranslation(text,terms)??(!greetingTerm(terms)&&phraseTranslation(text,direction,glossaryNames(glossary),terms.length>0)));if(phrase)return phrase;
 if(direction.startsWith('ja-')&&!greetingTerm(terms))text=normalizeGreetingSource(text,glossaryNames(glossary));
 parseDirection(direction);
 configured ||= await settings();
 if(engineMode==='desktop'||configured.speechMode==='desktop')return localTranslation(text,direction,12000,terms,liveCaption);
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
const translationCache=new Map();
function desktopEvent(event){
 // The App's own Start/Stop or its floating window's close button.
 if(event.event==='translation-state'){translationOn=event.on===true;if(translationOn)setResumeOnVideo(false);void routeCaptions();return;}
 if(event.event==='shared-caption'||event.event==='shared-ended'){sharedEvent(event);return;}
 if(event.event==='performance'){
  if(captureRole!=='desktop'&&captureRole!=='negotiating'||typeof event.result?.previewsPaused!=='boolean')return;
  desktopPerformance=event.result;
  if(running)chrome.runtime.sendMessage({type:'offscreen-performance',session:gate.session,performance:desktopPerformance}).catch(()=>{});
  return;
 }
 if(!['caption','source'].includes(event.event))return;
 const meta=desktopSegments.get(event.segment);if(!meta||((meta.session!==gate.session||!running)&&meta.mode!=='record'))return;
 if(meta.session===gate.session && Date.now()<nativeUntil){
  const index=desktopOrder.indexOf(event.segment);
  if(index>=0)desktopOrder.splice(index,1);
  desktopDelivered.add(event.segment);
  if(index===0){
   if(desktopAdvanceTimer!==null)clearTimeout(desktopAdvanceTimer);
   desktopAdvanceTimer=null;desktopSettledAt=0;
   if(desktopOrder.length&&Date.now()>=nativeUntil)presentDesktopCaption(desktopOrder[0]);
  }
  watchDesktopHead();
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
   watchDesktopHead();
  }
  return;
 }
 let translated=String(result.translated||'').trim(),error=result.error||'';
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
 meta.caption={original,translated,final,error:final&&!translated?(error||'翻譯未完成'):''};
 if(revision!==null&&final)meta.revision=revision;
 diagnostics.lastRecognition=Date.now();modelStatus='已辨識語音';
 if(meta.session===gate.session&&meta.createdAt>=(diagnostics.captionPhaseAt||0)){
  diagnostics.captionPhase=translated?'translated':final?'failed':'translating';
  diagnostics.captionPhaseAt=meta.createdAt;
 }
 if(translated)diagnostics.chineseLagMs=Date.now()-meta.audioEndAt;
 if(meta.mode==='record'){
  recording.updateExternal({key:event.segment,session:meta.session,group:meta.group,createdAt:meta.createdAt,original,translated,state:final?(translated?'done':'failed'):'streaming',error:meta.caption.error}).catch(()=>{lastError='字幕記錄無法儲存';});
  watchDesktopRecord(event.segment,meta);
 }else{
  presentDesktopCaption(event.segment);
 }
}
function desktopDisconnected(){
 // A restarted or updated App may support the player's sound.
 playerAudioUnsupported=false;
 // The App cleared this connection's stream names; send them again if it comes back.
 streamTermsSent='';
 if(captureRole==='shared'||(captureRole==='browser'&&coordinatedCapture)){
  if(captureRole==='shared')captureRole=null;
  coordinatedCapture=false;
  lastError='桌面字幕連線已中斷，請重新開始';
  void stopCapture();
 }
}
// The App's live (interim) caption for shared system audio: one slot, after
// every finished sentence, replaced by each update and cleared by its final.
const SHARED_LIVE_ID=Number.MAX_SAFE_INTEGER,SHARED_LIVE_SECONDS=4,SAME_UTTERANCE_PREFIX=4;
let sharedLiveText='',sharedFinalText='';
const comparableText=text=>String(text||'').replace(/[\p{P}\s]/gu,'');
function sameUtterance(live,final){
 const a=comparableText(live),b=comparableText(final);
 if(!a||!b)return false;
 const length=Math.min(SAME_UTTERANCE_PREFIX,a.length,b.length);
 return a.slice(0,length)===b.slice(0,length)||b.includes(a);
}
function sharedLive(text,translated){
 // A late piece of a sentence already finished is not shown again.
 if(!text.trim()||(sharedFinalText&&sameUtterance(text,sharedFinalText)&&comparableText(sharedFinalText).startsWith(comparableText(text))))return;
 sharedLiveText=text;
 const now=Date.now()/1000;
 const item={id:SHARED_LIVE_ID,source:'shared-live',original:text,translated,final:false,provisional:true,pending:!translated,
  updatedAt:now,expiresAt:now+SHARED_LIVE_SECONDS};
 items.length=0;items.push(item);pushSubtitle(item);
}
const SHARED_RECORDING_LIVE_GROUP=()=>gate.session+':shared-live';
function sharedRecordingLive(text,translated){
 // A late piece of a sentence already recorded is not shown again.
 if(!text.trim()||(sharedFinalText&&sameUtterance(text,sharedFinalText)&&comparableText(sharedFinalText).startsWith(comparableText(text))))return;
 recordingPreview={session:gate.session,group:SHARED_RECORDING_LIVE_GROUP(),original:text,translated,at:Date.now()};
 pushSubtitle(recordingItem());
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
  captureRole=null;
  // The viewer moved the captions to the App's floating window: say where they went.
  const moved=event.reason==='desktop-window';
  if(moved)handedToDesktop=true;
  void stopCapture().then(()=>{if(moved)lastError='字幕已改由桌面 App 懸浮窗顯示';});return;
 }
 const {text,translated,timestamp,revision,correction,sourceLanguage,targetLanguage}=event.result||{};
 // A live line is a rough preview; a noisy language label on one is skipped.
 if(event.result?.interim===true&&(sourceLanguage!==speechFrom||targetLanguage!==speechTo))return;
 if(sourceLanguage!==speechFrom||targetLanguage!==speechTo){
  lastError='桌面字幕語言已變更，請選相同語言後重新開始';
  void stopCapture();return;
 }
 if(event.result?.interim===true){
  // Enhanced shows the App's live translation. Original keeps upstream's
  // indicator: the words heard so far under "正在聆聽／翻譯…" until the final.
  if(typeof text!=='string')return;
  // Caption records: the words being spoken show as the newest, pending row.
  // Enhanced also shows the App's live translation draft; Original waits for the final.
  const draft=enhancedCaptions()&&typeof translated==='string'?translated:'';
  if(captionMode==='record')sharedRecordingLive(text,draft);
  else sharedLive(text,draft);
  return;
 }
 if(typeof text!=='string'||typeof translated!=='string'||!translated.trim()||
    !Number.isSafeInteger(timestamp)||timestamp<1||!Number.isSafeInteger(revision)||revision<0)return;
 const previous=sharedRevisions.get(timestamp);
 if((correction&&previous===undefined)||(previous!==undefined&&revision<=previous))return;
 sharedRevisions.set(timestamp,revision);
 if(sharedRevisions.size>100)sharedRevisions.delete(sharedRevisions.keys().next().value);
 diagnostics.lastRecognition=Date.now();
 if(captionMode==='record'){
  const key=gate.session+':shared:'+timestamp;
  sharedFinalText=text;
  // The finished sentence replaces its live row.
  if(recordingPreview?.group===SHARED_RECORDING_LIVE_GROUP())recordingPreview=null;
  recording.updateExternal({key,session:gate.session,group:key,createdAt:timestamp,original:text,translated,state:'done',error:''})
   .catch(()=>{lastError='字幕記錄無法儲存';});
  return;
 }
 if(timestamp<sharedTimestamp)return;
 sharedTimestamp=timestamp;
 const item={id:timestamp,source:'shared',original:text,translated,final:true,revision,
  updatedAt:Date.now()/1000,expiresAt:Date.now()/1000+captionHold};
 sharedFinalText=text;
 // The live line was this sentence: the final replaces it.
 if(sharedLiveText&&sameUtterance(sharedLiveText,text)){sharedLiveText='';pushSubtitle({id:SHARED_LIVE_ID,source:'shared-live',expired:true});}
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
// A stopped session sends no caption text: sentences drained after Stop would
// otherwise be drawn on a page that no longer polls, and stay there.
function pushSubtitle(item){if(captureTabId)chrome.tabs.sendMessage(captureTabId,{type:'subtitle-update',running,captionInput,nativeRevision,nativeCaptions:running&&captureRole!=='shared',item:running?item:null}).catch(()=>{});}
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
  if(job.item.final){if(!finalQueue.some(queued=>queued.item===job.item))finalQueue.push(job);return;}
  if(finalQueue.length)return;
  translationPending=job;return;
 }
 job.item.translationAttempted=job.item.final?'final':'preview';
 const controller=new AbortController();
 let finish;
 job.finished=new Promise(resolve=>{finish=resolve;});
 captionRequests.set(job,controller);
 try {
  const configured=await settings();
  const glossary=withStreamTerms(job.item.source==='native' ? await youtubeGlossaryFor(job.item.youtubeChannelId) : []);
  const terms=matchingYoutubeGlossary(job.item.original,glossary);
  if(controller.signal.aborted)return;
  const key=apiCacheScope(configured)+`:${speechFrom}-${speechTo}:`+JSON.stringify([terms,job.item.original,job.reference]);
  const result=translationCache.get(key)||await translateCaption(job.item.original,controller.signal,undefined,configured,terms,true,job.reference,job.item.final);
  if(controller.signal.aborted)return;
  translationCache.set(key,result);if(translationCache.size>200)translationCache.delete(translationCache.keys().next().value);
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
 finally{
  captionRequests.delete(job);finish();
  while(finalQueue.length&&captionRequests.size<2){const next=finalQueue.shift();if(next.session===gate.session)translateItem(next);}
  if(translationPending&&captionRequests.size<2){const next=translationPending;translationPending=null;if(next.session===gate.session)translateItem(next);}
 }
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
 // The recognizer rejected this job's final: drop its partial preview.
 if(m.rejected){clearRecordingPreview(gate.session+':'+m.id);return;}
 if(m.source!=='native'&&Date.now()<nativeUntil){clearRecordingPreview();return;}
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
  if(finalQueue.some(queued=>queued.item===item))return;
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
   }else {item.pending=true;item.error='';item.expiresAt=Date.now()/1000+MAX_CAPTION_TRANSLATION_MS/1000;}
   if(items[0]===item)pushSubtitle(item);
  }
  schedule(item);
  return;
 }
 const reference=captionReference(m);
 const item=gate.accept(m.session,++outputSequence,m.text);if(!item)return;
 if(reference)cueReferences.set(item,reference);
 item.source=m.source;item.speechId=m.id;item.final=Boolean(m.final);item.pending=item.final&&(m.source!=='native'||m.youtubeScope===true);item.expiresAt=Date.now()/1000+(item.pending?MAX_CAPTION_TRANSLATION_MS/1000:captionHold);item.provisional=Boolean(m.provisional);item.audioEndAt=m.audioEndAt;item.stableText=m.stableText||'';
 markBrowserFinal(item,m);
 if(m.youtubeScope){item.youtubeScope=true;item.youtubeChannelId=m.youtubeChannelId;}
 // The overlay keeps the earlier translated line above this one for its
 // minimum hold, so the live line is shown at once instead of waiting.
 items.length=0;items.push(item);pushSubtitle(item);
 diagnostics.lastRecognition=Date.now();diagnostics.decodeMs=m.decodeMs;modelStatus='已辨識語音';
 schedule(item);
}
function scheduleNativeIdle(){
 if(!desktopClient?.port||running||captureRole||drainingSession||nativeRequests||nativeIdleTimer!==null||typeof setTimeout!=='function')return;
 nativeIdleTimer=setTimeout(()=>{
  nativeIdleTimer=null;
  // While translation is on, stay connected to hear the App turn it off.
  if(!running&&!captureRole&&!drainingSession&&!nativeRequests&&!translationOn)desktopClient?.close();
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
 const current=items[0];
 if(text&&current?.source==='native')current.expiresAt=Math.max(current.expiresAt,now/1000+1.8);
 modelStatus=text?'使用 YouTube 字幕':'等待 YouTube CC 字幕';
}
function stopCapture(){
 if(stopPromise)return stopPromise;
 stopPromise=(async()=>{
  const role=captureRole,subscription=gate.session,wasCoordinated=coordinatedCapture,wasRunning=running;
  captureRole=null;coordinatedCapture=false;sharedTimestamp=0;sharedRevisions.clear();sharedLiveText='';sharedFinalText='';pendingSharedEvents=[];
  syncPlayerAudio();cancelLeave();
  if(captionMode==='record'){
   if(nativeText){const text=nativeText;nativeText='';emitNativeCaption(text,nativeChannelId);}
   for(const text of nativeCaptionBuffer?.flush()||[])emitNativeCaption(text,nativeChannelId);
  }
  nativeCaptionBuffer?.reset();nativeChannelId=undefined;
  cueCursor.reset();cancelTranslations();resetDesktopPresentation();nativeUntil=0;nativeText='';lastSpeechId=-1;
  drainingSession=captionInput!=='youtube'&&running&&captionMode==='record'?gate.session:null;
  running=false;items.length=0;translationPending=null;finalQueue.length=0;pushSubtitle(null);
  // The App drops a session's names when it stops; the next one reads the page again.
  streamContext={key:'',terms:[]};streamTermsSent='';
  try{
   await chrome.storage.local.set({captionsHidden:true});
   if(role==='desktop'||role==='browser'){
    try {
     const response=await chrome.runtime.sendMessage({type:'offscreen-stop',drain:!!drainingSession});
     if(response?.ok===false)lastError=response.error||'部分字幕未完成，請檢查記錄';
    }finally{
     if(role==='desktop'&&desktopClient)await desktop.request('stop',{},60000);
     else if(wasCoordinated&&desktopClient)await desktop.request('release-capture',{subscription,launch:false},4000);
    }
   }else if((role==='shared'||role==='negotiating')&&desktopClient){
    try{await desktop.request('release-capture',{subscription,launch:false},4000);}
    finally{await releaseSystemCapture(subscription);}
   }else if(!role&&!wasRunning){
    // Stop with no session known (for example after the worker restarted):
    // end any tab capture the offscreen document still holds.
    await releaseOrphanTabCapture();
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
 gate.reset();items.length=0;translationPending=null;finalQueue.length=0;pushSubtitle(null);
 if(captionInput==='youtube')return {running,nativeRevision};
 const session=gate.session;
 const response=await chrome.runtime.sendMessage({type:'offscreen-reset',session});
 if(!response?.ok&&gate.session===session){await stopCapture();lastError='音訊連線已中斷，請重新開始';}
 return {running,nativeRevision};
}
async function negotiateCapture(op, fields, timeout, gen) {
 const started=Date.now();
 for(;;){
  const request=desktop.request(op,fields,timeout);
  // A superseded negotiation releases what the App granted it later. The
  // release names this attempt's own subscription, so it touches nothing newer.
  request.then(result=>{
   if(isSuperseded(gen)&&result&&result.role!=='starting')desktop.request('release-capture',{subscription:fields.subscription,launch:false},4000).catch(()=>{});
  },()=>{});
  const result=await untilSuperseded(request,gen);
  if(result?.role!=='starting')return result;
  if(Date.now()-started>=120000)throw new Error('桌面 App 啟動較久，請等字幕開始後再重試');
  modelStatus='等待桌面 App 啟動字幕…';
  await untilSuperseded(new Promise(resolve=>setTimeout(resolve,750)),gen);
 }
}
// Desktop system audio. Never falls back to tab capture: tab capture would put
// Chrome's sharing bar back over YouTube's fullscreen. Each failure says why.
const SYSTEM_CAPTURE_ERRORS=[
 [/Unsupported operation/i,'這版 VocaLume 桌面 App 不支援「桌面系統聲音」。請更新桌面 App，或在字幕來源改選其他方式。'],
 [/native messaging host not found|no such native application|access to specified native messaging host is forbidden/i,'找不到 VocaLume 桌面 App 的連線。請安裝並開啟桌面 App，完成擴充功能連線設定後再試。'],
 [/did not start/i,'桌面 App 沒有開始系統聲音收音，請開啟 VocaLume 桌面 App 檢查後重試。'],
 [/timed out|disconnected|exited|Desktop queue is full/i,'VocaLume 桌面 App 沒有回應。請確認桌面 App 已開啟後再試。']
];
function systemCaptureError(error){
 const message=error?.message||'';
 return new Error(SYSTEM_CAPTURE_ERRORS.find(([pattern])=>pattern.test(message))?.[1]??('無法啟動桌面系統聲音：'+(message||'未知錯誤')));
}
let systemCaptureOwned=false;
async function startSystemCapture(fields,gen){
 modelStatus='正在啟動桌面 App 系統聲音…';
 const request=desktop.request('system-capture',{action:'start',...fields},60000);
 // Superseded before the App answered: stop the capture it then started,
 // unless a newer start already took it over.
 request.then(result=>{
  if(isSuperseded(gen)&&result?.started&&!systemCaptureOwned)desktop.request('system-capture',{action:'stop',subscription:fields.subscription,launch:false},15000).catch(()=>{});
 },()=>{});
 let started;
 try{started=await untilSuperseded(request,gen);}
 catch(error){throw error?.superseded?error:systemCaptureError(error);}
 if(started?.role==='incompatible'){
  throw new Error(started.reason==='audio-source'?'請在桌面 App 的音訊來源選「系統音訊」，再按開始。':'桌面 App 的字幕語言和 Chrome 設定不同。請選相同語言後再按開始。');
 }
 if(started?.role==='busy')throw new Error('另一個字幕工作已經開始。請先停止該工作，再啟動分頁字幕。');
 systemCaptureOwned=started?.started===true;
 let selected;
 try{selected=await negotiateCapture('browser-claim',{...fields,launch:false,playerAudio:!playerAudioUnsupported},60000,gen);}
 catch(error){await releaseSystemCapture(fields.subscription);throw error?.superseded?error:systemCaptureError(error);}
 if(selected?.role!=='shared'||selected.subscription!==fields.subscription){
  if(selected?.role==='browser')await desktop.request('release-capture',{subscription:fields.subscription,launch:false},4000).catch(()=>{});
  await releaseSystemCapture(fields.subscription);
  throw new Error(selected?.role==='incompatible'?'桌面 App 的字幕語言和 Chrome 設定不同。請選相同語言後再按開始。':'桌面 App 沒有開始系統聲音收音，請開啟 VocaLume 桌面 App 檢查後重試。');
 }
 return selected;
}
// Stops only a capture that startSystemCapture asked the App to start.
async function releaseSystemCapture(subscription){
 if(!systemCaptureOwned)return;
 systemCaptureOwned=false;
 await desktop.request('system-capture',{action:'stop',subscription,launch:false},15000).catch(()=>{});
}
async function browserCaptureClaim(fields){
 try{return await negotiateCapture('browser-claim',{...fields,launch:false},4000);}
 catch(error){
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
// Each Start/Stop supersedes any earlier request still waiting on the desktop
// App or the offscreen document, so one stalled start never blocks every tab
// until the extension is reloaded.
const originOf=url=>/^[a-z][\w+.-]*:\/\/[^/?#]*/i.exec(String(url||''))?.[0]?.toLowerCase()??null;
class Superseded extends Error{constructor(){super('已由較新的開始或停止要求取代');this.superseded=true;}}
let controlGeneration=0,currentControl=Promise.resolve(),captureOrigin=null;
const supersedeWaiters=new Set();
const isSuperseded=gen=>gen!==undefined&&gen!==controlGeneration;
function checkCurrent(gen){if(isSuperseded(gen))throw new Superseded();}
function untilSuperseded(promise,gen){
 if(gen===undefined)return promise;
 if(isSuperseded(gen))return Promise.reject(new Superseded());
 let cancel;
 const cancelled=new Promise((_,reject)=>{cancel=()=>reject(new Superseded());supersedeWaiters.add(cancel);});
 return Promise.race([promise,cancelled]).finally(()=>supersedeWaiters.delete(cancel));
}
function supersede(){controlGeneration++;for(const cancel of [...supersedeWaiters])cancel();}
// Tab capture this worker no longer tracks (for example after the worker
// restarted while the offscreen document kept its stream) holds the tab:
// Chrome keeps its capture indicator and refuses a new capture.
async function releaseOrphanTabCapture(){
 if(!(await chrome.offscreen?.hasDocument?.()))return;
 await chrome.runtime.sendMessage({type:'offscreen-stop'}).catch(()=>{});
}
async function tabStreamId(tabId,gen){
 try{return await chrome.tabCapture.getMediaStreamId({targetTabId:tabId});}
 catch(error){
  if(!/active stream/i.test(error?.message||''))throw error;
 }
 checkCurrent(gen);
 await releaseOrphanTabCapture();
 try{return await chrome.tabCapture.getMediaStreamId({targetTabId:tabId});}
 catch(error){
  if(!/active stream/i.test(error?.message||''))throw error;
 }
 // Last resort: closing the offscreen document ends every stream it holds.
 checkCurrent(gen);
 await chrome.offscreen.closeDocument().catch(()=>{});
 await ensureOffscreen();
 return chrome.tabCapture.getMediaStreamId({targetTabId:tabId});
}
async function startCapture(tabId,gen,inputOverride){
 if(!Number.isInteger(tabId))throw new Error('請先選擇影片分頁');
 if(running||captureTabId!==null||stopPromise)await stopCapture();
 checkCurrent(gen);
 captureTabId=tabId;
 captureOrigin=await Promise.resolve(chrome.tabs.get?.(tabId)).then(tab=>originOf(tab?.url),()=>null);
 checkCurrent(gen);
 const prefs=(await settings()).subtitleSettings;captionInput=inputOverride||(['audio','youtube','system'].includes(prefs?.captionInput)?prefs.captionInput:'auto');setHold(prefs?.holdSeconds);setCaptionPreset(prefs);captionMode=prefs?.captionMode==='realtime'?'realtime':'record';if(captionMode==='record'){await initRecording();recording.beginSession(gate.session);}captureTabId=tabId;diagnostics={};deliverySamples={};desktopPerformance=undefined;lastError='';
 nativeRevision++;
 const configured=await settings(),langs={...languageDefaults,...(configured.languageSettings||{})};speechFrom=langs.speechSource;speechTo=langs.speechTarget;parseDirection(pair(speechFrom,speechTo));engineMode=configured.speechMode==='desktop'?'desktop':'browser';
 try{
 if(captionInput==='youtube'){
  const tab=await chrome.tabs.get(tabId);
  if(!/^https:\/\/www\.youtube\.com\//.test(tab.url||''))throw new Error('請在 YouTube 影片分頁使用 YouTube CC');
  captureRole='youtube';running=true;modelStatus='等待 YouTube CC 字幕';
  await chrome.storage.local.set({captionsHidden:false});
  pushSubtitle(captionMode==='record'?recordingItem():null);
  return {running};
 }
 if(captionInput==='system'){
  // The desktop App captures Mac system audio itself: no tab capture, so
  // YouTube's own fullscreen keeps no browser bars.
  captureRole='negotiating';
  // Chrome only shows the App's own capture: translation turns on first.
  await ensureTranslation(gen);
  checkCurrent(gen);
  await startSystemCapture({subscription:gate.session,sourceLanguage:speechFrom,targetLanguage:speechTo},gen);
  captureRole='shared';engineMode='desktop';running=true;modelStatus='正在顯示桌面 App 系統聲音字幕';
  syncPlayerAudio();
  pushSubtitle(null);
  const queued=pendingSharedEvents;pendingSharedEvents=[];
  queued.forEach(sharedEvent);
  await chrome.storage.local.set({captionsHidden:false});
  return {running,role:'shared',source:'system'};
 }
 if(!chrome.tabCapture?.getMediaStreamId||!chrome.offscreen?.hasDocument)throw new Error('這個瀏覽器（例如 Firefox）不支援擷取分頁聲音。網頁、聊天室與選取文字翻譯仍可使用；分頁字幕請改用 Chrome、Edge 或 Opera。');
 captureRole='negotiating';
 const fields={subscription:gate.session,sourceLanguage:speechFrom,targetLanguage:speechTo};
 let selected;
 if(engineMode==='desktop'){
  modelStatus='正在載入桌面模型，首次可能需要下載…';
  selected=await negotiateCapture('init',{...fields,speechToneMode:['off','natural','ww','笑','草'].includes(prefs?.speechToneMode)?prefs.speechToneMode:'off'},600000,gen);
  desktopPerformance=selected?.performance??desktopPerformance;
 }else selected=await untilSuperseded(browserCaptureClaim(fields),gen);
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
  return {running,role:'shared'};
 }
 captureRole=engineMode;coordinatedCapture=engineMode==='browser'&&selected?.coordinated===true;
 pendingSharedEvents=[];
 await ensureOffscreen();
 checkCurrent(gen);
 const streamId=await tabStreamId(tabId,gen);
 checkCurrent(gen);
 running=true;modelStatus='正在擷取分頁聲音';
 pushSubtitle(null);
 const session=gate.session;
 const starting=chrome.runtime.sendMessage({type:'offscreen-start',streamId,mode:engineMode,sourceLanguage:speechFrom,
  speechProfile:configured.browserSpeechProfile==='small-fp16'?'small-fp16':'default',recording:captionMode==='record',session,performance:desktopPerformance});
 // A start superseded while the offscreen document was still opening the stream ends that stream when it arrives.
 starting.then(()=>{if(isSuperseded(gen))chrome.runtime.sendMessage({type:'offscreen-stop',session}).catch(()=>{});},()=>{});
 const reply=await untilSuperseded(starting,gen);
 if(!reply?.ok){running=false;throw new Error(reply?.error||'無法擷取分頁聲音');}
 await chrome.storage.local.set({captionsHidden:false});
 pushSubtitle(captionMode==='record'?recordingItem():(items.at(-1)??null));
 return{running};
 }catch(error){
  // The newer request cleans up: it stops this capture before doing anything else.
  if(error?.superseded)throw error;
  await stopCapture().catch(()=>{});captureTabId=null;captureOrigin=null;
  lastError=captionInput!=='system'&&/not been invoked|activeTab/i.test(error.message||'')?'請先在影片分頁點一下翻譯助手圖示，再按開始語音。':(error.message||'無法開始語音');
  modelStatus=lastError;throw new Error(lastError);
 }
}
function controlCapture(action,tabId,documentId,inputOverride){
 // A record-mode stop finishing its last lines is not cancelled: its speech is still being saved.
 if(drainingSession&&action==='start')return Promise.reject(new Error('正在完成剩餘字幕，請稍候再開始'));
 supersede();
 const gen=controlGeneration,previous=currentControl;
 const run=(async()=>{
  // The earlier request unwinds at once (its waits were cancelled) and cleans up first.
  await previous.catch(()=>{});
  checkCurrent(gen);
  controlBusy=true;controlAction=action;
  try{
   if(action==='stop')return await stopCapture();
   const {extensionEnabled}=await chrome.storage.local.get('extensionEnabled');
   if(extensionEnabled===false)throw new Error('VocaLume 已關閉');
   captureDocumentId=documentId??null;
   return await startCapture(tabId,gen,inputOverride);
  }finally{if(currentControl===run){controlBusy=false;controlAction='';}}
 })().catch(error=>{if(error?.superseded)return {running:false,superseded:true};throw error;});
 currentControl=run;
 return run;
}
// A closed tab, a page reload or leaving the site ends that tab's capture,
// releasing tab capture, the desktop session and system audio. Sessions that
// do not use the page's audio (system audio, YouTube CC) survive a new YouTube
// page in the same tab, and system audio moves to another YouTube stream tab.
const stopTabCapture=id=>{if(id===captureTabId&&(running||captureRole))void controlCapture('stop').catch(()=>{});};
const isYoutubeUrl=url=>/^https:\/\/(?:www|m)\.youtube\.com\//.test(String(url||''));
const isYoutubeStream=url=>/^https:\/\/(?:www|m)\.youtube\.com\/(?:watch\b|live\/)/.test(String(url||''));
// Only system audio Chrome itself asked the App to capture follows the viewer.
// A capture started in the App (radio, games…) that Chrome merely joined stays
// the App's: Chrome shows it in the tab where Start was pressed, nowhere else.
// Two switches, as in ViiTor. Subtitle translation (the master switch, in the
// toolbar popup and the App's floating window) runs the App's own system-audio
// capture; it never uses chrome.tabCapture. YouTube CC (ytCcEnabled, in the
// player's gear) chooses where those captions show: in the YouTube player while
// a YouTube video or stream is the focused tab, otherwise in the App's floating
// window. Switching between them never restarts audio.
const YT_CC_KEY='ytCcEnabled';
let ytCcEnabled=false,translationOn=false,routeTried='',routing=Promise.resolve();
// Captions handed to the App's floating window (its toggle-overlay shortcut) stay
// there until the viewer switches YouTube CC or translation again.
let handedToDesktop=false;
// The popup's power switch (extensionEnabled): while off, nothing starts.
let powerOn=true;
// Translation turned off because the video went away, not by the viewer: the
// next YouTube video or stream turns it back on. Kept in session storage, so it
// outlives the service worker going idle, and is forgotten when Chrome quits.
const RESUME_KEY='resumeOnVideo';
let resumeOnVideo=false,resumeChanged=false,resumeTried='';
const resumeReady=Promise.resolve(chrome.storage.session?.get?.(RESUME_KEY))
 .then(saved=>{if(!resumeChanged)resumeOnVideo=saved?.[RESUME_KEY]===true;},()=>{});
/** Whether the popup should say the next video turns translation back on. */
const resumePending=()=>resumeOnVideo&&ytCcEnabled&&powerOn&&!translationOn&&!running;
// After the captions' player goes away, translation stays on this long: a next
// video opened meanwhile takes over at once, without the App restarting its
// capture and missing the first words.
const LEAVE_GRACE_MS=5000;
let leaveTimer=null,leaveDue=false;
function cancelLeave(){
 if(leaveTimer!==null)clearTimeout(leaveTimer);
 leaveTimer=null;leaveDue=false;
}
function setResumeOnVideo(on){
 resumeChanged=true;resumeTried='';
 if(resumeOnVideo===on)return;
 resumeOnVideo=on;
 Promise.resolve(chrome.storage.session?.set?.({[RESUME_KEY]:on})).catch(()=>{});
}
const ccReady=Promise.resolve(chrome.storage.local.get(YT_CC_KEY)).then(saved=>{ytCcEnabled=saved?.[YT_CC_KEY]===true;},()=>{});
chrome.storage.onChanged?.addListener((changes,area)=>{
 if(area==='local'&&changes[YT_CC_KEY]){ytCcEnabled=changes[YT_CC_KEY].newValue===true;void routeCaptions();}
});
const sharesSystemAudio=()=>running&&captureRole==='shared';
// Captions of the App's own system audio, which follow the viewer between YouTube tabs.
// A tab-audio Start that joined the App's capture stays in the tab where it was pressed.
const appAudioCaptions=()=>sharesSystemAudio()&&captionInput==='system';
// The video whose captions show in its player (YouTube CC with the App's
// capture) sends a copy of its own sound, so the App translates only that
// video: never other tabs, apps or notifications. Nothing is muted for the viewer.
const PLAYER_AUDIO_MAX_CHARS=90000;
let playerAudioTab=null,playerAudioUnsupported=false;
const playerAudioTarget=()=>appAudioCaptions()&&!playerAudioUnsupported&&Number.isInteger(captureTabId)?captureTabId:null;
/** Tells the tab whose player shows the captions to send its sound, and any other tab to stop. */
function syncPlayerAudio(){
 const target=playerAudioTarget();
 if(target===playerAudioTab)return;
 const previous=playerAudioTab;
 playerAudioTab=target;
 if(previous!==null)Promise.resolve(chrome.tabs.sendMessage(previous,{type:'player-audio',on:false},{frameId:0})).catch(()=>{});
 if(target!==null)Promise.resolve(chrome.tabs.sendMessage(target,{type:'player-audio',on:true},{frameId:0})).catch(()=>{});
}
function forwardPlayerAudio(tabId,message){
 if(tabId!==playerAudioTarget())return;
 const subscription=gate.session;
 if(message?.unavailable===true){
  desktop.request('player-audio',{subscription,unavailable:true,launch:false},4000).catch(()=>{});
  return;
 }
 if(typeof message?.audio!=='string'||!message.audio||message.audio.length>PLAYER_AUDIO_MAX_CHARS)return;
 desktop.request('player-audio',{subscription,audio:message.audio,launch:false},4000).catch(error=>{
  // An older App without this keeps hearing the whole Mac; stop sending.
  if(/Unsupported operation/i.test(error?.message||'')){playerAudioUnsupported=true;syncPlayerAudio();}
 });
}
chrome.runtime.onConnect?.addListener?.(port=>{
 if(port.name!=='player-audio')return;
 const tabId=port.sender?.tab?.id;
 if(port.sender?.frameId!==0||!Number.isInteger(tabId)||tabId!==playerAudioTarget()){port.disconnect();return;}
 port.onMessage.addListener(message=>forwardPlayerAudio(tabId,message));
});
const followsPages=()=>running&&(ytCcEnabled&&captureRole==='shared'||enhancedCaptions()&&(captionInput==='system'&&captureRole==='shared'&&systemCaptureOwned||captionInput==='youtube'&&captureRole==='youtube'));
// Desktop system audio hears the whole Mac, so its captions can follow the viewer.
const followsTabs=()=>running&&!controlBusy&&captureRole==='shared'&&captionInput==='system'&&(ytCcEnabled||enhancedCaptions()&&systemCaptureOwned);
async function focusedTab(){
 const [tab]=await Promise.resolve(chrome.tabs.query?.({active:true,lastFocusedWindow:true})).catch(()=>[])??[];
 return tab||null;
}
async function refreshTranslation(){
 try{translationOn=(await desktop.request('translation',{action:'status',launch:false},4000))?.on===true;}
 catch(_){translationOn=false;}
 return translationOn;
}
/** Turns the App's capture on for Chrome's captions. Older Apps without the switch start it per session. */
async function ensureTranslation(gen){
 if(translationOn)return;
 let result;
 // Chrome shows these captions in the player and sends that player's sound.
 try{result=await untilSuperseded(desktop.request('translation',{action:'on',launch:true,browser:true,playerAudio:!playerAudioUnsupported},60000),gen);}
 catch(error){if(error?.superseded)throw error;return;}
 if(result?.busy)throw new Error('桌面 App 正在處理其他字幕工作');
 translationOn=result?.on===true;
}
/**
 * Shows the captions where they belong: in the focused YouTube video or stream
 * with YouTube CC on, otherwise not in Chrome, so the App's floating window
 * takes them. Calls run one at a time.
 */
/** Whether the tab showing Chrome's captions closed or left its video or site. */
async function capturedPageGone(closedTabId){
 if(!Number.isInteger(captureTabId)||captureTabId===closedTabId)return true;
 const tab=await Promise.resolve(chrome.tabs.get?.(captureTabId)).catch(()=>null);
 if(!tab)return true;
 if(!tab.url)return false;
 if(captureOrigin&&originOf(tab.url)!==captureOrigin)return true;
 return /^https:\/\/(?:www|m)\.youtube\.com\//.test(tab.url)&&!isYoutubeStream(tab.url);
}
function routeCaptions(closedTabId){
 routing=routing.catch(()=>{}).then(async()=>{
  await ccReady;await resumeReady;
  if(!powerOn)return;
  const tab=await focusedTab();
  const video=tab&&tab.id!==closedTabId&&isYoutubeStream(tab.url)?tab:null;
  const appAudio=appAudioCaptions();
  // Every video or stream opened after the last one closed turns translation
  // back on. A refused attempt is not repeated on the same page, and the next
  // video tries again.
  const resumeAttempt=video?video.id+' '+video.url:'';
  if(resumeOnVideo&&ytCcEnabled&&!handedToDesktop&&video&&!translationOn&&!running&&!controlBusy&&resumeTried!==resumeAttempt){
   resumeTried=resumeAttempt;
   try{
    const result=await desktop.request('translation',{action:'on',launch:true,browser:true,playerAudio:!playerAudioUnsupported},60000);
    if(result?.busy)throw new Error('桌面 App 正在處理其他字幕工作');
    translationOn=result?.on===true;
    if(translationOn)setResumeOnVideo(false);
   }catch(error){lastError=error?.message||'無法開始 YouTube CC';}
  }
  if(ytCcEnabled&&!handedToDesktop&&video&&(translationOn||await refreshTranslation())){
   // A video is in front: the captions stay on, in it.
   cancelLeave();
   if(appAudio){if(video.id!==captureTabId&&!controlBusy)moveCaptureTab(video.id,video.url);return;}
   if(running||controlBusy||stopPromise||drainingSession)return;
   // One attempt per page, so a refused start (languages, App busy) does not loop.
   const attempt=video.id+' '+video.url;
   if(routeTried===attempt)return;
   routeTried=attempt;
   try{if((await controlCapture('start',video.id,undefined,'system'))?.running)routeTried='';}
   catch(error){lastError=error?.message||'無法開始 YouTube CC';}
   return;
  }
  // Looking at another page or app leaves the captions in their player. When
  // that player is gone (its tab closed, or it left the video or the site) and
  // no video takes over within LEAVE_GRACE_MS, translation turns off: the App
  // stops listening and nothing shows.
  if(appAudio&&await capturedPageGone(closedTabId)){
   // While another start or stop runs, check again after another grace period.
   if(!leaveDue||controlBusy){
    leaveTimer??=setTimeout(()=>{leaveTimer=null;leaveDue=true;void routeCaptions();},LEAVE_GRACE_MS);
    return;
   }
   cancelLeave();
   await setTranslation(false).catch(()=>{});
   if(ytCcEnabled&&powerOn)setResumeOnVideo(true);
   return;
  }
  cancelLeave();
 });
 return routing;
}
/**
 * The toolbar's master switch. Off always ends Chrome's caption session, even
 * when the App is busy with it or unreachable. Without a reachable App (none
 * installed, or an older one without the switch), on starts captions in the
 * focused tab the way the former Start button did.
 */
async function setTranslation(on,{fallback=true}={}){
 if(on&&!powerOn)throw new Error('VocaLume 已關閉');
 // The viewer chose: a pending return on the next video no longer applies.
 setResumeOnVideo(false);
 handedToDesktop=false;
 let result,appError;
 // YouTube CC on a video in front: the App keeps its floating window hidden
 // until Chrome claims the captions, so nothing flashes up in between.
 const browser=on&&ytCcEnabled&&isYoutubeStream((await focusedTab())?.url);
 try{result=await desktop.request('translation',{action:on?'on':'off',launch:on,...(browser&&{browser:true,playerAudio:!playerAudioUnsupported})},60000);}
 catch(error){appError=error;}
 if(!on){
  translationOn=appError||result?.busy?false:result?.on===true;
  if(running||captureRole)await controlCapture('stop');
  return {on:translationOn,ytCcEnabled};
 }
 if(appError){
  if(!fallback)throw appError;
  const tab=await focusedTab();
  if(!Number.isInteger(tab?.id))throw appError;
  await controlCapture('start',tab.id);
  return {on:false,running,ytCcEnabled};
 }
 if(result?.busy)throw new Error('桌面 App 正在處理其他字幕工作');
 translationOn=result?.on===true;
 if(translationOn)await routeCaptions();
 return {on:translationOn,ytCcEnabled};
}
/**
 * Stop from the page (the gear's button or the keyboard shortcut). Captions
 * from the App's system audio are the translation switch itself: stopping them
 * turns translation off, so the floating window does not take over. A tab-audio
 * session just stops, and so does Chrome's view of a capture the viewer started
 * in the App itself. An older App without the switch stops Chrome's session.
 */
async function stopCaptionsFromPage(tabId,documentId){
 if(appAudioCaptions()){
  try{return await setTranslation(false);}
  catch(error){if(/處理其他字幕工作/.test(error?.message||''))throw error;}
 }
 return controlCapture('stop',tabId,documentId);
}
/** The gear's YouTube CC switch. On while translation is off turns both on. */
async function setYoutubeCc(enabled){
 ytCcEnabled=enabled;routeTried='';handedToDesktop=false;
 if(!enabled)setResumeOnVideo(false);
 await chrome.storage.local.set({[YT_CC_KEY]:enabled});
 // YouTube CC shows the App's system audio: no tab-audio fallback without the App.
 if(enabled&&!translationOn&&!await refreshTranslation())return setTranslation(true,{fallback:false});
 // Off: straight to the floating window; translation stays on.
 if(!enabled&&appAudioCaptions())await controlCapture('stop');
 else await routeCaptions();
 return {on:translationOn,ytCcEnabled};
}
function moveCaptureTab(tabId,url){
 const previous=captureTabId;
 captureTabId=tabId;captureOrigin=originOf(url);captureDocumentId=null;
 syncPlayerAudio();
 // The new page reports its own title and names; the App gets them on its first poll.
 streamContext={key:'',terms:[]};streamTermsSent='';
 items.length=0;sharedLiveText='';
 if(previous!==undefined&&previous!==null)chrome.tabs.sendMessage(previous,{type:'subtitle-update',running:false,item:null}).catch(()=>{});
 chrome.tabs.sendMessage(tabId,{type:'subtitle-update',running:true,captionInput,nativeRevision,nativeCaptions:false,item:null}).catch(()=>{});
}
async function followActiveTab(tabId){
 if(!followsTabs()||tabId===captureTabId)return false;
 const tab=await Promise.resolve(chrome.tabs.get?.(tabId)).catch(()=>null);
 if(!followsTabs()||tabId===captureTabId||!isYoutubeStream(tab?.url))return false;
 moveCaptureTab(tabId,tab.url);
 return true;
}
chrome.tabs.onActivated?.addListener?.(({tabId})=>{void followActiveTab(tabId).then(moved=>moved||routeCaptions());});
chrome.windows?.onFocusChanged?.addListener?.(()=>{void routeCaptions();});
chrome.tabs.onRemoved.addListener(id=>{
 if(id!==captureTabId)return;
 if(appAudioCaptions())void routeCaptions(id);
 else stopTabCapture(id);
});
chrome.tabs.onUpdated?.addListener?.((id,change)=>{
 if(id===captureTabId&&change.url&&captureOrigin&&originOf(change.url)!==captureOrigin&&!appAudioCaptions()){stopTabCapture(id);return;}
 // A new video or stream, another site, or the YouTube home page, in this tab
 // or a new one: captions go to the player or the floating window.
 if(change.url||change.status==='complete')void routeCaptions();
});

// A keyboard command grants activeTab for the focused tab, so tab audio can be
// captured without the toolbar icon, including inside YouTube fullscreen.
const CAPTION_COMMAND='toggle-captions';
async function captionShortcut(){
 try{return {shortcut:(await chrome.commands?.getAll?.())?.find(command=>command.name===CAPTION_COMMAND)?.shortcut||''};}
 catch(_){return {shortcut:''};}
}
chrome.commands?.onCommand?.addListener(async(command,tab)=>{
 if(command!==CAPTION_COMMAND)return;
 tab??=(await chrome.tabs.query({active:true,lastFocusedWindow:true}).catch(()=>[]))[0];
 if(!Number.isInteger(tab?.id))return;
 const action=running&&captureTabId===tab.id?'stop':'start';
 let result;
 try{const text=action==='stop'?await stopCaptionsFromPage(tab.id):await controlCapture(action,tab.id);if(text?.superseded)return;result={ok:true,running:action==='start'&&text?.running!==false};}
 catch(error){result={ok:false,running,error:error?.message||'無法開始語音'};}
 // Report back into the page: in fullscreen the popup and toolbar are hidden.
 chrome.tabs.sendMessage(tab.id,{type:'caption-command-result',action,...result},{frameId:0}).catch(()=>{});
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
// The captured tab's top document. Chrome gives each reload or navigation a
// new documentId, so a message from a new document means the old page is gone.
let captureDocumentId=null;
function noteCaptureDocument(s){
 if(s.frameId!==0||!s.documentId||s.tab?.id!==captureTabId||!(running||captureRole))return;
 if(!captureDocumentId){captureDocumentId=s.documentId;return;}
 if(captureDocumentId===s.documentId)return;
 // Desktop system audio and YouTube CC do not come from this page's audio:
 // another YouTube page in the same tab (a reload, or a new stream) keeps them.
 if(followsPages()&&isYoutubeUrl(s.url)){captureDocumentId=s.documentId;return;}
 captureDocumentId=null;stopTabCapture(captureTabId);
}
chrome.runtime.onMessage.addListener((m,s,send)=>{
 if(m.type!=='subtitle-control')noteCaptureDocument(s);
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
 if(m.type==='desktop-settings' && s.url===chrome.runtime.getURL('popup.html')){
  desktop.request('settings',{},30000).then(text=>send({ok:true,text}),e=>send({ok:false,error:e.message}));return true;
 }
 if(m.type==='desktop-request'){
  if(s.url!==chrome.runtime.getURL('offscreen.html')||(!running&&!drainingSession)||engineMode!=='desktop'||!['init','decode'].includes(m.op))return;
  const segment=gate.session+':'+m.segment;
  if(m.op==='decode'){
   diagnostics.captionPhase='recognizing';diagnostics.captionPhaseAt=m.speechAt;
   const previous=desktopSegments.get(segment);
   desktopSegments.set(segment,{...previous,session:gate.session,mode:captionMode,group:segment,createdAt:m.speechAt,audioEndAt:m.audioEndAt,speechEndAt:m.speechEndAt,final:m.final,sourceLanguage:speechFrom,targetLanguage:speechTo});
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
  desktop.request(m.op,m.op==='decode'?{audio:m.audio,segment,final:!!m.final,...(Number.isFinite(m.speechSeconds)&&m.speechSeconds>=0&&{speechSeconds:m.speechSeconds}),...(Number.isSafeInteger(m.speechEndSample)&&m.speechEndSample>0&&{speechEndSample:m.speechEndSample}),...(Number.isSafeInteger(m.captureStartSample)&&Number.isSafeInteger(m.captureEndSample)&&{captureStartSample:m.captureStartSample,captureEndSample:m.captureEndSample,continuationExpected:m.continuationExpected===true,...(m.guided===true&&{guided:true})})}:{},m.op==='init'?600000:60000).then(text=>{
   if(m.op==='decode'&&m.final&&!text?.pending)desktopEvent({event:'caption',segment,result:{...text,final:true}});
   send({ok:true,text});
  },e=>{if(m.op==='decode')desktopEvent({event:'caption',segment,result:{final:true,error:e.message}});send({ok:false,error:e.message});});return true;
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
  if(captionInput==='audio' || captionInput==='system' || !running || s.tab?.id!==captureTabId || s.frameId!==0 || !/^https:\/\/www\.youtube\.com\//.test(s.url||'')){send({ok:false});return;}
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
   if(gate.latest?.source==='native')gate.latest.expiresAt=Date.now()/1000+1.8;
   modelStatus='使用 YouTube 日文字幕';
  } else {if(captionMode==='record'&&nativeText)recordTranscript({text:nativeText,source:'native'});nativeUntil=0;nativeText='';if(gate.latest?.source==='native')gate.latest.expired=true;for(const [job,controller] of captionRequests){if(job.item.source==='native'){job.item.expired=true;controller.abort();}}if(translationPending?.item.source==='native')translationPending=null;if(items[0]?.source==='native'){items[0].expired=true;items.length=0;pushSubtitle(null);}}
  send({ok:true,text:{running}});return;
 }
 else if(m.type==='translation-provider-test'){
  if(s.tab || s.url!==chrome.runtime.getURL('popup.html')){send({ok:false,error:'只能從 VocaLume 設定測試 API'});return;}
  task=settings().then(async configured=>{if(selectedApi(configured)==='auto')throw new Error('請先選擇並儲存 API 服務');return {provider:apiProfile(configured).label,translated:await styledTranslation('今日は楽しい一日です。','ja-zh',undefined,configured)};});
 }
 else if(m.type==='recording-export')task=initRecording().then(()=>recording.export());
 else if(m.type==='recording-retry')task=initRecording().then(()=>recording.retry()).then(()=>({pending:recording.pending}));
 else if(m.type==='make-draft')task=youtubeGlossaryFromSender(s,m.direction).then(glossary=>makeDraft(m.text,m.direction,undefined,glossary));
 else if(m.type==='translate')task=youtubeGlossaryFromSender(s,m.direction).then(glossary=>translate(m.text,m.direction,Boolean(m.priority),m.livestreamChat===true,glossary));
 else if(m.type==='subtitles'){
  if(s.tab?.id===captureTabId&&s.frameId===0&&(m.title||m.channel)){
   noteStreamContext(String(m.title||'').slice(0,300),String(m.channel||'').slice(0,120),String(m.description||'').slice(0,4000));
   sendStreamTerms();
  }
  task=Promise.resolve({running:running&&s.tab?.id===captureTabId,captionInput,nativeRevision,nativeCaptions:running&&captureRole!=='shared',items:s.tab?.id===captureTabId?(captionMode==='record'?[recordingItem()]:items.filter(fresh)):[]});
 }
 else if(m.type==='player-audio-state')task=Promise.resolve({on:s.frameId===0&&Number.isInteger(s.tab?.id)&&s.tab.id===playerAudioTarget()});
 else if(m.type==='resume-cancel'){
  if(s.tab||s.url!==chrome.runtime.getURL('popup.html')){send({ok:false,error:'只能從 VocaLume 設定取消'});return;}
  setResumeOnVideo(false);
  task=Promise.resolve({resumeOnVideo:false});
 }
 else if(m.type==='health')task=resumeReady.then(()=>({resumeOnVideo:resumePending(),translationOn,ytCcEnabled,running,captureHere:running&&s.tab?.id===captureTabId,draining:!!drainingSession,lastError,modelStatus,controlBusy,controlAction,diagnostics,captureTabId,captionMode,captureRole,recordingPending:recording.pending,recordingFailed:recording.failed}));
 else if(m.type==='subtitle-reset'){
  if(s.tab?.id!==captureTabId)return;
  if(m.nativeRevision!==undefined&&(s.frameId!==0||!/^https:\/\/www\.youtube\.com\//.test(s.url||'')||!Number.isSafeInteger(m.nativeRevision)||m.nativeRevision<=nativeRevision)){
   send({ok:false});return;
  }
  task=resetCapture(m.nativeRevision);
 } else if(m.type==='youtube-cc'){
  task=typeof m.enabled==='boolean'?setYoutubeCc(m.enabled):ccReady.then(()=>({on:translationOn,ytCcEnabled}));
 } else if(m.type==='translation'){
  task=typeof m.on==='boolean'?setTranslation(m.on):ccReady.then(refreshTranslation).then(on=>({on,ytCcEnabled}));
 } else if(m.type==='subtitle-control'){
  const tabId=m.tabId||s.tab?.id;
  const documentId=s.frameId===0&&s.tab?.id===tabId?s.documentId:undefined;
  task=m.action==='stop'?stopCaptionsFromPage(tabId,documentId):controlCapture('start',tabId,documentId);
 } else if(m.type==='caption-shortcut'){
  task=captionShortcut();
 } else return;
 Promise.resolve(task).then(text=>send({ok:true,text}),e=>send({ok:false,error:e.message}));return true;
});

// The popup's power switch: off ends everything, the player's captions and
// the App's capture with its floating window, and shows OFF on the toolbar icon.
function showPowerBadge(on){Promise.resolve(chrome.action?.setBadgeText?.({text:on?'':'OFF'})).catch(()=>{});if(!on)Promise.resolve(chrome.action?.setBadgeBackgroundColor?.({color:'#6b7280'})).catch(()=>{});}
Promise.resolve(chrome.storage?.local?.get?.('extensionEnabled')).then(v=>{powerOn=v?.extensionEnabled!==false;showPowerBadge(powerOn);}).catch(()=>{});
chrome.storage?.onChanged?.addListener((changes,area)=>{
 if(area!=='local'||!changes.extensionEnabled)return;
 powerOn=changes.extensionEnabled.newValue!==false;showPowerBadge(powerOn);
 if(!powerOn)void setTranslation(false).catch(()=>{});
});

// A restarted service worker no longer owns any previous capture.
if(chrome.offscreen?.closeDocument)chrome.offscreen.hasDocument().then(exists=>{if(exists)scheduleOffscreenIdle();}).catch(()=>{});

// Reading tools (page and novel, selection, subtitles, manga OCR, PDF) use the same translator:
// the on-device model (PLaMo 3) first unless the user chose an API. Page text may wait longer for it.
// typeof keeps the source runnable by tests that strip imports.
const readerTranslation=(text,direction,glossary,priority)=>translate(text,direction,priority,false,glossary);
if(typeof installReaderTools==='function')installReaderTools({chrome,translate:readerTranslation});
