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
// Toolbar tooltip while Alt+A (or the menu) is handled, and when it could not start.
const NOTICE = {
  working: ['VocaLume：已收到，正在啟動整頁翻譯…', 'VocaLume：已收到，正在启动整页翻译…', 'VocaLume: got it, starting page translation…', 'VocaLume：受け付けました。ページ翻訳を開始しています…', 'VocaLume: 받았습니다. 페이지 번역을 시작합니다…'],
  blocked: ['VocaLume 無法在這個分頁翻譯。請重新整理分頁後再試一次；瀏覽器內建頁面和擴充功能商店不能翻譯。', 'VocaLume 无法在这个标签页翻译。请刷新标签页后再试；浏览器内置页面和扩展商店不能翻译。', 'VocaLume could not start on this tab. Reload the tab and try again; built-in browser pages and the add-on store cannot be translated.', 'VocaLume はこのタブで開始できませんでした。タブを再読み込みしてもう一度お試しください。ブラウザ内蔵ページと拡張機能ストアは翻訳できません。', 'VocaLume이 이 탭에서 시작하지 못했습니다. 탭을 새로고침한 후 다시 시도하세요. 브라우저 내장 페이지와 확장 프로그램 스토어는 번역할 수 없습니다.']
};
const LOCALES = ['zh-TW', 'zh-CN', 'en', 'ja', 'ko'];
/** The reader content scripts, in manifest order, for tabs that do not have a live copy. */
export const READER_SCRIPTS = ['reader/text-tools.js', 'reader/messages.js', 'reader/content.js'];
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
  const localeIndex = async () => {
    const saved = await api.storage.local.get('vocalume.uiLanguage').catch(() => ({}));
    return LOCALES.indexOf(readerLocale(saved?.['vocalume.uiLanguage'], api.i18n?.getUILanguage?.() || ''));
  };
  const createMenus = async () => {
    const index = await localeIndex();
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

  // Toolbar badge for the shortcut: it is the one place that shows whether the key arrived,
  // even on pages where no reader script can draw anything.
  const quietly = run => Promise.resolve().then(run).catch(() => {});
  const badge = async (tabId, text, notice) => {
    if (!api.action) return;
    const title = notice ? NOTICE[notice][await localeIndex()] : 'VocaLume';
    await quietly(() => api.action.setBadgeText({tabId, text}));
    if (text) await quietly(() => api.action.setBadgeBackgroundColor({tabId, color: text === '!' ? '#dc2626' : '#2563eb'}));
    await quietly(() => api.action.setTitle({tabId, title}));
  };
  const ask = (tabId, message, options) =>
    api.tabs.sendMessage(tabId, message, options).then(reply => reply, () => undefined);
  /** Translates or restores the page. Tabs opened before the extension was (re)loaded have no
   *  live reader in the top frame; inject one there and start it instead of failing silently. */
  async function togglePage(tabId) {
    await badge(tabId, '…', 'working');
    let reply = await ask(tabId, {type: 'reader-page', action: 'toggle'});
    if (!reply && api.scripting) {
      const target = {tabId, frameIds: [0]};
      const injected = await api.scripting.executeScript({target, files: READER_SCRIPTS}).then(() => true, () => false);
      if (injected) {
        await quietly(() => api.scripting.insertCSS({target, files: ['reader/content.css']}));
        reply = await ask(tabId, {type: 'reader-page', action: 'start'}, {frameId: 0});
      }
    }
    if (reply?.ok === true) await badge(tabId, '');
    else await badge(tabId, '!', 'blocked');
    return reply;
  }

  const isOff = async () => (await api.storage?.local?.get?.(['extensionEnabled','translationEnabled']).then(s => s.extensionEnabled === false || s.translationEnabled === false).catch(() => true)) === true;
  api.contextMenus.onClicked.addListener(async (info, tab) => {
    if (await isOff()) return;
    if (info.menuItemId === 'vlr-pdf') { api.tabs.create({url: readerPdfUrl(api.runtime, info.linkUrl), index: (tab?.index ?? 0) + 1}); return; }
    if (!Number.isInteger(tab?.id)) return;
    if (info.menuItemId === 'vlr-selection') send(tab.id, {type: 'reader-selection', text: info.selectionText}, info.frameId);
    if (info.menuItemId === 'vlr-page') return togglePage(tab.id);
    if (info.menuItemId === 'vlr-image') send(tab.id, {type: 'reader-manga', srcUrl: info.srcUrl, frame: info.frameId !== 0}, info.frameId);
    if (info.menuItemId === 'vlr-screen') send(tab.id, {type: 'reader-manga'}, 0);
  });

  api.commands?.onCommand.addListener(async (command, tab) => {
    if (await isOff()) return;
    tab ??= (await api.tabs.query({active: true, currentWindow: true}))[0] ?? (await api.tabs.query({active: true, lastFocusedWindow: true}))[0];
    if (!Number.isInteger(tab?.id)) return;
    if (command === 'reader-page') return togglePage(tab.id);
    if (command === 'reader-selection') send(tab.id, {type: 'reader-selection'});
    if (command === 'reader-manga') send(tab.id, {type: 'reader-manga'}, 0);
  });

  api.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== api.runtime.id) return;
    if (message?.type === 'reader-translate') {
      const text = typeof message.text === 'string' ? message.text : '';
      // Address the originating document only. A navigation can reuse both
      // the tab id and the frame id before an older inference finishes.
      const progress = Number.isSafeInteger(message.previewId) && sender.documentId && Number.isInteger(sender.tab?.id)
        ? [value => api.tabs.sendMessage(sender.tab.id, {type: 'reader-preview', id: message.previewId, value},
          {documentId: sender.documentId}).catch(() => {})] : [];
      Promise.resolve()
        .then(() => translate(text, String(message.direction || ''), cleanReaderGlossary(message.glossary), message.priority === true, message.local === true, ...progress))
        .then(result => reply({ok: true, text: result}), error => reply({ok: false, error: error?.message || String(error)}));
      return true;
    }
    if (message?.type === 'reader-capture') {
      // Only a tab's own content script may ask, and only for that tab's visible area.
      if (!Number.isInteger(sender.tab?.windowId) || sender.tab.active !== true) { reply({ok: false, error: 'no active tab'}); return; }
      isOff().then(off => {
        if (off) throw new Error('TRANSLATION_DISABLED');
        return api.tabs.captureVisibleTab(sender.tab.windowId, {format: 'png'});
      })
        .then(text => reply({ok: true, text}), error => reply({ok: false, error: error?.message || String(error)}));
      return true;
    }
    if (message?.type === 'reader-open-pdf') {
      const src = typeof message.src === 'string' && /^(?:https?|file):\/\//iu.test(message.src) ? message.src : '';
      isOff().then(off => {
        if (off) throw new Error('TRANSLATION_DISABLED');
        return api.tabs.create({url: readerPdfUrl(api.runtime, src)});
      }).then(() => reply({ok: true}), error => reply({ok: false, error: error.message}));
      return true;
    }
  });
  return {createMenus, togglePage};
}
