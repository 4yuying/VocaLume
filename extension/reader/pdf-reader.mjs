// VocaLume PDF reader: renders each page with pdf.js, groups the text layer into paragraphs,
// translates them with VocaLume's translator and draws the translation where the original sat.
// Pages without a text layer (scans) are read with the on-device OCR first.
const T = globalThis.VocaLumeReaderText, {t, ready: i18nReady} = globalThis.VocaLumeReaderI18n;
const $ = selector => document.querySelector(selector);
const LANGUAGES = {zh: '繁體中文', ja: '日本語', en: 'English', ko: '한국어', es: 'Español', fr: 'Français', de: 'Deutsch', pt: 'Português', it: 'Italiano', ru: 'Русский', th: 'ไทย', vi: 'Tiếng Việt', id: 'Bahasa Indonesia', ar: 'العربية'};
const state = {pdf: null, target: 'zh', glossary: [], pages: [], memo: new Map(), queue: new Set(), active: 0, ocr: null,
  documentVersion: 0, translationVersion: 0, total: 0, done: 0, failed: 0, observer: null};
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
    if (!powered || pausedDocument || document.body.dataset.mode === 'original') return;
    const {done, total, failed} = state;
    if ((failed || (total && deferredScans.size)) && done >= total) setStatus(t('部分文字未能翻譯，已保留原文。'));
    else if (total) setStatus(done < total ? t('翻譯中 {done}/{total}', {done, total}) : t('已翻譯 {done} 段', {done}));
  });
}

// ---------- translation ----------
let powered = true, pausedDocument = false;
// Preloading prepares canvases, not translation priority. Page order lets
// us locate the viewport without reading every row on a long jump.
function visiblePage() {
  const pages = state.pages;
  if (!pages[0]?.row) return null;
  const top = Math.max(0, $('.toolbar')?.getBoundingClientRect().bottom || 0);
  let lo = 0, hi = pages.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (pages[mid].row.getBoundingClientRect().bottom <= top) lo = mid + 1;
    else hi = mid;
  }
  let best = null, coverage = 0;
  for (let i = lo; i < pages.length; i++) {
    const rect = pages[i].row.getBoundingClientRect();
    if (rect.top >= innerHeight) break;
    const height = Math.min(innerHeight, rect.bottom) - Math.max(top, rect.top);
    if (height > coverage) { best = pages[i]; coverage = height; }
  }
  return best;
}

// One FIFO position per distinct request. Repeated headers on later pages
// point at the same job, so they can promote it without resending it.
const waiting = new Map(), jobsByKey = new Map();
let bypassed = 0, lastFocus = null, batching = false;
function indexJob(job, page) {
  if (!page || typeof page !== 'object' || job.pages.has(page)) return;
  job.pages.add(page);
  if (state.queue.has(job)) waitOnPage(job, page);
}
function waitOnPage(job, page) {
  if (!waiting.has(page)) waiting.set(page, new Set());
  waiting.get(page).add(job);
}
const deferredFits = new Set();
function resetTranslations() {
  state.translationVersion++;
  state.failed = 0;
  deferredFits.clear();
  state.memo.clear();
  for (const job of state.queue) job.cancel();
  state.queue.clear(); waiting.clear(); jobsByKey.clear();
  lastFocus = null; bypassed = 0;
}
function takeJob(focus) {
  const oldest = state.queue.values().next().value;
  const local = waiting.get(focus)?.values().next().value;
  // Allow one extra bypass on a fresh jump, but even continuous jumping
  // cannot starve the oldest job.
  const permit = bypassed < 6 || (bypassed === 6 && focus !== lastFocus);
  const job = local && permit ? local : oldest;
  bypassed = job === oldest ? 0 : bypassed + 1;
  lastFocus = focus;
  state.queue.delete(job);
  for (const page of job.pages) {
    const bucket = waiting.get(page);
    bucket.delete(job);
    if (!bucket.size) waiting.delete(page);
  }
  return job;
}
function pump() {
  if (batching || !powered || pausedDocument || document.body.dataset.mode === 'original' || !state.queue.size || state.active >= 3) return;
  const focus = visiblePage();
  // Leave one slot for a visible scan that has not finished extracting yet.
  const limit = focus && !focus.blocks && !focus.failed ? 2 : 3;
  while (state.active < limit && state.queue.size) {
    const job = takeJob(focus);
    state.active++;
    job.run().finally(() => { state.active--; pump(); });
  }
}
function translate(text, version, page) {
  if (!powered || pausedDocument || version !== state.translationVersion) return Promise.resolve('');
  const target = state.target;
  const direction = T.directionFor(text, target, '');
  if (!direction) return Promise.resolve('');
  const key = direction + '\u0000' + text;
  const existing = jobsByKey.get(key);
  if (existing) indexJob(existing, page);
  if (!state.memo.has(key)) {
    const task = new Promise((resolve, reject) => {
      const current = () => powered && !pausedDocument && version === state.translationVersion;
      const runtime = {sendMessage(message) {
        if (!current()) throw new Error('cancelled');
        return chrome.runtime.sendMessage(message);
      }};
      let parts;
      const out = [];
      const job = {key, pages: new Set(), cancel: () => resolve(''), run: async () => {
        try {
          if (!current()) return resolve('');
          parts ??= T.splitLongText(text, 1500);
          while (out.length < parts.length) {
            const part = parts[out.length];
            const response = await T.requestTranslation(runtime, {text: part, direction, glossary: T.matchingTerms(part, state.glossary)});
            if (!current()) return resolve('');
            if (!response?.ok) throw new Error(response?.error || 'failed');
            const translated = String(response.text || '').trim();
            if (!translated) throw new Error('empty translation');
            out.push(translated);
            // A long offscreen paragraph yields between requests. Keep its
            // completed pieces and the single promise shared by all copies.
            if (out.length < parts.length) {
              const focus = visiblePage();
              if (document.body.dataset.mode === 'original' || (waiting.has(focus) && !job.pages.has(focus))) {
                state.queue.add(job);
                for (const owner of job.pages) waitOnPage(job, owner);
                return;
              }
            }
          }
          resolve(out.join(/^(?:zh|ja)$/u.test(target) ? '' : ' '));
        } catch (error) { reject(error); }
        finally {
          if (!state.queue.has(job) && jobsByKey.get(key) === job) jobsByKey.delete(key);
        }
      }};
      state.queue.add(job);
      jobsByKey.set(key, job);
      indexJob(job, page);
    });
    task.catch(() => { if (state.memo.get(key) === task) state.memo.delete(key); });
    state.memo.set(key, task);
    pump();
  }
  return state.memo.get(key);
}

// Index the entire group before filling slots, including on target changes.
function queuePages(pages) {
  if (!powered || pausedDocument) return;
  batching = true;
  try {
    for (const page of pages) for (const block of page.blocks || []) {
      for (const el of block.elements) el.classList.add('pending');
      void translateBlock(block, page);
    }
  } finally { batching = false; pump(); }
}

// ---------- layout ----------
function fit(element, preferred, minimum = 6) {
  let size = Math.max(minimum, preferred);
  element.style.fontSize = size + 'px';
  while (size > minimum && (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1)) {
    size = Math.max(minimum, size - 0.5);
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
function fitBlock(block) {
  const mode = document.body.dataset.mode;
  if (mode === 'original') { deferredFits.add(block); return; }
  // Both boxes have identical dimensions. Measure the visible layer only.
  const visible = (mode === 'side' && block.elements[1]) || block.elements[0];
  fit(visible, Math.min(28, (block.lineHeight || 12) * 0.92));
  for (const el of block.elements) if (el !== visible) el.style.fontSize = visible.style.fontSize;
}
async function translateBlock(block, page) {
  const version = state.translationVersion;
  try {
    const text = await translate(block.text, version, page);
    if (!powered || version !== state.translationVersion) return;
    for (const element of block.elements) {
      element.classList.remove('pending');
      element.style.outline = '';
      element.textContent = text || block.text;
    }
  } catch (_error) {
    if (!powered || version !== state.translationVersion) return;
    state.failed++;
    for (const element of block.elements) { element.classList.remove('pending'); element.textContent = block.text; element.style.outline = '1px solid #f97316'; }
  } finally {
    if (version === state.translationVersion) {
      fitBlock(block);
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

const deferredScans = new Set();
const canScan = () => powered && !pausedDocument && document.body.dataset.mode !== 'original';
async function scanPage(page, documentVersion) {
  // Leave the row unobserved until an explicit mode change. Even a late
  // intersection record must not requeue it while the reader is paused.
  if (!canScan()) { deferredScans.add(page); return; }
  state.ocr ??= import('./ocr-engine.mjs').catch(error => { state.ocr = null; throw error; });
  const {loadOcr} = await state.ocr;
  if (documentVersion !== state.documentVersion) return;
  if (!canScan()) { deferredScans.add(page); return; }
  // Loading the model can outlive a mode change or even the document.
  // Recheck before reading pixels or starting inference.
  setStatus(t('正在辨識畫面上的文字…'));
  let loading = true;
  const pipeline = await loadOcr((loaded, total) => {
    if (loading && canScan() && documentVersion === state.documentVersion) setStatus(t('第一次使用要下載文字辨識模型（23 MB）… {percent}%', {percent: Math.round(100 * loaded / total)}));
  }).finally(() => { loading = false; });
  if (documentVersion !== state.documentVersion) return;
  if (!canScan()) { deferredScans.add(page); return; }
  const {canvas, cssScale} = page.scan;
  const context = canvas.getContext('2d', {willReadFrequently: true});
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const result = await pipeline.run({width: canvas.width, height: canvas.height, data: pixels.data});
  if (documentVersion !== state.documentVersion) return;
  const blocks = T.groupOcrRegions(result.regions, {minConfidence: 0.6}).map(block => ({
    text: block.text, lineHeight: block.glyph / cssScale,
    box: {x: block.box.x / cssScale, y: block.box.y / cssScale, w: block.box.w / cssScale, h: block.box.h / cssScale}
  }));
  page.scan = null;
  finishPage(page, blocks);
}

// Canvas and OCR preparation have their own two slots. Do not hold them
// until translation finishes: a distant jump must be able to prepare text.
const preload = new Set();
let preparing = 0;
function preparePages() {
  while (preparing < 2 && preload.size) {
    const focus = visiblePage();
    const page = preload.has(focus) ? focus : preload.values().next().value;
    preload.delete(page);
    state.observer.unobserve(page.row);
    const version = state.documentVersion;
    preparing++;
    renderPage(page, version).catch(() => {
      if (version !== state.documentVersion) return;
      // Retain failed scans even if the error arrives after the reader resumed.
      // Only another explicit translation request can retry the canvas.
      if (page.scan) {
        deferredScans.add(page);
        if (!canScan()) return;
      }
      page.failed = true;
      if (powered && !pausedDocument) setStatus(t('翻譯失敗，請再試一次。'));
    }).finally(() => {
      preparing--;
      preparePages();
      pump();
    });
  }
}
function pageSize(pdfPage, width) {
  const base = pdfPage.getViewport({scale: 1});
  const scale = Math.min(2.2, width / base.width);
  return {scale, view: pdfPage.getViewport({scale})};
}
function sizePage(page, {scale, view}) {
  page.scale = scale;
  for (const element of [page.sheet, page.translated]) {
    element.style.width = view.width + 'px';
    element.style.height = view.height + 'px';
  }
}
async function renderPage(page, documentVersion) {
  if (page.rendering) return;
  page.rendering = true;
  if (page.scan) return scanPage(page, documentVersion);
  if (!page.pdf) {
    const pdfPage = await state.pdf.getPage(page.number);
    if (documentVersion !== state.documentVersion) return;
    page.pdf = pdfPage;
    sizePage(page, pageSize(pdfPage, page.width));
  }
  const ratio = Math.min(2.5, devicePixelRatio || 1) * (page.scale < 1.2 ? 1.5 : 1);
  const viewport = page.pdf.getViewport({scale: page.scale});
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width * ratio);
  canvas.height = Math.round(viewport.height * ratio);
  page.sheet.prepend(canvas);
  await page.pdf.render({canvasContext: canvas.getContext('2d'), viewport: page.pdf.getViewport({scale: page.scale * ratio})}).promise;
  if (documentVersion !== state.documentVersion) return;
  const blocks = await textBlocks(page, viewport);
  if (documentVersion !== state.documentVersion) return;
  if (blocks.length === 0) {
    page.scan = {canvas, cssScale: ratio};
    return scanPage(page, documentVersion);
  }
  finishPage(page, blocks);
}
function finishPage(page, blocks) {
  page.blocks = blocks;
  state.total += blocks.length;
  for (const block of blocks) drawBlock(page, block);
  progress();
  queuePages([page]);
}

async function layoutPages(pdf, width, documentVersion) {
  const container = $('#pages');
  container.replaceChildren();
  // Reserve all page positions in document order. A jump to page N no
  // longer waits for N-1 getPage calls. Correct mixed sizes before drawing.
  const first = await pdf.getPage(1);
  if (documentVersion !== state.documentVersion) return;
  const estimate = pageSize(first, width);
  const observer = new IntersectionObserver(entries => {
    if (documentVersion !== state.documentVersion || observer !== state.observer) return;
    for (const entry of entries) {
      const page = entry.target.page;
      if (!entry.isIntersecting) preload.delete(page);
      else if (!page.rendering) preload.add(page);
    }
    preparePages();
  }, {rootMargin: '1200px 0px'});
  state.observer = observer;
  for (let number = 1; number <= pdf.numPages; number++) {
    const row = document.createElement('div');
    row.className = 'page';
    const sheet = document.createElement('div');
    sheet.className = 'sheet source';
    const translated = document.createElement('div');
    translated.className = 'sheet translated';
    const layer = document.createElement('div'), translatedLayer = document.createElement('div');
    layer.className = translatedLayer.className = 'layer';
    const label = document.createElement('span');
    label.className = 'page-number'; label.textContent = String(number);
    sheet.append(layer, label);
    translated.append(translatedLayer);
    row.append(sheet, translated);
    const page = {number, row, pdf: number === 1 ? first : null, width, sheet, translated, layer, translatedLayer, blocks: null};
    sizePage(page, estimate);
    row.page = page;
    state.pages.push(page);
    container.append(row);
    observer.observe(row);
  }
}

async function openPdf(data, name) {
  const documentVersion = ++state.documentVersion;
  state.observer?.disconnect();
  preload.clear();
  deferredScans.clear();
  state.pdf?.destroy().catch(() => {});
  state.pdf = null;
  resetTranslations();
  // A malformed replacement can fail before layoutPages runs.
  if (state.pages.length) $('#pages').replaceChildren();
  state.pages = [];
  state.total = state.done = 0;
  $('#name').textContent = name || '';
  document.title = (name ? name + ' · ' : '') + 'VocaLume PDF';
  setStatus(!powered || pausedDocument ? t('翻譯已暫停，保留原文與記錄。') :
    canScan() ? t('翻譯中…') : '');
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
  const version = state.documentVersion;
  let url;
  try { url = new URL(src); } catch { setStatus(t('翻譯失敗，請再試一次。')); return; }
  const name = decodeURIComponent(url.pathname.split('/').pop() || url.hostname);
  try {
    const response = await fetch(url.href, {credentials: 'include'});
    if (!response.ok) throw new Error(String(response.status));
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (version === state.documentVersion) await openPdf(bytes, name);
  } catch (_error) {
    if (version !== state.documentVersion) return;
    // The site does not allow cross-origin reads: ask once for this site only.
    const origin = url.protocol === 'file:' ? 'file:///*' : url.origin + '/*';
    const box = $('#permission'), grant = $('#grant');
    box.hidden = false;
    grant.textContent = url.protocol === 'file:'
      ? t('請在擴充功能詳細資料開啟「允許存取檔案網址」，或按「開啟檔案」。')
      : t('允許 VocaLume 讀取 {site} 的 PDF', {site: url.hostname});
    grant.onclick = async () => {
      if (version !== state.documentVersion) return;
      if (url.protocol === 'file:') { $('#file').click(); return; }
      if (await chrome.permissions.request({origins: [origin]}) && version === state.documentVersion) { box.hidden = true; openSource(src); }
    };
    setStatus('');
  }
}

function setMode(mode) {
  if (!powered) return;
  if (pausedDocument && mode !== 'original') {
    pausedDocument = false;
    state.done = 0;
    resetTranslations();
    queuePages(state.pages);
  }
  const previous = document.body.dataset.mode;
  document.body.dataset.mode = mode;
  if (state.pdf && mode === 'original') setStatus('');
  if (state.pdf && previous === 'original' && mode !== 'original') progress();
  if (canScan() && deferredScans.size) {
    // Reuse the original canvases and the two preparation slots, nearest pages first.
    for (const page of deferredScans) {
      page.failed = false;
      page.rendering = false;
      state.observer.observe(page.row);
    }
    deferredScans.clear();
  }
  if (mode !== 'original' && deferredFits.size) {
    for (const block of deferredFits) fitBlock(block);
    deferredFits.clear();
  }
  pump();
  for (const button of document.querySelectorAll('button[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  chrome.storage.local.set({readerPdfMode: mode}).catch(() => {});
}

async function init() {
  await i18nReady;
  localize();
  const saved = await chrome.storage.local.get(['languageSettings', 'readerGlossary', 'readerPdfMode', 'extensionEnabled', 'translationEnabled']);
  const sync = (translatorChanged = false) => {
    powered = saved.translationEnabled !== false && saved.extensionEnabled !== false;
    if (!powered || (translatorChanged && (state.documentVersion || state.pages.length))) {
      pausedDocument = true;
      resetTranslations();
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
    if (area !== 'local') return;
    // Invalidate queued pages and long tails without reading provider settings.
    const changed = ['speechMode','cloudTranslation','openrouterKey','nvidiaKey','draftTranslationEngine','readerGlossary']
      .some(key => Object.hasOwn(changes,key));
    if (!(changed || changes.translationEnabled || changes.extensionEnabled)) return;
    for (const key of ['translationEnabled','extensionEnabled']) if (changes[key]) saved[key] = changes[key].newValue;
    if (changes.readerGlossary) state.glossary = changes.readerGlossary.newValue?.global || [];
    sync(changed);
  });
  state.target = saved.languageSettings?.readTarget || 'zh';
  state.glossary = saved.readerGlossary?.global || [];
  const select = $('#target');
  for (const [code, label] of Object.entries(LANGUAGES)) select.append(new Option(label, code, false, code === state.target));
  select.addEventListener('change', () => {
    state.target = select.value;
    resetTranslations();
    state.done = 0;
    if (state.pdf) queuePages(state.pages);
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
