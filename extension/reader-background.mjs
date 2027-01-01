// Background half of the reading tools (page/novel, selection, subtitles, manga OCR, PDF).
// background.js calls installReaderTools() with its own translate function so every
// reading tool uses the engine and API the user already chose in VocaLume.

import {protectNames} from './translation-guards.mjs';
import {creatorNames} from './streamer-vocabulary.mjs';

// The default guard restores spelling and honorifics everywhere. Only a
// Chinese article with an explicit role or biographical detail gets a local
// presentation change. Never modify model input, shared cache or site text.
export function editorialName(text, direction, prose, glossary) {
  const unchanged = value => value;
  if (!prose || direction !== 'ja-zh' || glossary.length || !text.includes('さん') ||
      /[@＠#＃<>]|配信|実況|放送|ゲーム|視聴者|動画|ファン|推し|チャンネル|ニックネーム|愛称|あだ名|ハンドル|ペンネーム|芸名|仮名|アカウント|ユーザー|投稿|コメント|[VＶ]Tuber/iu.test(text)) return unchanged;
  const {entries} = protectNames(text);
  if (entries.length !== 1) return unchanged;
  const {start, end, source} = entries[0];
  if (!/^\p{Script=Han}{2,4}さん$/u.test(source)) return unchanged;
  const before = text.slice(0,start), after = text.slice(end);
  // Also recognize a role given after the name or a formal biographical
  // apposition. A particle, a Han string or a polite tone alone is not evidence.
  const role = /(?:記者|教授|研究員|研究者|講師|館長|校長|弁護士|医師|監督|代表取締役|部長|委員長|主催者|担当者)$/u;
  const note = /^（([^（）\n]{1,20})）(?:は|が|に|を|と|の)/u.exec(after);
  const introduced = before.endsWith('の') && role.test(before.slice(0,-1)) && /^(?:は|が|に|を|と|の)/u.test(after);
  const profile = note && (role.test(note[1]) || /^[1-9１-９][0-9０-９]歳$/u.test(note[1]));
  const elected = /^(?:は|が)(?:新たに)?(?:議長|校長|理事長|委員長|代表取締役|会長|市長|知事)に(?:就任|選出|任命)/u.test(after);
  if (!introduced && !profile && !elected) return unchanged;
  const name = source.slice(0,-2);
  if (creatorNames.includes(name) || /(?:員|者|長|屋|士|師|官|生|社|店|様|君|様方|子供|家|職人|大工|役人|名人|商人|住民|住人|常連|新人|夫婦|家族|同僚|友達|仲間|旦那|奥様|近所|親戚|兄弟|姉妹|息子|娘|助手|代理|知人|友人|後任|上司|部下)$/u.test(name)) return unchanged;
  return value => {
    const pos = value.indexOf(source);
    if (pos < 0 || pos !== value.lastIndexOf(source)) return value;
    const tail = value.slice(pos + source.length);
    return value.slice(0,pos) + name + tail.replace(/^[ \t]+(?=\p{Script=Han})/u, '');
  };
}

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

function validExcerpt(value, from) {
  if (typeof value !== 'string') return false
  if (from === 'ja') return value.length >= 6 && value.length <= 56 &&
    /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value) &&
    /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々ー、。！？・ ]+[。！？]$/u.test(value)
  return from === 'en' && /^[A-Z][a-zA-Z ',!?().&’–—-]{5,110}[.!?]$/u.test(value)
}

// Capture APIs return a whole viewport. Only a cropped PNG may cross the
// region boundary. Reject stale dimensions rather than guessing a crop.
export function regionPixels(area, width, height) {
  const {x, y, w, h, vw, vh} = area || {};
  if (![x, y, w, h, vw, vh, width, height].every(Number.isSafeInteger) ||
      x < 0 || y < 0 || w < 8 || h < 8 || vw > 32768 || vh > 32768 ||
      x + w > vw || y + h > vh || width <= 0 || height <= 0 ||
      Math.abs(width * vh - height * vw) > Math.max(width, height, vw, vh) * 2) return null;
  const left = Math.ceil(x * width / vw), right = Math.floor((x + w) * width / vw);
  const top = Math.ceil(y * height / vh), bottom = Math.floor((y + h) * height / vh);
  if (right <= left || bottom <= top || (right - left) * (bottom - top) > 16777216) return null;
  return {left, top, width: right - left, height: bottom - top};
}

async function cropCapture(url, area) {
  if (!url?.startsWith('data:image/png;base64,')) throw new Error('capture unavailable');
  const image = await createImageBitmap(await (await fetch(url)).blob());
  try {
    const rect = regionPixels(area, image.width, image.height);
    if (!rect) throw new Error('viewport changed');
    const {left, top, width, height} = rect;
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d').drawImage(image, left, top, width, height, 0, 0, width, height);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({type:'image/png'})).arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 16384)
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
    return 'data:image/png;base64,' + btoa(binary);
  } finally { image.close(); }
}

export function installReaderTools({translate: normalTranslate, review: normalReview, lanes, privateReader, regionReady, chrome: api = globalThis.chrome}) {
  // Test harnesses that load background.js without these APIs get nothing registered.
  if (!api?.contextMenus || !api.runtime?.onMessage) return null;
  const normal = {translate: normalTranslate, review: normalReview};
  const forSender = sender => sender.tab?.incognito === true || api.extension?.inIncognitoContext === true
    ? privateReader(sender.tab?.id, sender.documentId, sender.frameId) : normal;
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

  // A site that is always translated needs its model as soon as the page is there. Wake a
  // running App while the page still loads. No text is sent here.
  if (lanes) api.tabs?.onUpdated?.addListener((_id, change, tab) => {
    if (change.status !== 'loading') return;
    let host;
    try { host = new URL(change.url || tab?.url).hostname; } catch { return; }
    if (host) Promise.resolve(api.storage.local.get('readerAutoSites'))
      .then(saved => saved?.readerAutoSites?.[host] === true && lanes.ask()).catch(() => {});
  });

  api.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== api.runtime.id) return;
    if (message?.type === 'reader-recovery-active') {
      reply({ok: !!sender.documentId && sender.frameId === 0 && sender.tab?.active === true &&
        Number.isInteger(sender.tab.id)});
      return;
    }
    if (message?.type === 'reader-lanes') {
      Promise.resolve().then(() => lanes?.ask()).then(value => reply({lanes: value || 0}), () => reply({lanes: 0}));
      return true;
    }
    if (message?.type === 'reader-local-lines') {
      const {direction, pageRun, text} = message;
      const lines = typeof text === 'string' && text.length <= (direction === 'ja-zh' ? 400 : 1000) ? text.split('\n') : [];
      if (!sender.documentId || sender.frameId !== 0 || sender.tab?.active !== true ||
          !Number.isInteger(sender.tab.id) || !Number.isSafeInteger(pageRun) || pageRun < 1 ||
          !['ja-zh','en-zh'].includes(direction) || lines.length < 2 || lines.length > 8 ||
          lines.some(line => !line.trim() || line !== line.trim() || /[\p{Cc}\u2028\u2029<>]/u.test(line))) {
        reply({ok: false, error: 'cancelled'});
        return;
      }
      const run = sender.documentId + ':' + pageRun;
      const {translate} = forSender(sender);
      const heading = direction === 'en-zh' && validExcerpt(message.pageHeading, 'en') ? message.pageHeading : undefined;
      Promise.resolve().then(() => translate(text, direction, [], false, 'local-lines', undefined, run, heading))
        .then(value => reply({ok: true, text: value}), error => reply({ok: false, error: error?.message || 'failed'}));
      return true;
    }
    if (message?.type === 'reader-local-recovery') {
      if (!sender.documentId || sender.frameId !== 0 || sender.tab?.active !== true ||
          !Number.isInteger(sender.tab.id) || !Number.isSafeInteger(message.pageRun) ||
          !['ja-zh','en-zh'].includes(message.direction) || typeof message.text !== 'string' ||
          !message.text.trim() || message.text.length > (message.direction === 'ja-zh' ? 230 : 420)) {
        reply({ok: false, error: 'cancelled'});
        return;
      }
      const run = sender.documentId + ':' + message.pageRun;
      const {translate} = forSender(sender);
      Promise.resolve().then(() => translate(message.text, message.direction, [], false, 'recover-lead', undefined, run))
        .then(text => reply({ok: true, text}), error => reply({ok: false, error: error?.message || 'failed'}));
      return true;
    }
    if (message?.type === 'reader-local-fill') {
      const {pageRun, text, direction} = message;
      if (!sender.documentId || sender.frameId !== 0 || sender.tab?.active !== true ||
          !Number.isInteger(sender.tab.id) || !Number.isSafeInteger(pageRun) || pageRun < 1 ||
          typeof text !== 'string' || !text.trim() || text.length > 1500 ||
          typeof direction !== 'string' || !/^[a-z]{2}-[a-z]{2}$/u.test(direction) ||
          direction.slice(0, 2) === direction.slice(3) || direction === 'zh-ja' ||
          message.pageHeading !== undefined || message.priority || message.previewId !== undefined) {
        reply({ok:false,error:'cancelled'});
        return;
      }
      const run = sender.documentId + ':' + pageRun;
      const {translate} = forSender(sender);
      const terms = cleanReaderGlossary(message.glossary);
      const present = editorialName(text, direction, message.prose === true, terms);
      // Gap recovery never needs a second block as a reference.
      Promise.resolve().then(() => translate(text, direction, terms, false, 'local-fill', undefined, run))
        .then(result => reply({ok:true,text:present(result)}), error => reply({ok:false,error:error?.message || 'failed'}));
      return true;
    }
    if (message?.type === 'reader-translate') {
      const text = typeof message.text === 'string' ? message.text : '';
      const direction = String(message.direction || '');
      const glossary = cleanReaderGlossary(message.glossary);
      const present = editorialName(text, direction, message.prose === true, glossary);
      // Address the originating document only. A navigation can reuse both
      // the tab id and the frame id before an older inference finishes.
      const run = sender.documentId && Number.isSafeInteger(message.pageRun) && !message.priority
        ? sender.documentId + ':' + message.pageRun : undefined;
      if ((sender.tab?.incognito === true || api.extension?.inIncognitoContext === true) && (!text.trim() || text.length > 3000 || !/^[a-z]{2}-[a-z]{2}$/u.test(direction) || direction.slice(0, 2) === direction.slice(3))) {
        reply({ok:false, error:'cancelled'}); return;
      }
      const {translate} = forSender(sender);
      const heading = run && (direction === 'en-zh' || direction === 'ja-zh') && !glossary.length &&
        validExcerpt(message.pageHeading, direction.slice(0, 2)) ? message.pageHeading : undefined;
      const progress = Number.isSafeInteger(message.previewId) && sender.documentId && Number.isInteger(sender.tab?.id)
        ? [value => api.tabs.sendMessage(sender.tab.id, {type: 'reader-preview', id: message.previewId, value: present(value)},
          {documentId: sender.documentId}).catch(() => {})] : [];
      // Derive identity from the browser, never the payload. A lease may
      // accompany an ungrouped read without turning it into a page group.
      const lease = sender.frameId === 0 && sender.tab?.active === true && Number.isInteger(sender.tab.id) &&
        !sender.tab.incognito && !api.extension?.inIncognitoContext && /^[0-9a-f-]{32,36}$/iu.test(sender.documentId) &&
        Number.isSafeInteger(message.leaseRun) && message.leaseRun > 0 && message.leaseRun < 1e12 &&
        (message.pageRun === undefined || (message.opening === true && message.leaseRun === message.pageRun)) &&
        !message.priority && !message.local && !message.prose && !message.glossary?.length &&
        ['en-zh','ja-zh'].includes(direction) && text.trim() && text.length < 150 && !/[\r\n<>]/u.test(text)
          ? sender.documentId + ':' + message.leaseRun : undefined;
      Promise.resolve()
        .then(() => lease ? translate(text, direction, [], false, false, progress[0], run, heading, message.opening === true, undefined, lease)
          : translate(text, direction, glossary, message.priority === true, message.local === true, ...(message.opening === true && !message.priority ? [progress[0], run, heading, true]
          : run ? [progress[0], run, ...(heading ? [heading] : [])] : progress)))
        .then(result => reply({ok: true, text: present(result), ...(lanes && {lanes: lanes.known()})}), error => reply({ok: false, error: error?.message || String(error)}));
      return true;
    }
    if (message?.type === 'reader-review') {
      // A finished paragraph, read once more while the engine has nothing else to do. '' keeps it.
      const direction = String(message.direction || ''), text = typeof message.text === 'string' ? message.text : '';
      if (!sender.documentId || sender.tab?.active !== true || !Number.isInteger(sender.tab.id) ||
          !Number.isSafeInteger(message.pageRun) || message.pageRun < 1 ||
          !['en-zh','ja-zh'].includes(direction) || !text.trim() || text.length > 1500) {
        reply({ok: true, text: ''});
        return;
      }
      const run = sender.documentId + ':' + message.pageRun;
      const {review} = forSender(sender);
      const heading = (direction === 'en-zh' || direction === 'ja-zh') && validExcerpt(message.pageHeading, direction.slice(0, 2)) ? message.pageHeading : undefined;
      Promise.resolve().then(() => review && run && text ? review(text, direction, run, heading) : '')
        .then(value => reply({ok: true, text: value}), () => reply({ok: true, text: ''}));
      return true;
    }
    if (message?.type === 'reader-region-ready') {
      Promise.resolve().then(async () => !await isOff() && !!await regionReady?.())
        .then(ok => reply({ok}), () => reply({ok:false}));
      return true;
    }
    if (message?.type === 'reader-region-translate') {
      const {direction, text} = message;
      if (sender.url !== api.runtime.getURL('reader/ocr.html') || sender.tab?.active !== true ||
          !Number.isInteger(sender.tab.id) || typeof text !== 'string' || !text.trim() ||
          text.length > 3000 || typeof direction !== 'string' || !/^[a-z]{2}-[a-z]{2}$/u.test(direction)) {
        reply({ok:false});
        return;
      }
      const {translate} = forSender(sender);
      Promise.resolve().then(async () => {
        if (await isOff() || !await regionReady?.()) throw new Error('disabled');
        return translate(text, direction, cleanReaderGlossary(message.glossary), true, 'local-region');
      }).then(text => reply({ok:true,text}), () => reply({ok:false}));
      return true;
    }
    if (message?.type === 'reader-capture') {
      const tab = sender.tab, area = message.area, region = area !== undefined;
      if (!Number.isInteger(tab?.windowId) || !Number.isInteger(tab.id) || tab.active !== true ||
          (region && (sender.frameId !== 0 || !regionPixels(area, area?.vw, area?.vh)))) {
        reply({ok:false, error:'no active tab'});
        return;
      }
      // A tab switch during capture must discard the image, even if the
      // original tab was active when the content script asked.
      let changed = false;
      const activated = info => { if (info.windowId === tab.windowId && info.tabId !== tab.id) changed = true; };
      const updated = (id, change) => { if (id === tab.id && (change.url || change.status === 'loading')) changed = true; };
      api.tabs.onActivated?.addListener(activated);
      api.tabs.onUpdated?.addListener(updated);
      const check = async () => {
        if (await isOff() || (region && !await regionReady?.())) throw new Error('TRANSLATION_DISABLED');
        const now = api.tabs.get ? await api.tabs.get(tab.id) : region ? null : tab;
        if (changed || !now?.active || now.windowId !== tab.windowId || now.id !== tab.id ||
            (tab.url && tab.url !== now.url)) throw new Error('tab changed');
      };
      Promise.resolve().then(async () => {
        await check();
        const image = await api.tabs.captureVisibleTab(tab.windowId, {format:'png'});
        await check();
        if (!region) return image;
        const output = await cropCapture(image, area);
        await check();
        return output;
      }).then(text => reply({ok:true,text}), () => reply({ok:false, error:'capture unavailable'}))
        .finally(() => {
          api.tabs.onActivated?.removeListener?.(activated);
          api.tabs.onUpdated?.removeListener?.(updated);
        });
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

// Called by the worker after it detaches the old desktop translator's caches.
// Send only an invalidation signal, including to inactive tabs and subframes.
// Pages without a reader must stay untouched (no injection or navigation).
export async function notifyReaderTranslatorChanged(api = globalThis.chrome) {
  if (!api?.tabs?.query || !api.tabs.sendMessage) return;
  const tabs = await api.tabs.query({}).catch(() => []);
  await Promise.allSettled(tabs.filter(tab => Number.isInteger(tab.id) && tab.id >= 0)
    .map(async tab => api.tabs.sendMessage(tab.id, {type:'reader-translator-changed'})));
}
