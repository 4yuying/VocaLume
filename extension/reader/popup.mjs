// Popup controls for the reading tools. Settings live in chrome.storage.local and every open
// page reacts to them; actions go to the active tab's content script.
const T = globalThis.VocaLumeReaderText, reader = globalThis.VocaLumeReaderI18n;
const {ready} = reader;
const t = (key, values) => reader.forLocale?.(document.documentElement?.lang, key, values) ?? reader.t(key, values);
const $ = id => document.getElementById(id);

const status = key => actionLabel('readerStatus', key);
async function activeTab() {
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  return tab;
}
const hostOf = url => { try { const parsed = new URL(url); return /^https?:$/u.test(parsed.protocol) ? parsed.hostname.toLowerCase() : ''; } catch { return ''; } };
const looksLikePdf = url => /\.pdf(?:$|[?#])/iu.test(url || '');

async function sendToTab(message, frameId) {
  const tab = await activeTab();
  if (!Number.isInteger(tab?.id) || !/^(?:https?|file):/u.test(tab.url || '')) { status('這個頁面不能使用閱讀工具。'); return null; }
  try {
    return await chrome.tabs.sendMessage(tab.id, message, Number.isInteger(frameId) ? {frameId} : undefined);
  } catch (_error) {
    status('請重新整理這個分頁後再試一次。');
    return null;
  }
}

function actionLabel(id, key) {
  const element = $(id);
  if (element.dataset) element.dataset.vlrKey = key;
  element.textContent = t(key);
}
// Suggested keys can be reassigned or unavailable in this browser profile.
let shortcuts;
function showShortcuts() {
  if (!shortcuts) return;
  const label = name => shortcuts.get(name) || t('未指派');
  $('readerShortcuts').textContent = t('整頁 {page} · 選取文字 {selection} · 漫畫 {manga}', {
    page: label('reader-page'), selection: label('reader-selection'), manga: label('reader-manga')
  }) + ' · ' + t('也可使用右鍵選單。');
}
async function loadShortcuts() {
  try {
    const commands = await chrome.commands?.getAll?.();
    if (!Array.isArray(commands)) return;
    shortcuts = new Map(commands.map(entry => [entry.name, entry.shortcut?.trim()]));
  } catch { return; } // The context menu hint still applies.
  showShortcuts();
}
function localize() {
  for (const element of document.querySelectorAll('#readerTools [data-vlr-key]')) element.textContent = t(element.dataset.vlrKey);
  showShortcuts();
  for (const element of document.querySelectorAll('#readerTools [data-vlr-placeholder]')) element.placeholder = t(element.dataset.vlrPlaceholder);
}

async function loadGlossary() {
  const tab = await activeTab();
  const host = hostOf(tab?.url);
  const scope = $('readerGlossaryScope');
  scope.querySelector('[value="site"]').disabled = !host;
  if (!host) scope.value = 'global';
  const {readerGlossary = {}} = await chrome.storage.local.get('readerGlossary');
  $('readerGlossary').value = T.formatGlossary(readerGlossary[scope.value === 'site' ? host : 'global']);
}
async function saveGlossary() {
  const host = hostOf((await activeTab())?.url);
  const key = $('readerGlossaryScope').value === 'site' && host ? host : 'global';
  const {terms, invalid} = T.parseGlossary($('readerGlossary').value);
  if (invalid.length) { $('readerGlossaryStatus').textContent = t('第 {lines} 行格式不對，請用「原文 → 譯文」。', {lines: invalid.join(', ')}); return; }
  const {readerGlossary = {}} = await chrome.storage.local.get('readerGlossary');
  const next = {...readerGlossary};
  if (terms.length) next[key] = terms; else delete next[key];
  await chrome.storage.local.set({readerGlossary: next});
  $('readerGlossaryStatus').textContent = t('已儲存 {count} 個詞。', {count: terms.length});
}

async function init() {
  await ready;
  document.addEventListener?.('vocalume-popup-language', localize);
  localize();
  void loadShortcuts();
  // The interface language can arrive after the popup opens (IP region lookup) or change in
  // the popup itself; the reader i18n module updates first, then this relabels the section.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes['vocalume.uiLanguage'] || changes['vocalume.uiRegionLocale'])) localize();
  });
  const tab = await activeTab();
  const host = hostOf(tab?.url);
  const saved = await chrome.storage.local.get(['readerPageMode', 'readerAutoSites', 'readerSubtitles', 'readerSelectionButton']);
  $('readerReplace').checked = saved.readerPageMode === 'replace';
  $('readerAuto').checked = Boolean(host && saved.readerAutoSites?.[host]);
  $('readerAuto').disabled = !host;
  $('readerSubtitles').checked = saved.readerSubtitles?.enabled === true;
  $('readerSubtitleReplace').checked = saved.readerSubtitles?.mode === 'replace';
  $('readerSubtitleReplace').disabled = !$('readerSubtitles').checked;
  $('readerSelection').checked = saved.readerSelectionButton !== false;
  if (looksLikePdf(tab?.url)) actionLabel('readerPdf', '翻譯此 PDF');
  const state = await chrome.tabs.sendMessage(tab?.id, {type: 'reader-state'}, {frameId: 0}).catch(() => null);
  if (state?.active) actionLabel('readerPage', '還原原文');

  $('readerPage').addEventListener('click', async () => {
    const reply = await sendToTab({type: 'reader-page', action: 'toggle'});
    if (reply) actionLabel('readerPage', reply.active ? '還原原文' : '翻譯此頁');
  });
  $('readerManga').addEventListener('click', async () => {
    if (await sendToTab({type: 'reader-manga'}, 0)) close();
  });
  $('readerRegion')?.addEventListener('click', async () => {
    const ready = await chrome.runtime.sendMessage({type: 'reader-region-ready'}).catch(() => null);
    if (!ready?.ok) { status('請開啟翻譯，使用桌面模式及本機翻譯引擎。'); return; }
    const reply = await sendToTab({type: 'reader-region'}, 0);
    if (reply?.ok) close();
    else if (reply) status('請重新整理這個分頁後再試一次。');
  });
  $('readerPdf').addEventListener('click', async () => {
    const current = await activeTab();
    await chrome.runtime.sendMessage({type: 'reader-open-pdf', src: looksLikePdf(current?.url) ? current.url : ''});
    close();
  });
  $('readerReplace').addEventListener('change', async event => {
    const mode = event.target.checked ? 'replace' : 'bilingual';
    await chrome.storage.local.set({readerPageMode: mode});
    sendToTab({type: 'reader-page', action: 'mode', mode});
  });
  $('readerAuto').addEventListener('change', async event => {
    const {readerAutoSites = {}} = await chrome.storage.local.get('readerAutoSites');
    const next = {...readerAutoSites};
    if (event.target.checked) next[host] = true; else delete next[host];
    await chrome.storage.local.set({readerAutoSites: next});
    if (event.target.checked) { const reply = await sendToTab({type: 'reader-page', action: 'start'}); if (reply) actionLabel('readerPage', '還原原文'); }
  });
  const saveSubtitles = () => chrome.storage.local.set({readerSubtitles: {enabled: $('readerSubtitles').checked, mode: $('readerSubtitleReplace').checked ? 'replace' : 'bilingual'}});
  $('readerSubtitles').addEventListener('change', () => { $('readerSubtitleReplace').disabled = !$('readerSubtitles').checked; saveSubtitles(); });
  $('readerSubtitleReplace').addEventListener('change', saveSubtitles);
  $('readerSelection').addEventListener('change', event => chrome.storage.local.set({readerSelectionButton: event.target.checked}));
  $('readerGlossaryScope').addEventListener('change', loadGlossary);
  $('readerGlossarySave').addEventListener('click', saveGlossary);
  await loadGlossary();
}
init().catch(error => { $('readerStatus').textContent = String(error?.message || error); });
