// Background half of the reading tools (page/novel, selection, subtitles, manga OCR, PDF).
// background.js calls installReaderTools() with its own translate function so every
// reading tool uses the engine and API the user already chose in VocaLume.

const MENU = {
  page: ['翻譯此頁', '翻译此页', 'Translate this page', 'このページを翻訳', '이 페이지 번역'],
  selection: ['翻譯「%s」', '翻译“%s”', 'Translate "%s"', '「%s」を翻訳', '"%s" 번역'],
  image: ['翻譯這張圖片（漫畫）', '翻译这张图片（漫画）', 'Translate text in this image (manga)', 'この画像の文字を翻訳（漫画）', '이 이미지의 글자 번역(만화)'],
  screen: ['翻譯畫面上的文字（漫畫）', '翻译画面上的文字（漫画）', 'Translate text on screen (manga)', '画面の文字を翻訳（漫画）', '화면의 글자 번역(만화)'],
  pdf: ['用 VocaLume 翻譯此 PDF', '用 VocaLume 翻译此 PDF', 'Translate this PDF with VocaLume', 'VocaLume でこの PDF を翻訳', 'VocaLume으로 이 PDF 번역']
};
const LOCALES = ['zh-TW', 'zh-CN', 'en', 'ja', 'ko'];
const PDF_LINKS = ['*://*/*.pdf', '*://*/*.pdf?*', '*://*/*.pdf#*', '*://*/*.PDF', 'file:///*.pdf'];

export function readerLocale(preference, uiLanguage = '') {
  if (LOCALES.includes(preference)) return preference;
  if (/^zh(?:-|$)/iu.test(uiLanguage)) return /^zh-(?:CN|SG|Hans)/iu.test(uiLanguage) ? 'zh-CN' : 'zh-TW';
  const base = String(uiLanguage).toLowerCase().split('-')[0];
  return LOCALES.includes(base) ? base : 'en';
}

/** Glossary terms from a content script, cleaned: at most 12 short pairs. */
export function cleanReaderGlossary(terms) {
  if (!Array.isArray(terms)) return [];
  const clean = [];
  for (const term of terms.slice(0, 12)) {
    const source = typeof term?.source === 'string' ? term.source.trim() : '';
    const target = typeof term?.target === 'string' ? term.target.trim() : '';
    if (!source || !target || source.length > 80 || target.length > 80 || /[\r\n\u0000-\u001f<>]/u.test(source + target)) continue;
    clean.push({source, target});
  }
  return clean;
}

export const readerPdfUrl = (runtime, src) => runtime.getURL('reader/pdf.html') + (src ? '?src=' + encodeURIComponent(src) : '');

export function installReaderTools({translate, chrome: api = globalThis.chrome}) {
  // Test harnesses that load background.js without these APIs get nothing registered.
  if (!api?.contextMenus || !api.runtime?.onMessage) return null;
  const createMenus = async () => {
    const saved = await api.storage.local.get('vocalume.uiLanguage').catch(() => ({}));
    const index = LOCALES.indexOf(readerLocale(saved['vocalume.uiLanguage'], api.i18n?.getUILanguage?.() || ''));
    const title = key => MENU[key][index];
    await new Promise(resolve => api.contextMenus.removeAll(resolve));
    const documentUrlPatterns = ['http://*/*', 'https://*/*', 'file:///*'];
    api.contextMenus.create({id: 'vlr-selection', title: title('selection'), contexts: ['selection'], documentUrlPatterns});
    api.contextMenus.create({id: 'vlr-image', title: title('image'), contexts: ['image'], documentUrlPatterns});
    api.contextMenus.create({id: 'vlr-page', title: title('page'), contexts: ['page'], documentUrlPatterns});
    api.contextMenus.create({id: 'vlr-screen', title: title('screen'), contexts: ['page', 'frame', 'video'], documentUrlPatterns});
    api.contextMenus.create({id: 'vlr-pdf', title: title('pdf'), contexts: ['link'], targetUrlPatterns: PDF_LINKS});
  };
  const refreshMenus = () => createMenus().catch(() => {});
  api.runtime.onInstalled?.addListener(refreshMenus);
  api.runtime.onStartup?.addListener(refreshMenus);
  api.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes['vocalume.uiLanguage']) refreshMenus(); });

  const send = (tabId, message, frameId) =>
    api.tabs.sendMessage(tabId, message, Number.isInteger(frameId) ? {frameId} : undefined).catch(() => undefined);

  api.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === 'vlr-pdf') { api.tabs.create({url: readerPdfUrl(api.runtime, info.linkUrl), index: (tab?.index ?? 0) + 1}); return; }
    if (!Number.isInteger(tab?.id)) return;
    if (info.menuItemId === 'vlr-selection') send(tab.id, {type: 'reader-selection', text: info.selectionText}, info.frameId);
    if (info.menuItemId === 'vlr-page') send(tab.id, {type: 'reader-page', action: 'toggle'});
    if (info.menuItemId === 'vlr-image') send(tab.id, {type: 'reader-manga', srcUrl: info.srcUrl, frame: info.frameId !== 0}, info.frameId);
    if (info.menuItemId === 'vlr-screen') send(tab.id, {type: 'reader-manga'}, 0);
  });

  api.commands?.onCommand.addListener(async (command, tab) => {
    tab ??= (await api.tabs.query({active: true, currentWindow: true}))[0];
    if (!Number.isInteger(tab?.id)) return;
    if (command === 'reader-page') send(tab.id, {type: 'reader-page', action: 'toggle'});
    if (command === 'reader-selection') send(tab.id, {type: 'reader-selection'});
    if (command === 'reader-manga') send(tab.id, {type: 'reader-manga'}, 0);
  });

  api.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== api.runtime.id) return;
    if (message?.type === 'reader-translate') {
      const text = typeof message.text === 'string' ? message.text : '';
      Promise.resolve()
        .then(() => translate(text, String(message.direction || ''), cleanReaderGlossary(message.glossary), message.priority === true, message.local === true))
        .then(result => reply({ok: true, text: result}), error => reply({ok: false, error: error?.message || String(error)}));
      return true;
    }
    if (message?.type === 'reader-capture') {
      // Only a tab's own content script may ask, and only for that tab's visible area.
      if (!Number.isInteger(sender.tab?.windowId) || sender.tab.active !== true) { reply({ok: false, error: 'no active tab'}); return; }
      api.tabs.captureVisibleTab(sender.tab.windowId, {format: 'png'})
        .then(text => reply({ok: true, text}), error => reply({ok: false, error: error?.message || String(error)}));
      return true;
    }
    if (message?.type === 'reader-open-pdf') {
      const src = typeof message.src === 'string' && /^(?:https?|file):\/\//iu.test(message.src) ? message.src : '';
      api.tabs.create({url: readerPdfUrl(api.runtime, src)}).then(() => reply({ok: true}), error => reply({ok: false, error: error.message}));
      return true;
    }
  });
  return {createMenus};
}
