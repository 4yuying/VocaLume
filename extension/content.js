(() => {
if(window.__jtlV3)return;window.__jtlV3=true;
let translated = new WeakMap();
const lineOwners = new WeakMap();
const anchorLines = new WeakMap();
const commentButtons = new WeakMap();
const siteControls = new WeakSet();
function removeSiteUi(selector='.jtl-title,.jtl-translation,.jtl-comment-action,.jtl-composer-controls') {
  for (const el of document.querySelectorAll(selector)) {
    if (lineOwners.has(el) || siteControls.has(el)) el.remove();
  }
}
function forgetLine(anchor) {
  const line = anchorLines.get(anchor);
  if (line && lineOwners.get(line)?.anchor === anchor) {
    lineOwners.delete(line);
    line.remove();
  }
  anchorLines.delete(anchor);
  translated.delete(anchor);
}
let streamerChatMode=false;
let translateOn=true,extensionOn=true,optedIn=false,websiteTextOptInEnabled=false, textEpoch=0, contextInvalid=false,pageWork;
let languageSettings={readSource:'ja',readTarget:'zh',typeSource:'zh',typeTarget:'ja',speechSource:'ja',speechTarget:'zh',syncTextLanguages:true};
const pageUi = globalThis.VocaLumePageLanguage;
const domChanges = globalThis.VocaLumeDomChanges;
const chatColors = domChanges.chatColors('.jtl-translation');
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
    if (!websiteTextOptInEnabled || task.epoch !== textEpoch || ![...task.consumers].some(isValid => isValid())) {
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
  return domChanges.messageRoots(nodes, `[role="log"] :is(${semanticLeafSelector})`).filter(element => {
    const excluded = element.closest?.('#author-name,[id*="author" i],[class*="author" i],a');
    const text = excluded ? '' : domChanges.sourceText(element);
    const used = !excluded && text && matchesReadLanguage(text) &&
      !domChanges.hasMessageChild(element, child => matchesReadLanguage(domChanges.sourceText(child)));
    if (!used && lineOwners.get(anchorLines.get(element))?.liveChat) forgetLine(element);
    return used;
  });
}

function readingScope() {
  // A YouTube tab survives navigation. Include its current video so a
  // translation from one channel cannot answer a repeat on the next one.
  let scope = window.location?.href || '';
  try { scope = window.top?.location?.href || scope; }
  catch { /* An embedded player may have a cross-origin top document. */ }
  return scope;
}

function requestTranslation(text, direction, priority = false, queueOrder, isValid, livestreamChat = false) {
  const scope = readingScope();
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
  if (!websiteTextOptInEnabled || !element?.isConnected) return false;
  const epoch=textEpoch;
  const anchor = className === "jtl-title" ? (element.closest("h1") || element) : element;
  const text = domChanges.sourceText(element, liveChat || className === "jtl-title");
  if (!text) { forgetLine(anchor); return false; }
  const route = readingScope();
  const current = () => epoch === textEpoch && element.isConnected && readingScope() === route &&
    domChanges.sourceText(element, false) === text;
  const auto = streamerChatMode && liveChat;
  const readDirection = auto
    ? await globalThis.VocaLumeTranslationGuards.streamerChatDirection(text, languageSettings.readTarget, value => chrome.i18n.detectLanguage(value))
    : matchesReadLanguage(text) ? direction('read') : null;
  if (auto && !current()) return false;
  // Several live messages can be siblings. Never borrow another message's
  // translation (or a similarly named site element) from the shared parent.
  let line = anchorLines.get(anchor);
  if (!line?.isConnected || lineOwners.get(line)?.anchor !== anchor) line = null;
  if (!line) {
    const adjacent = anchor.nextElementSibling;
    const previous = lineOwners.get(adjacent);
    if (previous && !previous.anchor.isConnected && adjacent.className === className) line = adjacent;
  }
  if (!readDirection) {
    translated.delete(element);
    if (line) { lineOwners.delete(line); anchorLines.delete(anchor); line.remove(); }
    return false;
  }
  if (line && anchor.nextElementSibling !== line) anchor.insertAdjacentElement("afterend", line);
  if (line && translated.get(element) === text && lineOwners.get(line)?.source === element &&
      lineOwners.get(line).route === route) return true;
  translated.set(element, text);
  if (!line) {
    line = document.createElement("div");
    line.className = className;
    line.setAttribute('data-vlr', '');
    anchor.insertAdjacentElement("afterend", line);
  }
  const owner = {anchor, source: element, liveChat, route};
  anchorLines.set(anchor,line);
  if (liveChat) chatColors.attach(line);
  lineOwners.set(line, owner);
  const ownsLine = () => lineOwners.get(line) === owner;
  const discard = () => {
    if (ownsLine()) {
      if (epoch === textEpoch && translated.get(element) === text) translated.delete(element);
      lineOwners.delete(line);
      if (anchorLines.get(anchor) === line) anchorLines.delete(anchor);
      line.remove();
    }
  };
  line.textContent = '';
  setUi(line, () => `${langLabel(languageSettings.readTarget)}：${uiText('翻譯中…')}`);
  const valid=()=>ownsLine()&&websiteTextOptInEnabled&&current();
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
      const title = titleCandidates.find(element => matchesReadLanguage(domChanges.sourceText(element)));
      const titleLines = [...document.querySelectorAll(".jtl-title")].filter(line=>lineOwners.has(line));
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
    const text = domChanges.sourceText(element, false);
    const previous = commentButtons.get(element);
    if (previous?.action.isConnected && previous.text === text &&
        (!previous.action.disabled || anchorLines.get(element)?.isConnected)) return;
    if (previous) {
      previous.action.remove();
      commentButtons.delete(element);
      forgetLine(element);
    }
    if (!text || !matchesReadLanguage(text)) return;
    const action = document.createElement("button");
    const current = () => websiteTextOptInEnabled && element.isConnected && action.isConnected &&
      commentButtons.get(element)?.action === action && domChanges.sourceText(element, false) === text;
    commentButtons.set(element,{text,action});
    siteControls.add(action);
    action.type = "button";
    action.className = "jtl-comment-action";
    action.setAttribute('data-vlr', '');
    setUi(action, () => `${langLabel(languageSettings.readSource)}/${langLabel(languageSettings.readTarget)}`);
    setUi(action, '翻譯留言', 'aria-label');
    let failed = false;
    action.addEventListener("click", async () => {
      if (!current() || action.disabled) return;
      if (failed) translated.delete(element);
      action.disabled = true;
      setUi(action, '翻譯中…');
      try {
        const ok = await translateElement(element, "jtl-translation", true);
        if (!current()) return;
        if (!ok) throw new Error("翻譯失敗");
        setUi(action, '已翻譯');
      } catch (_error) {
        if (!current()) return;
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

let subtitleOverlay;
function discardSubtitleOverlay(){
  subtitleOverlay?.captionWindow?.dispose?.();subtitleOverlay?.remove();subtitleOverlay=undefined;
}
function installSubtitleOverlay() {
  const player = document.fullscreenElement || document.body;
  if(!player)return;
  // A replaced player or fullscreen container can detach our entire window.
  const existing=document.querySelector('#jtl-subtitles')||subtitleOverlay;
  if(existing){
    if(subtitleOverlay&&subtitleOverlay!==existing){discardSubtitleOverlay();lastSubtitleKey='';}
    subtitleOverlay=existing;
    if(existing.parentElement!==player)player.append(existing);
    return existing;
  }
  const overlay = document.createElement("div");
  overlay.id = "jtl-subtitles";
  overlay.setAttribute('data-vlr', '');
  overlay.captionWindow=new window.JtlCaptionWindow(overlay,'youtubeCaptionRect');
  lastSubtitleKey='';
  player.appendChild(overlay);
  subtitleOverlay=overlay;
  return overlay;
}

function applySubtitleSettings(settings) {
  (subtitleOverlay||document.querySelector('#jtl-subtitles'))?.captionWindow?.apply(settings || {});
}
const initialAccess = domChanges.initialSettings(['websiteTextOptInEnabled','languageSettings','streamerChatMode','chatTranslationColor','captionsHidden','extensionEnabled','translationEnabled']);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.subtitleSettings) applySubtitleSettings(changes.subtitleSettings.newValue);
  if (initialAccess.collect(changes)) return;
  if (changes.chatTranslationColor) chatColors.update(changes.chatTranslationColor.newValue);
  // Apply one coherent view of user preferences before any scan or send.
  if (changes.websiteTextOptInEnabled) optedIn=changes.websiteTextOptInEnabled.newValue === true;
  if (changes.translationEnabled) translateOn=changes.translationEnabled.newValue !== false;
  if (changes.extensionEnabled) extensionOn=changes.extensionEnabled.newValue !== false;
  if (changes.streamerChatMode) {
    streamerChatMode = changes.streamerChatMode.newValue === true;
    removeSiteUi('.jtl-translation');
  }
  const refresh = changes.languageSettings || changes.speechMode || changes.cloudTranslation ||
    changes.nvidiaKey || changes.openrouterKey || Object.keys(changes).some(key => key.startsWith('youtubeGlossary:'));
  if (refresh) {
    if (changes.languageSettings) languageSettings = {...languageSettings, ...changes.languageSettings.newValue};
    cache.clear();
    removeSiteUi();
  }
  if (refresh || changes.websiteTextOptInEnabled || changes.translationEnabled || changes.extensionEnabled || changes.streamerChatMode) {
    setWebsiteText(optedIn, Boolean(changes.translationEnabled && translateOn));
  }
});

let lastSubtitleKey = "";
const subtitleLease=domChanges.captionLease();
let pollEpoch=0;
let pollTimer,nativeTimer;
let lastNativeCaption = "", nativeNotifiedAt=0, captionRunning=false;
let activeCaptionInput='auto', nativeCaptionsAllowed=true;
let nativeRevision=0, nativeResetPending=false, nativeNavigating=false;
let nativePlayerVideo=null, nativeVideoKey='', blockedNativeCaption='', nativeChannelAttempted=false;
let subtitleVisible=false;
function captionContextValid(){
 if(contextInvalid)return false;
 if(chrome.runtime?.id)return true;
 contextInvalid=true;pollEpoch++;
 pageWork?.disconnect();subtitleLease.cancel();discardSubtitleOverlay();setCaptionRunning(false);
 subtitleVisible=false;lastSubtitleKey='';
 return false;
}
function updateNativeVisibility() {
 const language=languageSettings.speechSource||'ja';
 const hide=nativeCaptionsAllowed&&subtitleVisible&&Boolean(lastNativeCaption)&&!['audio','player'].includes(activeCaptionInput)&&
  (activeCaptionInput==='youtube'||matchesLanguage(lastNativeCaption,language));
 document.querySelector('#movie_player')?.classList.toggle('jtl-native-active',hide);
}
function currentNativeVideoKey(){
 const url=window.location;
 return url ? url.pathname+(url.search.match(/(?:^|[?&])v=([^&]+)/)?.[1]||'') : '';
}
// Watch only the CC subtree during capture. Keep the slow poll for replacing
// players, pause detection and lease renewal when the caption stays unchanged.
let nativeObserver, nativeContainer, nativeReadTimer;
function detachNativeObserver(){
 nativeObserver?.disconnect();nativeObserver=undefined;nativeContainer=undefined;
 clearTimeout(nativeReadTimer);nativeReadTimer=undefined;
}
function observeNativeContainer(){
 const container=document.querySelector('#movie_player .ytp-caption-window-container');
 if(nativeContainer===container)return;
 detachNativeObserver();
 nativeContainer=container;
 if(!container)return;
 nativeObserver=new MutationObserver(()=>{
  if(nativeReadTimer!==undefined||nativeContainer!==container)return;
  nativeReadTimer=setTimeout(()=>{
   nativeReadTimer=undefined;
   if(nativeContainer===container&&container.isConnected)readNativeCaption();
  },50);
 });
 nativeObserver.observe(container,{subtree:true,childList:true,characterData:true});
}
function resetCaptionTimeline(){
 detachNativeObserver();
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
 if(!captionRunning||!captionContextValid()||!nativeCaptionsAllowed||nativeResetPending||nativeNavigating)return;
 const video=document.querySelector('#movie_player video');
 const videoKey=currentNativeVideoKey();
 if((video&&nativePlayerVideo&&nativePlayerVideo!==video)||(nativeVideoKey&&nativeVideoKey!==videoKey)){
  resetCaptionTimeline();
  return;
 }
 nativePlayerVideo=video;nativeVideoKey=videoKey;
 if(['audio','player'].includes(activeCaptionInput)||video?.seeking){document.querySelector('#movie_player')?.classList.remove('jtl-native-active');return;}
 observeNativeContainer();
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
 if(!document.hidden)updateNativeVisibility();
}
function setCaptionRunning(running,readImmediately=true){
 if(captionRunning===running){
  if(running)syncNativeCaptionPolling(readImmediately);
  return;
 }
 captionRunning=running;
 if(running){
  // Load saved colors, fonts and placement during capture setup. The empty
  // window stays hidden until the first actual caption, even during silence.
  if(window.JtlCaptionWindow)installSubtitleOverlay();
  pollTimer=setInterval(pollSubtitles,700);
  syncNativeCaptionPolling(readImmediately);
 }else{
  clearInterval(pollTimer);clearInterval(nativeTimer);nativeTimer=undefined;detachNativeObserver();
  if(subtitleOverlay?.isConnected===false)discardSubtitleOverlay();
  else subtitleOverlay=undefined;
  lastNativeCaption='';nativeNotifiedAt=0;nativePlayerVideo=null;nativeVideoKey='';blockedNativeCaption='';nativeResetPending=false;nativeChannelAttempted=false;
  document.querySelector('#movie_player')?.classList.remove('jtl-native-active');
 }
}
function syncNativeCaptionPolling(readImmediately){
 if(!nativeCaptionsAllowed||['audio','player'].includes(activeCaptionInput)){
  clearInterval(nativeTimer);nativeTimer=undefined;detachNativeObserver();
  if(!document.hidden)updateNativeVisibility();
  return;
 }
 if(nativeTimer!==undefined)return;
 if(readImmediately)readNativeCaption();
 nativeTimer=setInterval(readNativeCaption,350);
}
function renderSubtitle(item) {
  if (document.hidden) {
    if (!subtitleVisible) return;
    item = null;
  }
  const {rows,group,expiresAt}=subtitleLease.read(item,()=>renderSubtitle(null));
  if (!rows.length) {
    const overlay=subtitleOverlay||document.querySelector('#jtl-subtitles');
    if(overlay){
      overlay.classList.remove("jtl-visible");
      overlay.captionWindow?.render([]);
      delete overlay.dataset.expiresAt;
      delete overlay.dataset.state;
      if(lastSubtitleKey)setUi(overlay,'','title');
    }
    lastSubtitleKey = "";
    subtitleVisible=false;
    updateNativeVisibility();
    return;
  }
  const overlay = installSubtitleOverlay();
  if (!overlay) return;
  subtitleVisible=true;
  updateNativeVisibility();
  if(overlay.dataset.expiresAt!==String(expiresAt))overlay.dataset.expiresAt=expiresAt;
  if(group){
    if(lastSubtitleKey)setUi(overlay,'','title');
    lastSubtitleKey='';
    delete overlay.dataset.state;
    overlay.captionWindow.render(rows);
    overlay.classList.toggle('jtl-visible',true);
    return;
  }
  const key=JSON.stringify([item.id,item.original,item.translated,item.provisional,item.pending,item.failed,item.error,item.sourceLanguage,item.targetLanguage]);
  if (key === lastSubtitleKey) return;
  lastSubtitleKey = key;
  overlay.captionWindow.render([item]);
  overlay.dataset.state=item.provisional?'provisional':'final';
  setUi(overlay, item.provisional ? '暫定字幕，句尾會校正' : '已確認字幕', 'title');
  overlay.classList.toggle("jtl-visible", subtitleVisible);
}
async function pollSubtitles() {
  if (window.top !== window || !captionContextValid()) return;
  if (document.hidden) {
    if(subtitleOverlay?.isConnected===false)discardSubtitleOverlay();
    return;
  }
  const epoch=++pollEpoch;
  try {
    const data = await runtimeMessage({type: "subtitles"});
    if (!captionContextValid() || epoch !== pollEpoch || !acceptSubtitleRevision(data,true)) return;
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
    renderSubtitle(data.running ? data.items?.at(-1) : null);
  } catch {captionContextValid();}
}
function acceptSubtitleRevision(message,fromPoll=false){
 if(!subtitleLease.acceptView(message))return false;
 if(nativeResetPending||nativeNavigating)return false;
 if(!Number.isSafeInteger(message.nativeRevision))return true;
 if(!captionRunning||message.nativeRevision>nativeRevision||(fromPoll&&message.running===false)){
  if(message.nativeRevision!==nativeRevision){lastNativeCaption='';nativeNotifiedAt=0;}
  nativeRevision=message.nativeRevision;
 }
 return nativeRevision===message.nativeRevision;
}
chrome.runtime.onMessage.addListener(message => {
  if (message.type === "subtitle-update" && window.top === window && captionContextValid() && acceptSubtitleRevision(message)) {
    pollEpoch++;
    activeCaptionInput=message.captionInput||'auto';
    nativeCaptionsAllowed=message.nativeCaptions!==false;
    if (typeof message.running === 'boolean') setCaptionRunning(message.running);
    renderSubtitle(message.running===false ? null : message.item);
  }
});

function editableText(box) {
  return (box.innerText ?? box.textContent ?? "").trim();
}

async function replaceEditable(box, text, source, valid) {
  const doc = box.ownerDocument || document;
  const view = doc.defaultView || window;
  box.focus();
  const selection = view.getSelection();
  if (!valid() || doc.activeElement !== box || !selection || editableText(box) !== source || composingComposers.has(box)) return false;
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
const composerRevisions = new WeakMap();
function installComposerButton(boxes) {
  // Comment editors are created lazily for watch pages, Shorts and replies.
  for (const box of boxes) {
    const previous = composerControls.get(box);
    if (previous?.isConnected) continue;
    const controls = document.createElement("div");
    controls.className = "jtl-composer-controls";
    controls.setAttribute('data-vlr', '');
    siteControls.add(controls);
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
      const edited = () => composerRevisions.set(box, (composerRevisions.get(box) || 0) + 1);
      box.addEventListener("input",edited,true);
      box.addEventListener("compositionstart",()=>{composingComposers.add(box);edited();},true);
      box.addEventListener("compositionend",()=>{composingComposers.delete(box);edited();},true);
    }
    let appliedDraft;
    button.addEventListener("click", async () => {
      if (button.disabled || !websiteTextOptInEnabled || !box.isConnected || !controls.isConnected ||
          composerControls.get(box) !== controls) return;
      if (composingComposers.has(box)) {setUi(status, '請先完成輸入法選字。');return;}
      const text = editableText(box), epoch = textEpoch, revision = composerRevisions.get(box);
      const current = () => websiteTextOptInEnabled && epoch===textEpoch && box.isConnected &&
        controls.isConnected && composerControls.get(box)===controls;
      const unchanged = () => revision===composerRevisions.get(box) && editableText(box)===text;
      if (!text) { setUi(status, '請先輸入留言。'); return; }
      if (text === appliedDraft) return;
      button.disabled = true;
      const focused = document.activeElement;
      preview.hidden = true;
      setUi(status, '翻譯中…');
      try {
        const result = await runtimeMessage({type:'make-draft',text,direction:direction('type')});
        if (!current()) return;
        if(!unchanged()){setUi(status, '原文已修改，請重新翻譯');return;}
        if(composingComposers.has(box)){setUi(status, '請先完成輸入法選字。');return;}
        if (!result?.draft?.trim()) throw new Error("沒有收到譯文");
        preview.value = result.draft;
        const inserted = (document.activeElement===focused || document.activeElement===box) &&
          await replaceEditable(box, result.draft, text, () => current() && unchanged());
        if (!current()) return;
        if (inserted) appliedDraft = editableText(box);
        preview.hidden = inserted;
        setUi(status, inserted ? '已放入譯文，確認後自行送出' : '留言框未接受譯文；請複製下方草稿後貼入。');
      } catch (error) {
        if (!current()) return;
        setUi(status, !unchanged() ? '原文已修改，請重新翻譯' : error?.message === 'TRANSLATION_DISABLED' ? '請在 VocaLume 桌面 App 開啟翻譯。' : '翻譯失敗，請再試一次。');
      } finally { button.disabled = false; }
    });
    controls.translateKey = event=>{
      if(!websiteTextOptInEnabled||!controls.isConnected||button.disabled||event.key!=="Tab"||event.shiftKey||event.ctrlKey||event.altKey||event.metaKey||event.isComposing||event.keyCode===229||composingComposers.has(box))return;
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

function setWebsiteText(enabled,resuming=false){
 enabled=enabled&&extensionOn&&translateOn;
 websiteTextOptInEnabled=enabled;textEpoch++;translated=new WeakMap();
 pageWork?.sync();
 if(!enabled){
  for(const task of translationQueue.splice(0))task.reject(new Error('TRANSLATION_DISABLED'));
  inFlight.clear();cache.clear();
 }
 if(!enabled)removeSiteUi();
 else if(resuming){
  if(window.top===window)installCommentButtons(domChanges.select(undefined,commentSelector));
  installComposerButton(domChanges.select(undefined,composerSelector));
 }else scan();
}
initialAccess.load((s,resuming)=>{
 translateOn=s.translationEnabled!==false;extensionOn=s.extensionEnabled!==false;optedIn=s.websiteTextOptInEnabled===true;
 chatColors.update(s.chatTranslationColor);
 streamerChatMode=s.streamerChatMode === true;
 languageSettings={...languageSettings,...(s.languageSettings||{})};
 setWebsiteText(optedIn,resuming);
 if(extensionOn&&window.top===window && s.captionsHidden===false)void pollSubtitles();
});
pageWork=domChanges.observe(scan, {
 extraUi: domChanges.readerUi,
 attributeFilter: domChanges.sourceAttributes,
 active: () => websiteTextOptInEnabled && !contextInvalid && !document.hidden,
 onSourceRemoved(element) {
   // A virtual list can remove just the source span and leave its siblings.
   // Only touch this source's controls. Never search through a removed tree.
   const line = anchorLines.get(element);
   const previous = commentButtons.get(element);
   if (!line && !previous) return;
   if (element.isConnected &&
       (!line || line.parentElement === element.parentElement) &&
       (!previous || previous.action.parentElement === element.parentElement)) return;
   if (previous) { previous.action.remove(); commentButtons.delete(element); }
   forgetLine(element);
 }
});
document.addEventListener("focusin", event => {
  if (!websiteTextOptInEnabled || contextInvalid) return;
  const box=event.target?.closest?.(composerSelector);
  if(box)installComposerButton([box]);
});
if (window.top === window) {
 document.addEventListener('yt-navigate-start',()=>{
  textEpoch++;translated=new WeakMap();currentTitle=undefined;
  // YouTube may reuse the exact same comment, chat and editor nodes.
  // Detach our actions and lines without touching the author's draft.
  for(const task of translationQueue.splice(0))task.reject(new Error('留言已離開畫面'));
  inFlight.clear();cache.clear();
  removeSiteUi();
  nativeNavigating=true;
  resetCaptionTimeline();
 });
 document.addEventListener('yt-navigate-finish',()=>{
  nativeNavigating=false;
  readNativeCaption();
  if(!captionRunning)void pollSubtitles();
  scan();
 });
 document.addEventListener('seeking',event=>{if(event.target===document.querySelector('#movie_player video'))resetCaptionTimeline();},true);
 document.addEventListener('seeked',event=>{if(event.target===document.querySelector('#movie_player video'))readNativeCaption();},true);
 document.addEventListener('fullscreenchange',()=>{if(captionContextValid()&&subtitleOverlay)installSubtitleOverlay();});
 document.addEventListener('visibilitychange',()=>{
  pollEpoch++;
  if(document.hidden){renderSubtitle(null);return;}
  void pollSubtitles();scan();
 });
} else {
 // The live chat can run in its own frame. Its observer disconnects while
 // hidden, so the top document's scan cannot recover those missed rows.
 document.addEventListener('visibilitychange',()=>{ if(!document.hidden)scan(); });
}

})();
