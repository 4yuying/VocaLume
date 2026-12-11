(() => {
if(window.__jtlV3)return;window.__jtlV3=true;
let translated = new WeakMap();
const lineOwners = new WeakMap();
let streamerChatMode=false;
let extensionOn=true,optedIn=false,websiteTextOptInEnabled=false, textEpoch=0, contextInvalid=false,pageWork;
let languageSettings={readSource:'ja',readTarget:'zh',typeSource:'zh',typeTarget:'ja',speechSource:'ja',speechTarget:'zh',syncTextLanguages:true};
const pageUi = globalThis.VocaLumePageLanguage;
const domChanges = globalThis.VocaLumeDomChanges;
const youtubeChannel = globalThis.VocaLumeYoutubeChannel;
const channelIdsByHandle = new Map();
let pendingChannel;
function currentYoutubeChannelId() {
  const owner = youtubeChannel?.youtubeOwner(document, new URL(location.href));
  return owner?.channelId || channelIdsByHandle.get(owner?.handle);
}
async function getCurrentYoutubeChannel() {
  const owner = youtubeChannel?.youtubeOwner(document, new URL(location.href));
  if (!owner) return null;
  const known = owner.channelId || channelIdsByHandle.get(owner.handle);
  if (known) return {channelId: known, label: owner.label};
  if (pendingChannel?.handle !== owner.handle) {
    const handle = owner.handle;
    const request = fetch(new URL('/@' + handle, location.origin), {signal: AbortSignal.timeout(4000)})
      .then(response => response.ok ? response.text() : '')
      .then(html => {
        const channelId = youtubeChannel.channelIdFromProfile(html);
        if (channelId) {
          channelIdsByHandle.set(handle, channelId);
          if (channelIdsByHandle.size > 40) channelIdsByHandle.delete(channelIdsByHandle.keys().next().value);
        }
        return channelId;
      }).catch(() => undefined).finally(() => {
        if (pendingChannel?.request === request) pendingChannel = undefined;
      });
    pendingChannel = {handle, request};
  }
  const channelId = await pendingChannel.request;
  const current = youtubeChannel.youtubeOwner(document, new URL(location.href));
  return channelId && current?.videoId === owner.videoId && current.handle === owner.handle
    ? {channelId, label: owner.label} : null;
}
if (window.top === window) chrome.runtime.onMessage.addListener((message, sender, send) => {
  if (message.type !== 'youtube-channel-context' || sender.id !== chrome.runtime.id) return;
  getCurrentYoutubeChannel().then(send, () => send(null));
  return true;
});

const uiText = value => pageUi?.text(value) ?? value;
function setUi(element, value, property = 'textContent') {
  if (pageUi) { pageUi.bind(element, value, property); return; }
  const text = typeof value === 'function' ? value() : value;
  if (property === 'textContent') { if (element.textContent !== text) element.textContent = text; }
  else element.setAttribute(property, text);
}
const langLabel=code=>{const label=({ja:'日',zh:'中',en:'英',ko:'韓',es:'西',fr:'法',de:'德',pt:'葡',it:'義',ru:'俄',th:'泰',vi:'越',id:'印尼',ar:'阿'})[code]||code.toUpperCase();return pageUi?.label(code,label)??label;};
const direction=kind=>`${languageSettings[kind+'Source']}-${languageSettings[kind+'Target']}`;
const matchesLanguage=(text,lang)=>globalThis.VocaLumeTranslationGuards.shouldTranslateWriting(text,lang);
const matchesReadLanguage=text=>globalThis.VocaLumeTranslationGuards.shouldTranslateReading(text,languageSettings.readSource,languageSettings.readTarget);
const cache = new Map();
const inFlight = new Map();
const translationQueue = [];
let activeTranslations = 0, translationOrder = 0;
let chatBatch = 0;
const MAX_ACTIVE_TRANSLATIONS = 3;
const MAX_CACHED_TRANSLATIONS = 500;

function pumpTranslations() {
  while (activeTranslations < MAX_ACTIVE_TRANSLATIONS && translationQueue.length) {
    translationQueue.sort((a, b) => b.order - a.order);
    const task = translationQueue.shift();
    if (![...task.consumers].some(isValid => isValid())) {
      if (inFlight.get(task.key) === task) inFlight.delete(task.key);
      task.reject(new Error("留言已離開畫面"));
      continue;
    }
    activeTranslations++;
    const finish = (error, result) => {
      activeTranslations--;
      if (inFlight.get(task.key) === task) inFlight.delete(task.key);
      if (error) task.reject(error);
      else if (typeof result !== "string" || !result.trim()) task.reject(new Error("沒有收到譯文"));
      else {
        if (task.epoch === textEpoch) {
          cache.set(task.key, result);
          if (cache.size > MAX_CACHED_TRANSLATIONS) cache.delete(cache.keys().next().value);
        }
        task.resolve(result);
      }
      pumpTranslations();
    };
    runtimeMessage({type: "translate", text: task.text, direction: task.direction, priority: task.priority, ...(task.livestreamChat && {livestreamChat: true})})
      .then(result => finish(null, result), error => finish(error));
  }
}

const hasJapanese = text => /[\u3040-\u30ff]/.test(text);
const hasChinese = text => /[\u3400-\u9fff]/.test(text) && !hasJapanese(text);

function smallestJapaneseLeaves(nodes) {
  return nodes.filter(element => {
    if (element.closest?.('#author-name,[id*="author" i],[class*="author" i],a')) return false;
    const text = (element.textContent || '').trim();
    return text && matchesReadLanguage(text) && ![...(element.children || [])].some(child => matchesReadLanguage(child.textContent || ''));
  });
}

function requestTranslation(text, direction, priority = false, queueOrder, isValid, livestreamChat = false) {
  // A YouTube tab survives navigation. Include its current video so a
  // translation from one channel cannot answer a repeat on the next one.
  let scope = window.location?.href || '';
  try { scope = window.top?.location?.href || scope; }
  catch { /* An embedded player may have a cross-origin top document. */ }
  const key = JSON.stringify([scope, livestreamChat, direction, text]);
  if (cache.has(key)) {
    const result = cache.get(key);
    cache.delete(key);
    cache.set(key, result);
    return Promise.resolve(result);
  }
  let task = inFlight.get(key);
  if (!task || task.epoch !== textEpoch) {
    task = {key, text, direction, priority, livestreamChat, epoch: textEpoch, consumers: new Set(), order: queueOrder ?? (++translationOrder + (priority ? 1000000 : 0))};
    task.promise = new Promise((resolve, reject) => { task.resolve = resolve; task.reject = reject; });
    inFlight.set(key, task);
    translationQueue.push(task);
  }
  task.consumers.add(isValid);
  pumpTranslations();
  return task.promise;
}

async function translateElement(element, className, priority = false, queueOrder, liveChat = false) {
  if (!websiteTextOptInEnabled || !element) return false;
  const epoch=textEpoch;
  const text = element.textContent.trim();
  const anchor = className === "jtl-title" ? (element.closest("h1") || element) : element;
  const auto = streamerChatMode && liveChat;
  const readDirection = auto
    ? await globalThis.VocaLumeTranslationGuards.streamerChatDirection(text, languageSettings.readTarget, value => chrome.i18n.detectLanguage(value))
    : matchesReadLanguage(text) ? direction('read') : null;
  if (epoch !== textEpoch || !element.isConnected || element.textContent.trim() !== text) return false;
  let line = anchor.parentElement?.querySelector(`:scope > .${className}`);
  if (!readDirection) {
    if (translated.has(element)) {
      translated.delete(element);
      if (line) { lineOwners.delete(line); line.remove(); }
    }
    return false;
  }
  if (translated.get(element) === text && line) return true;
  translated.set(element, text);
  if (!line) {
    line = document.createElement("div");
    line.className = className;
    anchor.insertAdjacentElement("afterend", line);
  }
  const owner = {};
  lineOwners.set(line, owner);
  const ownsLine = () => lineOwners.get(line) === owner;
  const discard = () => {
    if (ownsLine()) {
      if (epoch === textEpoch && translated.get(element) === text) translated.delete(element);
      line.remove();
    }
  };
  line.textContent = '';
  setUi(line, () => `${langLabel(languageSettings.readTarget)}：${uiText('翻譯中…')}`);
  const valid=()=>ownsLine()&&websiteTextOptInEnabled&&epoch===textEpoch&&element.isConnected&&element.textContent.trim()===text;
  try {
    const result = await requestTranslation(text, readDirection, priority, queueOrder, valid, auto);
    if (!valid() || !result) {discard();return false;}
    setUi(line, () => `${langLabel(languageSettings.readTarget)}：${result}`);
    return true;
  } catch (error) {
    // Keep the failed source marked after background recovery. Otherwise our
    // own status DOM mutation starts another scan and creates an endless loop.
    if (valid()) {
      setUi(line, () => `${langLabel(languageSettings.readTarget)}：${uiText('翻譯暫時失敗。')}`);
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'jtl-retry';
      setUi(retry, '再試一次');
      setUi(retry, '重新翻譯這則內容', 'aria-label');
      setUi(retry, '保留原文，重新取得翻譯', 'title');
      retry.addEventListener('click', event => {
        event.preventDefault(); event.stopPropagation();
        if (retry.disabled || !valid()) return;
        retry.disabled = true;
        translated.delete(element);
        void translateElement(element, className, true, undefined, liveChat);
      });
      line.append(retry);
    }
    else discard();
    return false;
  }
}

const titleSelectors = [
  "ytd-watch-metadata h1 yt-formatted-string", "ytd-watch-metadata #title h1",
  "#above-the-fold #title h1", "h1.ytd-watch-metadata"
];
const chatSelector = "#message.yt-live-chat-text-message-renderer, yt-live-chat-text-message-renderer #message";
const commentSelector = "ytd-comment-thread-renderer #content-text, ytd-comment-view-model #content-text";
const composerSelector = ":is(#input, #contenteditable-root):is([contenteditable='true'], [contenteditable='plaintext-only'])";
const semanticLeafSelector = 'span,p,div,yt-formatted-string';
let currentTitle;

function scan(scope) {
  if(contextInvalid||document.hidden)return;
  if (!websiteTextOptInEnabled) return;
  if (window.top === window) {
    const titleCandidates = titleSelectors.flatMap(selector => scope
      ? domChanges.select(scope, selector)
      : [document.querySelector(selector)].filter(Boolean));
    if (!scope || titleCandidates.length || (currentTitle && !currentTitle.isConnected)) {
      const title = titleCandidates.find(element => matchesReadLanguage(element.textContent || ""));
      const titleLines = [...document.querySelectorAll(".jtl-title")];
      titleLines.forEach((line, index) => { if (!title || index > 0 || !line.textContent.trim()) line.remove(); });
      currentTitle = title;
      if (title) void translateElement(title, "jtl-title", true);
    }
    installCommentButtons(domChanges.select(scope, commentSelector));
  }
  // YouTube restores a large virtualized backlog after navigation. Translating
  // all of it at once rate-limits the service and makes fresh chat wait behind
  // stale messages. Keep the newest visible window and enqueue newest first.
  const selectedChat = domChanges.select(scope, chatSelector);
  const semanticChat = streamerChatMode ? [] : smallestJapaneseLeaves(scope
    ? domChanges.select(scope, `[role="log"] :is(${semanticLeafSelector})`)
    : [...document.querySelectorAll('[role="log"]')].flatMap(region => [...region.querySelectorAll(semanticLeafSelector)]));
  const chat = [...new Set([...selectedChat, ...semanticChat])].slice(-20);
  const batch = ++chatBatch;
  for (let i = chat.length - 1; i >= 0; i--) translateElement(chat[i], "jtl-translation", false, batch * 1000 + i, true);
  installComposerButton(domChanges.select(scope, composerSelector));
}

function installCommentButtons(elements) {
  elements.forEach(element => {
    const text = element.textContent.trim();
    if (!text || !matchesReadLanguage(text) || element.parentElement?.querySelector(":scope > .jtl-comment-action")) return;
    const action = document.createElement("button");
    action.type = "button";
    action.className = "jtl-comment-action";
    setUi(action, () => `${langLabel(languageSettings.readSource)}/${langLabel(languageSettings.readTarget)}`);
    setUi(action, '翻譯留言', 'aria-label');
    let failed = false;
    action.addEventListener("click", async () => {
      if (failed) translated.delete(element);
      action.disabled = true;
      setUi(action, '翻譯中…');
      try {
        const ok = await translateElement(element, "jtl-translation", true);
        if (!ok) throw new Error("翻譯失敗");
        setUi(action, '已翻譯');
      } catch (_error) {
        failed = true;
        action.disabled = false;
        setUi(action, '再試一次');
      }
    });
    element.insertAdjacentElement("afterend", action);
  });
}

function runtimeMessage(message) {
  return new Promise((resolve, reject) => chrome.runtime.sendMessage(message, reply => {
    try {
      if (chrome.runtime.lastError) return reject(chrome.runtime.lastError);
      if (!reply?.ok) return reject(new Error(reply?.error || "本機服務未啟動"));
      resolve(reply.text);
    } catch (error) { reject(error); }
  }));
}

// On YouTube watch and live pages the overlay lives inside #movie_player
// (position:absolute), so it follows theater mode, page layout and fullscreen.
// Elsewhere it stays a viewport-fixed box on <body>.
function youtubePlayerHost(){
  if(!/^\/(?:watch|live\/)/.test(window.location?.pathname||''))return null;
  return document.querySelector('#movie_player');
}
function subtitleHost(){
  const fullscreen=document.fullscreenElement, player=youtubePlayerHost();
  if(player&&(!fullscreen||fullscreen===player||fullscreen.contains?.(player)))return player;
  return fullscreen||document.body;
}
let overlayHidden=false;
function installSubtitleOverlay() {
  const host=subtitleHost();
  if(!host)return;
  const inPlayer=host===youtubePlayerHost();
  const key=inPlayer?'youtubePlayerCaptionRect':'youtubeCaptionRect';
  let overlay=document.querySelector('#jtl-subtitles');
  if(!overlay){
    overlay = document.createElement("div");
    overlay.id = "jtl-subtitles";
    overlay.classList.toggle('jtl-in-player',inPlayer);
    overlay.captionWindow=new window.JtlCaptionWindow(overlay,key,{relativeToParent:inPlayer,fixed:inPlayer});
    lastSubtitleKey='';
    host.append(overlay);
    applySubtitleSettings();
  }else{
    if(overlay.parentElement!==host)host.append(overlay);
    overlay.classList.toggle('jtl-in-player',inPlayer);
    overlay.captionWindow?.useFrame?.(key,inPlayer,inPlayer);
  }
  overlay.classList.toggle('jtl-user-hidden',overlayHidden);
  if(inPlayer)watchVideoFrame(host,overlay);
}

// In the player the captions centre on the video picture, which YouTube can
// narrow (for example with live chat open in fullscreen), not on the player box.
let videoFrameWatch=null;
function syncVideoFrame(player,overlay){
  const video=player.querySelector?.('video');
  const frame=player.getBoundingClientRect?.(),picture=video?.getBoundingClientRect?.();
  if(!frame?.width||!picture?.width){
    overlay.style.setProperty('--vocalume-video-center','');overlay.style.setProperty('--vocalume-video-width','');return;
  }
  const left=Math.max(picture.left,frame.left),right=Math.min(picture.right,frame.right);
  if(right<=left)return;
  overlay.style.setProperty('--vocalume-video-center',`${(left+right)/2-frame.left}px`);
  overlay.style.setProperty('--vocalume-video-width',`${right-left}px`);
}
function watchVideoFrame(player,overlay){
  syncVideoFrame(player,overlay);
  const video=player.querySelector?.('video');
  if(videoFrameWatch?.player===player&&videoFrameWatch.video===video)return;
  videoFrameWatch?.observer?.disconnect();
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(()=>syncVideoFrame(player,overlay)):null;
  observer?.observe(player);if(video)observer?.observe(video);
  videoFrameWatch={player,video,observer};
}

const subtitleDefaults = {japaneseColor: "#ffffff", chineseColor: "#ffffff", fontSize: 22, outlineWidth: 1, position: 6};
function applySubtitleSettings(settings) {
  const apply = raw => {
    setCaptionPreset(raw);
    const s = {...subtitleDefaults, ...(raw || {})};
    const overlay = document.querySelector("#jtl-subtitles");
    if (!overlay) return;
    const position=Math.max(0,Math.min(90,Number(s.position)||0));
    // A CSS variable, so the in-player rule can keep the box above YouTube's controls.
    overlay.style.setProperty('--vocalume-bottom', `${position}%`);
    overlay.captionWindow?.apply(s);
  };
  if (settings) { apply(settings); return; }
  // An old copy left on the page after the extension reloads must not throw.
  const extension = globalThis.VocaLumeExtension;
  if (extension) {
    if (extension.alive()) void extension.get("subtitleSettings").then(({subtitleSettings} = {}) => { if (extension.alive()) apply(subtitleSettings); });
  } else {
    try { chrome.storage.local.get("subtitleSettings", ({subtitleSettings} = {}) => apply(subtitleSettings)); } catch {}
  }
}
function setOverlayHidden(hidden){
  overlayHidden=hidden===true;
  document.querySelector('#jtl-subtitles')?.classList.toggle('jtl-user-hidden',overlayHidden);
  updateNativeVisibility();
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.websiteTextOptInEnabled) {optedIn=changes.websiteTextOptInEnabled.newValue === true;setWebsiteText(optedIn);}
  if (area === "local" && changes.extensionEnabled) {extensionOn=changes.extensionEnabled.newValue !== false;setWebsiteText(optedIn);}
  if (area === "local" && changes.streamerChatMode) {
    streamerChatMode = changes.streamerChatMode.newValue === true;
    document.querySelectorAll('.jtl-translation').forEach(el => el.remove());
    setWebsiteText(websiteTextOptInEnabled);
  }
  if (area === "local" && changes.subtitleSettings) applySubtitleSettings(changes.subtitleSettings.newValue);
  if (area === "local" && changes.youtubeOverlayHidden) setOverlayHidden(changes.youtubeOverlayHidden.newValue);
  if (area === "local" && (changes.languageSettings || changes.speechMode || changes.cloudTranslation || changes.nvidiaKey || changes.openrouterKey || Object.keys(changes).some(key => key.startsWith("youtubeGlossary:")))) {
    if (changes.languageSettings) languageSettings = {...languageSettings, ...changes.languageSettings.newValue};
    textEpoch++;
    translated = new WeakMap();
    cache.clear();
    document.querySelectorAll('.jtl-title,.jtl-translation,.jtl-comment-action,.jtl-composer-controls').forEach(el=>el.remove());
    scan();
  }
});

let lastSubtitleKey = "", subtitleExpiryTimer;
// Created on first use: caption-window.js (which defines it) loads before this file.
// Caption preset: 'original' draws upstream VocaLume's single caption until it
// expires; 'enhanced' (the default) rolls two sentences through captionBuffer.
let originalCaptions=false;
function setCaptionPreset(raw){
  const original=raw?.captionPreset==='original';
  if(original===originalCaptions)return;
  originalCaptions=original;
  // The other style starts clean: nothing drawn by one is kept by the other.
  if(document.querySelector('#jtl-subtitles'))renderSubtitle(null);else captionBuffer.clear();
}
try{chrome.storage.local.get('subtitleSettings',saved=>setCaptionPreset(saved?.subtitleSettings));}catch{}
let captionBufferInstance;
const captionBuffer={
 get target(){return captionBufferInstance??=new window.JtlCaptionBuffer();},
 clear(){captionBufferInstance?.clear();},update(item){this.target.update(item);},
 rows(now){return captionBufferInstance?.rows(now)??[];},nextChange(now){return captionBufferInstance?.nextChange(now);}
};
let pollEpoch=0;
let polling=false,pollTimer,nativeTimer;
let lastNativeCaption = "", nativeNotifiedAt=0, captionRunning=false;
let activeCaptionInput='auto', nativeCaptionsAllowed=true;
let nativeRevision=0, nativeResetPending=false, nativeNavigating=false;
let nativePlayerVideo=null, nativeVideoKey='', blockedNativeCaption='', nativeChannelAttempted=false;
let subtitleVisible=false;
function updateNativeVisibility() {
 const language=languageSettings.speechSource||'ja';
 // Captions from the App's system audio (nativeCaptions off) take YouTube's
 // caption spot: YouTube's own CC line would paint over them, so it hides
 // while ours show. Otherwise only a native caption we already translate hides.
 const appCaptionsShown=!nativeCaptionsAllowed&&subtitleVisible&&!overlayHidden;
 const hide=appCaptionsShown||nativeCaptionsAllowed&&subtitleVisible&&!overlayHidden&&Boolean(lastNativeCaption)&&activeCaptionInput!=='audio'&&
  (activeCaptionInput==='youtube'||matchesLanguage(lastNativeCaption,language));
 document.querySelector('#movie_player')?.classList.toggle('jtl-native-active',hide);
}
function currentNativeVideoKey(){
 const url=window.location;
 return url ? url.pathname+(url.search.match(/(?:^|[?&])v=([^&]+)/)?.[1]||'') : '';
}
function resetCaptionTimeline(){
 pollEpoch++;
 blockedNativeCaption=lastNativeCaption||blockedNativeCaption;
 lastNativeCaption='';nativeNotifiedAt=0;
 nativePlayerVideo=null;nativeVideoKey='';nativeChannelAttempted=false;
 document.querySelector('#movie_player')?.classList.remove('jtl-native-active');
 renderSubtitle(null);
 if(!captionRunning)return;
 const revision=++nativeRevision;
 nativeResetPending=true;
 void runtimeMessage({type:'subtitle-reset',nativeRevision:revision}).then(result=>{
  if(revision!==nativeRevision)return;
  nativeResetPending=false;
  if(result?.running===false)setCaptionRunning(false);
  else readNativeCaption();
 }).catch(()=>{
  if(revision===nativeRevision)nativeResetPending=false;
 });
}
function readNativeCaption(){
 if(!captionRunning||!nativeCaptionsAllowed||nativeResetPending||nativeNavigating)return;
 const video=document.querySelector('#movie_player video');
 const videoKey=currentNativeVideoKey();
 if((video&&nativePlayerVideo&&nativePlayerVideo!==video)||(nativeVideoKey&&nativeVideoKey!==videoKey)){
  resetCaptionTimeline();
  return;
 }
 nativePlayerVideo=video;nativeVideoKey=videoKey;
 if(activeCaptionInput==='audio'||video?.seeking){document.querySelector('#movie_player')?.classList.remove('jtl-native-active');return;}
 const text=video&&!video.paused ? [...document.querySelectorAll('#movie_player .ytp-caption-window-container .ytp-caption-segment')].map(el=>el.textContent).join(' ').replace(/\s+/g,' ').trim() : '';
 if(text&&text===blockedNativeCaption)return;
 blockedNativeCaption='';
 const changed=text!==lastNativeCaption, now=Date.now();
 // A visible cue can outlive its 1.8-second lease. Renew it before expiry,
 // but send changes and the cue's disappearance immediately.
 if(changed || (text && now-nativeNotifiedAt>=650)){
  lastNativeCaption=text;nativeNotifiedAt=now;
  const youtubeChannelId=currentYoutubeChannelId();
  if(text&&youtubeChannel&&!youtubeChannelId&&!nativeChannelAttempted){
   nativeChannelAttempted=true;
   const revision=nativeRevision;
   void getCurrentYoutubeChannel().then(result=>{
    if(result&&captionRunning&&revision===nativeRevision&&videoKey===currentNativeVideoKey()){
     nativeNotifiedAt=-Infinity;
     readNativeCaption();
    }
   }).catch(()=>{});
  }
  runtimeMessage({type:'native-caption',text,rolling:true,nativeRevision,youtubeChannelId}).catch(()=>{});
 }
 updateNativeVisibility();
}
function setCaptionRunning(running,readImmediately=true){
 if(captionRunning===running){
  if(running)syncNativeCaptionPolling(readImmediately);
  return;
 }
 captionRunning=running;
 if(running){
  pollTimer=setInterval(pollSubtitles,700);
  syncNativeCaptionPolling(readImmediately);
 }else{
  clearInterval(pollTimer);clearInterval(nativeTimer);nativeTimer=undefined;
  lastNativeCaption='';nativeNotifiedAt=0;nativePlayerVideo=null;nativeVideoKey='';blockedNativeCaption='';nativeResetPending=false;nativeChannelAttempted=false;
  document.querySelector('#movie_player')?.classList.remove('jtl-native-active');
 }
}
function syncNativeCaptionPolling(readImmediately){
 if(!nativeCaptionsAllowed||activeCaptionInput==='audio'){
  clearInterval(nativeTimer);nativeTimer=undefined;
  updateNativeVisibility();
  return;
 }
 if(nativeTimer!==undefined)return;
 if(readImmediately)readNativeCaption();
 nativeTimer=setInterval(readNativeCaption,350);
}
function renderSubtitle(item) {
  if(item?.recordingRows){
    clearTimeout(subtitleExpiryTimer);installSubtitleOverlay();
    const overlay=document.querySelector('#jtl-subtitles');
    subtitleVisible=Boolean(overlay&&item.recordingRows.length);
    if(overlay){overlay.captionWindow.render(item.recordingRows);overlay.classList.toggle('jtl-visible',subtitleVisible);}
    updateNativeVisibility();
    return;
  }
  clearTimeout(subtitleExpiryTimer);
  if(originalCaptions){captionBuffer.clear();showSingleCaption(item);return;}
  // null: captions stopped or the page's timeline was reset.
  if(!item){captionBuffer.clear();showCaptionRows();return;}
  captionBuffer.update(item);
  showCaptionRows();
}
// Upstream VocaLume's display: the newest caption alone, until it expires.
function showSingleCaption(item){
  const expiresAt=item?.expiresAt??(item?.updatedAt+3);
  if (!item || item.expired || Date.now()/1000 >= expiresAt) {
    document.querySelector('#movie_player')?.classList.remove('jtl-native-active');
    document.querySelector("#jtl-subtitles")?.classList.remove("jtl-visible");
    document.querySelector('#jtl-subtitles')?.captionWindow?.render([]);
    lastSubtitleKey = "";
    subtitleVisible=false;
    updateNativeVisibility();
    return;
  }
  installSubtitleOverlay();
  const overlay = document.querySelector("#jtl-subtitles");
  if (!overlay) return;
  subtitleVisible=Boolean(item.original);
  updateNativeVisibility();
  overlay.dataset.expiresAt=expiresAt;
  subtitleExpiryTimer=setTimeout(()=>showSingleCaption(null),Math.max(0,expiresAt*1000-Date.now()));
  const key = `${item.id}:${item.original}:${item.translated}:${item.provisional}:${item.pending}:${item.error}`;
  if (key === lastSubtitleKey) return;
  lastSubtitleKey = key;
  overlay.captionWindow.render([item]);
  overlay.dataset.state=item.provisional?'provisional':'final';
  setUi(overlay, item.provisional ? '暫定字幕，句尾會校正' : '已確認字幕', 'title');
  overlay.classList.toggle("jtl-visible", subtitleVisible);
}
// Draws the buffered rows: earlier completed lines above, the live line last.
function showCaptionRows(){
  if(originalCaptions)return;
  clearTimeout(subtitleExpiryTimer);
  const existing=document.querySelector('#jtl-subtitles');
  const now=Date.now(),rows=captionBuffer.rows(now);
  if (!rows.length) {
    document.querySelector('#movie_player')?.classList.remove('jtl-native-active');
    existing?.classList.remove("jtl-visible");
    existing?.captionWindow?.render([]);
    lastSubtitleKey = "";
    subtitleVisible=false;
    updateNativeVisibility();
    return;
  }
  installSubtitleOverlay();
  const overlay = document.querySelector("#jtl-subtitles");
  if (!overlay) return;
  const latest=rows.at(-1);
  subtitleVisible=rows.some(row=>row.original);
  updateNativeVisibility();
  const next=captionBuffer.nextChange(now);
  if(next!==undefined){overlay.dataset.expiresAt=next/1000;subtitleExpiryTimer=setTimeout(showCaptionRows,Math.max(0,next-now));}
  const key = JSON.stringify(rows.map(row=>[row.id,row.original,row.translated,row.provisional,row.pending,row.error]));
  if (key === lastSubtitleKey) return;
  lastSubtitleKey = key;
  overlay.captionWindow.render(rows);
  overlay.dataset.state=latest.provisional?'provisional':'final';
  setUi(overlay, latest.provisional ? '暫定字幕，句尾會校正' : '已確認字幕', 'title');
  overlay.classList.toggle("jtl-visible", subtitleVisible);
}
// The video title, channel name and description: the background keeps names from them
// (千石ユノ, ネオポルテ) as written when it translates this stream's captions.
function streamContext(){
  // Only a stream page names a stream; the home page keeps the last names until the next one.
  if(!/(^|\.)youtube\.com$/.test(window.location?.hostname||'')||!/^\/(?:watch|live\/)/.test(window.location?.pathname||''))return {};
  const text=element=>element?.textContent?.replace(/\s+/g,' ').trim()||'';
  const title=text(document.querySelector('ytd-watch-metadata h1'))||String(document.title||'').replace(/\s*-\s*YouTube$/,'');
  const channel=text(document.querySelector('ytd-watch-metadata ytd-channel-name a, #owner ytd-channel-name a'));
  // The description names collab partners, the group and the game; keep its lines.
  const description=String(document.querySelector('ytd-watch-metadata #description-inline-expander, ytd-watch-metadata #description')?.textContent||'').replace(/[ \t]+/g,' ').trim();
  return {title:title.slice(0,300),channel:channel.slice(0,120),description:description.slice(0,4000)};
}
async function pollSubtitles() {
  if (window.top !== window || document.hidden || contextInvalid) return;
  const epoch=++pollEpoch;
  try {
    const data = await runtimeMessage({type: "subtitles", ...streamContext()});
    if (epoch !== pollEpoch || !acceptSubtitleRevision(data,true)) return;
    activeCaptionInput=data.captionInput||'auto';
    nativeCaptionsAllowed=data.nativeCaptions!==false;
    // A reloaded page can attach to capture still running in the same tab.
    // Invalidate captions from the old content document before displaying one.
    if(data.running&&!captionRunning&&data.items?.some(item=>item.original||item.recordingRows?.length)){
      setCaptionRunning(true,false);
      resetCaptionTimeline();
      return;
    }
    setCaptionRunning(Boolean(data.running));
    // While running, a missing item only means nothing new: buffered lines keep their hold.
    if(!data.running)renderSubtitle(null);
    else if(data.items?.length)renderSubtitle(data.items.at(-1));
    else if(originalCaptions)renderSubtitle(null);
    else showCaptionRows();
  } catch (error) {if(!chrome.runtime?.id){contextInvalid=true;pageWork?.disconnect();setCaptionRunning(false);document.querySelector('#jtl-subtitles')?.remove();}}
}
function acceptSubtitleRevision(message,fromPoll=false){
 if(nativeResetPending||nativeNavigating)return false;
 if(!Number.isSafeInteger(message.nativeRevision))return true;
 if(!captionRunning||message.nativeRevision>nativeRevision||(fromPoll&&message.running===false)){
  if(message.nativeRevision!==nativeRevision){lastNativeCaption='';nativeNotifiedAt=0;}
  nativeRevision=message.nativeRevision;
 }
 return nativeRevision===message.nativeRevision;
}
chrome.runtime.onMessage.addListener(message => {
  // Stopped, ready, or handed to the App's floating window: clear at once,
  // even while a timeline reset or navigation is still settling.
  if (message.type === "subtitle-update" && window.top === window && message.running === false) {
    pollEpoch++;
    setCaptionRunning(false);
    renderSubtitle(null);
    return;
  }
  if (message.type === "subtitle-update" && window.top === window && acceptSubtitleRevision(message)) {
    pollEpoch++;
    activeCaptionInput=message.captionInput||'auto';
    nativeCaptionsAllowed=message.nativeCaptions!==false;
    if (typeof message.running === 'boolean') setCaptionRunning(message.running);
    if(message.item?.recordingRows)renderSubtitle(message.item);
    else if(message.running===false)renderSubtitle(null);
    // Upstream's display also clears on an empty update; the rolling one keeps its hold.
    else if(message.item||originalCaptions)renderSubtitle(message.item);
  }
});

function editableText(box) {
  return (box.innerText ?? box.textContent ?? "").trim();
}

async function replaceEditable(box, text, source) {
  const doc = box.ownerDocument || document;
  const view = doc.defaultView || window;
  box.focus();
  const selection = view.getSelection();
  if (doc.activeElement !== box || !selection || editableText(box) !== source || composingComposers.has(box)) return false;
  const range = doc.createRange();
  range.selectNodeContents(box);
  selection.removeAllRanges();
  selection.addRange(range);
  let nativeInput = false;
  const onInput = event => { if (event.isTrusted) nativeInput = true; };
  box.addEventListener("input", onInput, true);
  try {
    // Use the browser edit so YouTube receives the same input as manual typing.
    // A second synthetic input/change can conflict with the editor's own state.
    if (!doc.execCommand?.("insertText", false, text) || !nativeInput) return false;
  } finally {
    box.removeEventListener("input", onInput, true);
  }
  await new Promise(resolve=>setTimeout(resolve,0));
  return box.isConnected && editableText(box)===text.trim();
}

const composerControls = new WeakMap();
const composingComposers = new WeakSet();
function installComposerButton(boxes) {
  // Comment editors are created lazily for watch pages, Shorts and replies.
  for (const box of boxes) {
    const previous = composerControls.get(box);
    if (previous?.isConnected) continue;
    const controls = document.createElement("div");
    controls.className = "jtl-composer-controls";
    const button = document.createElement("button");
    button.className = "jtl-compose";
    button.type = "button";
    setUi(button, () => `${langLabel(languageSettings.typeSource)}/${langLabel(languageSettings.typeTarget)}`);
    setUi(button, '翻譯留言草稿', 'aria-label');
    const status = document.createElement("span");
    status.className = "jtl-status";
    status.setAttribute("role", "status");
    const preview = document.createElement("textarea");
    preview.className = "jtl-compose-draft";
    preview.readOnly = true;
    preview.hidden = true;
    setUi(preview, '翻譯草稿', 'aria-label');
    if (previous) box.removeEventListener("keydown", previous.translateKey, true);
    else {
      box.addEventListener("compositionstart",()=>composingComposers.add(box));
      box.addEventListener("compositionend",()=>composingComposers.delete(box));
    }
    let appliedDraft;
    button.addEventListener("click", async () => {
      if (button.disabled) return;
      if (composingComposers.has(box)) {setUi(status, '請先完成輸入法選字。');return;}
      const text = editableText(box), epoch = textEpoch;
      if (!text) { setUi(status, '請先輸入留言。'); return; }
      if (text === appliedDraft) return;
      button.disabled = true;
      preview.hidden = true;
      setUi(status, '翻譯中…');
      try {
        const result = await runtimeMessage({type:'make-draft',text,direction:direction('type')});
        if (!websiteTextOptInEnabled || epoch !== textEpoch || !box.isConnected || !controls.isConnected) return;
        if(editableText(box)!==text){setUi(status, '原文已修改，請重新翻譯');return;}
        if(composingComposers.has(box)){setUi(status, '請先完成輸入法選字。');return;}
        if (!result?.draft?.trim()) throw new Error("沒有收到譯文");
        preview.value = result.draft;
        const inserted = await replaceEditable(box, result.draft, text);
        if (!websiteTextOptInEnabled || epoch !== textEpoch || !box.isConnected || !controls.isConnected) return;
        if (inserted) appliedDraft = editableText(box);
        preview.hidden = inserted;
        setUi(status, inserted ? '已放入譯文，確認後自行送出' : '留言框未接受譯文；請複製下方草稿後貼入。');
      } catch (error) {
        setUi(status, '翻譯失敗，請再試一次。');
      } finally { button.disabled = false; }
    });
    controls.translateKey = event=>{
      if(!websiteTextOptInEnabled||!controls.isConnected||button.disabled||event.key!=="Tab"||event.shiftKey||event.ctrlKey||event.altKey||event.metaKey||event.isComposing||composingComposers.has(box))return;
      const text = editableText(box);
      const lang = languageSettings.typeSource;
      if (!text || text === appliedDraft || (!matchesLanguage(text, lang) && !(lang === 'ja' && hasChinese(text)))) return;
      event.preventDefault();event.stopPropagation();event.stopImmediatePropagation?.();
      button.click();
    };
    box.addEventListener("keydown",controls.translateKey,true);
    setUi(button, 'Tab：翻譯並放入留言框；確認後自行送出', 'title');
    controls.append(button, status, preview);
    const live = box.closest("yt-live-chat-text-input-field-renderer");
    const host = live?.parentElement || box.closest("ytd-commentbox, ytd-comment-simplebox-renderer") || box.parentElement;
    host?.append(controls);
    composerControls.set(box, controls);
  }
}

function setWebsiteText(enabled){
 enabled=enabled&&extensionOn;
 websiteTextOptInEnabled=enabled;textEpoch++;translated=new WeakMap();
 pageWork?.sync();
 if(!enabled)document.querySelectorAll('.jtl-title,.jtl-translation,.jtl-comment-action,.jtl-composer-controls').forEach(el=>el.remove());
 else scan();
}
chrome.storage.local.get(['websiteTextOptInEnabled','languageSettings','streamerChatMode','captionsHidden','extensionEnabled','youtubeOverlayHidden']).then(s=>{
 setOverlayHidden(s.youtubeOverlayHidden===true);
 extensionOn=s.extensionEnabled!==false;optedIn=s.websiteTextOptInEnabled===true;
 streamerChatMode=s.streamerChatMode === true;
 languageSettings={...languageSettings,...(s.languageSettings||{})};
 setWebsiteText(s.websiteTextOptInEnabled === true);
 if(extensionOn&&window.top===window && s.captionsHidden===false)void pollSubtitles();
});
pageWork=domChanges.observe(scan, {active: () => websiteTextOptInEnabled && !contextInvalid && !document.hidden});
document.addEventListener("focusin", event => {
  if (!websiteTextOptInEnabled || contextInvalid) return;
  const box=event.target?.closest?.(composerSelector);
  if(box)installComposerButton([box]);
});
if (window.top === window) {
 document.addEventListener('yt-navigate-start',()=>{
  textEpoch++;translated=new WeakMap();currentTitle=undefined;
  document.querySelectorAll('.jtl-title').forEach(line=>line.remove());
  nativeNavigating=true;
  resetCaptionTimeline();
 });
 document.addEventListener('yt-navigate-finish',()=>{
  nativeNavigating=false;
  if(document.querySelector('#jtl-subtitles'))installSubtitleOverlay();
  readNativeCaption();
  if(!captionRunning)void pollSubtitles();
  scan();
 });
 document.addEventListener('seeking',event=>{if(event.target===document.querySelector('#movie_player video'))resetCaptionTimeline();},true);
 document.addEventListener('seeked',event=>{if(event.target===document.querySelector('#movie_player video'))readNativeCaption();},true);
 document.addEventListener('fullscreenchange',()=>{if(document.querySelector('#jtl-subtitles'))installSubtitleOverlay();});
 document.addEventListener('yt-player-updated',()=>{if(document.querySelector('#jtl-subtitles'))installSubtitleOverlay();});
 document.addEventListener('visibilitychange',()=>{
  pollEpoch++;
  if(!document.hidden){void pollSubtitles();scan();}
 });
}

})();
