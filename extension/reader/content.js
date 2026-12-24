// VocaLume reading tools on any website: whole-page and web-novel translation, selection
// translation, translated subtitles for streaming video (anime and more), and on-screen
// OCR translation for manga. Text goes through the same engine VocaLume uses everywhere
// else (the selected desktop model or the API the user chose).
(() => {
  // A copy left behind by an extension reload has a dead connection; the one the background
  // injects for Alt+A must still start next to it. Older versions marked the page with `true`.
  if (window.__vocalumeReader?.alive?.()) return;
  const T = globalThis.VocaLumeReaderText, I18N = globalThis.VocaLumeReaderI18n;
  if (!T || !I18N || !chrome?.runtime?.id) return;
  window.__vocalumeReader = {alive: () => { try { return Boolean(chrome.runtime?.id); } catch { return false; } }};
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
    if ('extensionEnabled' in saved) masterOn = saved.extensionEnabled !== false;
    if ('translationEnabled' in saved) translateOn = saved.translationEnabled !== false;
    extensionOn = masterOn && translateOn;
    if ('readerSelectionButton' in saved) settings.selectionButton = saved.readerSelectionButton !== false;
    if ('readerSubtitles' in saved) settings.subtitles = {enabled: false, mode: 'bilingual', ...(saved.readerSubtitles || {})};
    if ('readerAutoSites' in saved) settings.autoSites = saved.readerAutoSites || {};
    if ('readerPageMode' in saved) settings.pageMode = saved.readerPageMode === 'replace' ? 'replace' : 'bilingual';
  }
  let masterOn = true, translateOn = true, extensionOn = true;
  const SETTING_KEYS = ['extensionEnabled', 'translationEnabled', 'languageSettings', 'readerGlossary', 'readerSelectionButton', 'readerSubtitles', 'readerAutoSites', 'readerPageMode'];
  const ready = chrome.storage.local.get(SETTING_KEYS).then(applySettings).catch(() => { extensionOn = false; });

  // ---------- translation client ----------
  let contextLost = false;
  const memo = new Map();
  const queue = [];
  const previews = new Map();
  let nextPreview = 0, epoch = 0;
  // Interactive requests get one reserved slot even during a full-page job.
  const urgent = [];
  let running = 0;
  function pump() {
    while ((running < 4 && urgent.length) || (running < 3 && queue.length)) {
      const job = urgent.shift() || queue.shift();
      running++;
      job.run().then(job.resolve, job.reject).finally(() => { running--; pump(); });
    }
  }
  const schedule = (run, priority = false) => new Promise((resolve, reject) => {
    const job = {run, resolve, reject};
    (priority ? urgent : queue).push(job);
    pump();
  });
  async function request(text, direction, priority, local, onPreview) {
    if (!extensionOn) throw new Error('cancelled');
    if (contextLost) throw new Error('reload');
    const previewId = onPreview ? ++nextPreview : undefined;
    if (onPreview) previews.set(previewId, onPreview);
    try {
      const response = await T.requestTranslation(chrome.runtime, {text, direction, priority, local, ...(previewId && {previewId}), glossary: T.matchingTerms(text, settings.glossary)});
      if (!response?.ok) throw new Error(response?.error || 'failed');
      return String(response.text || '').trim();
    } catch (error) {
      if (/context invalidated/iu.test(error?.message || '')) contextLost = true;
      throw error;
    } finally { previews.delete(previewId); }
  }
  /** Translates one block of text into the reading language. Resolves '' when nothing to do. */
  function translate(text, {priority = false, local = false, lang = pageLang(), plain = text, onPreview} = {}) {
    const source = String(text || '').trim();
    const direction = T.directionFor(plain, settings.target, lang);
    if (!direction || !T.isTranslatable(plain)) return Promise.resolve('');
    const generation = epoch;
    const key = JSON.stringify([direction, local, source, T.matchingTerms(source, settings.glossary)]);
    if (!memo.has(key)) {
      const parts = T.splitLongText(source, 1500);
      const task = Promise.all(parts.map((part, index) => schedule(() => {
        if (generation !== epoch || !extensionOn) return Promise.reject(new Error('cancelled'));
        return request(part, direction, priority, local, !index && onPreview ? value => {
          if (generation === epoch && extensionOn) onPreview(value);
        } : undefined);
      }, priority)))
        .then(results => results.join(/-(?:zh|ja)$/u.test(direction) ? '' : ' ').trim());
      task.catch(() => { if (memo.get(key) === task) memo.delete(key); });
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
      :host{all:initial;display:contents}
      :host([data-reader-toolbar]){display:block!important;box-sizing:border-box;min-width:0;flex:0 0 auto;grid-column:1/-1}
      :host([data-reader-toolbar]) .pill{position:relative;inset:auto;z-index:auto;margin:8px auto;width:fit-content;max-width:calc(100% - 8px)}
      .pill.above{bottom:auto;top:12px}
      .pill{box-sizing:border-box;position:fixed;right:16px;bottom:16px;z-index:2147483646;display:flex;align-items:center;gap:6px;flex-wrap:wrap;max-width:min(560px,calc(100vw - 32px));
        font:13px/1.4 system-ui,-apple-system,"Segoe UI","PingFang TC","Noto Sans TC",sans-serif;color:#262626;background:#fff;border:1px solid #bcbcbc;border-radius:6px;padding:6px 8px;box-shadow:0 6px 24px rgba(15,23,42,.18)}
      .pill[hidden]{display:none}
      .brand{font-weight:700;color:#0165dd;margin-right:2px}
      .msg{padding:0 4px}
      button,label{font:inherit;color:inherit}
      button{border:1px solid #bcbcbc;background:#f7f7f7;border-radius:5px;padding:3px 8px;cursor:pointer}
      button:hover{background:#e2e2e2}
      button.primary{background:#0165dd;border-color:#0165dd;color:#fff}
      label{display:flex;align-items:center;gap:4px;cursor:pointer}
      .x{border:0;background:transparent;font-size:16px;line-height:1;padding:2px 6px}
      .bubble{box-sizing:border-box;overflow-wrap:anywhere;position:fixed;z-index:2147483647;max-width:min(420px,calc(100vw - 24px));max-height:50vh;overflow:auto;background:#fff;color:#262626;border:1px solid #bcbcbc;border-radius:6px;
        box-shadow:0 10px 30px rgba(15,23,42,.22);padding:10px 12px;font:15px/1.6 system-ui,-apple-system,"PingFang TC","Noto Sans TC","Hiragino Sans",sans-serif;white-space:pre-wrap;overflow-wrap:anywhere}
      .bubble .bar{display:flex;gap:6px;justify-content:flex-end;margin-top:8px;font-size:12px}
      .bubble .src{color:#595959;font-size:12px;margin-bottom:6px;max-height:6.4em;overflow:auto}
      .fab{position:fixed;z-index:2147483647;width:28px;height:28px;border-radius:50%;border:0;background:#0165dd;color:#fff;font:700 13px/28px system-ui,sans-serif;padding:0;text-align:center;box-shadow:0 3px 10px rgba(1,101,221,.4);cursor:pointer}
      @media (prefers-color-scheme: dark){.brand{color:#98c5ff}.pill,.bubble{background:#2d2d2d;color:#e2e2e2;border-color:#505050}button{background:#242424;border-color:#505050}button:hover{background:#505050}.bubble .src{color:#bcbcbc}}
    button:focus-visible,input:focus-visible{outline:2px solid currentColor;outline-offset:2px}input{accent-color:#0165dd}
    </style><div class="pill" hidden></div>`;
    (document.body || document.documentElement).append(hostEl);
    ui = {host: hostEl, shadow, pill: shadow.querySelector('.pill')};
    return ui;
  }
  let pillOwner = '';
  function showPill(owner, build) {
    const {pill,host: container} = uiRoot();
    const toolbar = owner === 'page';
    if (toolbar && !container.hasAttribute('data-reader-toolbar')) {
      const body = document.body;
      // Keep controls in flow, leaving text and fields unobstructed.
      // Avoid inserting a sibling into a horizontal flex row.
      if (body && !(/flex/.test(getComputedStyle(body).display) && getComputedStyle(body).flexDirection.startsWith('row')))
        body.prepend(container);
    }
    container.toggleAttribute('data-reader-toolbar', toolbar);
    pill.classList.remove('above');
    pillOwner = owner;
    pill.replaceChildren();
    const brand = document.createElement('span');
    brand.className = 'brand'; brand.textContent = 'VocaLume';
    pill.append(brand, ...build());
    const close = button('×', () => { if (owner === 'page') page.dismissed = true; pill.hidden = true; if (owner === 'manga') clearManga(); });
    close.className = 'x'; close.title = t('關閉');
    pill.append(close);
    pill.hidden = false;
    if (owner === 'selection' && selectionAnchor?.getBoundingClientRect().bottom > pill.getBoundingClientRect().top - 8)
      pill.classList.add('above');
  }
  const hidePill = owner => {
    if (!ui || pillOwner !== owner) return;
    ui.pill.hidden = true;
    ui.host.removeAttribute('data-reader-toolbar');
    if (!ui.shadow.querySelector('.fab,.bubble')) ui.host.remove();
  };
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

  // ---------- in-place replacement ----------
  // The translation is written into the page's own text nodes. Links and emphasis travel with it
  // as <i1>…</i1>, so they end up around the right words and keep working.
  const UNTOUCHED = 'script,style,noscript,template,svg,math,textarea,select,button,iframe,[data-vlr]:not([data-vlr-seg]),.vlr-tr';
  const KEPT = 'code,kbd,samp,[translate="no"],.notranslate';
  const INLINE_DISPLAY = /^(?:inline$|contents|ruby)/u;
  function blockOf(element) {
    while (element?.parentElement && INLINE_DISPLAY.test(getComputedStyle(element).display)) element = element.parentElement;
    return element;
  }
  /** Text nodes under `root` (inside `range` when given), one group per paragraph or <br> line. */
  function textGroups(root, range) {
    const groups = [];
    let block = null, group = null;
    const add = node => {
      const parent = node.parentElement;
      if (!parent || parent.closest(UNTOUCHED) || !parent.getClientRects().length) return;
      const start = range && node === range.startContainer ? range.startOffset : 0;
      const end = range && node === range.endContainer ? range.endOffset : node.nodeValue.length;
      if (end <= start) return;
      const owner = blockOf(parent.closest('ruby') || parent);
      if (!group || owner !== block) { group = []; groups.push(group); block = owner; }
      // Furigana belongs to the original words, so it goes away with them.
      group.push({node, start, end, original: node.nodeValue, text: parent.closest('rt,rp') ? '' : node.nodeValue.slice(start, end)});
    };
    if (root.nodeType === 3) add(root);
    else {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === 1) { if (node.tagName === 'BR') group = null; } else if (!range || range.intersectsNode(node)) add(node);
      }
    }
    return groups.filter(slots => slots.some(slot => slot.text.trim()));
  }
  /** Splits one group into plain runs and inline elements, and writes the text to translate. */
  function layoutGroup(slots) {
    const words = slots.filter(slot => slot.text.trim());
    let base = words[0].node.parentElement;
    while (!words.every(slot => base.contains(slot.node))) base = base.parentElement;
    if (base.tagName === 'RUBY') base = base.parentElement;
    const gaps = [[]], tags = [];
    for (const slot of slots) {
      if (!base.contains(slot.node)) continue;
      let child = slot.node;
      while (child.parentNode !== base) child = child.parentNode;
      if (child.nodeType === 3 || child.tagName === 'RUBY' || !child.textContent.trim()) { gaps[gaps.length - 1].push(slot); continue; }
      if (tags[tags.length - 1]?.element !== child) { tags.push({element: child, slots: [], keep: child.matches(KEPT)}); gaps.push([]); }
      tags[tags.length - 1].slots.push(slot);
    }
    const textOf = list => list.map(slot => slot.text).join('');
    const pre = /^(?:pre|break)/u.test(getComputedStyle(base).whiteSpace);
    const tidy = text => (pre ? text : text.replace(/\s+/gu, ' ')).trim();
    const source = tidy(gaps.map((gap, index) => textOf(gap) + (tags[index] ? `<i${index + 1}>${textOf(tags[index].slots)}</i${index + 1}>` : '')).join(''));
    return {slots, base, gaps, tags, source, plain: T.stripTags(source)};
  }
  /** Puts `elements` (siblings) into a new order without disturbing anything between them. */
  function arrange(elements, order) {
    if (elements.every((element, index) => element === order[index])) return;
    const marks = elements.map(element => { const mark = document.createComment(''); element.before(mark); return mark; });
    order.forEach((element, index) => marks[index].replaceWith(element));
  }
  function writeSlots(slots, text) {
    const target = slots.reduce((best, slot) => (slot.text.trim().length > (best?.text.trim().length ?? -1) && slot.text ? slot : best), null) || slots[0];
    for (const slot of slots) slot.node.nodeValue = slot.written = slot.original.slice(0, slot.start) + (slot === target ? text : '') + slot.original.slice(slot.end);
    if (target) target.length = text.length;
  }
  function applySwap(layout, translated) {
    const {slots, base, gaps, tags} = layout;
    // The site may have redrawn this text while it was being translated; leave it alone then.
    if (slots.some(slot => !slot.node.isConnected || slot.node.nodeValue !== slot.original) || tags.some(tag => tag.element.parentNode !== base)) return null;
    let parsed = T.parseTagged(translated, tags.length);
    const elements = tags.map(tag => tag.element);
    const order = parsed?.tags.map(tag => elements[tag.id - 1]);
    // An element that is only partly selected cannot move: its other half would move too.
    const moved = order?.some((element, index) => element !== elements[index]);
    if (moved && slots.some(slot => slot.start > 0 || slot.end < slot.original.length)) parsed = null;
    const swap = {slots: gaps.concat(tags.map(tag => tag.slots)).flat(), elements, order: parsed ? order : elements, created: [], translated: T.stripTags(translated)};
    const first = slots.find(slot => slot.text.trim()), last = slots.findLast(slot => slot.text.trim());
    const lead = /^\s*/u.exec(first.text)[0], trail = /\s*$/u.exec(last.text)[0];
    if (parsed) {
      parsed.gaps[0] = lead + parsed.gaps[0].trimStart();
      parsed.gaps[tags.length] = parsed.gaps[tags.length].trimEnd() + trail;
      arrange(elements, order);
      gaps.forEach((gap, index) => {
        const text = parsed.gaps[index];
        if (gap.length) { writeSlots(gap, text); return; }
        if (!text) return;
        const node = document.createTextNode(text);
        if (order[index]) order[index].before(node); else order[index - 1].after(node);
        swap.created.push(node);
      });
      for (const {id, text} of parsed.tags) {
        const tag = tags[id - 1];
        if (tag.keep) for (const slot of tag.slots) slot.written = slot.original;
        else writeSlots(tag.slots, text.trim());
      }
    } else writeSlots(swap.slots, lead + swap.translated.trim() + trail);
    return swap;
  }
  const swapAlive = swap => swap.slots.every(slot => slot.node.isConnected && slot.node.nodeValue === slot.written);
  function restoreSwap(swap) {
    for (const node of swap.created) node.remove();
    // Move elements back only while they still stand in the order this swap gave them.
    const parent = swap.elements[0]?.parentNode;
    const untouched = parent && swap.order.every((element, index, all) => element.parentNode === parent &&
      (!index || all[index - 1].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING));
    if (untouched) arrange(swap.order, swap.elements);
    for (const slot of swap.slots) if (slot.node.nodeValue === slot.written) slot.node.nodeValue = slot.original;
  }
  /** Translates one group and replaces it. Resolves null when it needs no translation. */
  async function swapGroup(slots, options) {
    const layout = layoutGroup(slots);
    const translated = await translate(layout.source, {...options, plain: layout.plain});
    if (!translated || translated === layout.source || options.cancelled?.()) return null;
    return applySwap(layout, translated);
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

  const page = {active: false, mode: 'bilingual', blocks: new Map(), done: 0, failed: 0, pending: 0, skipped: 0, scanned: false, startedAt: 0, error: '', slowTimer: 0, observer: null, mutations: null, scanTimer: 0};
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
    if (!page.scanned) { page.scanned = true; throttledPill(); }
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
      const style = getComputedStyle(element);
      if (style.webkitLineClamp !== 'none' || /hidden|clip/u.test(style.overflowY) || style.textOverflow === 'ellipsis') {
        element.setAttribute('data-vlr-expand', '');
      }
      if (/flex/u.test(style.display) && style.flexDirection.startsWith('row')) element.setAttribute('data-vlr-wrap', '');
      element.append(output);
    }
    // Only style our own translation, never wrap the original or replace a link.
    const short = text.length <= 30 && (page.blocks.get(element)?.source.length ?? Infinity) <= 32;
    output.toggleAttribute('data-vlr-label', short && !element.hasAttribute('data-vlr-wrap') &&
      element.matches('header a,nav a,aside p,h1,h2,h3,th,td,[role="heading"],[role="log"] > div') &&
      !element.querySelector('br,input,button,[contenteditable],a,[role="button"]'));
    output.lang = settings.target === 'zh' ? 'zh-Hant' : settings.target;
    if (output.hasAttribute('data-vlr-label')) {
      const phrase = document.createElement('span');
      phrase.setAttribute('data-vlr-phrase', '');
      phrase.textContent = text;
      output.replaceChildren(phrase);
    } else output.textContent = text;
  }
  async function translateBlock(element) {
    const entry = page.blocks.get(element);
    if (!entry || !page.active || entry.state === 'busy') return;
    if (entry.swaps?.length && entry.swaps.every(swapAlive)) return;
    const source = T.elementText(element);
    if (entry.state === 'done' && entry.source === source) return;
    entry.state = 'busy'; entry.source = source; page.pending++;
    throttledPill();
    try {
      if (page.mode === 'replace') {
        const cancelled = () => page.blocks.get(element) !== entry || page.mode !== 'replace';
        const swaps = await Promise.all(textGroups(element).map(slots => swapGroup(slots, {cancelled})));
        if (page.blocks.get(element) !== entry) return;
        entry.swaps = swaps.filter(Boolean);
      } else {
        const current = () => page.blocks.get(element) === entry && page.mode !== 'replace' &&
          element.isConnected && T.elementText(element) === source;
        const translated = await translate(source, {onPreview: value => {
          if (current()) renderBlock(element, value + '…');
        }});
        if (page.blocks.get(element) !== entry || page.mode === 'replace') return;
        if (!current()) {
          element.querySelector(':scope > .vlr-tr')?.remove();
          entry.state = 'waiting';
          if (element.isConnected) void translateBlock(element);
          return;
        }
        if (translated && translated !== source) renderBlock(element, translated);
        else { element.querySelector(':scope > .vlr-tr')?.remove(); page.skipped++; }
      }
      entry.state = 'done'; page.done++;
    } catch (error) {
      if (page.blocks.get(element) === entry) { element.querySelector(':scope > .vlr-tr')?.remove(); entry.state = 'failed'; page.failed++; page.error = String(error?.message || error || ''); }
    } finally {
      if (page.blocks.get(element) === entry) { page.pending--; throttledPill(); }
    }
  }
  function updatePagePill() {
    if (!top || !page.active || page.dismissed) return;
    const status = T.pageStatus({total: page.blocks.size, done: page.done, pending: page.pending, failed: page.failed, skipped: page.skipped,
      scanned: page.scanned, startedAt: page.startedAt, error: page.error}, Date.now());
    showPill('page', () => {
      const parts = [message(t(status.key, status.values))];
      if (page.error.includes('TRANSLATION_DISABLED')) parts.push(message(t('請在 VocaLume 桌面 App 開啟翻譯。')));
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
    page.failed = 0; page.error = '';
    for (const [element, entry] of page.blocks) if (entry.state === 'failed') { entry.state = 'waiting'; translateBlock(element); }
  }
  function setPageMode(mode) {
    const previous = page.mode;
    page.mode = mode === 'replace' ? 'replace' : 'bilingual';
    if (previous !== page.mode && page.blocks.size) {
      // Start again from the original text; finished translations come from the cache.
      clearPage();
      scanPage();
    }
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
    if (!extensionOn) return;
    if (page.active) { if (mode) setPageMode(mode); return; }
    restoreSelections();
    page.active = true; page.done = 0; page.failed = 0; page.pending = 0; page.skipped = 0; page.error = '';
    page.dismissed = false; page.scanned = false; page.startedAt = Date.now();
    // Redraw once the engine has had time to answer, so a slow start says so.
    clearTimeout(page.slowTimer);
    page.slowTimer = setTimeout(throttledPill, T.SLOW_ENGINE_MS + 100);
    setPageMode(mode || settings.pageMode);
    document.documentElement.classList.add('vlr-on');
    page.observer = new IntersectionObserver(entries => {
      // The observer's margin includes two off-screen pages. Feed visible
      // prose to the model before nearby margins and navigation labels.
      const rank = entry => {
        const rect = entry.boundingClientRect;
        if (!rect) return 0;
        const visible = rect.bottom > 0 && rect.top < innerHeight;
        return (visible ? 0 : 2) + (entry.target.closest?.('nav,aside,footer,[role=navigation]') ? 1 : 0);
      };
      for (const entry of entries.filter(e => e.isIntersecting).sort((a,b) => rank(a)-rank(b))) translateBlock(entry.target);
    }, {rootMargin: '800px 0px 1200px 0px'});
    page.mutations = new MutationObserver(records => {
      if (records.every(record => [...record.addedNodes].every(node => node.nodeType === 1 && node.hasAttribute?.('data-vlr')))) return;
      clearTimeout(page.scanTimer);
      page.scanTimer = setTimeout(scanPage, 500);
    });
    page.mutations.observe(document.body, {childList: true, subtree: true});
    scanPage();
  }
  function detachBlock(element, entry) {
    page.observer?.unobserve(element);
    page.blocks.delete(element);
    if (entry.state === 'busy') page.pending--;
    if (entry.state === 'done') page.done--;
    if (entry.state === 'failed') page.failed--;
    element.removeAttribute('data-vlr-block');
    element.removeAttribute('data-vlr-expand');
    element.removeAttribute('data-vlr-wrap');
    entry.swaps?.forEach(restoreSwap);
    element.querySelector(':scope > .vlr-tr[data-vlr]')?.remove();
  }
  function clearPage() {
    for (const job of queue.splice(0)) job.reject(new Error('cancelled'));
    for (const [element, entry] of page.blocks) detachBlock(element, entry);
    for (const span of document.querySelectorAll('[data-vlr-seg]')) span.replaceWith(...span.childNodes);
    page.blocks.clear();
    page.done = 0; page.failed = 0; page.pending = 0; page.skipped = 0; page.error = '';

  }
  function stopPage(user = false) {
    restoreSelections();
    if (!page.active) return;
    page.active = false;
    page.observer?.disconnect(); page.mutations?.disconnect(); clearTimeout(page.scanTimer); page.scanTimer = 0; clearTimeout(page.slowTimer);
    clearPage();
    document.documentElement.classList.remove('vlr-on');
    removeSelectionUi(); closeBubble(); hidePill('page');
    if (user && settings.autoSites[host]) saveAutoSite(false);
  }

  // ---------- selection ----------
  let fab, bubble, selectionAnchor;
  const removeSelectionUi = () => { fab?.remove(); fab = null; };
  function closeBubble() { bubble?.remove(); bubble = null; }
  function selectionRect() {
    const selection = getSelection();
    if (!selection?.rangeCount) return null;
    return selection.getRangeAt(0).getBoundingClientRect();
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
    const owner = bubble;
    copy.disabled = true;
    bar.append(copy, button(t('關閉'), closeBubble));
    bubble.append(source, body, bar);
    shadow.append(bubble);
    const left = Math.max(12, Math.min((rect?.left ?? innerWidth / 2 - 200), innerWidth - 432));
    const below = (rect?.bottom ?? 80) + 8;
    const above = (rect?.top ?? 80) - 8;
    const down = innerHeight - below >= above;
    const room = down ? innerHeight - below : above;
    bubble.style.maxHeight = Math.max(52, Math.min(innerHeight / 2, room - 12)) + 'px';
    bubble.style.left = left + 'px';
    if (down) bubble.style.top = Math.max(12, Math.min(innerHeight - 64, below)) + 'px';
    else bubble.style.bottom = Math.max(12, Math.min(innerHeight - 64, innerHeight - above)) + 'px';
    try {
      const translated = await translate(text, {priority: true, local: true, onPreview: value => {
        if (owner === bubble && owner.isConnected) body.textContent = value + '…';
      }});
      if (owner !== bubble || !bubble?.isConnected) return;
      copy.disabled = !translated;
      body.textContent = translated || t('已經是目標語言。');
    } catch (_error) {
      body.textContent = t(_error.message?.includes('TRANSLATION_DISABLED') ? '請在 VocaLume 桌面 App 開啟翻譯。' : '翻譯失敗，請再試一次。');
    }
  }
  const swaps = new Set();
  function swapAt(x, y) {
    for (const swap of swaps) {
      if (!swapAlive(swap)) { swaps.delete(swap); continue; }
      for (const slot of swap.slots) {
        if (!slot.length) continue;
        const range = document.createRange();
        range.setStart(slot.node, slot.start);
        range.setEnd(slot.node, slot.start + slot.length);
        if ([...range.getClientRects()].some(rect => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom)) return swap;
      }
    }
    return null;
  }
  let selectionGeneration = 0;
  function undoSwap(swap) { if (swaps.delete(swap)) restoreSwap(swap); }
  function restoreSelections() {
    selectionGeneration++;
    for (const swap of swaps) undoSwap(swap);
    selectionAnchor = null;
    removeSelectionUi(); closeBubble(); hidePill('selection');
  }
  async function replaceSelection(groups) {
    selectionAnchor = groups[0][0].node.parentElement;
    getSelection().removeAllRanges();
    showPill('selection', () => [message(t('翻譯中…'))]);
    const generation = epoch, selection = selectionGeneration;
    const cancelled = () => generation !== epoch || selection !== selectionGeneration || !extensionOn;
    const results = await Promise.allSettled(groups.map(async slots => {
      const swap = await swapGroup(slots, {priority: true, local: true, cancelled});
      // A fast paragraph can finish before its neighbours. Register it at
      // once, so restoring or disabling the extension reverts it immediately.
      if (swap) {
        if (cancelled()) { restoreSwap(swap); return null; }
        swaps.add(swap);
      }
      return swap;
    }));
    const done = results.map(result => result.value).filter(swap => swaps.has(swap));
    if (cancelled()) return;
    if (!done.length) {
      const failed = results.some(result => result.status === 'rejected');
      showPill('selection', () => [message(results.some(r => r.reason?.message?.includes('TRANSLATION_DISABLED')) ? t('請在 VocaLume 桌面 App 開啟翻譯。') : failed ? t('翻譯失敗，請再試一次。') : t('已經是目標語言。'))]);
      return;
    }
    showPill('selection', () => {
      const copy = button(t('複製譯文'), async () => {
        await navigator.clipboard.writeText(done.map(swap => swap.translated).join('\n')).catch(() => {});
        copy.textContent = t('已複製');
      });
      const restore = button(t('還原原文'), restoreSelections);
      const failed = results.some(result => result.status === 'rejected') ? [message(t('翻譯失敗，請再試一次。'))] : [];
      return [...failed, restore, copy];
    });
  }
  document.addEventListener('click', event => {
    if (!swaps.size || event.button !== 0 || event.composedPath().includes(ui?.host) || getSelection()?.toString()) return;
    if (event.target.closest?.('a,button,[role="button"]')) return;
    const swap = swapAt(event.clientX, event.clientY);
    if (!swap) return;
    event.preventDefault(); event.stopPropagation();
    undoSwap(swap);
    if (!swaps.size) hidePill('selection');
  }, true);
  function translateSelection(text) {
    const range = selectedText() && getSelection().getRangeAt(0);
    const groups = range ? textGroups(range.commonAncestorContainer, range) : [];
    const value = text || selectedText();
    if (!value) return false;
    removeSelectionUi();
    // Without a live selection there is nothing to replace, so show the floating card.
    if (groups.length && !page.active && !range.commonAncestorContainer.parentElement?.closest('[contenteditable]')) replaceSelection(groups);
    else showTranslation(value, range?.getBoundingClientRect() || selectionRect());
    return true;
  }
  document.addEventListener('mouseup', event => {
    if (event.button !== 0 || event.composedPath().includes(ui?.host)) return;
    setTimeout(() => {
      removeSelectionUi();
      if (!extensionOn || !settings.selectionButton) return;
      const text = selectedText();
      const rect = text && selectionRect();
      if (!rect || !T.directionFor(text, settings.target, pageLang())) return;
      fab = document.createElement('button');
      fab.className = 'fab'; fab.type = 'button'; fab.textContent = '譯';
      fab.title = t('翻譯選取文字');
      fab.style.left = Math.max(4, Math.min(innerWidth - 36, rect.right + 4)) + 'px';
      fab.style.top = Math.max(4, rect.bottom + 4 > innerHeight - 32 ? rect.top - 32 : rect.bottom + 4) + 'px';
      fab.addEventListener('mousedown', event2 => event2.preventDefault());
      fab.addEventListener('click', () => translateSelection(text));
      uiRoot().shadow.append(fab);
    }, 10);
  }, true);
  document.addEventListener('mousedown', event => {
    if (event.composedPath().includes(ui?.host)) return;
    removeSelectionUi();
    closeBubble();
  }, true);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') { removeSelectionUi(); closeBubble(); } }, true);
  addEventListener('scroll', event => {
    removeSelectionUi();
    if (bubble && !event.composedPath().includes(ui?.host)) closeBubble();
  }, {capture: true, passive: true});
  addEventListener('resize', () => { removeSelectionUi(); closeBubble(); });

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
  const SUBTITLE_QUERY = SUBTITLE_SELECTORS.join(',');
  const SUBTITLE_HIDDEN_CLASS = 'vlr-original-caption-hidden';
  const supportsReaderSubtitles = !/(^|\.)youtube(?:-nocookie)?\.com$/u.test(host);
  const subs = {timer: 0, last: '', shown: '', request: 0, overlay: null, hiddenNodes: new Set(), hiddenTracks: new Set()};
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
    // Scan the document once, then preserve the player-selector precedence on the
    // small set of matching caption elements.
    const candidates = [...document.querySelectorAll(SUBTITLE_QUERY)].filter(node => !node.closest('[data-vlr]') && isVisible(node));
    for (const selector of SUBTITLE_SELECTORS) {
      if (!candidates.length) break;
      const nodes = candidates.filter(node => node.matches(selector));
      const text = T.cleanSubtitle(nodes.map(node => T.elementText(node)).filter(Boolean).join('\n'));
      if (text) return {text, element: nodes[0], nodes};
    }
    for (const video of document.querySelectorAll('video')) {
      for (const track of video.textTracks || []) {
        if (track.mode === 'disabled' || !track.activeCues?.length) continue;
        const text = T.cleanSubtitle([...track.activeCues].map(cue => String(cue.text || '').replace(/<[^>]+>/gu, '')).join('\n'));
        if (text) return {text, element: null, video, track};
      }
    }
    return null;
  }
  function subtitleOverlay() {
    const parent = document.fullscreenElement || document.webkitFullscreenElement || document.documentElement;
    const overlay = subs.overlay || document.createElement('div');
    if (!subs.overlay) {
      overlay.setAttribute('data-vlr', '');
      overlay.className = 'vlr-subtitle';
      overlay.setAttribute('aria-live', 'polite');
      subs.overlay = overlay;
    }
    if (overlay.parentNode !== parent) parent.append(overlay);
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
    const replace = Boolean(found) && settings.subtitles.mode === 'replace';
    const nodes = replace ? found.nodes || [] : [];
    const track = replace ? found.track : null;
    for (const node of subs.hiddenNodes) {
      if (nodes.includes(node)) continue;
      node.classList.remove(SUBTITLE_HIDDEN_CLASS);
      subs.hiddenNodes.delete(node);
    }
    for (const node of nodes) {
      if (subs.hiddenNodes.has(node)) continue;
      node.classList.add(SUBTITLE_HIDDEN_CLASS);
      subs.hiddenNodes.add(node);
    }
    for (const hidden of subs.hiddenTracks) {
      if (hidden === track) continue;
      if (hidden.mode === 'hidden') hidden.mode = 'showing';
      subs.hiddenTracks.delete(hidden);
    }
    if (track?.mode === 'showing') { track.mode = 'hidden'; subs.hiddenTracks.add(track); }
  }
  function showSubtitle(found) {
    placeSubtitle(found);
    const fullscreen = document.fullscreenElement || document.webkitFullscreenElement;
    const canOverlay = fullscreen?.tagName !== 'VIDEO';
    subs.overlay.hidden = !canOverlay;
    setOriginalHidden(canOverlay ? found : null);
  }
  async function tickSubtitles() {
    if (!supportsReaderSubtitles || !settings.subtitles.enabled || document.hidden) return;
    const found = currentSubtitle();
    const text = found?.text || '';
    if (text === subs.last) { if (text && subs.shown) showSubtitle(found); return; }
    const requestId = ++subs.request;
    subs.last = text;
    // Never leave the previous line's translation under a new line while it loads.
    subs.shown = '';
    if (subs.overlay) subs.overlay.hidden = true;
    setOriginalHidden(null);
    if (!text) return;
    const show = (value, pending) => {
      if (!value || requestId !== subs.request || document.hidden) return;
      const latest = currentSubtitle();
      if (latest?.text !== text) { subs.last = ''; return; }
      const overlay = subtitleOverlay();
      const line = document.createElement('span');
      line.className = 'vlr-subtitle-line';
      line.textContent = value + (pending ? '…' : '');
      overlay.setAttribute('aria-live', pending ? 'off' : 'polite');
      overlay.replaceChildren(line);
      subs.shown = text;
      showSubtitle(latest);
    };
    try {
      // Replacement mode must keep the original visible until success.
      const onPreview = settings.subtitles.mode === 'replace' ? undefined : value => show(value, true);
      const translated = await translate(text, {priority: true, onPreview});
      if (translated && !document.hidden) { show(translated, false); return; }
    } catch (_error) { /* the next cue will try again */ }
    if (requestId === subs.request) {
      if (document.hidden) subs.last = '';
      subs.shown = '';
      if (subs.overlay) subs.overlay.hidden = true;
      setOriginalHidden(null);
    }
  }
  // Listen for native TextTrack transitions as soon as the browser has
  // them. Retain polling for custom players, inserted tracks and fallback.
  const watchedTracks = new Set();
  function watchTextTracks() {
    const tracks = new Set();
    for (const video of document.querySelectorAll('video')) {
      for (const track of video.textTracks || []) if (track.addEventListener) tracks.add(track);
    }
    for (const track of watchedTracks) if (!tracks.has(track)) {
      track.removeEventListener('cuechange', tickSubtitles);
      watchedTracks.delete(track);
    }
    for (const track of tracks) if (!watchedTracks.has(track)) {
      track.addEventListener('cuechange', tickSubtitles);
      watchedTracks.add(track);
    }
  }
  function applySubtitleSettings() {
    // YouTube has VocaLume's own caption mode; leave it alone here.
    clearInterval(subs.timer);
    for (const track of watchedTracks) track.removeEventListener('cuechange', tickSubtitles);
    watchedTracks.clear();
    subs.request++;
    subs.last = ''; subs.shown = '';
    subs.overlay?.remove(); subs.overlay = null;
    setOriginalHidden(null);
    if (extensionOn && supportsReaderSubtitles && settings.subtitles.enabled) {
      watchTextTracks();
      tickSubtitles();
      let ticks = 0;
      subs.timer = setInterval(() => {
        if (++ticks % 8 === 0 && !document.hidden) watchTextTracks();
        return tickSubtitles();
      }, 250);
    }
  }

  // ---------- manga and other text in images: on-screen OCR ----------
  const manga = {revision: 0, layer: null, shadow: null, items: [], frame: null, port: null, framePromise: null, requests: new Map(), frameQueued: 0, nextId: 1};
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
    // Late OCR messages must not re-create boxes after a language change,
    // a glossary change, clearing the image or switching the extension off.
    manga.revision++;
    for (const finish of manga.requests.values()) finish({type:'cancel'});
    manga.requests.clear();
    if (!extensionOn) {
      manga.port?.close();
      manga.frame?.remove();
      manga.port = manga.frame = manga.framePromise = null;
    }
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
    const revision = manga.revision;
    const current = () => extensionOn && revision === manga.revision;
    if (!current()) return;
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
    try { if (current()) capture = await chrome.runtime.sendMessage({type: 'reader-capture'}); } catch (error) { capture = {ok: false, error: error.message}; }
    hidden.forEach(element => { element.style.visibility = ''; });
    if (!current()) return;
    if (!capture?.ok) { showPill('manga', () => [message(t('無法擷取畫面。請在這個分頁按 VocaLume 圖示、右鍵選單或快捷鍵再試一次。'))]); return; }
    // Drop earlier boxes that overlap the area being read again.
    manga.items = manga.items.filter(item => {
      const overlaps = item.element.getBoundingClientRect();
      const inside = overlaps.left < crop.x + crop.w && overlaps.right > crop.x && overlaps.top < crop.y + crop.h && overlaps.bottom > crop.y;
      if (inside) item.element.remove();
      return !inside;
    });
    const port = await ocrFrame();
    if (!current()) return;
    const id = manga.nextId++;
    const placed = new Map();
    const finished = new Promise(resolve => {
      manga.requests.set(id, data => {
        if (!current() || data.type === 'cancel') { resolve({type:'cancel'}); return; }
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
    if (!current()) return;
    if (result.type === 'error') showPill('manga', () => [message(t('翻譯失敗，請再試一次。')), button(t('清除漫畫譯文'), clearManga)]);
    else if (placed.size) showPill('manga', () => [message(t('漫畫翻譯完成：{count} 個對話框。點一下譯文可看原文。', {count: placed.size})), button(t('清除漫畫譯文'), clearManga)]);
  }

  // ---------- commands from the popup, context menu and shortcuts ----------
  chrome.runtime.onMessage.addListener((payload, _sender, reply) => {
    if (!extensionOn && payload?.type?.startsWith?.('reader-') && payload.type !== 'reader-state') { reply?.({ok: false, off: true}); return; }
    switch (payload?.type) {
      case 'reader-preview':
        if (typeof payload.value === 'string') previews.get(payload.id)?.(payload.value);
        return;
      case 'reader-page': {
        const respond = () => { if (top) reply?.({ok: true, active: page.active, mode: page.mode}); };
        if (payload.action === 'restore' || (payload.action === 'toggle' && page.active)) { stopPage(true); respond(); return; }
        if (payload.action === 'mode') { setPageMode(payload.mode); respond(); return; }
        startPage(payload.mode).then(respond, () => { if (top) reply?.({ok: false}); });
        return top;
      }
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
        if (top) reply?.({ok: true, active: page.active, mode: page.mode, done: page.done, total: page.blocks.size, pending: page.pending, failed: page.failed, manga: manga.items.length, auto: settings.autoSites[host] === true});
        return;
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !SETTING_KEYS.some(name => changes[name])) return;
    const values = {};
    for (const name of SETTING_KEYS) if (changes[name]) values[name] = changes[name].newValue;
    const targetChanged = changes.languageSettings && changes.languageSettings.newValue?.readTarget !== changes.languageSettings.oldValue?.readTarget;
    applySettings(values);
    if (changes.extensionEnabled || changes.translationEnabled) {
      if (!extensionOn) {
        stopPage();
        ui?.host?.remove();
        for (const job of queue.splice(0)) job.reject(new Error('cancelled'));
      }
      applySubtitleSettings();

    }
    if (targetChanged || changes.readerGlossary || changes.extensionEnabled || changes.translationEnabled) {
      epoch++; memo.clear(); previews.clear(); restoreSelections(); clearManga();
      for (const job of urgent.splice(0)) job.reject(new Error('cancelled'));
    }
    if (changes.extensionEnabled && extensionOn && settings.autoSites[host] && !page.active && (top || document.body?.innerText?.length > 200)) startPage();
    if (changes.readerSubtitles || targetChanged || changes.readerGlossary) applySubtitleSettings();
    if ((targetChanged || changes.readerGlossary) && page.active) { stopPage(); startPage(); }
  });
  ready.then(() => {
    applySubtitleSettings();
    if (extensionOn && settings.autoSites[host] && (top || document.body?.innerText?.length > 200)) startPage();
  });
  // Exposed for tests only.
  globalThis.__vocalumeReaderInternals = {collectBlocks, currentSubtitle, translate, settings, page};
})();
