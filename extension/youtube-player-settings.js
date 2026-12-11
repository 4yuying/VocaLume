// VocaLume's single button in the YouTube player's control bar: a gear that
// opens a panel inside the player, so captions can be run from fullscreen.
// The panel starts and stops captions with the same background request as the
// popup and edits the same chrome.storage.local keys. YouTube CC and desktop
// system audio need no tab capture; tab audio needs Chrome's activeTab grant
// (the toolbar icon or the keyboard shortcut), and the panel says so.
(() => {
 if (window.top !== window || window.VocaLumeYoutubePlayerSettings) return;
 window.VocaLumeYoutubePlayerSettings = true;

 const ui = globalThis.VocaLumePageLanguage;
 const t = value => ui?.text(value) ?? value;
 // value is a message key, or a function that builds the text (re-run on language change).
 const resolve = value => typeof value === 'function' ? value() : t(value);
 const bind = (element, value, property) => ui ? ui.bind(element, value, property) : (property ? element.setAttribute(property, resolve(value)) : (element.textContent = resolve(value)));
 // The background maps Chrome's missing-activeTab error to this message.
 const NO_TAB_ACCESS = '請先在影片分頁點一下翻譯助手圖示，再按開始語音。';
 const withShortcut = key => () => t(key).replace('{shortcut}', shortcut);
 const LANGUAGES = [
  ['ja', '日文'], ['en', '英文'], ['zh', '繁體中文'], ['ko', '韓文'],
  ['es', '西班牙文'], ['fr', '法文'], ['de', '德文'], ['pt', '葡萄牙文'],
  ['it', '義大利文'], ['ru', '俄文'], ['th', '泰文'], ['vi', '越南文'],
  ['id', '印尼文'], ['ar', '阿拉伯文']
 ];
 // CC appearance ranges. Font size and background opacity share the popup's settings.
 const FONT = {min: 14, max: 48, fallback: 22};
 const POSITION = {min: 4, max: 40, fallback: 6};
 const OPACITY = {min: 0, max: 100, step: 5, fallback: 60};
 // Caption preset: this branch's live improvements, or upstream VocaLume's behaviour.
 const PRESETS = [['enhanced', '增強即時模式'], ['original', '原創模式']];
 const presetOf = value => value === 'original' ? 'original' : 'enhanced';
 const presetNote = value => presetOf(value) === 'original'
  ? '原創：上游 VocaLume 的單句字幕，不自動加入直播名稱。'
  : '增強：兩句滾動字幕、自動直播名稱、即時譯文、換直播自動延續。';
 const TEXT_DISPLAYS = [['bilingual', '雙語（原文＋翻譯）'], ['translation', '只顯示翻譯']];
 // Background presets share the popup's backgroundColor; Transparent sets opacity 0.
 // A colour picked in the popup that is not a preset shows as Custom.
 const BACKGROUNDS = [['#000000', '黑色'], ['#333333', '深灰'], ['#0b1f4d', '海軍藍'], ['transparent', '透明']];
 const CUSTOM_BACKGROUND = 'custom';
 const backgroundChoice = (color, opacity) => Number(opacity) === 0 ? 'transparent'
  : BACKGROUNDS.some(([value]) => value === String(color).toLowerCase()) ? String(color).toLowerCase() : CUSTOM_BACKGROUND;
 const clamp = (value, {min, max, fallback}) => { const n = Number(value); return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback; };
 const MODES = [['realtime', '單組字幕'], ['record', '四組字幕']];
 // Which sources keep YouTube's real fullscreen: tab audio uses Chrome's tab
 // capture, which shows a capture icon and keeps fullscreen inside the window.
 const SOURCES = [['system', '桌面系統聲音（完整全螢幕）'], ['youtube', 'YouTube CC（完整全螢幕）'], ['audio', '分頁聲音（Chrome 分頁擷取）'], ['auto', '自動：CC＋分頁聲音（分頁擷取）']];
 const TAB_CAPTURE_SOURCES = new Set(['audio', 'auto']);
 const sourceNote = value => TAB_CAPTURE_SOURCES.has(value)
  ? '會使用 Chrome 分頁擷取：分頁顯示擷取圖示，全螢幕只在視窗內。'
  : '不使用分頁擷取，可用 YouTube 完整全螢幕。';
 let pendingSave = Promise.resolve();
 let lastBackgroundColor = '#000000';
 const languageDefaults = {speechSource: 'ja', speechTarget: 'zh'};
 const HEALTH_MS = 1500;
 // Errors stay longer: they say what to change before starting again.
 const TOAST_MS = 6000, ERROR_TOAST_MS = 12000;
 /** Saved choice read by player-audio.js: send nothing while YouTube is muted or at volume 0. */
 const PAUSE_WHEN_MUTED_KEY = 'pauseWhenMuted';
 /** Why the App is not hearing only this video's own sound. */
 const PLAYER_NOTICES = {
  protected: '這部影片受版權保護，VocaLume 不會翻譯它的聲音。',
  fallback: '無法只聽這部影片，暫時改聽整部電腦的聲音。'
 };
 let button, panel, fields, healthTimer, contextLost = false;
 let toggleButton, toast, toastTimer, tooltip, captionsRunning = false, toggleBusy = false, shortcut = '';

 const watchPage = () => /^\/(?:watch|live\/)/.test(location.pathname);
 const alive = () => {
  if (contextLost || !chrome.runtime?.id) { contextLost = true; return false; }
  return true;
 };

 function el(tag, className, attributes = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
 }
 function option(select, value, label) {
  const node = el('option', '', {value});
  if (ui && select.dataset.languages) node.textContent = ui.label(value, label);
  else bind(node, label);
  select.append(node);
 }
 function row(labelText, control, note) {
  const wrap = el('label', 'vocalume-yt-row');
  const caption = el('span', 'vocalume-yt-label');
  bind(caption, labelText);
  wrap.append(caption, control);
  if (note) {
   const hint = el('span', 'vocalume-yt-note');
   bind(hint, note);
   wrap.append(hint);
  }
  return wrap;
 }

 function buildButton() {
  // Sized like YouTube's own buttons: a centred 24px icon, no title attribute
  // (the browser tooltip would cover the progress bar; showTooltip draws one above it).
  const node = el('button', 'ytp-button vocalume-yt-gear', {type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false'});
  bind(node, 'VocaLume 字幕設定', 'aria-label');
  // Built with DOM calls: YouTube enforces Trusted Types, so innerHTML would throw.
  node.append(svgIcon('vocalume-yt-icon', [['path', {fill: 'currentColor', 'fill-rule': 'evenodd',
   d: 'M17.4 8.5h1.2a1.3 1.3 0 0 1 1.3 1.1l.2 1.4a5.6 5.6 0 0 1 1.5.9l1.3-.5a1.3 1.3 0 0 1 1.6.6l.6 1a1.3 1.3 0 0 1-.3 1.7l-1.1.9a5.6 5.6 0 0 1 0 1.7l1.1.9a1.3 1.3 0 0 1 .3 1.7l-.6 1a1.3 1.3 0 0 1-1.6.6l-1.3-.5a5.6 5.6 0 0 1-1.5.9l-.2 1.4a1.3 1.3 0 0 1-1.3 1.1h-1.2a1.3 1.3 0 0 1-1.3-1.1l-.2-1.4a5.6 5.6 0 0 1-1.5-.9l-1.3.5a1.3 1.3 0 0 1-1.6-.6l-.6-1a1.3 1.3 0 0 1 .3-1.7l1.1-.9a5.6 5.6 0 0 1 0-1.7l-1.1-.9a1.3 1.3 0 0 1-.3-1.7l.6-1a1.3 1.3 0 0 1 1.6-.6l1.3.5a5.6 5.6 0 0 1 1.5-.9l.2-1.4a1.3 1.3 0 0 1 1.3-1.1zM18 14.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z'}]],
   '6 6 24 24'));
  node.addEventListener('click', event => { event.stopPropagation(); hideTooltip(); toggle(); });
  node.addEventListener('mouseenter', () => showTooltip(node));
  node.addEventListener('focus', () => showTooltip(node));
  node.addEventListener('mouseleave', hideTooltip);
  node.addEventListener('blur', hideTooltip);
  return node;
 }

 // A tooltip above the control bar, like YouTube's own, inside the player so it shows in fullscreen.
 function showTooltip(anchor) {
  const player = document.querySelector('#movie_player');
  if (!player || (panel && !panel.hidden)) return;
  tooltip ??= el('div', 'vocalume-yt-tooltip', {role: 'tooltip', 'aria-hidden': 'true'});
  bind(tooltip, () => t(captionsRunning ? 'VocaLume 字幕（執行中）' : 'VocaLume 字幕設定'));
  if (tooltip.parentElement !== player) player.append(tooltip);
  tooltip.hidden = false;
  const box = player.getBoundingClientRect?.(), target = anchor.getBoundingClientRect?.();
  const bar = player.querySelector('.ytp-chrome-bottom')?.getBoundingClientRect?.() ?? target;
  if (!box || !target || !bar) return;
  const half = (tooltip.offsetWidth || 0) / 2;
  const center = target.left + target.width / 2 - box.left;
  tooltip.style.left = `${Math.max(half + 4, Math.min(box.width - half - 4, center))}px`;
  tooltip.style.bottom = `${Math.max(0, box.bottom - bar.top + 8)}px`;
 }
 function hideTooltip() { if (tooltip) tooltip.hidden = true; }

 function buildPanel() {
  const node = el('div', 'vocalume-yt-panel', {role: 'dialog', hidden: ''});
  bind(node, 'VocaLume 字幕設定', 'aria-label');
  const head = el('div', 'vocalume-yt-head');
  const title = el('span', 'vocalume-yt-title');
  bind(title, 'VocaLume 字幕設定');
  const close = el('button', 'vocalume-yt-close', {type: 'button'});
  close.textContent = '×';
  bind(close, '關閉', 'aria-label');
  close.addEventListener('click', () => toggle(false));
  head.append(title, close);

  const status = el('div', 'vocalume-yt-status', {role: 'status', 'aria-live': 'polite'});
  const statusText = el('span', 'vocalume-yt-status-text');
  const statusDetail = el('span', 'vocalume-yt-status-detail');
  status.append(statusText, statusDetail);
  const shortcutLine = el('div', 'vocalume-yt-shortcut');
  toggleButton ??= buildToggle();
  const source = el('select', 'vocalume-yt-select vocalume-yt-source');
  for (const [value, label] of SOURCES) option(source, value, label);

  const visible = el('input', 'vocalume-yt-check', {type: 'checkbox'});
  const slider = ({min, max, step = 1}) => {
   const input = el('input', 'vocalume-yt-range', {type: 'range', min: String(min), max: String(max), step: String(step)});
   const value = el('output', 'vocalume-yt-value');
   const wrap = el('span', 'vocalume-yt-inline');
   wrap.append(input, value);
   return {input, value, wrap};
  };
  const font = slider(FONT), opacity = slider(OPACITY), height = slider(POSITION);
  const fontSize = font.input, fontValue = font.value, position = height.input, positionValue = height.value;
  const backgroundOpacity = opacity.input, opacityValue = opacity.value;
  const textDisplay = el('select', 'vocalume-yt-select');
  for (const [value, label] of TEXT_DISPLAYS) option(textDisplay, value, label);
  const preset = el('select', 'vocalume-yt-select vocalume-yt-preset');
  for (const [value, label] of PRESETS) option(preset, value, label);
  const background = el('select', 'vocalume-yt-select vocalume-yt-background');
  for (const [value, label] of BACKGROUNDS) option(background, value, label);
  option(background, CUSTOM_BACKGROUND, '自訂');
  const appearance = el('div', 'vocalume-yt-section');
  bind(appearance, '字幕外觀');
  const target = el('select', 'vocalume-yt-select');
  target.dataset.languages = 'true';
  for (const [value, label] of LANGUAGES) option(target, value, label);
  const mode = el('select', 'vocalume-yt-select');
  for (const [value, label] of MODES) option(mode, value, label);

  // YouTube CC: remembered like YouTube's own CC button. On, every video or
  // stream shows captions from the App's system audio; off, nothing starts.
  const youtubeCc = el('input', 'vocalume-yt-cc', {type: 'checkbox'});
  youtubeCc.addEventListener('change', () => { void setYoutubeCc(youtubeCc.checked); });
  const ccRow = row('YouTube CC', youtubeCc, '開啟時，正在看的 YouTube 影片與直播會在播放器顯示字幕；關閉或離開 YouTube 時，字幕改由桌面 App 懸浮窗顯示。');
  ccRow.classList.add('vocalume-yt-row-check');
  const pauseMuted = el('input', 'vocalume-yt-mute', {type: 'checkbox'});
  pauseMuted.addEventListener('change', () => save({[PAUSE_WHEN_MUTED_KEY]: pauseMuted.checked}));
  const mutedRow = row('靜音時暫停翻譯', pauseMuted, '開啟時，YouTube 靜音或音量為 0 時不翻譯。');
  mutedRow.classList.add('vocalume-yt-row-check');
  const visibleRow = row('顯示字幕', visible);
  visibleRow.classList.add('vocalume-yt-row-check');
  const sourceRow = row('字幕來源', source, () => t(sourceNote(source.value)) + ' ' + t('重新開始字幕後套用'));
  node.append(head, toggleButton, ccRow, mutedRow, status, shortcutLine, sourceRow,
   row('翻譯語言', target, '重新開始字幕後套用'), row('字幕顯示', mode, '重新開始字幕後套用'),
   row('字幕模式', preset, () => t(presetNote(preset.value))),
   appearance, visibleRow, row('字體大小', font.wrap), row('背景顏色', background), row('背景不透明度', opacity.wrap),
   row('垂直位置', height.wrap), row('文字顯示', textDisplay));

  // Keep YouTube's player shortcuts and click-to-pause away from the panel.
  for (const type of ['click', 'dblclick', 'mousedown', 'pointerdown', 'wheel']) node.addEventListener(type, event => event.stopPropagation());
  // Only keys a focused control needs stay in the panel (arrows on a slider,
  // letters in a select, Space/Enter on a button). Everything else, such as F
  // for fullscreen, still reaches YouTube.
  const ownKey = event => {
   const target = event.target;
   if (['INPUT', 'SELECT', 'TEXTAREA'].includes(target?.tagName) || target?.isContentEditable) return true;
   return target?.tagName === 'BUTTON' && (event.key === ' ' || event.key === 'Enter');
  };
  node.addEventListener('keydown', event => {
   if (event.key === 'Escape') { event.stopPropagation(); toggle(false); button?.focus(); return; }
   if (ownKey(event)) event.stopPropagation();
  });
  for (const type of ['keyup', 'keypress']) node.addEventListener(type, event => { if (ownKey(event)) event.stopPropagation(); });

  visible.addEventListener('change', () => save({youtubeOverlayHidden: !visible.checked}));
  // Sliders update the captions live while dragging.
  const live = (input, output, suffix, key) => input.addEventListener('input', () => {
   output.textContent = input.value + suffix;
   void saveSubtitle({[key]: Number(input.value)});
  });
  live(fontSize, fontValue, ' px', 'fontSize');
  live(backgroundOpacity, opacityValue, '%', 'backgroundOpacity');
  live(position, positionValue, '%', 'position');
  textDisplay.addEventListener('change', () => saveSubtitle({textDisplay: textDisplay.value}));
  preset.addEventListener('change', () => { renderPresetNote(); void saveSubtitle({captionPreset: presetOf(preset.value)}); });
  background.addEventListener('change', () => {
   const opacityNow = Number(backgroundOpacity.value);
   if (background.value === CUSTOM_BACKGROUND) return;
   if (background.value === 'transparent') {
    backgroundOpacity.value = '0'; opacityValue.textContent = '0%';
    void saveSubtitle({backgroundOpacity: 0});
    return;
   }
   // A colour from Transparent needs some opacity to be seen.
   const restored = opacityNow === 0 ? OPACITY.fallback : opacityNow;
   backgroundOpacity.value = String(restored); opacityValue.textContent = restored + '%';
   lastBackgroundColor = background.value;
   void saveSubtitle({backgroundColor: background.value, backgroundOpacity: restored});
  });
  backgroundOpacity.addEventListener('input', () => {
   background.value = backgroundChoice(lastBackgroundColor, backgroundOpacity.value);
  });
  mode.addEventListener('change', () => saveSubtitle({captionMode: mode.value}));
  source.addEventListener('change', () => { renderSourceNote(); void saveSubtitle({captionInput: source.value}); });
  target.addEventListener('change', async () => {
   if (!alive()) return;
   const stored = await chrome.storage.local.get('languageSettings').catch(() => null);
   if (!stored) return;
   const {languageSettings} = stored;
   const current = {...languageDefaults, ...(languageSettings || {})};
   if (target.value === current.speechSource) { target.value = current.speechTarget; return; }
   await save({languageSettings: {...(languageSettings || {}), speechTarget: target.value}});
  });

  fields = {preset, visible, fontSize, fontValue, position, positionValue, backgroundOpacity, opacityValue, textDisplay, background, target, mode, source, statusText, statusDetail, shortcutLine, youtubeCc, pauseMuted};
  renderShortcut();
  return node;
 }

 async function save(values) {
  if (!alive()) return;
  try { await chrome.storage.local.set(values); } catch (_) { contextLost = !chrome.runtime?.id; }
 }
 function saveSubtitle(values) {
  // Start waits for this, so a source picked just before Start is the one used.
  pendingSave = pendingSave.then(() => writeSubtitle(values), () => writeSubtitle(values));
  return pendingSave;
 }
 async function writeSubtitle(values) {
  if (!alive()) return;
  // Without the saved settings, writing would drop them: skip instead.
  const stored = await chrome.storage.local.get('subtitleSettings').catch(() => null);
  if (!stored) return;
  const {subtitleSettings} = stored;
  await save({subtitleSettings: {...(subtitleSettings || {}), ...values}});
 }

 async function loadFields() {
  if (!fields || !alive()) return;
  const s = await chrome.storage.local.get(['subtitleSettings', 'languageSettings', 'youtubeOverlayHidden', PAUSE_WHEN_MUTED_KEY]).catch(() => ({}));
  const sub = s.subtitleSettings || {}, langs = {...languageDefaults, ...(s.languageSettings || {})};
  const active = document.activeElement;
  fields.visible.checked = s.youtubeOverlayHidden !== true;
  fields.pauseMuted.checked = s[PAUSE_WHEN_MUTED_KEY] === true;
  // A slider being dragged keeps its own value.
  for (const [input, output, suffix, value] of [
   [fields.fontSize, fields.fontValue, ' px', clamp(sub.fontSize, FONT)],
   [fields.backgroundOpacity, fields.opacityValue, '%', clamp(sub.backgroundOpacity, OPACITY)],
   [fields.position, fields.positionValue, '%', clamp(sub.position, POSITION)]
  ]) {
   if (active === input) continue;
   input.value = String(value);
   output.textContent = value + suffix;
  }
  fields.textDisplay.value = sub.textDisplay === 'translation' ? 'translation' : 'bilingual';
  fields.preset.value = presetOf(sub.captionPreset);
  renderPresetNote();
  lastBackgroundColor = /^#[0-9a-f]{6}$/i.test(sub.backgroundColor) ? sub.backgroundColor : '#000000';
  fields.background.value = backgroundChoice(lastBackgroundColor, clamp(sub.backgroundOpacity, OPACITY));
  fields.mode.value = sub.captionMode === 'realtime' ? 'realtime' : 'record';
  fields.source.value = SOURCES.some(([value]) => value === sub.captionInput) ? sub.captionInput : 'auto';
  renderSourceNote();
  for (const item of fields.target.options) item.disabled = item.value === langs.speechSource;
  fields.target.value = langs.speechTarget;
 }

 function renderPresetNote() {
  const note = fields?.preset?.parentElement?.querySelector?.('.vocalume-yt-note');
  if (note) bind(note, () => t(presetNote(fields.preset.value)));
 }
 function renderSourceNote() {
  const note = fields?.source?.parentElement?.querySelector?.('.vocalume-yt-note');
  if (note) bind(note, () => t(sourceNote(fields.source.value)) + ' ' + t('重新開始字幕後套用'));
 }
 async function refreshHealth() {
  if (!fields || panel?.hidden || !alive()) return;
  let reply;
  try { reply = await chrome.runtime.sendMessage({type: 'health'}); } catch (_) { reply = null; }
  if (!fields || panel?.hidden) return;
  const health = reply?.ok ? reply.text : null;
  let detail = '';
  if (!health) bind(fields.statusText, '無法取得字幕狀態');
  else if (health.draining) bind(fields.statusText, '正在停止字幕…');
  else if (health.controlBusy && health.controlAction === 'start') { bind(fields.statusText, '正在啟動字幕…'); detail = health.modelStatus || ''; }
  else if (health.running && health.captureHere !== false) { bind(fields.statusText, '字幕執行中'); detail = health.lastError || health.modelStatus || ''; }
  else if (health.running) { bind(fields.statusText, '字幕在另一個分頁執行中'); detail = t('按「開始即時翻譯」會改到這個分頁。'); }
  else { bind(fields.statusText, '字幕未啟動'); detail = health.lastError || ''; }
  if (health && !ccBusy) fields.youtubeCc.checked = health.ytCcEnabled === true;
  fields.statusDetail.textContent = detail;
  fields.statusDetail.hidden = !detail;
  if (health && !health.running && !health.draining && !health.controlBusy) {
   const hint = el('span', 'vocalume-yt-hint');
   bind(hint, '按上方的「開始即時翻譯」。');
   fields.statusDetail.hidden = false;
   fields.statusDetail.replaceChildren(...(detail ? [document.createTextNode(detail + ' '), hint] : [hint]));
  }
 }

 function svgIcon(className, shapes, viewBox = '0 0 36 36') {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [name, value] of [['class', className], ['viewBox', viewBox], ['width', '24'], ['height', '24'], ['aria-hidden', 'true'], ['focusable', 'false']]) svg.setAttribute(name, value);
  for (const [tag, attributes] of shapes) {
   const shape = document.createElementNS(NS, tag);
   for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
   svg.append(shape);
  }
  return svg;
 }
 // Start/Stop sits at the top of the panel, not in YouTube's control bar.
 function buildToggle() {
  const node = el('button', 'vocalume-yt-start', {type: 'button', 'aria-pressed': 'false'});
  node.addEventListener('click', event => { event.stopPropagation(); void toggleCaptions(); });
  return node;
 }
 function renderShortcut() {
  if (fields?.shortcutLine) {
   bind(fields.shortcutLine, shortcut ? withShortcut('開始／停止快捷鍵：{shortcut}（全螢幕也可用）') : '尚未設定快捷鍵，可到 chrome://extensions/shortcuts 設定。');
  }
  renderToggle();
 }
 async function refreshShortcut() {
  if (!alive()) return;
  try {
   const reply = await chrome.runtime.sendMessage({type: 'caption-shortcut'});
   if (reply?.ok) shortcut = String(reply.text?.shortcut || '');
  } catch (_) {}
  renderShortcut();
 }
 function renderToggle() {
  if (!toggleButton) return;
  const label = captionsRunning ? '停止即時翻譯' : '開始即時翻譯';
  bind(toggleButton, label);
  toggleButton.setAttribute('aria-pressed', String(captionsRunning));
  toggleButton.classList.toggle('vocalume-yt-start-on', captionsRunning);
  toggleButton.classList.toggle('vocalume-yt-start-busy', toggleBusy);
  toggleButton.disabled = toggleBusy;
  // A small green dot on the gear while captions run.
  button?.classList.toggle('vocalume-yt-gear-active', captionsRunning);
 }
 function showToast(message, duration = TOAST_MS) {
  const player = document.querySelector('#movie_player');
  if (!player || !message) return;
  toast ??= el('div', 'vocalume-yt-toast', {role: 'status', 'aria-live': 'polite'});
  bind(toast, typeof message === 'function' ? message : String(message));
  if (toast.parentElement !== player) player.append(toast);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { if (toast) toast.hidden = true; }, duration);
 }
 // Chrome only allows tab audio capture after a toolbar click or a keyboard
 // command on this tab; point to the shortcut, which also works in fullscreen.
 function errorMessage(error, action) {
  if (error === NO_TAB_ACCESS && shortcut) return withShortcut('請按 {shortcut} 開始分頁聲音字幕；授權後，這個按鈕在此頁也能使用。');
  return error || (action === 'start' ? '無法開始語音' : '無法停止語音');
 }
 async function refreshRunning() {
  if (!alive()) return;
  try {
   const reply = await chrome.runtime.sendMessage({type: 'subtitles'});
   if (reply?.ok) captionsRunning = reply.text?.running === true;
  } catch (_) {}
  renderToggle();
 }
 let ccBusy = false;
 async function setYoutubeCc(enabled) {
  if (ccBusy || !alive()) return;
  ccBusy = true;
  try {
   const reply = await chrome.runtime.sendMessage({type: 'youtube-cc', enabled});
   if (!reply?.ok) { showToast(reply?.error || '無法切換 YouTube CC', ERROR_TOAST_MS); if (fields) fields.youtubeCc.checked = !enabled; }
  } catch (error) {
   showToast(error?.message || '無法切換 YouTube CC', ERROR_TOAST_MS);
   if (fields) fields.youtubeCc.checked = !enabled;
  } finally {
   ccBusy = false;
   await refreshRunning();
   if (panel && !panel.hidden) void refreshHealth();
  }
 }
 async function toggleCaptions() {
  if (toggleBusy || !alive()) return;
  const action = captionsRunning ? 'stop' : 'start';
  toggleBusy = true; renderToggle();
  // Close the panel and hand focus back to the player, so F enters fullscreen right away.
  toggle(false);
  focusPlayer();
  await pendingSave.catch(() => {});
  try {
   // The background starts capture for the sending tab.
   const reply = await chrome.runtime.sendMessage({type: 'subtitle-control', action});
   if (!reply?.ok) showToast(errorMessage(reply?.error, action), ERROR_TOAST_MS);
   else if (toast) toast.hidden = true;
  } catch (error) {
   showToast(error?.message || '無法開始語音', ERROR_TOAST_MS);
  } finally {
   toggleBusy = false;
   await refreshRunning();
   if (panel && !panel.hidden) void refreshHealth();
  }
 }

 function focusPlayer() {
  if (panel?.contains(document.activeElement)) document.activeElement.blur?.();
  document.querySelector('#movie_player')?.focus?.({preventScroll: true});
 }
 function toggle(open = panel?.hidden) {
  if (!panel || !button) return;
  hideTooltip();
  panel.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
  button.classList.toggle('vocalume-yt-gear-open', open);
  clearInterval(healthTimer); healthTimer = undefined;
  if (open) {
   void loadFields();
   void refreshShortcut();
   void refreshRunning();
   void refreshHealth();
   healthTimer = setInterval(refreshHealth, HEALTH_MS);
  }
 }

 function ensure() {
  if (!alive()) { teardown(); return; }
  const player = document.querySelector('#movie_player');
  const controls = player?.querySelector('.ytp-right-controls');
  if (!watchPage() || !player || !controls) {
   if (panel && !panel.hidden) toggle(false);
   return;
  }
  const fresh = !button;
  button ??= buildButton();
  panel ??= buildPanel();
  // Exactly one VocaLume button, next to YouTube's own settings gear.
  for (const extra of controls.querySelectorAll?.('.vocalume-yt-gear') ?? []) if (extra !== button) extra.remove();
  const native = controls.querySelector('.ytp-settings-button');
  if (button.parentElement !== controls || (native && button.nextElementSibling !== native)) {
   if (native?.parentElement) native.parentElement.insertBefore(button, native);
   else controls.prepend(button);
  }
  if (fresh) { renderToggle(); void refreshRunning(); void refreshShortcut(); }
  if (panel.parentElement !== player) player.append(panel);
 }
 function teardown() {
  clearInterval(healthTimer); healthTimer = undefined;
  clearInterval(ensureTimer);
  button?.remove(); panel?.remove(); toast?.remove(); tooltip?.remove();
 }

 document.addEventListener('click', event => {
  if (panel && !panel.hidden && !panel.contains(event.target) && !button?.contains(event.target)) toggle(false);
 }, true);
 document.addEventListener('yt-navigate-start', () => { if (panel && !panel.hidden) toggle(false); });
 for (const type of ['yt-navigate-finish', 'yt-player-updated', 'fullscreenchange']) document.addEventListener(type, ensure);
 document.addEventListener('yt-navigate-finish', () => { if (toggleButton) void refreshRunning(); });
 document.addEventListener('visibilitychange', () => { if (!document.hidden && toggleButton && !toggleBusy) void refreshRunning(); });
 chrome.runtime.onMessage.addListener(message => {
  if (message?.type === 'subtitle-update' && typeof message.running === 'boolean' && !toggleBusy) {
   captionsRunning = message.running; renderToggle();
  }
  // Result of the keyboard command: the only feedback visible in fullscreen.
  if (message?.type === 'caption-command-result' && watchPage()) {
   if (typeof message.running === 'boolean') { captionsRunning = message.running; renderToggle(); }
   showToast(message.ok ? (message.action === 'stop' ? '已停止即時翻譯' : '已開始即時翻譯') : errorMessage(message.error, message.action), message.ok ? TOAST_MS : ERROR_TOAST_MS);
   if (panel && !panel.hidden) void refreshHealth();
  }
 });
 chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.captionsHidden && toggleButton && !toggleBusy) void refreshRunning();
  if (area === 'local' && panel && !panel.hidden && (changes.subtitleSettings || changes.languageSettings || changes.youtubeOverlayHidden || changes[PAUSE_WHEN_MUTED_KEY])) void loadFields();
 });
 globalThis.VocaLumePlayerAudio?.onNotice?.(kind => { if (PLAYER_NOTICES[kind]) showToast(PLAYER_NOTICES[kind], ERROR_TOAST_MS); });
 // The control bar is rebuilt by YouTube now and then; a cheap check restores the button.
 const ensureTimer = setInterval(ensure, 2000);
 ensure();
})();
