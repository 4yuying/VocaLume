// VocaLume PDF reader: renders each page with pdf.js, groups the text layer into paragraphs,
// translates them with VocaLume's translator and draws the translation where the original sat.
// Pages without a text layer (scans) are read with the on-device OCR first.
const T = globalThis.VocaLumeReaderText, {t, ready: i18nReady} = globalThis.VocaLumeReaderI18n;
const $ = selector => document.querySelector(selector);
const LANGUAGES = {zh: '繁體中文', ja: '日本語', en: 'English', ko: '한국어', es: 'Español', fr: 'Français', de: 'Deutsch', pt: 'Português', it: 'Italiano', ru: 'Русский', th: 'ไทย', vi: 'Tiếng Việt', id: 'Bahasa Indonesia', ar: 'العربية'};
const state = {pdf: null, target: 'zh', glossary: [], pages: [], memo: new Map(), queue: [], active: 0, ocr: null,
  documentVersion: 0, translationVersion: 0, total: 0, done: 0, observer: null};
let pdfjs;

function localize() {
  const pairs = [['[data-mode="overlay"]', '譯文'], ['[data-mode="side"]', '並排'], ['[data-mode="original"]', '原文'], ['#print', '列印'],
    ['.empty h1', '翻譯 PDF'], ['.empty p:not(.hint):not(#permission)', '把 PDF 拖進來，或按「開啟檔案」。網頁上的 PDF 可以在 VocaLume 圖示裡按「翻譯此 PDF」，或在連結上按右鍵。'],
    ['.hint', '排版會保留在原位；沒有文字層的掃描頁會先在這台電腦上做文字辨識。']];
  for (const [selector, key] of pairs) { const element = $(selector); if (element) element.textContent = t(key); }
  const open = $('.open');
  open.firstChild.nodeValue = t('開啟檔案');
  document.documentElement.lang = {'zh-TW': 'zh-Hant', 'zh-CN': 'zh-Hans'}[globalThis.VocaLumeReaderI18n.locale()] || globalThis.VocaLumeReaderI18n.locale();
}

const setStatus = text => { $('#status').textContent = text; };
let progressFrame = 0;
function progress() {
  if (progressFrame) return;
  progressFrame = requestAnimationFrame(() => {
    progressFrame = 0;
    if (!powered) return;
    const {done, total} = state;
    if (total) setStatus(done < total ? t('翻譯中 {done}/{total}', {done, total}) : t('已翻譯 {done} 段', {done}));
  });
}

// ---------- translation ----------
let powered = true, pausedDocument = false;
function pump() {
  while (state.active < 3 && state.queue.length) {
    const job = state.queue.shift();
    state.active++;
    job().finally(() => { state.active--; pump(); });
  }
}
function translate(text, version) {
  if (!powered || pausedDocument) return Promise.resolve('');
  const target = state.target;
  const direction = T.directionFor(text, target, '');
  if (!direction) return Promise.resolve('');
  const key = direction + '\u0000' + text;
  if (!state.memo.has(key)) {
    const task = new Promise((resolve, reject) => {
      state.queue.push(async () => {
        try {
          const parts = T.splitLongText(text, 1500), out = [];
          for (const part of parts) {
            if (!powered || version !== state.translationVersion) { resolve(''); return; }
            const response = await T.requestTranslation(chrome.runtime, {text: part, direction, glossary: T.matchingTerms(part, state.glossary)});
            if (!response?.ok) throw new Error(response?.error || 'failed');
            out.push(String(response.text || '').trim());
          }
          resolve(out.join(/^(?:zh|ja)$/u.test(target) ? '' : ' '));
        } catch (error) { reject(error); }
      });
      pump();
    });
    task.catch(() => { if (state.memo.get(key) === task) state.memo.delete(key); });
    state.memo.set(key, task);
  }
  return state.memo.get(key);
}

// ---------- layout ----------
function fit(element, preferred, minimum = 6) {
  let size = Math.max(minimum, preferred);
  element.style.fontSize = size + 'px';
  while (size > minimum && (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1)) {
    size -= 0.5;
    element.style.fontSize = size + 'px';
  }
}
function drawBlock(page, block) {
  for (const layer of [page.layer, page.translatedLayer]) {
    const element = document.createElement('div');
    element.className = 'block pending';
    Object.assign(element.style, {left: block.box.x + 'px', top: block.box.y + 'px', width: Math.max(block.box.w, 8) + 'px', height: Math.max(block.box.h, block.lineHeight || 8) + 'px'});
    element.title = block.text;
    element.addEventListener('click', () => element.classList.toggle('showing-original'));
    layer.append(element);
    (block.elements ||= []).push(element);
  }
}
async function translateBlock(block) {
  const version = state.translationVersion;
  try {
    const text = await translate(block.text, version);
    if (!powered || version !== state.translationVersion) return;
    for (const element of block.elements) {
      element.classList.remove('pending');
      element.style.outline = '';
      element.textContent = text || block.text;
      fit(element, Math.min(28, (block.lineHeight || 12) * 0.92));
    }
  } catch (_error) {
    if (!powered || version !== state.translationVersion) return;
    for (const element of block.elements) { element.classList.remove('pending'); element.textContent = block.text; element.style.outline = '1px solid #f97316'; }
  } finally {
    if (version === state.translationVersion) {
      state.done++;
      progress();
    }
  }
}

async function textBlocks(page, viewport) {
  const content = await page.pdf.getTextContent();
  const items = [];
  for (const item of content.items) {
    if (!item.str?.trim()) continue;
    const tx = pdfjs.Util.transform(viewport.transform, item.transform);
    const height = Math.hypot(tx[2], tx[3]);
    if (Math.abs(tx[1]) > height * 0.2) continue; // rotated text keeps its original drawing
    items.push({str: item.str, x: tx[4], y: tx[5] - height * 0.85, w: Math.max(item.width * viewport.scale, height * 0.3), h: height * 1.05});
  }
  return T.groupPdfItems(items);
}

async function ocrBlocks(canvas, cssScale, documentVersion) {
  state.ocr ??= import('./ocr-engine.mjs');
  const {recognize} = await state.ocr;
  const context = canvas.getContext('2d', {willReadFrequently: true});
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  if (documentVersion !== state.documentVersion) return [];
  setStatus(t('正在辨識畫面上的文字…'));
  const result = await recognize({width: canvas.width, height: canvas.height, data: pixels.data}, (loaded, total) => {
    if (documentVersion === state.documentVersion) setStatus(t('第一次使用要下載文字辨識模型（23 MB）… {percent}%', {percent: Math.round(100 * loaded / total)}));
  });
  return T.groupOcrRegions(result.regions, {minConfidence: 0.6}).map(block => ({
    text: block.text, lineHeight: block.glyph / cssScale,
    box: {x: block.box.x / cssScale, y: block.box.y / cssScale, w: block.box.w / cssScale, h: block.box.h / cssScale}
  }));
}

async function renderPage(page, documentVersion) {
  if (page.rendering) return;
  page.rendering = true;
  const ratio = Math.min(2.5, devicePixelRatio || 1) * (page.scale < 1.2 ? 1.5 : 1);
  const viewport = page.pdf.getViewport({scale: page.scale});
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width * ratio);
  canvas.height = Math.round(viewport.height * ratio);
  page.sheet.prepend(canvas);
  await page.pdf.render({canvasContext: canvas.getContext('2d'), viewport: page.pdf.getViewport({scale: page.scale * ratio})}).promise;
  if (documentVersion !== state.documentVersion) return;
  let blocks = await textBlocks(page, viewport);
  if (blocks.length === 0) {
    blocks = await ocrBlocks(canvas, ratio, documentVersion);
  }
  if (documentVersion !== state.documentVersion) return;
  page.blocks = blocks;
  state.total += blocks.length;
  for (const block of blocks) drawBlock(page, block);
  progress();
  await Promise.all(blocks.map(translateBlock));
}

async function layoutPages(pdf, width, documentVersion) {
  const container = $('#pages');
  container.replaceChildren();
  const observer = new IntersectionObserver(entries => {
    if (documentVersion !== state.documentVersion) return;
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      renderPage(entry.target.page, documentVersion).catch(() => {
        if (documentVersion === state.documentVersion) setStatus(t('翻譯失敗，請再試一次。'));
      });
    }
  }, {rootMargin: '1200px 0px'});
  state.observer = observer;
  for (let number = 1; number <= pdf.numPages; number++) {
    const pdfPage = await pdf.getPage(number);
    if (documentVersion !== state.documentVersion) return;
    const base = pdfPage.getViewport({scale: 1});
    const scale = Math.min(2.2, width / base.width);
    const viewport = pdfPage.getViewport({scale});
    const row = document.createElement('div');
    row.className = 'page';
    const sheet = document.createElement('div');
    sheet.className = 'sheet source';
    const translated = document.createElement('div');
    translated.className = 'sheet translated';
    for (const element of [sheet, translated]) { element.style.width = viewport.width + 'px'; element.style.height = viewport.height + 'px'; }
    const layer = document.createElement('div'), translatedLayer = document.createElement('div');
    layer.className = translatedLayer.className = 'layer';
    const label = document.createElement('span');
    label.className = 'page-number'; label.textContent = String(number);
    sheet.append(layer, label);
    translated.append(translatedLayer);
    row.append(sheet, translated);
    container.append(row);
    const page = {number, pdf: pdfPage, scale, sheet, layer, translatedLayer, blocks: null};
    row.page = page;
    state.pages.push(page);
    observer.observe(row);
  }
}

async function openPdf(data, name) {
  const documentVersion = ++state.documentVersion;
  state.observer?.disconnect();
  state.pdf?.destroy().catch(() => {});
  state.pdf = null;
  state.translationVersion++;
  state.pages = [];
  state.total = state.done = 0;
  state.memo.clear();
  $('#name').textContent = name || '';
  document.title = (name ? name + ' · ' : '') + 'VocaLume PDF';
  setStatus(t('翻譯中…'));
  try {
    const [module, bytes] = await Promise.all([pdfjs ?? import('./vendor/pdfjs/pdf.min.mjs'), data]);
    if (documentVersion !== state.documentVersion) return;
    pdfjs = module;
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
    const pdf = await pdfjs.getDocument({
      data: bytes,
      cMapUrl: new URL('./vendor/pdfjs/cmaps/', import.meta.url).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('./vendor/pdfjs/standard_fonts/', import.meta.url).href,
      isEvalSupported: false
    }).promise;
    if (documentVersion !== state.documentVersion) { await pdf.destroy(); return; }
    state.pdf = pdf;
    const width = Math.min(1000, Math.max(480, (document.body.dataset.mode === 'side' ? innerWidth / 2 : innerWidth) - 60));
    await layoutPages(pdf, width, documentVersion);
  } catch (_error) {
    if (documentVersion === state.documentVersion) setStatus(t('翻譯失敗，請再試一次。'));
  }
}

function openFile(file) {
  openPdf(file.arrayBuffer().then(buffer => new Uint8Array(buffer)), file.name);
}

async function openSource(src) {
  let url;
  try { url = new URL(src); } catch { setStatus(t('翻譯失敗，請再試一次。')); return; }
  const name = decodeURIComponent(url.pathname.split('/').pop() || url.hostname);
  try {
    const response = await fetch(url.href, {credentials: 'include'});
    if (!response.ok) throw new Error(String(response.status));
    await openPdf(new Uint8Array(await response.arrayBuffer()), name);
  } catch (_error) {
    // The site does not allow cross-origin reads: ask once for this site only.
    const origin = url.protocol === 'file:' ? 'file:///*' : url.origin + '/*';
    const box = $('#permission'), grant = $('#grant');
    box.hidden = false;
    grant.textContent = url.protocol === 'file:'
      ? t('請在擴充功能詳細資料開啟「允許存取檔案網址」，或按「開啟檔案」。')
      : t('允許 VocaLume 讀取 {site} 的 PDF', {site: url.hostname});
    grant.onclick = async () => {
      if (url.protocol === 'file:') { $('#file').click(); return; }
      if (await chrome.permissions.request({origins: [origin]})) { box.hidden = true; openSource(src); }
    };
    setStatus('');
  }
}

function setMode(mode) {
  if (!powered) return;
  if (pausedDocument && mode !== 'original') {
    pausedDocument = false;
    state.done = 0;
    state.translationVersion++;
    for (const page of state.pages) for (const block of page.blocks || []) {
      for (const el of block.elements) el.classList.add('pending');
      void translateBlock(block);
    }
  }
  document.body.dataset.mode = mode;
  for (const button of document.querySelectorAll('button[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  chrome.storage.local.set({readerPdfMode: mode}).catch(() => {});
}

async function init() {
  await i18nReady;
  localize();
  const saved = await chrome.storage.local.get(['languageSettings', 'readerGlossary', 'readerPdfMode', 'extensionEnabled', 'translationEnabled']);
  const sync = () => {
    powered = saved.translationEnabled !== false && saved.extensionEnabled !== false;
    if (!powered) {
      state.translationVersion++;
      state.memo.clear();
      pausedDocument = true;
      for (const job of state.queue.splice(0)) void job();
      for (const button of document.querySelectorAll('button[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === 'original'));
      document.body.dataset.mode = 'original';
      for (const page of state.pages) for (const block of page.blocks || []) for (const el of block.elements) el.textContent = '';
      setStatus(t('翻譯已暫停，保留原文與記錄。'));
    } else setStatus('');
    $('#target').disabled = !powered;
    for (const button of document.querySelectorAll('button[data-mode]')) button.disabled = !powered;
  };
  sync();
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== 'local' || !(changes.translationEnabled || changes.extensionEnabled)) return;
    for (const key of ['translationEnabled','extensionEnabled']) if (changes[key]) saved[key] = changes[key].newValue;
    sync();
  });
  state.target = saved.languageSettings?.readTarget || 'zh';
  state.glossary = saved.readerGlossary?.global || [];
  const select = $('#target');
  for (const [code, label] of Object.entries(LANGUAGES)) select.append(new Option(label, code, false, code === state.target));
  select.addEventListener('change', () => {
    state.target = select.value;
    state.translationVersion++;
    state.done = 0;
    state.memo.clear();
    if (state.pdf) for (const page of state.pages) {
      for (const block of page.blocks || []) { block.elements.forEach(element => element.classList.add('pending')); translateBlock(block); }
    }
    progress();
  });
  setMode(saved.readerPdfMode || 'overlay');
  for (const button of document.querySelectorAll('button[data-mode]')) button.addEventListener('click', () => setMode(button.dataset.mode));
  $('#print').addEventListener('click', () => print());
  $('#file').addEventListener('change', event => {
    const file = event.target.files?.[0];
    if (file) openFile(file);
    event.target.value = '';
  });
  addEventListener('dragover', event => { event.preventDefault(); $('#empty')?.classList.add('drag'); });
  addEventListener('drop', event => {
    event.preventDefault();
    const file = [...event.dataTransfer.files].find(item => /pdf$/iu.test(item.type) || /\.pdf$/iu.test(item.name));
    if (file) openFile(file);
  });
  const src = new URLSearchParams(location.search).get('src');
  if (src) openSource(src);
}
init();
