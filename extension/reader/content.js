// VocaLume reading tools on any website: whole-page and web-novel translation, selection
// translation, translated subtitles for streaming video (anime and more), and on-screen
// OCR translation for manga. Text goes through the same engine VocaLume uses everywhere
// else (local PLaMo / desktop app / the API the user chose).
(() => {
  if (window.__vocalumeReader) return;
  window.__vocalumeReader = true;
  const T = globalThis.VocaLumeReaderText, I18N = globalThis.VocaLumeReaderI18n;
  if (!T || !I18N || !chrome?.runtime?.id) return;
  const t = I18N.t;
  const top = window.top === window;
  const host = location.hostname.toLowerCase();
  const pageLang = () => document.documentElement.lang || document.querySelector('meta[http-equiv="content-language" i]')?.content || '';

  // ---------- settings ----------
  const settings = {target: 'zh', glossary: [], selectionButton: true, subtitles: {enabled: false, mode: 'bilingual'}, autoSites: {}, pageMode: 'bilingual'};
  function applySettings(saved) {
    if (saved.languageSettings) settings.target = saved.languageSettings.readTarget || settings.target;
    if ('readerGlossary' in saved) {
      const all = saved.readerGlossary || {};
      settings.glossary = [...(all.global || []), ...(all[host] || [])];
    }
    if ('readerSelectionButton' in saved) settings.selectionButton = saved.readerSelectionButton !== false;
    if ('readerSubtitles' in saved) settings.subtitles = {enabled: false, mode: 'bilingual', ...(saved.readerSubtitles || {})};
    if ('readerAutoSites' in saved) settings.autoSites = saved.readerAutoSites || {};
    if ('readerPageMode' in saved) settings.pageMode = saved.readerPageMode === 'replace' ? 'replace' : 'bilingual';
  }
  const SETTING_KEYS = ['languageSettings', 'readerGlossary', 'readerSelectionButton', 'readerSubtitles', 'readerAutoSites', 'readerPageMode'];
  const ready = chrome.storage.local.get(SETTING_KEYS).then(applySettings).catch(() => {});

  // ---------- translation client ----------
  let contextLost = false;
  const memo = new Map();
  const queue = [];
  let running = 0;
  function pump() {
    while (running < 3 && queue.length) {
      const job = queue.shift();
      running++;
      job.run().then(job.resolve, job.reject).finally(() => { running--; pump(); });
    }
  }
  const schedule = (run, priority = false) => new Promise((resolve, reject) => {
    const job = {run, resolve, reject};
    if (priority) queue.unshift(job); else queue.push(job);
    pump();
  });
  async function request(text, direction, priority) {
    if (contextLost) throw new Error('reload');
    try {
      const response = await chrome.runtime.sendMessage({type: 'reader-translate', text, direction, priority, glossary: T.matchingTerms(text, settings.glossary)});
      if (!response?.ok) throw new Error(response?.error || 'failed');
      return String(response.text || '').trim();
    } catch (error) {
      if (/context invalidated/iu.test(error?.message || '')) contextLost = true;
      throw error;
    }
  }
  /** Translates one block of text into the reading language. Resolves '' when nothing to do. */
  function translate(text, {priority = false, lang = pageLang()} = {}) {
    const source = String(text || '').trim();
    const direction = T.directionFor(source, settings.target, lang);
    if (!direction || !T.isTranslatable(source)) return Promise.resolve('');
    const key = direction + '\u0000' + source;
    if (!memo.has(key)) {
      const parts = T.splitLongText(source, 1500);
      const task = Promise.all(parts.map(part => schedule(() => request(part, direction, priority), priority)))
        .then(results => results.join(/^(?:zh|ja)-/u.test(direction) ? '' : ' ').trim());
      task.catch(() => memo.delete(key));
      memo.set(key, task);
      if (memo.size > 3000) memo.delete(memo.keys().next().value);
    }
    return memo.get(key);
  }

  // ---------- shared floating UI (shadow DOM so site styles do not leak in) ----------
  let ui;
  function uiRoot() {
    if (ui?.host.isConnected) return ui;
    const hostEl = document.createElement('vocalume-reader-ui');
    hostEl.setAttribute('data-vlr', '');
    const shadow = hostEl.attachShadow({mode: 'closed'});
    shadow.innerHTML = `<style>
      :host{all:initial}
      .pill{position:fixed;right:16px;bottom:16px;z-index:2147483646;display:flex;align-items:center;gap:6px;flex-wrap:wrap;max-width:min(560px,calc(100vw - 32px));
        font:13px/1.4 system-ui,-apple-system,"Segoe UI","PingFang TC","Noto Sans TC",sans-serif;color:#0f172a;background:#fff;border:1px solid #cbd5e1;border-radius:12px;padding:6px 8px;box-shadow:0 6px 24px rgba(15,23,42,.18)}
      .pill[hidden]{display:none}
      .brand{font-weight:700;color:#2563eb;margin-right:2px}
      .msg{padding:0 4px}
      button,label{font:inherit;color:inherit}
      button{border:1px solid #cbd5e1;background:#f8fafc;border-radius:8px;padding:3px 8px;cursor:pointer}
      button:hover{background:#e2e8f0}
      button.primary{background:#2563eb;border-color:#2563eb;color:#fff}
      label{display:flex;align-items:center;gap:4px;cursor:pointer}
      .x{border:0;background:transparent;font-size:16px;line-height:1;padding:2px 6px}
      .bubble{position:fixed;z-index:2147483647;max-width:min(420px,calc(100vw - 24px));max-height:50vh;overflow:auto;background:#fff;color:#0f172a;border:1px solid #cbd5e1;border-radius:12px;
        box-shadow:0 10px 30px rgba(15,23,42,.22);padding:10px 12px;font:15px/1.6 system-ui,-apple-system,"PingFang TC","Noto Sans TC","Hiragino Sans",sans-serif;white-space:pre-wrap}
      .bubble .bar{display:flex;gap:6px;justify-content:flex-end;margin-top:8px;font-size:12px}
      .bubble .src{color:#64748b;font-size:12px;margin-bottom:6px;max-height:4.8em;overflow:hidden}
      .fab{position:fixed;z-index:2147483647;width:28px;height:28px;border-radius:50%;border:0;background:#2563eb;color:#fff;font:700 13px/28px system-ui,sans-serif;padding:0;text-align:center;box-shadow:0 3px 10px rgba(37,99,235,.4);cursor:pointer}
      @media (prefers-color-scheme: dark){.pill,.bubble{background:#0f172a;color:#e2e8f0;border-color:#334155}button{background:#1e293b;border-color:#334155}button:hover{background:#334155}.bubble .src{color:#94a3b8}}
    </style><div class="pill" hidden></div>`;
    (document.body || document.documentElement).append(hostEl);
    ui = {host: hostEl, shadow, pill: shadow.querySelector('.pill')};
    return ui;
  }
  let pillOwner = '';
  function showPill(owner, build) {
    const {pill} = uiRoot();
    pillOwner = owner;
    pill.replaceChildren();
    const brand = document.createElement('span');
    brand.className = 'brand'; brand.textContent = 'VocaLume';
    pill.append(brand, ...build());
    const close = button('×', () => { pill.hidden = true; if (owner === 'manga') clearManga(); });
    close.className = 'x'; close.title = t('關閉');
    pill.append(close);
    pill.hidden = false;
  }
  const hidePill = owner => { if (ui && pillOwner === owner) ui.pill.hidden = true; };
  function button(label, onClick, primary = false) {
    const element = document.createElement('button');
    element.type = 'button'; element.textContent = label;
    if (primary) element.className = 'primary';
    element.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); onClick(event); });
    return element;
  }
  function message(text) {
    const span = document.createElement('span');
    span.className = 'msg'; span.textContent = text;
    return span;
  }

  // ---------- whole page and web novels ----------
  const BLOCK_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'DD', 'DT', 'TD', 'TH', 'FIGCAPTION', 'CAPTION', 'SUMMARY', 'LEGEND', 'LABEL']);
  const CONTAINER_TAGS = new Set(['DIV', 'SECTION', 'ARTICLE', 'MAIN', 'ASIDE', 'HEADER', 'FOOTER', 'NAV', 'UL', 'OL', 'DL', 'TABLE', 'TBODY', 'THEAD', 'TR', 'FORM', 'FIGURE', 'DETAILS', 'FIELDSET', 'CENTER']);
  const SKIP_SELECTOR = 'script,style,noscript,template,svg,math,code,pre,kbd,samp,textarea,input,select,button,iframe,canvas,video,audio,[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"],[translate="no"],.notranslate,[data-vlr],vocalume-reader-ui,vocalume-reader-layer,.jtl-social-translation,.jtl-social-controls';
  // Reading areas of popular web-novel sites: translated first and always included.
  const NOVEL_BODIES = [
    '.js-novel-text', '#novel_honbun', '#novel_p', '#novel_a', '.p-novel__body', '.novel_subtitle', '.p-novel__title', // 小説家になろう / ノクターン
    '.widget-episodeBody', '.widget-episodeTitle', // カクヨム
    '#honbun', '#maegaki', '#atogaki', // ハーメルン
    '#novelBody', '.novel-body', '.episode-title', // アルファポリス
    '[class*="novel-content" i]', '[class*="NovelContent" i]', '.read-content', '.chapter-content', '#chaptercontent', '#content.showtxt', '.txt_cont', // pixiv / Chinese & Korean novel sites
    '.entry-content', '.post-content', 'article'
  ];
  const isBlockish = element => BLOCK_TAGS.has(element.tagName) || CONTAINER_TAGS.has(element.tagName);
  function hasBlockChild(element) {
    let breaks = 0;
    for (const child of element.children) {
      if (child.hasAttribute('data-vlr')) continue;
      if (isBlockish(child)) return true;
      if (child.tagName === 'BR') breaks++;
    }
    // Lines separated by <br> (common on novel sites) are translated line by line.
    return breaks >= 2 && elementLength(element) > 40;
  }
  const elementLength = element => (element.textContent || '').length;
  function directText(element) {
    for (const node of element.childNodes) if (node.nodeType === 3 && node.nodeValue.trim()) return true;
    return false;
  }
  /** Splits very long <br>-separated text (common on novel sites) into translatable spans. */
  function splitBreaks(element) {
    const segments = [];
    let run = [];
    const flush = () => {
      if (run.some(node => (node.textContent || '').trim())) {
        const span = document.createElement('span');
        span.setAttribute('data-vlr-seg', '');
        run[0].before(span);
        span.append(...run);
        segments.push(span);
      }
      run = [];
    };
    for (const node of [...element.childNodes]) {
      if (node.nodeType === 1 && (node.tagName === 'BR' || isBlockish(node))) flush();
      else run.push(node);
    }
    flush();
    return segments;
  }

  const page = {active: false, mode: 'bilingual', blocks: new Map(), done: 0, failed: 0, pending: 0, observer: null, mutations: null, scanTimer: 0};
  function collectBlocks(root = document.body) {
    if (!root) return [];
    const found = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode: element => element.matches(SKIP_SELECTOR) || element.closest?.('[aria-hidden="true"]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    for (let element = walker.currentNode; element; element = walker.nextNode()) {
      if (element.nodeType !== 1 || element === root && root === document.body) continue;
      if (element.hasAttribute('data-vlr-block')) continue;
      const text = elementLength(element);
      if (!text) continue;
      if (element.hasAttribute('data-vlr-seg')) { found.push(element); continue; }
      if (BLOCK_TAGS.has(element.tagName) || (CONTAINER_TAGS.has(element.tagName) && directText(element))) {
        if (!hasBlockChild(element)) { found.push(element); continue; }
        if (directText(element) && element.querySelector(':scope > br')) {
          for (const segment of splitBreaks(element)) found.push(segment);
        }
      }
    }
    return found.filter(element => element.getClientRects().length && T.isTranslatable(T.elementText(element)));
  }
  function registerBlocks(elements) {
    for (const element of elements) {
      if (page.blocks.has(element)) continue;
      element.setAttribute('data-vlr-block', '');
      page.blocks.set(element, {state: 'waiting', source: ''});
      page.observer.observe(element);
    }
    throttledPill();
  }
  function scanPage() {
    if (!page.active) return;
    const novel = document.querySelectorAll(NOVEL_BODIES.join(','));
    for (const body of novel) registerBlocks(collectBlocks(body));
    registerBlocks(collectBlocks(document.body));
  }
  function fontSizeOf(element) {
    try { return getComputedStyle(element).fontSize; } catch { return ''; }
  }
  function renderBlock(element, text) {
    let output = element.querySelector(':scope > .vlr-tr');
    if (!output) {
      output = document.createElement('span');
      output.className = 'vlr-tr';
      output.setAttribute('data-vlr', '');
      output.style.setProperty('--vlr-size', fontSizeOf(element) || '1em');
      element.append(output);
    }
    output.lang = settings.target === 'zh' ? 'zh-Hant' : settings.target;
    output.textContent = text;
  }
  async function translateBlock(element) {
    const entry = page.blocks.get(element);
    if (!entry || !page.active || entry.state === 'busy') return;
    const source = T.elementText(element);
    if (entry.state === 'done' && entry.source === source) return;
    entry.state = 'busy'; entry.source = source; page.pending++;
    throttledPill();
    try {
      const translated = await translate(source);
      if (!page.active || !page.blocks.has(element)) return;
      if (translated && translated !== source) renderBlock(element, translated);
      entry.state = 'done'; page.done++;
    } catch (_error) {
      entry.state = 'failed'; page.failed++;
    } finally {
      page.pending--;
      throttledPill();
    }
  }
  function updatePagePill() {
    if (!top || !page.active) return;
    const total = page.blocks.size;
    showPill('page', () => {
      const parts = [message(page.pending ? t('翻譯中 {done}/{total}', {done: page.done, total}) : t('已翻譯 {done} 段', {done: page.done}))];
      if (page.failed) parts.push(button(t('{failed} 段失敗，點此重試', {failed: page.failed}), retryFailed));
      parts.push(button(page.mode === 'replace' ? t('雙語對照') : t('只看譯文'), () => setPageMode(page.mode === 'replace' ? 'bilingual' : 'replace')));
      const auto = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox'; box.checked = settings.autoSites[host] === true;
      box.addEventListener('change', () => saveAutoSite(box.checked));
      auto.append(box, t('此網站自動翻譯'));
      parts.push(auto, button(t('還原原文'), () => stopPage(true)));
      return parts;
    });
  }
  // The pill re-renders on every progress tick; throttle it so long pages stay smooth.
  const renderPill = updatePagePill;
  let pillFrame = 0;
  function throttledPill() { if (!pillFrame) pillFrame = requestAnimationFrame(() => { pillFrame = 0; renderPill(); }); }
  function retryFailed() {
    page.failed = 0;
    for (const [element, entry] of page.blocks) if (entry.state === 'failed') { entry.state = 'waiting'; translateBlock(element); }
  }
  function setPageMode(mode) {
    page.mode = mode === 'replace' ? 'replace' : 'bilingual';
    document.documentElement.classList.toggle('vlr-replace', page.mode === 'replace');
    chrome.storage.local.set({readerPageMode: page.mode}).catch(() => {});
    updatePagePill();
  }
  async function saveAutoSite(enabled) {
    const {readerAutoSites = {}} = await chrome.storage.local.get('readerAutoSites');
    const next = {...readerAutoSites};
    if (enabled) next[host] = true; else delete next[host];
    await chrome.storage.local.set({readerAutoSites: next});
  }
  async function startPage(mode) {
    await ready;
    if (page.active) { if (mode) setPageMode(mode); return; }
    page.active = true; page.done = 0; page.failed = 0;
    setPageMode(mode || settings.pageMode);
    document.documentElement.classList.add('vlr-on');
    page.observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) translateBlock(entry.target);
    }, {rootMargin: '800px 0px 1200px 0px'});
    page.mutations = new MutationObserver(records => {
      if (records.every(record => [...record.addedNodes].every(node => node.nodeType === 1 && node.hasAttribute?.('data-vlr')))) return;
      clearTimeout(page.scanTimer);
      page.scanTimer = setTimeout(scanPage, 500);
    });
    page.mutations.observe(document.body, {childList: true, subtree: true});
    scanPage();
  }
  function stopPage(user = false) {
    if (!page.active) return;
    page.active = false;
    page.observer?.disconnect(); page.mutations?.disconnect(); clearTimeout(page.scanTimer);
    for (const element of page.blocks.keys()) element.removeAttribute('data-vlr-block');
    page.blocks.clear();
    document.querySelectorAll('.vlr-tr').forEach(node => node.remove());
    document.documentElement.classList.remove('vlr-on', 'vlr-replace');
    hidePill('page');
    if (user && settings.autoSites[host]) saveAutoSite(false);
  }

  // ---------- selection ----------
  let fab, bubble;
  const removeSelectionUi = () => { fab?.remove(); fab = null; };
  function closeBubble() { bubble?.remove(); bubble = null; }
  function selectionRect() {
    const selection = getSelection();
    if (!selection?.rangeCount) return null;
    const rects = selection.getRangeAt(0).getClientRects();
    return rects.length ? rects[rects.length - 1] : selection.getRangeAt(0).getBoundingClientRect();
  }
  function selectedText() {
    const selection = getSelection();
    const text = selection?.toString().trim() || '';
    if (!text || text.length > 5000) return '';
    const anchor = selection.anchorNode?.parentElement;
    if (anchor?.closest('input,textarea,[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"],vocalume-reader-ui')) return '';
    return text;
  }
  async function showTranslation(text, rect) {
    closeBubble();
    const {shadow} = uiRoot();
    bubble = document.createElement('div');
    bubble.className = 'bubble';
    const source = document.createElement('div');
    source.className = 'src'; source.textContent = text;
    const body = document.createElement('div');
    body.textContent = t('翻譯中…');
    const bar = document.createElement('div');
    bar.className = 'bar';
    const copy = button(t('複製譯文'), async () => {
      await navigator.clipboard.writeText(body.textContent).catch(() => {});
      copy.textContent = t('已複製');
    });
    bar.append(copy, button(t('關閉'), closeBubble));
    bubble.append(source, body, bar);
    shadow.append(bubble);
    const left = Math.max(12, Math.min((rect?.left ?? innerWidth / 2 - 200), innerWidth - 432));
    const below = (rect?.bottom ?? 80) + 8;
    bubble.style.left = left + 'px';
    if (below + 160 < innerHeight) bubble.style.top = below + 'px';
    else bubble.style.bottom = Math.max(12, innerHeight - (rect?.top ?? innerHeight) + 8) + 'px';
    try {
      const translated = await translate(text, {priority: true});
      if (!bubble?.isConnected) return;
      body.textContent = translated || t('已經是目標語言。');
    } catch (_error) {
      body.textContent = t('翻譯失敗，請再試一次。');
    }
  }
  function translateSelection(text) {
    const value = text || selectedText();
    if (!value) return false;
    removeSelectionUi();
    showTranslation(value, selectionRect());
    return true;
  }
  document.addEventListener('mouseup', event => {
    if (event.button !== 0 || event.composedPath().includes(ui?.host)) return;
    setTimeout(() => {
      removeSelectionUi();
      if (!settings.selectionButton) return;
      const text = selectedText();
      const rect = text && selectionRect();
      if (!rect || !T.directionFor(text, settings.target, pageLang())) return;
      fab = document.createElement('button');
      fab.className = 'fab'; fab.type = 'button'; fab.textContent = '譯';
      fab.title = t('翻譯選取文字');
      fab.style.left = Math.min(innerWidth - 36, rect.right + 4) + 'px';
      fab.style.top = Math.max(4, rect.bottom + 4 > innerHeight - 32 ? rect.top - 32 : rect.bottom + 4) + 'px';
      fab.addEventListener('mousedown', event2 => event2.preventDefault());
      fab.addEventListener('click', () => { const value = text; removeSelectionUi(); showTranslation(value, rect); });
      uiRoot().shadow.append(fab);
    }, 10);
  }, true);
  document.addEventListener('mousedown', event => {
    if (event.composedPath().includes(ui?.host)) return;
    removeSelectionUi();
    closeBubble();
  }, true);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') { removeSelectionUi(); closeBubble(); } }, true);
  addEventListener('scroll', removeSelectionUi, {capture: true, passive: true});

  // ---------- translated subtitles for streaming video (anime, dramas, films) ----------
  // Text containers the players draw their own subtitles into.
  const SUBTITLE_SELECTORS = [
    '.player-timedtext-text-container', // Netflix
    '.dss-subtitle-renderer-cue-window', '.dss-subtitle-renderer-line', // Disney+
    '.atvwebplayersdk-captions-text', // Prime Video
    '.bmpui-ui-subtitle-overlay .bmpui-ui-subtitle-label', '.bmpui-subtitle-region-container', // Bitmovin (Crunchyroll and others)
    '.css-1u7zfla', '[data-testid="vilos-subtitles"]', // Crunchyroll
    '.bpx-player-subtitle-panel-text', '.bilibili-player-video-subtitle .subtitle-item-text', // Bilibili
    '.ani-player-subtitle', '#ani_video .vjs-text-track-display', // 巴哈姆特動畫瘋
    '.com-vod-VODSubtitle', '[class*="SubtitleText"]', // ABEMA and others
    '.CaptionBox', '.closed-caption-container', // Hulu
    '.vjs-text-track-cue', '.jw-text-track-cue', '.plyr__caption', '.shaka-text-container', '.dplayer-subtitle', '.art-subtitle', '.xgplayer-subtitle', '.prism-cc', '.mejs__captions-text', '.flowplayer .fp-captions'
  ];
  const subs = {timer: 0, last: '', shown: '', overlay: null, hideStyle: null, hiddenTracks: new Set()};
  const isVisible = element => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight;
  };
  function largestVideo() {
    let best = null, area = 0;
    for (const video of document.querySelectorAll('video')) {
      const rect = video.getBoundingClientRect();
      const size = rect.width * rect.height;
      if (size > area && rect.width > 160) { best = video; area = size; }
    }
    return best;
  }
  function currentSubtitle() {
    for (const selector of SUBTITLE_SELECTORS) {
      const nodes = [...document.querySelectorAll(selector)].filter(node => !node.closest('[data-vlr]') && isVisible(node));
      const text = nodes.map(node => T.elementText(node)).filter(Boolean).join('\n').trim();
      if (text) return {text, element: nodes[0], selector};
    }
    for (const video of document.querySelectorAll('video')) {
      for (const track of video.textTracks || []) {
        if (track.mode === 'disabled' || !track.activeCues?.length) continue;
        const text = [...track.activeCues].map(cue => String(cue.text || '').replace(/<[^>]+>/gu, '')).join('\n').trim();
        if (text) return {text, element: null, video, track};
      }
    }
    return null;
  }
  function subtitleOverlay() {
    const parent = document.fullscreenElement || document.webkitFullscreenElement || document.documentElement;
    if (subs.overlay?.isConnected && subs.overlay.parentNode === parent) return subs.overlay;
    subs.overlay?.remove();
    const overlay = document.createElement('div');
    overlay.setAttribute('data-vlr', '');
    overlay.className = 'vlr-subtitle';
    overlay.setAttribute('aria-live', 'polite');
    parent.append(overlay);
    subs.overlay = overlay;
    return overlay;
  }
  function placeSubtitle(found) {
    const overlay = subtitleOverlay();
    const video = found?.video || largestVideo();
    const videoRect = video?.getBoundingClientRect() || {left: 0, width: innerWidth, top: 0, bottom: innerHeight, height: innerHeight};
    const size = Math.max(15, Math.min(38, videoRect.height * 0.042));
    overlay.style.fontSize = size + 'px';
    overlay.style.maxWidth = Math.max(240, videoRect.width * 0.9) + 'px';
    overlay.style.left = (videoRect.left + videoRect.width / 2) + 'px';
    const replace = settings.subtitles.mode === 'replace';
    const anchor = found?.element?.getBoundingClientRect();
    const bottom = anchor && !replace
      ? innerHeight - anchor.top + 6
      : innerHeight - (Math.min(videoRect.bottom, innerHeight) - videoRect.height * 0.08);
    overlay.style.bottom = Math.max(8, bottom) + 'px';
  }
  function setOriginalHidden(found) {
    const replace = settings.subtitles.enabled && settings.subtitles.mode === 'replace';
    if (replace && !subs.hideStyle) {
      subs.hideStyle = document.createElement('style');
      subs.hideStyle.setAttribute('data-vlr', '');
      subs.hideStyle.textContent = SUBTITLE_SELECTORS.map(selector => `${selector}`).join(',') + '{visibility:hidden!important}';
      document.documentElement.append(subs.hideStyle);
    } else if (!replace && subs.hideStyle) { subs.hideStyle.remove(); subs.hideStyle = null; }
    if (replace && found?.track?.mode === 'showing') { found.track.mode = 'hidden'; subs.hiddenTracks.add(found.track); }
    if (!replace) { for (const track of subs.hiddenTracks) if (track.mode === 'hidden') track.mode = 'showing'; subs.hiddenTracks.clear(); }
  }
  async function tickSubtitles() {
    if (!settings.subtitles.enabled || document.hidden) return;
    const found = currentSubtitle();
    setOriginalHidden(found);
    const text = found?.text || '';
    if (text === subs.last) { if (text && subs.shown) placeSubtitle(found); return; }
    subs.last = text;
    // Never leave the previous line's translation under a new line while it loads.
    subs.shown = '';
    if (subs.overlay) subs.overlay.hidden = true;
    if (!text) return;
    try {
      const translated = await translate(text, {priority: true});
      if (subs.last !== text) return;
      const overlay = subtitleOverlay();
      overlay.replaceChildren();
      if (settings.subtitles.mode === 'replace' && !translated) overlay.textContent = text;
      else {
        const line = document.createElement('span');
        line.className = 'vlr-subtitle-line';
        line.textContent = translated || text;
        overlay.append(line);
      }
      overlay.hidden = !translated && settings.subtitles.mode !== 'replace';
      subs.shown = text;
      placeSubtitle(found);
    } catch (_error) { /* the next cue will try again */ }
  }
  function applySubtitleSettings() {
    // YouTube has VocaLume's own caption mode; leave it alone here.
    const enabled = settings.subtitles.enabled && !/(^|\.)youtube\.com$/u.test(host);
    clearInterval(subs.timer);
    if (enabled) subs.timer = setInterval(tickSubtitles, 250);
    else { subs.overlay?.remove(); subs.overlay = null; subs.last = ''; }
    setOriginalHidden(null);
  }

  // ---------- manga and other text in images: on-screen OCR ----------
  const manga = {layer: null, shadow: null, items: [], frame: null, port: null, framePromise: null, requests: new Map(), frameQueued: 0, nextId: 1};
  function mangaLayer() {
    if (manga.layer?.isConnected) return manga.shadow;
    const layer = document.createElement('vocalume-reader-layer');
    layer.setAttribute('data-vlr', '');
    layer.style.cssText = 'position:fixed;inset:0;z-index:2147483645;pointer-events:none;display:block';
    manga.shadow = layer.attachShadow({mode: 'closed'});
    manga.shadow.innerHTML = `<style>
      .item{position:fixed;pointer-events:auto;box-sizing:border-box;display:flex;align-items:center;justify-content:center;text-align:center;overflow:hidden;
        background:rgba(255,255,255,.96);color:#111;border-radius:8px;box-shadow:0 0 0 1px rgba(0,0,0,.08);padding:2px 3px;cursor:pointer;
        font-family:"PingFang TC","Noto Sans TC","Microsoft JhengHei","Hiragino Sans","Noto Sans JP",system-ui,sans-serif;font-weight:600;line-height:1.25;word-break:break-word;white-space:pre-wrap}
      .item.vertical{writing-mode:vertical-rl;text-orientation:upright;line-height:1.15}
      .item.pending{background:rgba(255,255,255,.55);color:transparent;box-shadow:0 0 0 2px rgba(37,99,235,.55)}
      .item.original{background:transparent;color:transparent;box-shadow:0 0 0 2px rgba(37,99,235,.7)}
      .item.bubble{display:block;padding:0;border-radius:0;box-shadow:none;background-color:transparent;background-repeat:no-repeat;background-size:100% 100%}
      .item.bubble .text{position:absolute;box-sizing:border-box;display:flex;align-items:center;justify-content:center;text-align:center;overflow:hidden;color:inherit}
      .item.bubble.vertical{writing-mode:horizontal-tb}
      .item.bubble .text.vertical{writing-mode:vertical-rl;text-orientation:upright;line-height:1.15}
      .item.bubble.pending{background-image:none!important;background-color:transparent;box-shadow:0 0 0 2px rgba(37,99,235,.55)}
      .item.bubble.original{background-image:none!important;box-shadow:none}
      .item.bubble.original .text{color:transparent}
    </style>`;
    document.documentElement.append(layer);
    manga.layer = layer;
    addEventListener('scroll', positionManga, {capture: true, passive: true});
    addEventListener('resize', positionManga, {passive: true});
    return manga.shadow;
  }
  let positionFrame = 0;
  function positionManga() {
    if (positionFrame) return;
    positionFrame = requestAnimationFrame(() => {
      positionFrame = 0;
      for (const item of manga.items) {
        const anchor = item.anchor;
        if (!anchor.isConnected) { item.element.hidden = true; continue; }
        const rect = anchor === document.documentElement
          ? {left: -scrollX + item.docX, top: -scrollY + item.docY, width: 1, height: 1}
          : anchor.getBoundingClientRect();
        const left = anchor === document.documentElement ? rect.left : rect.left + item.fx * rect.width;
        const topPx = anchor === document.documentElement ? rect.top : rect.top + item.fy * rect.height;
        const width = anchor === document.documentElement ? item.w : item.fw * rect.width;
        const height = anchor === document.documentElement ? item.h : item.fh * rect.height;
        Object.assign(item.element.style, {left: left + 'px', top: topPx + 'px', width: width + 'px', height: height + 'px'});
        item.element.hidden = width < 4 || height < 4;
      }
    });
  }
  function clearManga() {
    for (const item of manga.items) item.element.remove();
    manga.items = [];
    hidePill('manga');
  }
  function anchorAt(x, y) {
    manga.layer && (manga.layer.style.display = 'none');
    const stack = document.elementsFromPoint(Math.max(0, Math.min(innerWidth - 1, x)), Math.max(0, Math.min(innerHeight - 1, y)));
    manga.layer && (manga.layer.style.display = 'block');
    return stack.find(element => /^(IMG|CANVAS|VIDEO|PICTURE|svg)$/iu.test(element.tagName) && !element.closest('[data-vlr]')) || null;
  }
  function fitText(element, preferred) {
    let size = Math.max(9, Math.min(30, preferred));
    element.style.fontSize = size + 'px';
    while (size > 9 && (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1)) {
      size -= 1;
      element.style.fontSize = size + 'px';
    }
  }
  function addMangaItem(block) {
    const shadow = mangaLayer();
    const pad = Math.max(3, block.glyph * 0.25);
    // Inside a detected speech bubble, paint the bubble's own colour over the lettering and
    // set the translation in the space the bubble leaves; otherwise cover the text box.
    const bubble = block.bubble?.maskUrl?.startsWith('data:image/png') ? block.bubble : null;
    const box = bubble ? bubble.box : {x: block.box.x - pad, y: block.box.y - pad, w: block.box.w + pad * 2, h: block.box.h + pad * 2};
    const element = document.createElement('div');
    element.className = bubble ? 'item bubble pending' : 'item pending';
    element.title = block.text;
    let textEl = element, textBox = box;
    if (bubble) {
      element.style.backgroundImage = `url("${bubble.maskUrl}")`;
      element.style.color = bubble.ink;
      textEl = document.createElement('span');
      textEl.className = 'text';
      textBox = bubble.text;
      Object.assign(textEl.style, {left: `${(textBox.x - box.x) / box.w * 100}%`, top: `${(textBox.y - box.y) / box.h * 100}%`, width: `${textBox.w / box.w * 100}%`, height: `${textBox.h / box.h * 100}%`});
      element.append(textEl);
    }
    const anchor = anchorAt(box.x + box.w / 2, box.y + box.h / 2) || document.documentElement;
    const item = {element, textEl, block, anchor, w: box.w, h: box.h, tw: textBox.w, th: textBox.h, docX: box.x + scrollX, docY: box.y + scrollY};
    if (anchor !== document.documentElement) {
      const rect = anchor.getBoundingClientRect();
      Object.assign(item, {fx: (box.x - rect.left) / rect.width, fy: (box.y - rect.top) / rect.height, fw: box.w / rect.width, fh: box.h / rect.height});
    }
    element.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      element.classList.toggle('original');
    });
    shadow.append(element);
    manga.items.push(item);
    return item;
  }
  function ocrFrame() {
    if (manga.framePromise && manga.frame?.isConnected) return manga.framePromise;
    manga.frame?.remove();
    const frame = document.createElement('iframe');
    frame.setAttribute('data-vlr', '');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;width:1px;height:1px;left:-10px;top:-10px;border:0;opacity:0;pointer-events:none';
    frame.src = chrome.runtime.getURL('reader/ocr.html');
    manga.frame = frame;
    manga.framePromise = new Promise((resolve, reject) => {
      frame.addEventListener('load', () => {
        const channel = new MessageChannel();
        channel.port1.onmessage = event => manga.requests.get(event.data?.id)?.(event.data);
        frame.contentWindow.postMessage({type: 'vocalume-ocr-port'}, new URL(frame.src).origin, [channel.port2]);
        manga.port = channel.port1;
        resolve(channel.port1);
      }, {once: true});
      frame.addEventListener('error', reject, {once: true});
    });
    document.documentElement.append(frame);
    return manga.framePromise;
  }
  async function runManga({srcUrl} = {}) {
    await ready;
    let crop = {x: 0, y: 0, w: innerWidth, h: innerHeight};
    if (srcUrl) {
      const image = [...document.images].filter(img => (img.currentSrc || img.src) === srcUrl && isVisible(img))
        .sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (image) {
        const rect = image.getBoundingClientRect();
        const x = Math.max(0, rect.left), y = Math.max(0, rect.top);
        crop = {x, y, w: Math.min(innerWidth, rect.right) - x, h: Math.min(innerHeight, rect.bottom) - y};
      }
    }
    showPill('manga', () => [message(t('正在辨識畫面上的文字…'))]);
    // Hide our own overlays and the pill so the capture shows only the page.
    const hidden = [manga.layer, ui?.host].filter(Boolean);
    hidden.forEach(element => { element.style.visibility = 'hidden'; });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    let capture;
    try { capture = await chrome.runtime.sendMessage({type: 'reader-capture'}); } catch (error) { capture = {ok: false, error: error.message}; }
    hidden.forEach(element => { element.style.visibility = ''; });
    if (!capture?.ok) { showPill('manga', () => [message(t('無法擷取畫面。請在這個分頁按 VocaLume 圖示、右鍵選單或快捷鍵再試一次。'))]); return; }
    // Drop earlier boxes that overlap the area being read again.
    manga.items = manga.items.filter(item => {
      const overlaps = item.element.getBoundingClientRect();
      const inside = overlaps.left < crop.x + crop.w && overlaps.right > crop.x && overlaps.top < crop.y + crop.h && overlaps.bottom > crop.y;
      if (inside) item.element.remove();
      return !inside;
    });
    const port = await ocrFrame();
    const id = manga.nextId++;
    const placed = new Map();
    const finished = new Promise(resolve => {
      manga.requests.set(id, data => {
        if (data.type === 'progress') {
          const percent = Math.round(100 * data.loaded / Math.max(1, data.total));
          showPill('manga', () => [message(t('第一次使用要下載文字辨識模型（23 MB）… {percent}%', {percent}))]);
        } else if (data.type === 'blocks') {
          if (!data.blocks.length) { showPill('manga', () => [message(t('畫面上沒有找到可翻譯的文字。'))]); return; }
          showPill('manga', () => [message(t('找到 {count} 個對話框，翻譯中…', {count: data.blocks.length}))]);
          data.blocks.forEach((block, index) => placed.set(index, addMangaItem(block)));
          positionManga();
        } else if (data.type === 'translation') {
          const item = placed.get(data.index);
          if (!item) return;
          item.element.classList.remove('pending');
          item.textEl.textContent = data.text || item.block.text;
          const vertical = item.block.vertical && /^(zh|ja)$/u.test(settings.target) && (item.block.bubble ? item.th >= item.tw * 0.8 : item.th > item.tw * 1.3);
          item.textEl.classList.toggle('vertical', vertical);
          fitText(item.textEl, item.block.glyph * 0.95);
        } else if (data.type === 'done' || data.type === 'error') {
          manga.requests.delete(id);
          resolve(data);
        }
      });
    });
    port.postMessage({id, type: 'ocr', dataUrl: capture.text, crop, viewport: {w: innerWidth, h: innerHeight}, target: settings.target, lang: pageLang(), glossary: settings.glossary});
    const result = await finished;
    if (result.type === 'error') showPill('manga', () => [message(t('翻譯失敗，請再試一次。')), button(t('清除漫畫譯文'), clearManga)]);
    else if (placed.size) showPill('manga', () => [message(t('漫畫翻譯完成：{count} 個對話框。點一下譯文可看原文。', {count: placed.size})), button(t('清除漫畫譯文'), clearManga)]);
  }

  // ---------- commands from the popup, context menu and shortcuts ----------
  chrome.runtime.onMessage.addListener((payload, _sender, reply) => {
    switch (payload?.type) {
      case 'reader-page':
        if (payload.action === 'restore' || (payload.action === 'toggle' && page.active)) stopPage(true);
        else if (payload.action === 'mode') setPageMode(payload.mode);
        else startPage(payload.mode);
        reply?.({ok: true, active: page.active, mode: page.mode});
        return;
      case 'reader-selection':
        if (!translateSelection(payload.text) && payload.text === undefined && top && !getSelection()?.toString()) reply?.({ok: false});
        else reply?.({ok: true});
        return;
      case 'reader-manga':
        if (top || payload.frame === true) runManga(payload).catch(() => {});
        reply?.({ok: true});
        return;
      case 'reader-manga-clear':
        clearManga(); reply?.({ok: true});
        return;
      case 'reader-state':
        if (top) reply?.({ok: true, active: page.active, mode: page.mode, done: page.done, total: page.blocks.size, manga: manga.items.length, auto: settings.autoSites[host] === true});
        return;
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !SETTING_KEYS.some(name => changes[name])) return;
    const values = {};
    for (const name of SETTING_KEYS) if (changes[name]) values[name] = changes[name].newValue;
    const targetChanged = changes.languageSettings && changes.languageSettings.newValue?.readTarget !== changes.languageSettings.oldValue?.readTarget;
    applySettings(values);
    if (changes.readerSubtitles) applySubtitleSettings();
    if ((targetChanged || changes.readerGlossary) && page.active) { memo.clear(); stopPage(); startPage(); }
  });
  ready.then(() => {
    applySubtitleSettings();
    if (settings.autoSites[host] && (top || document.body?.innerText?.length > 200)) startPage();
  });
  // Exposed for tests only.
  globalThis.__vocalumeReaderInternals = {collectBlocks, currentSubtitle, translate, settings, page};
})();
