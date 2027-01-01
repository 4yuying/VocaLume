import {cleanYoutubeGlossary,isYoutubeChannelId,parseYoutubeGlossary,youtubeGlossaryKey} from './youtube-glossary.mjs';
import {API_PROVIDERS,selectedApi,apiProfile,apiEndpoint,apiSettingsUpdate,validateApiProfile} from './cloud-api.mjs';
import {captureStatus} from './capture-status.mjs';
import {translateUiText} from './ui-language.mjs';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const panels = ['text', 'speech', 'settings'];
let activePanel = 'text';
const languageOptions = [
  ['ja', '日文'], ['en', '英文'], ['zh', '繁體中文'], ['ko', '韓文'],
  ['es', '西班牙文'], ['fr', '法文'], ['de', '德文'], ['pt', '葡萄牙文'],
  ['it', '義大利文'], ['ru', '俄文'], ['th', '泰文'], ['vi', '越南文'],
  ['id', '印尼文'], ['ar', '阿拉伯文'],
];
// Cantonese uses the desktop speech pipeline. Never offer it to the browser
// recognizer, CC/text tools, or a public text provider as if it were Mandarin.
const spokenOptions = [...languageOptions, ['yue', '廣東話（本機 App）']];
const choicesFor = id => id === 'speechSource' || id === 'speechTarget' ? spokenOptions : languageOptions;
const languageLabel = value => spokenOptions.find(([code]) => code === value)?.[1] || value;
const languageDefaults = {readSource: 'ja', readTarget: 'zh', typeSource: 'zh', typeTarget: 'ja', speechSource: 'ja', speechTarget: 'zh', syncTextLanguages: true};
const languageIds = Object.keys(languageDefaults);
const defaults = {sourceFont: 'auto', translatedFont: 'auto', japaneseColor: '#ffffff', chineseColor: '#ffffff', fontSize: 22, showOutline: true, outlineColor: '#000000', outlineWidth: 1, captionOpacity: 100, backgroundColor: '#000000', backgroundOpacity: 60, position: 6, hideOnHover: false, holdSeconds: 3, captionMode: 'realtime', captionInput: 'auto', speechToneMode: 'off'};
const controls = Object.keys(defaults);
const appearanceControls = ['sourceFont', 'translatedFont', 'japaneseColor', 'chineseColor', 'fontSize', 'showOutline', 'outlineColor', 'outlineWidth', 'captionOpacity', 'backgroundColor', 'backgroundOpacity', 'position', 'hideOnHover'];
const checkControls = new Set(['showOutline', 'hideOnHover']);
const numericControls = ['fontSize', 'outlineWidth', 'position', 'holdSeconds', 'backgroundOpacity', 'captionOpacity'];
const dedicatedHosts = ['youtube.com', 'x.com', 'twitter.com', 'bilibili.com', 'tiktok.com', 'twitch.tv', 'facebook.com', 'instagram.com', 'discord.com', 'discordapp.com'];
const isDedicatedHost = host => dedicatedHosts.some(domain => host === domain || host.endsWith('.' + domain));
let currentSiteHost = '';
let supportedTab = false;
let popupTabId, playbackSession, playbackRevision = 0, playbackWriting = false;
let initialized = false;
let navigated = false;
let healthReady = false;
let lastHealth = {};
let refreshing = false;
let pendingAction = '';
let actionError = '';
let connectionError = '';

function feedback(message, state = 'saved') {
  $('#languageStatus').textContent = message;
  $('footer').dataset.state = state;
}
function listen(selector, event, callback) {
  $(selector).addEventListener(event, (...args) => {
    Promise.resolve().then(() => callback(...args)).catch(error => feedback(`尚未完成：${error.message}`, 'error'));
  });
}
async function savePreferences(values, message = '已儲存設定') {
  await chrome.storage.local.set(values);
  feedback(message);
}
function send(message) {
  return new Promise((resolve, reject) => chrome.runtime.sendMessage(message, reply => {
    const error = chrome.runtime.lastError?.message || (!reply?.ok && reply?.error);
    if (error || !reply?.ok) reject(new Error(error || '無法連線，請重新開啟擴充功能再試'));
    else resolve(reply.text);
  }));
}


const glossaryScope = $('#youtubeGlossaryScope');
const glossaryEditor = $('#youtubeGlossaryTerms');
const glossaryFrom = $('#youtubeGlossaryFrom');
const glossaryTo = $('#youtubeGlossaryTo');
for (const control of [glossaryFrom, glossaryTo]) {
  for (const [value, label] of spokenOptions) control.add(new Option(label, value));
}
const currentGlossaryKey = () => youtubeGlossaryKey(glossaryScope.value, glossaryFrom.value + '-' + glossaryTo.value);
const glossarySave = $('#saveYoutubeGlossary');
const glossaryStatus = $('#youtubeGlossaryStatus');
async function loadYoutubeGlossary() {
  const key = currentGlossaryKey();
  glossaryEditor.disabled = glossarySave.disabled = true;
  if (glossaryFrom.value === glossaryTo.value) {
    glossaryEditor.value = '';
    glossaryStatus.textContent = '請選擇兩種不同的語言。';
    return;
  }
  const saved = await chrome.storage.local.get(key);
  if (currentGlossaryKey() !== key) return;
  glossaryEditor.value = cleanYoutubeGlossary(saved[key]).map(({source, target}) => source + ' → ' + target).join('\n');
  glossaryEditor.disabled = glossarySave.disabled = false;
  glossaryStatus.textContent = '';
}
let glossaryInitialized = false;
listen('#youtubeGlossary', 'toggle', async () => {
  if (!$('#youtubeGlossary').open || glossaryInitialized) return;
  glossaryInitialized = true;
  glossaryFrom.value = $('#speechSource').value || 'ja';
  glossaryTo.value = $('#speechTarget').value || 'zh';
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  if (Number.isInteger(tab?.id) && /^https:\/\/www\.youtube\.com\//u.test(tab.url || '')) {
    const owner = await chrome.tabs.sendMessage(tab.id, {type: 'youtube-channel-context'}, {frameId: 0}).catch(() => null);
    if (isYoutubeChannelId(owner?.channelId)) {
      glossaryScope.add(new Option(owner.label || owner.channelId, owner.channelId));
      glossaryScope.value = owner.channelId;
      $('#youtubeGlossaryChannel').hidden = true;
    }
  }
  await loadYoutubeGlossary();
});
for (const control of ['#youtubeGlossaryScope', '#youtubeGlossaryFrom', '#youtubeGlossaryTo']) {
  listen(control, 'change', loadYoutubeGlossary);
}
listen('#saveYoutubeGlossary', 'click', async () => {
  let entries;
  try { entries = parseYoutubeGlossary(glossaryEditor.value); }
  catch (error) {
    glossaryStatus.textContent = error.message === 'limit'
      ? '每組詞彙表最多 200 個詞。' : '請用「原文 → 譯文」格式，每個詞最多 80 字。';
    return;
  }
  const key = currentGlossaryKey();
  glossarySave.disabled = glossaryScope.disabled = glossaryFrom.disabled = glossaryTo.disabled = true;
  try {
    if (entries.length) await chrome.storage.local.set({[key]: entries});
    else await chrome.storage.local.remove(key);
    glossaryStatus.textContent = '已儲存詞彙。';
  } finally {
    glossarySave.disabled = glossaryScope.disabled = glossaryFrom.disabled = glossaryTo.disabled = false;
  }
});

function showPanel(name, {focus = false, remember = true} = {}) {
  const selected = panels.includes(name) ? name : 'text';
  activePanel = selected;
  for (const panel of panels) {
    const active = panel === selected;
    $(`#panel-${panel}`).hidden = !active;
    $(`#tab-${panel}`).setAttribute('aria-selected', String(active));
    $(`#tab-${panel}`).tabIndex = active ? 0 : -1;
  }
  $('#textControls').hidden = selected !== 'text';
  renderSpeech();
  $('.workspace').scrollTop = 0;
  if (focus) $(`#tab-${selected}`).focus();
  if (remember) {
    navigated = true;
    chrome.storage.local.set({popupPanel: selected}).catch(() => feedback('無法記住目前分頁，請稍後再試', 'error'));
  }
}
for (const tab of $$('[role="tab"]')) {
  tab.addEventListener('click', () => showPanel(tab.dataset.panel));
  tab.addEventListener('keydown', event => {
    const index = panels.indexOf(tab.dataset.panel);
    const next = {ArrowRight: (index + 1) % panels.length, ArrowLeft: (index + panels.length - 1) % panels.length, Home: 0, End: panels.length - 1}[event.key];
    if (next === undefined) return;
    event.preventDefault();
    showPanel(panels[next], {focus: true});
  });
}
listen('#openAppearance', 'click', () => {
  showPanel('settings', {focus: true});
});

for (const id of languageIds.filter(id => id !== 'syncTextLanguages')) {
  for (const [value, label] of choicesFor(id)) {
    const name = id === 'speechSource' && value === 'zh' ? '國語' : label;
    $('#' + id).add(new Option(name, value));
  }
}
function applySync() {
  const synced = $('#syncTextLanguages').checked;
  $('#typeSource').disabled = synced;
  $('#typeTarget').disabled = synced;
  $('[data-swap="type"]').disabled = synced;
  $('#typingLanguages').hidden = synced;
  if (synced) {
    $('#typeSource').value = $('#readTarget').value;
    $('#typeTarget').value = $('#readSource').value;
  }
  $('#syncSummary').textContent = synced
    ? `${languageLabel($('#typeSource').value)} → ${languageLabel($('#typeTarget').value)}`
    : '';
  $('#writingOptions').hidden = $('#typeSource').value !== 'zh' || $('#typeTarget').value !== 'ja';
}
async function saveLanguages(speech) {
  applySync();
  paintLabels();
  if (speech) return saveSpeech('languageSettings');
  const value = Object.fromEntries(languageIds.map(id => [id, id === 'syncTextLanguages' ? $('#' + id).checked : $('#' + id).value]));
  let invalid = false;
  for (const prefix of ['read', 'type']) {
    const same = value[prefix + 'Source'] === value[prefix + 'Target'];
    for (const suffix of ['Source', 'Target']) $('#' + prefix + suffix).setAttribute('aria-invalid', String(same));
    invalid ||= same;
  }
  if (invalid) {
    feedback('兩種語言須不同，尚未儲存。', 'error');
    return;
  }
  // Unrelated text edits must never commit a pending speech direction.
  await editStyle(async () => {
    const {languageSettings} = await chrome.storage.local.get('languageSettings');
    for (const key of ['speechSource', 'speechTarget']) value[key] = languageSettings?.[key] ?? languageDefaults[key];
    await savePreferences({languageSettings: value}, '語言已儲存；語音於下次開始時套用');
  });
}
for (const id of languageIds) listen('#' + id, 'change', () => saveLanguages(id.startsWith('speech')));
for (const button of $$('[data-swap]')) {
  button.addEventListener('click', () => {
    if (button.disabled || !initialized) return;
    const prefix = button.dataset.swap;
    const source = $('#' + prefix + 'Source');
    const target = $('#' + prefix + 'Target');
    [source.value, target.value] = [target.value, source.value];
    saveLanguages(prefix === 'speech').catch(error => feedback(`語言尚未儲存：${error.message}`, 'error'));
  });
}

function renderTextAccess() {
  const enabled = $('#websiteText').checked;
  const dedicated = isDedicatedHost(currentSiteHost);
  $('#currentSiteSection').hidden = supportedTab && dedicated;
  $('#currentSiteControl').hidden = !supportedTab || dedicated;
  $('#currentSiteTranslation').disabled = !supportedTab || dedicated;
  $('#currentSiteLabel').textContent = `允許 ${currentSiteHost} 翻譯`;
  $('#currentSiteHint').textContent = supportedTab ? '' : '請先打開要翻譯的網站，再點 VocaLume。';
  $('#streamerChatMode').disabled = !enabled;
}
async function loadCurrentSiteAccess() {
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  let url;
  try { url = new URL(tab?.url || ''); } catch { /* Internal pages have no usable URL. */ }
  popupTabId = tab?.id;
  supportedTab = Boolean(url && ['http:', 'https:'].includes(url.protocol));
  currentSiteHost = supportedTab ? url.hostname.toLowerCase() : '';
  const {genericSiteAccess = {}} = await chrome.storage.local.get('genericSiteAccess');
  $('#currentSiteTranslation').checked = supportedTab && (isDedicatedHost(currentSiteHost) || genericSiteAccess[currentSiteHost] === true);
  renderTextAccess();
  renderSpeech();
}
function renderChatColor(value) {
  const input = $('#chatTranslationColor');
  const custom = typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value);
  input.value = custom ? value : '#98c5ff';
  input.dataset.inherit = String(!custom);
  $('#resetChatColor').disabled = !custom;
}
async function saveChatColor(color) {
  try {
    await savePreferences({chatTranslationColor: color});
    renderChatColor(color);
  } catch (error) {
    renderChatColor((await chrome.storage.local.get('chatTranslationColor')).chatTranslationColor);
    throw error;
  }
}
listen('#chatTranslationColor', 'change', () => saveChatColor($('#chatTranslationColor').value));
listen('#resetChatColor', 'click', () => saveChatColor(null));

listen('#streamerChatMode', 'change', async () => {
  const chosen = $('#streamerChatMode').checked;
  try { await savePreferences({streamerChatMode: chosen}); }
  catch (error) { $('#streamerChatMode').checked = !chosen; throw error; }
});
listen('#websiteText', 'change', async () => {
  const chosen = $('#websiteText').checked;
  try { await savePreferences({websiteTextOptInEnabled: chosen}, chosen ? '網站文字翻譯已開啟' : '已關閉網站翻譯'); }
  catch (error) { $('#websiteText').checked = !chosen; throw error; }
  finally { renderTextAccess(); }
});
listen('#currentSiteTranslation', 'change', async () => {
  if (!currentSiteHost || isDedicatedHost(currentSiteHost)) return;
  const chosen = $('#currentSiteTranslation').checked;
  try {
    const {genericSiteAccess = {}} = await chrome.storage.local.get('genericSiteAccess');
    const next = {...genericSiteAccess};
    if (chosen) next[currentSiteHost] = true;
    else delete next[currentSiteHost];
    await savePreferences({genericSiteAccess: next});
  } catch (error) { $('#currentSiteTranslation').checked = !chosen; throw error; }
  finally { renderTextAccess(); }
});

const fontChoices = globalThis.VocaLumeCaptionFonts;
const fontIds = ['sourceFont', 'translatedFont'];
for (const id of fontIds) {
  for (const [value, label] of fontChoices.options) $('#' + id).add(new Option(label, value));
  listen('#' + id + 'Name', 'input', () => saveSettings([id]));
}
for (const face of fontChoices.suggestions) $('#captionFontNames').append?.(new Option(face, face));
function selectFont(id, choice) {
  const name = fontChoices.localName(choice);
  $('#' + id).value = name === undefined ? fontChoices.normalize(choice) : 'local:';
  $('#' + id + 'Name').value = name ?? '';
}
function subtitleValues() {
  const settings = Object.fromEntries(controls.map(id => [id, checkControls.has(id) ? $('#' + id).checked : numericControls.includes(id) ? Number($('#' + id).value) : $('#' + id).value]));
  for (const id of fontIds) {
    if (settings[id] !== 'local:') continue;
    const choice = 'local:' + $('#' + id + 'Name').value;
    settings[id] = fontChoices.valid(choice) ? choice : 'local:';
  }
  return settings;
}
function paintLabels() {
  const value = subtitleValues();
  const preview = $('#captionPreview');
  const outline = value.showOutline && value.outlineWidth > 0;
  preview.style.backgroundColor = value.backgroundColor + Math.round(value.backgroundOpacity * 2.55).toString(16).padStart(2, '0');
  $('#outlineColor').disabled = !value.showOutline;
  $('#outlineWidth').disabled = !value.showOutline;
  preview.style.webkitTextStroke = outline ? `0.4px ${value.outlineColor}` : '0 transparent';
  const radius = Math.min(4, Math.max(0, value.outlineWidth)) + 'px';
  preview.style.textShadow = outline ? [`-${radius} -${radius}`, `${radius} -${radius}`, `-${radius} ${radius}`, `${radius} ${radius}`]
    .map(offset => `${offset} 1px ${value.outlineColor}`).join(', ') : 'none';
  preview.style.opacity = value.captionOpacity / 100;
  preview.style.bottom = value.position + '%';
  preview.style.fontSize = Math.min(26, value.fontSize) + 'px';
  let showHint = false;
  for (const [id, line, lang] of [['sourceFont', '#previewJa', '#speechSource'], ['translatedFont', '#previewZh', '#speechTarget']]) {
    const input = $('#' + id + 'Name');
    input.hidden = $('#' + id).value !== 'local:';
    input.setAttribute('aria-invalid', String(!input.hidden && !fontChoices.valid('local:' + input.value)));
    showHint ||= !input.hidden;
    $(line).lang = fontChoices.language($(lang).value);
    $(line).style.fontFamily = fontChoices.family(value[id], $(lang).value) || '';
  }
  $('#captionFontHint').hidden = !showHint;
  $('#previewJa').style.color = value.japaneseColor;
  $('#previewZh').style.color = value.chineseColor;
  for (const [id, suffix] of [['captionOpacity', '%'], ['backgroundOpacity', '%'], ['holdSeconds', ' 秒'], ['fontSize', ' px'], ['outlineWidth', ' px']]) $('#' + id + 'Value').textContent = value[id] + suffix;
}
const pendingStyle = new Map();
let styleQueue = Promise.resolve();
function editStyle(operation) {
  // All popup views share the extension origin. Hold the lock only across
  // the read and write. Legacy environments still serialize this view.
  const locks = globalThis.navigator?.locks;
  if (locks?.request) return locks.request('vocalume.subtitleSettings', operation);
  const result = styleQueue.then(operation);
  styleQueue = result.catch(() => {});
  return result;
}
let savedStyle = defaults;
function restoreControl(id) {
  const value = savedStyle[id];
  if (checkControls.has(id)) $('#' + id).checked = value === true;
  else if (fontIds.includes(id)) selectFont(id, value);
  else if (id === 'captionMode') $('#captionMode').value = value === 'record' ? 'record' : 'realtime';
  else $('#' + id).value = value;
}
function renderSubtitles(raw, previous) {
  savedStyle = {...defaults, ...raw};
  for (const id of controls) {
    if (speechEdits.has(id) || pendingStyle.has(id) || (previous && previous[id] === raw?.[id])) continue;
    restoreControl(id);
  }
  if (!['auto','audio','player','youtube'].includes($('#captionInput').value)) $('#captionInput').value = 'auto';
  paintLabels();
  renderCaptionModeHint();
  if (initialized && (!previous || previous.captionInput !== raw?.captionInput)) renderEngine();
}
async function saveSettings(ids) {
  paintLabels();
  const values = subtitleValues();
  const edit = Object.fromEntries(ids.map(id => [id, values[id]]));
  for (const id of ids) pendingStyle.set(id, edit);
  if (edit.captionMode) renderSpeech();
  try {
    await editStyle(async () => {
      const {subtitleSettings} = await chrome.storage.local.get(['subtitleSettings']);
      savedStyle = {...defaults, ...subtitleSettings};
      await savePreferences({subtitleSettings: {...subtitleSettings, ...edit}});
      savedStyle = {...savedStyle, ...edit};
    });
  } catch (error) {
    // A rejected write must not leave the preview ahead of the playing tab.
    for (const id of ids) if (pendingStyle.get(id) === edit) restoreControl(id);
    paintLabels();
    throw error;
  } finally {
    for (const id of ids) if (pendingStyle.get(id) === edit) pendingStyle.delete(id);
    if (edit.captionMode) renderSpeech();
  }
}
for (const id of controls) listen('#' + id, 'input', () => id === 'captionInput' ? saveSpeech(id) : saveSettings([id]));
listen('#reset', 'click', async () => {
  for (const id of appearanceControls) {
    if (checkControls.has(id)) $('#' + id).checked = defaults[id];
    else if (fontIds.includes(id)) selectFont(id, defaults[id]);
    else $('#' + id).value = defaults[id];
  }
  await saveSettings(appearanceControls);
});

const speechHint = document.createElement('p');
speechHint.id = 'speechCompatibility';
speechHint.className = 'feedback';
speechHint.setAttribute('role', 'status');
speechHint.hidden = true;
$('#engineOptions').before?.(speechHint);
const speechEdits = new Map();
let speechWrites = 0, speechFailed = false;
function speechRoute(source = $('#speechSource').value, target = $('#speechTarget').value,
    mode = $('#engineMode').value, input = $('#captionInput').value) {
  const desktop = mode === 'desktop';
  const yue = source === 'yue' || target === 'yue';
  const compatible = desktop && ['auto', 'audio', 'player'].includes(input);
  const problem = source === target ? '兩種語言須不同，尚未儲存。'
    : yue && !compatible ? '廣東話須使用桌面 App。字幕來源請選自動、語音辨識或僅影片聲音，不支援 YouTube CC。' : '';
  return {source, target, desktop, input, yue, compatible, problem};
}
function speechBlocked() {
  return !masterOn || Boolean(speechRoute().problem || speechWrites || profileWrites || speechEdits.size || pendingStyle.has('captionMode'));
}
function renderEngine() {
  const {desktop, input, yue, compatible, problem, source, target} = speechRoute();
  $('#engineSummary').textContent = desktop ? '翻譯方式 · 本機 App' : '翻譯方式 · 瀏覽器';
  $('#desktopSettings').hidden = !desktop;
  const browserAudio = !desktop && input !== 'youtube';
  $('#browserSpeechOptions').hidden = !browserAudio;
  $('#speechToneMode').disabled = !desktop;
  // Allow recovery from old incompatible preferences without changing their values.
  for (const [id, code, blocked] of [
    ['speechSource', 'yue', !compatible], ['speechTarget', 'yue', !compatible],
    ['engineMode', 'browser', yue], ['captionInput', 'youtube', yue]
  ]) {
    const select = $('#' + id);
    const option = Array.from(select.options).find(item => item.value === code);
    if (option) {
      option.disabled = blocked && select.value !== code;
      if (code === 'yue') option.title = compatible ? '' : '廣東話字幕請選本機 App 與音訊收音。';
    }
    const invalid = id === 'engineMode' ? yue && !desktop : id === 'captionInput' ? yue && input === 'youtube'
      : source === target || (select.value === 'yue' && !compatible);
    select.setAttribute('aria-invalid', String(invalid));
    select.setAttribute('aria-describedby', speechHint.id);
  }
  const note = problem || (speechFailed ? '語音設定未儲存，請再調整一次以重試。'
    : yue ? '廣東話使用桌面 App 收音，選自動時會使用語音辨識。要改用瀏覽器或 YouTube CC，請先換語言。'
    : browserAudio && source === 'ko' ? '韓文優先使用 Zipformer，無法使用時才會套用 Whisper 設定。' : '');
  speechHint.hidden = !note;
  speechHint.textContent = note;
  if (initialized) renderSpeech();
}

// A legacy browser + CC + Cantonese combination may need two edits. Commit
// only fields the user touched, together, once the direction is usable.
async function saveSpeech(key) {
  if (!initialized) return;
  const {source, target, input, problem} = speechRoute();
  speechEdits.set(key, key === 'languageSettings' ? {speechSource: source, speechTarget: target}
    : key === 'captionInput' ? input : $('#engineMode').value);
  speechFailed = false;
  if (problem) {
    renderEngine();
    feedback(problem, 'error');
    return;
  }
  const draft = new Map(speechEdits);
  speechWrites++;
  renderEngine();
  try {
    await editStyle(async () => {
      const saved = await chrome.storage.local.get(['languageSettings', 'subtitleSettings', 'speechMode']);
      const update = {};
      if (draft.has('speechMode')) update.speechMode = draft.get('speechMode');
      if (draft.has('captionInput')) update.subtitleSettings = {...saved.subtitleSettings, captionInput: draft.get('captionInput')};
      if (draft.has('languageSettings')) update.languageSettings = {...languageDefaults, ...saved.languageSettings, ...draft.get('languageSettings')};
      // Another popup may have changed an untouched field while this write waited.
      const pair = update.languageSettings ?? saved.languageSettings;
      const mode = update.speechMode ?? saved.speechMode ?? 'browser';
      const capture = update.subtitleSettings?.captionInput ?? saved.subtitleSettings?.captionInput;
      const route = speechRoute(pair?.speechSource ?? languageDefaults.speechSource,
        pair?.speechTarget ?? languageDefaults.speechTarget, mode,
        ['audio', 'player', 'youtube'].includes(capture) ? capture : 'auto');
      if (route.problem) throw new Error(route.problem);
      await savePreferences(update, key === 'languageSettings' ? '語言已儲存；語音於下次開始時套用' : '翻譯方式已儲存；下次開始時套用');
    });
    for (const [id, value] of draft) if (speechEdits.get(id) === value) speechEdits.delete(id);
    speechFailed = false;
  } catch {
    speechFailed = true;
    feedback('語音設定未儲存，請再調整一次以重試。', 'error');
  } finally {
    speechWrites--;
    renderEngine();
  }
}
listen('#engineMode', 'change', () => saveSpeech('speechMode'));
listen('#writingStyle', 'change', () => savePreferences({writingStyle: $('#writingStyle').value}));
let savedBrowserProfile = 'default', profileWrites = 0;
function renderBrowserProfile(value) {
  savedBrowserProfile = value === 'small-fp16' ? 'small-fp16' : 'default';
  if (!profileWrites) $('#browserSpeechProfile').value = savedBrowserProfile;
}
listen('#browserSpeechProfile', 'change', async () => {
  if (!initialized) return;
  const profile = $('#browserSpeechProfile').value;
  profileWrites++;
  renderSpeech();
  try {
    await editStyle(async () => {
      // Another popup may have committed a choice before its change event arrives.
      const saved = await chrome.storage.local.get('browserSpeechProfile');
      renderBrowserProfile(saved.browserSpeechProfile);
      await savePreferences({browserSpeechProfile: profile}, '已儲存 Whisper 辨識設定，下次使用時套用');
      renderBrowserProfile(profile);
    });
  } finally {
    profileWrites--;
    if (!profileWrites) $('#browserSpeechProfile').value = savedBrowserProfile;
    renderSpeech();
  }
});

function showPlayback(level) {
  $('#playbackLevel').value = String(level);
  $('#playbackValue').textContent = level + '%';
  $('#playbackToggle').textContent = level === 0 ? '取消靜音' : '靜音';
}
function playbackAvailable() {
  return supportedTab && Number.isSafeInteger(popupTabId) && lastHealth.captureTabId === popupTabId &&
    lastHealth.running && !lastHealth.draining && !lastHealth.controlBusy && !pendingAction &&
    !connectionError && ['browser', 'desktop'].includes(lastHealth.captureRole);
}
async function playback(action, level) {
  if (!playbackAvailable()) {
    playbackRevision++;
    playbackSession = undefined;
    playbackWriting = false;
    $('#tabPlayback').hidden = true;
    return;
  }
  const write = action !== 'read';
  if (write ? !playbackSession : playbackWriting) return;
  const revision = ++playbackRevision;
  playbackWriting = write;
  if (action === 'set') showPlayback(level);
  try {
    const state = await send({type: 'tab-playback', action, tabId: popupTabId, session: playbackSession, level});
    if (revision !== playbackRevision || !playbackAvailable()) return;
    playbackSession = state.session;
    showPlayback(state.level);
    $('#tabPlayback').hidden = false;
  } catch {
    if (revision === playbackRevision) {
      playbackSession = undefined;
      $('#tabPlayback').hidden = true;
    }
  } finally {
    if (revision === playbackRevision) playbackWriting = false;
  }
}
listen('#playbackLevel', 'input', e => playback('set', Number(e.target.value)));
listen('#playbackToggle', 'click', () => playback('toggle'));

function desktopHostHint(message) {
  // Only an explicit action can surface this hint. A failed health check cannot identify a missing host.
  if (!/^(?:(?:Specified )?native messaging host not found|No such native application(?::? org\.jtl\.companion)?)\.?$/i.test(message)) return message;
  const nav = globalThis.navigator;
  const platform = nav?.userAgentData?.platform || nav?.platform || '';
  if (!/^Linux(?:\s|$)/i.test(platform) || /\b(?:Android|CrOS)\b/i.test(nav?.userAgent || '')) return message;
  const {desktop, yue} = speechRoute();
  if (!desktop) return message;
  return !yue && chrome.offscreen?.hasDocument && chrome.tabCapture?.getMediaStreamId
    ? `${message} 可單獨使用桌面 App，或切到瀏覽器模式。瀏覽器模式的文字翻譯需要網路。`
    : `${message} 請單獨使用桌面 App。`;
}
function speechError(message) {
  // A start request can fail before the offscreen worker exists.
  if (/\\|(?:^|[\s'":：=(])\/\S/.test(message)) return '語音模型發生錯誤';
  return speechRoute().yue && message === '請更新桌面 App 或改用瀏覽器語音辨識。'
    ? '如要只轉錄廣東話字幕，請更新 VocaLume 桌面 App。' : message;
}
function renderCaptionModeHint() {
  // The recording queue and offscreen worker keep their mode for the whole session.
  const hint = $('#captionModeHint');
  const hidden = !lastHealth.running || !lastHealth.captionMode || lastHealth.captionMode === $('#captionMode').value;
  if (hint.hidden === hidden) return;
  hint.hidden = hidden;
  hint.textContent = hidden ? '' : '下次開始收音時套用';
}
function renderSpeech() {
  renderCaptionModeHint();
  void playback('read');
  const d = lastHealth;
  const busy = Boolean(pendingAction || d.controlBusy || d.draining);
  $('#speechDock').hidden = activePanel !== 'speech' && !d.running && !busy && !actionError;
  const error = speechError(actionError || connectionError || d.lastError);
  const starting = pendingAction === 'start' && d.controlBusy && d.controlAction === 'start'
    ? captureStatus(d).replace(/^●\s*/, '') : '正在啟動字幕…';
  const message = pendingAction ? (pendingAction === 'start' ? starting : '正在停止收音…')
    : error ? `提示：${actionError && !d.running ? desktopHostHint(error) : error}`
    : !masterOn && !d.running && !busy ? '已停止'
    : !supportedTab && !d.running && !d.draining ? '請回到影片或直播分頁，再開啟 VocaLume。'
    : !healthReady ? '正在確認字幕狀態…'
    : captureStatus(d).replace(/^●\s*/, '');
  $('#status').textContent = message;
  $('#captureDot').dataset.state = error ? 'error' : d.running || busy ? 'active' : 'idle';
  $('#start').disabled = !initialized || speechBlocked() || !healthReady || !supportedTab || Boolean(d.running) || busy;
  $('#start').textContent = pendingAction === 'start' || (d.controlBusy && d.controlAction === 'start') ? '正在啟動…' : d.running ? '語音字幕運行中' : d.draining ? '正在完成剩餘字幕…' : '開始語音字幕';
  $('#stop').hidden = !d.running && !busy;
  $('#start').hidden = Boolean(d.running) && !busy;
  $('#stop').disabled = !d.running || busy;
  $('#retryRecording').disabled = !(d.recordingFailed > 0) || Boolean(d.controlBusy);
  $('#recordingStatus').textContent = `等待翻譯 ${d.recordingPending || 0} 句 · 失敗 ${d.recordingFailed || 0} 句`;
}
function renderDiagnostics(d) {
  const x = d.diagnostics || {};
  const metric = name => { const m = x.metrics?.[name]; return m ? `${m.p50} / ${m.p95} ms` : '尚無資料'; };
  const delivery = name => { const m = x.deliveryMetrics?.[name]; return m ? `${m.p50} / ${m.p95} / ${m.p99} ms（${m.count} 句）` : '尚無資料'; };
  const time = value => Number.isFinite(value) && value >= 0 ? `${Math.round(value)} ms` : '尚無資料';
  const model = [x.model || '—', x.dtype, x.cpu && '(CPU)'].filter(Boolean).join(' ');
  const previewsPaused = x.cadenceMs === null || x.performance?.previewsPaused;
  $('#diagnostics').textContent = `音訊：${x.frames || 0} 區塊\n音量 RMS：${(x.level || 0).toFixed(5)}\nVAD 樣本（最多 120）：${x.metrics?.vadMs?.count || 0}\n辨識模型：${model}\n人聲機率：${Math.round((x.probability || 0) * 100)}%\n模型：${x.ready ? '就緒' : '尚未就緒'}\n單段處理（依模式可能不含譯文）：${time(x.decodeMs)}\n最近翻譯：${time(x.translationMs)}\n片段結束到最近譯文：${time(x.chineseLagMs)}\n首段暫定文字 P50/P95：${metric('firstTokenMs')}\n首段處理完成 P50/P95：${metric('firstJapaneseMs')}\n單段處理 P50/P95：${metric('decodeMs')}\n片段結束至開始處理 P50/P95：${metric('queueMs')}\n最近 120 句正式字幕，P50/P95/P99：\n片段結束至最終原文：${delivery('endToSourceMs')}\n最終原文至譯文（含排隊）：${delivery('sourceToTranslationMs')}\n片段結束至最終譯文：${delivery('endToTranslationMs')}\n節能調整：${x.performance?.coolingDown ? '冷卻恢復中' : x.performance?.thermalState || 'unknown'}\n${previewsPaused ? '暫停草稿，優先完成句子' : `草稿間隔 ${x.cadenceMs || 500} ms`}\n記憶體狀態：${({ nominal: '正常', warning: '偏高', critical: '很高', unknown: '未取得' })[x.performance?.memoryPressure] || '未取得'}\n節能略過草稿：${x.previewsSkipped || 0}\n待處理：${x.queueDepth || 0}\n略過過期音訊：${x.dropped || 0}\n不可靠結果：${x.rejected || 0}\n音訊重同步：${x.overruns || 0}${d.lastError ? '\n最近錯誤：' + speechError(d.lastError) : ''}`;
}
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    lastHealth = await send({type: 'health'});
    if (desktopPaused !== !!lastHealth.desktopPaused) {
      desktopPaused = !!lastHealth.desktopPaused;
      translationPower(translationOn);
    }
    healthReady = true;
    connectionError = '';
    renderDiagnostics(lastHealth);
  } catch (error) {
    connectionError = error.message;
    healthReady = false;
    if (desktopPaused) {
      desktopPaused = false;
      translationPower(translationOn);
    }
  }
  finally { refreshing = false; renderSpeech(); }
}
async function controlSpeech(action) {
  if (pendingAction || (action === 'start' && (!initialized || speechBlocked()))) return;
  pendingAction = action;
  actionError = '';
  renderSpeech();
  try {
    if (action === 'start') {
      const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
      if (!tab?.id || !/^https?:\/\//.test(tab.url || '')) throw new Error('請先回到影片或直播分頁');
      if (speechBlocked()) return;
      await send({type: 'subtitle-control', action, tabId: tab.id});
    } else await send({type: 'subtitle-control', action});
  } catch (error) { actionError = error.message; }
  finally { pendingAction = ''; await refresh(); renderSpeech(); }
}
listen('#start', 'click', () => controlSpeech('start'));
listen('#stop', 'click', () => controlSpeech('stop'));
listen('#desktopSettings', 'click', async () => {
  actionError = '';
  try { await send({type: 'desktop-settings'}); feedback('已開啟桌面設定'); }
  catch (error) { actionError = error.message; }
  renderSpeech();
});

let apiSaved = {}, apiSelected = 'auto', apiDirty = false;
const apiDrafts = new Map();
for (const provider of API_PROVIDERS) $('#apiProvider').add(new Option(provider.label, provider.id));
function apiForm() {
  return {provider: apiSelected, model: $('#apiModel').value, baseUrl: $('#apiBaseUrl').value, apiKey: $('#apiKey').value, clearKey: $('#apiClearKey').checked};
}
function canTestApi() {
  if (apiDirty || apiSelected === 'auto') return false;
  try { validateApiProfile(apiProfile(apiSaved, apiSelected)); return true; } catch { return false; }
}
function renderApiProvider() {
  const profile = apiProfile(apiSaved, apiSelected), draft = apiDrafts.get(apiSelected) || profile;
  $('#apiFields').hidden = apiSelected === 'auto';
  $('#apiUrlField').hidden = apiSelected !== 'custom';
  $('#apiModel').value = draft.model || '';
  $('#apiBaseUrl').value = draft.baseUrl || '';
  // Only an unsaved key typed into this provider's own form may be shown as a masked value.
  $('#apiKey').value = apiDrafts.has(apiSelected) ? draft.apiKey || '' : '';
  $('#apiKey').placeholder = profile.apiKey ? '已儲存（留空保留）' : '尚未設定';
  $('#apiClearKey').checked = Boolean(draft.clearKey);
  $('#apiClearLabel').hidden = !profile.apiKey;
  $('#testTranslation').disabled = !canTestApi();
}
async function loadTranslationStatus() {
  apiSaved = await chrome.storage.local.get(['cloudTranslation', 'nvidiaKey', 'openrouterKey']);
  apiSelected = selectedApi(apiSaved);
  $('#apiProvider').value = apiSelected;
  apiDirty = false;
  apiDrafts.clear();
  renderApiProvider();
}
listen('#apiProvider', 'change', () => {
  apiDrafts.set(apiSelected, apiForm());
  apiSelected = $('#apiProvider').value;
  apiDirty = true;
  $('#translationStatus').textContent = '尚未套用，請儲存服務。';
  renderApiProvider();
});
for (const id of ['apiModel', 'apiBaseUrl', 'apiKey', 'apiClearKey']) listen('#' + id, 'input', () => {
  apiDirty = true;
  $('#testTranslation').disabled = true;
  $('#translationStatus').textContent = '尚未套用，請儲存服務。';
});
listen('#saveTranslation', 'click', async () => {
  $('#translationStatus').textContent = '';
  try {
    const form = apiForm(), updated = apiSettingsUpdate(apiSaved, form);
    if (form.provider !== 'auto' && !form.clearKey) {
      const origin = apiEndpoint(apiProfile({cloudTranslation: updated}).baseUrl).origin;
      if (!await chrome.permissions.request({origins: [origin]})) throw new Error('尚未允許連線，設定未變更。可再次儲存並允許此服務。');
    }
    const values = {cloudTranslation: updated};
    const legacyKey = API_PROVIDERS.find(p => p.id === form.provider)?.legacyKey;
    if (form.clearKey && legacyKey) values[legacyKey] = '';
    await savePreferences(values);
    await loadTranslationStatus();
    $('#translationStatus').textContent = form.clearKey ? '已移除金鑰。要使用此服務，請重新填入金鑰。' : '已儲存，下次翻譯套用；桌面語音引擎保持原設定。';
  } catch (error) { $('#translationStatus').textContent = error.message; }
});
listen('#testTranslation', 'click', async () => {
  const provider = apiSelected, revision = apiSaved.cloudTranslation?.revision;
  const stillCurrent = () => !apiDirty && apiSelected === provider && apiSaved.cloudTranslation?.revision === revision;
  $('#testTranslation').disabled = true;
  $('#translationStatus').textContent = '正在測試已儲存的 API…';
  try {
    const result = await send({type: 'translation-provider-test'});
    if (stillCurrent()) $('#translationStatus').textContent = `${result.provider} 連線成功：${result.translated}`;
  } catch (error) { if (stillCurrent()) $('#translationStatus').textContent = error.message; }
  finally { $('#testTranslation').disabled = !canTestApi(); }
});
listen('#exportRecording', 'click', async () => {
  const entries = await send({type: 'recording-export'});
  if (!entries.length) { $('#recordingFeedback').textContent = '還沒有字幕記錄，開始語音字幕後即可累積。'; return; }
  const locale = document.documentElement.lang;
  const missingTranslation = translateUiText('[尚未翻譯]', locale);
  const text = entries.map(entry => new Date(entry.createdAt).toLocaleString(locale) + '\n' + entry.original + '\n' + (entry.translated || missingTranslation)).join('\n\n');
  const url = URL.createObjectURL(new Blob([text], {type: 'text/plain;charset=utf-8'}));
  const a = document.createElement('a');
  a.href = url;
  a.download = translateUiText('VocaLume 字幕記錄.txt', locale);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  $('#recordingFeedback').textContent = `已匯出 ${entries.length} 句字幕。`;
});
listen('#retryRecording', 'click', async () => {
  await send({type: 'recording-retry'});
  $('#recordingFeedback').textContent = '已重新加入翻譯佇列。';
  await refresh();
});

const initialKeys = ['extensionEnabled', 'translationEnabled', 'languageSettings', 'subtitleSettings', 'captionStyleV34', 'speechMode', 'browserSpeechProfile', 'writingStyle', 'websiteTextOptInEnabled', 'streamerChatMode', 'chatTranslationColor', 'popupPanel'];
let openingChanges = {}, masterVersion = 0, translationVersion = 0, masterOn = true;
$('#extensionEnabled').disabled = $('#translationEnabled').disabled = true;
function renderPower(on) {
  masterOn = on;
  $('#extensionEnabled').checked = on;
  $('#powerOffNote').hidden = on;
  document.body?.classList?.toggle('vocalume-off', !on);
  // Match the pointer lock for keyboard navigation. Stop remains outside the panels.
  $('.task-tabs').inert = !on;
  for (const panel of panels) $('#panel-' + panel).inert = !on;
  if (initialized) renderSpeech();
}
$('#extensionEnabled').addEventListener('change', async event => {
  if (openingChanges || event.target.disabled) { renderPower(masterOn); return; }
  const toggle = event.target, previous = masterOn, next = toggle.checked, version = ++masterVersion;
  toggle.disabled = true;
  renderPower(next);
  translationPower(translationOn);
  try {
    await chrome.storage.local.set({extensionEnabled: next});
  } catch {
    if (version === masterVersion) {
      renderPower(previous);
    }
    feedback(tr('設定未儲存，請重試。'), 'error');
  } finally {
    toggle.disabled = false;
    translationPower(translationOn);
  }
});

const translationToggle = $('#translationEnabled');
const tr = key => globalThis.VocaLumeReaderI18n?.forLocale?.(document.documentElement.lang, key)
  || globalThis.VocaLumeReaderI18n?.t(key) || key;
let translationOn = true, desktopPaused = false, savingPower = false;
function translationPower(on) {
  translationOn = on;
  translationToggle.checked = on;
  $('#previewZh').hidden = !on;
  translationToggle.disabled = Boolean(openingChanges) || savingPower || !$('#extensionEnabled').checked;
  $('#translationLabel').textContent = translateUiText('Translation', document.documentElement.lang);
  $('#translationState').textContent = tr(on ? '已開啟' : '已關閉');
  // aria-describedby can expose even a hidden note. Keep only the applicable reason.
  const note = $('#translationNote');
  note.hidden = !masterOn || (on && !desktopPaused);
  note.textContent = note.hidden ? '' : tr(on ? '請在 VocaLume 桌面 App 開啟翻譯。' : '翻譯已暫停，保留原文與記錄。');
  document.body?.classList?.toggle('translation-paused', !on);
  for (const id of ['readerPage','readerManga','readerRegion','readerPdf','retryRecording','testTranslation']) {
    const button = $('#' + id);
    if (!button) continue;
    button.inert = !on;
    if (on) button.removeAttribute?.('aria-disabled');
    else button.setAttribute('aria-disabled', 'true');
  }
}
document.addEventListener?.('vocalume-popup-language', () => translationPower(translationOn));
translationToggle.addEventListener('change', async () => {
  if (openingChanges || translationToggle.disabled) { translationPower(translationOn); return; }
  const next = translationToggle.checked, version = ++translationVersion;
  savingPower = true;
  translationToggle.disabled = true;
  try {
    await chrome.storage.local.set({translationEnabled: next});
    if (version === translationVersion) translationOn = next;
  } catch {
    feedback(tr('設定未儲存，請重試。'), 'error');
  } finally {
    savingPower = false;
    translationPower(translationOn);
  }
});
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area !== 'local') return;
  if (openingChanges) for (const key of initialKeys) {
    if (changes[key]) openingChanges[key] = changes[key].newValue;
  }
  if (changes.chatTranslationColor) renderChatColor(changes.chatTranslationColor.newValue);
  if (!openingChanges && changes.browserSpeechProfile) renderBrowserProfile(changes.browserSpeechProfile.newValue);
  if (!openingChanges && changes.subtitleSettings) {
    renderSubtitles(changes.subtitleSettings.newValue, changes.subtitleSettings.oldValue);
    if (!initialized) renderEngine();
  }
  // The initial snapshot is already painted while site access and health
  // are still pending. Keep the route current before enabling Start.
  if (!openingChanges && (changes.speechMode || changes.languageSettings)) {
    if (changes.speechMode && !speechEdits.has('speechMode'))
      $('#engineMode').value = changes.speechMode.newValue === 'desktop' ? 'desktop' : 'browser';
    if (changes.languageSettings && !speechEdits.has('languageSettings')) {
      const languages = changes.languageSettings.newValue;
      for (const id of ['speechSource', 'speechTarget']) {
        const value = languages?.[id];
        $('#' + id).value = spokenOptions.some(([code]) => code === value) ? value : languageDefaults[id];
      }
      paintLabels();
    }
    renderEngine();
  }
  if (changes.extensionEnabled) { ++masterVersion; renderPower(changes.extensionEnabled.newValue !== false); }
  if (changes.translationEnabled) ++translationVersion;
  if (changes.translationEnabled || changes.extensionEnabled || changes['vocalume.uiLanguage'] || changes['vocalume.uiRegionLocale'])
    translationPower(changes.translationEnabled ? changes.translationEnabled.newValue !== false : translationOn);
});

async function initialize() {
  // A single snapshot keeps a newly disabled extension from preparing the
  // translator during startup. Only named UI fields are held until ready.
  const saved = await chrome.storage.local.get(initialKeys);
  renderPower(({...saved, ...openingChanges}).extensionEnabled !== false);
  await globalThis.VocaLumeReaderI18n?.ready;
  if (!(openingChanges.captionStyleV34 ?? saved.captionStyleV34)) {
    await editStyle(async () => {
      const current = await chrome.storage.local.get(['subtitleSettings', 'captionStyleV34']);
      if (!current.captionStyleV34) {
        const subtitleSettings = {fontSize: 22, japaneseColor: '#ffffff', chineseColor: '#ffffff', outlineWidth: 1, backgroundColor: '#000000', backgroundOpacity: 60, ...current.subtitleSettings};
        await chrome.storage.local.set({subtitleSettings, captionStyleV34: true});
        saved.subtitleSettings = subtitleSettings;
      } else saved.subtitleSettings = current.subtitleSettings;
    });
  }
  Object.assign(saved, openingChanges);
  openingChanges = null;
  renderPower(saved.extensionEnabled !== false);
  $('#extensionEnabled').disabled = false;
  translationPower(saved.translationEnabled !== false);
  $('#extensionVersion').textContent = 'v' + chrome.runtime.getManifest().version;
  const languages = {...languageDefaults, ...saved.languageSettings};
  for (const id of languageIds) {
    if (id === 'syncTextLanguages') $('#' + id).checked = Boolean(languages[id]);
    else $('#' + id).value = choicesFor(id).some(([code]) => code === languages[id]) ? languages[id] : languageDefaults[id];
  }
  applySync();
  renderSubtitles(saved.subtitleSettings);
  renderChatColor(saved.chatTranslationColor);
  $('#streamerChatMode').checked = saved.streamerChatMode === true;
  $('#websiteText').checked = saved.websiteTextOptInEnabled === true;
  $('#engineMode').value = saved.speechMode === 'desktop' ? 'desktop' : 'browser';
  renderBrowserProfile(saved.browserSpeechProfile);
  $('#writingStyle').value = ['general', 'viewer', 'polite'].includes(saved.writingStyle) ? saved.writingStyle : 'general';
  renderEngine();
  if (saved.speechMode === 'desktop' && $('#extensionEnabled').checked && translationOn)
    void send({type:'prepare-text'}).catch(() => {});
  if (!navigated) showPanel(saved.popupPanel, {remember: false});
  await Promise.all([loadCurrentSiteAccess(), loadTranslationStatus(), refresh()]);
  initialized = true;
  $('#controls').disabled = false;
  $('main').setAttribute('aria-busy', 'false');
  renderSpeech();
  feedback('', 'idle');
}
initialize().catch(error => {
  if (openingChanges) $('#extensionEnabled').disabled = translationToggle.disabled = true;
  feedback(`無法讀取設定，請重新開啟：${error.message}`, 'error');
  $('main').setAttribute('aria-busy', 'false');
});
setInterval(refresh, 1500);
