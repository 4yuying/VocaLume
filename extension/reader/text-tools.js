// Shared helpers for VocaLume reading tools: page, novel, subtitle, manga and PDF translation.
// Classic script so content scripts, extension pages and Node tests can all load it.
(root => {
  if (root.VocaLumeReaderText) return;

  const SUPPORTED = new Set(['ja', 'en', 'zh', 'ko', 'es', 'fr', 'de', 'pt', 'it', 'ru', 'th', 'vi', 'id', 'ar']);
  const LATIN_PAGE_LANGUAGES = new Set(['en', 'es', 'fr', 'de', 'pt', 'it', 'vi', 'id']);
  const KANA = /[぀-ゟ゠-ヿㇰ-ㇿｦ-ﾟ]/gu;
  const HAN = /[㐀-䶿一-鿿豈-﫿]/gu;
  const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/gu;
  const THAI = /[฀-๿]/gu;
  const ARABIC = /[؀-ۿݐ-ݿ]/gu;
  const CYRILLIC = /[Ѐ-ӿ]/gu;
  const LATIN = /[A-Za-zÀ-ɏ]/gu;
  const count = (text, pattern) => (text.match(pattern) || []).length;

  /** Base language of a page's `lang` attribute, if it is one VocaLume translates. */
  function pageLanguage(lang) {
    const base = String(lang || '').toLowerCase().split(/[-_]/u)[0];
    return SUPPORTED.has(base) ? base : '';
  }

  /**
   * The language of one block of text, or '' when it has nothing worth translating.
   * Script decides first; the page's own `lang` only separates Latin languages and
   * kanji-only Japanese from Chinese.
   */
  function detectLanguage(text, lang = '') {
    const value = String(text || '');
    const page = pageLanguage(lang);
    const kana = count(value, KANA), han = count(value, HAN), hangul = count(value, HANGUL);
    const thai = count(value, THAI), arabic = count(value, ARABIC), cyrillic = count(value, CYRILLIC);
    const latin = count(value, LATIN);
    const letters = kana + han + hangul + thai + arabic + cyrillic + latin;
    if (!letters) return '';
    if (hangul >= Math.max(1, letters * 0.3)) return 'ko';
    if (kana && kana + han >= letters * 0.3) return 'ja';
    if (han >= letters * 0.3) return page === 'ja' ? 'ja' : 'zh';
    if (thai >= letters * 0.3) return 'th';
    if (arabic >= letters * 0.3) return 'ar';
    if (cyrillic >= letters * 0.3) return 'ru';
    if (latin >= letters * 0.3) return LATIN_PAGE_LANGUAGES.has(page) ? page : 'en';
    return '';
  }

  /** Translation direction for a block, or '' when it is already in the target language. */
  function directionFor(text, target, lang = '') {
    const source = detectLanguage(text, lang);
    if (!source || !SUPPORTED.has(target) || source === target) return '';
    return `${source}-${target}`;
  }

  /** Text worth sending: some letters, not just numbers, symbols, a timestamp or a URL. */
  function isTranslatable(text) {
    const value = String(text || '').replace(/\s+/gu, ' ').trim();
    if (value.length < 2 && !/[㐀-鿿぀-ヿ가-힯]/u.test(value)) return false;
    if (/^(?:https?:\/\/|www\.)\S+$/iu.test(value)) return false;
    if (/^[\d\s.,:;/%+\-–—()#@&*'"!?[\]|·•…]+$/u.test(value)) return false;
    return Boolean(detectLanguage(value));
  }

  const SKIP_TAGS = new Set(['RT', 'RP', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'MATH', 'CODE', 'PRE', 'KBD', 'SAMP', 'TEXTAREA', 'INPUT', 'SELECT', 'BUTTON', 'IFRAME', 'CANVAS', 'VIDEO', 'AUDIO']);

  /** Visible text of an element, reading ruby base text only (furigana in <rt> is dropped). */
  function elementText(element) {
    let out = '';
    const walk = node => {
      if (node.nodeType === 3) { out += node.nodeValue; return; }
      if (node.nodeType !== 1) return;
      if (SKIP_TAGS.has(node.tagName)) return;
      if (node.hasAttribute?.('data-vlr')) return;
      if (node.tagName === 'BR') { out += '\n'; return; }
      for (const child of node.childNodes) walk(child);
    };
    walk(element);
    return out.replace(/[ \t ]+/gu, ' ').replace(/ *\n */gu, '\n').trim();
  }

  /** Splits long text at sentence ends so each request stays under the background limit. */
  function splitLongText(text, limit = 1200) {
    if (text.length <= limit) return [text];
    const parts = [];
    let rest = text;
    while (rest.length > limit) {
      const window = rest.slice(0, limit);
      let cut = Math.max(window.lastIndexOf('\n'), ...['。', '！', '？', '. ', '! ', '? ', '」', '』'].map(mark => {
        const index = window.lastIndexOf(mark);
        return index < 0 ? -1 : index + mark.trimEnd().length;
      }));
      if (cut < limit * 0.4) cut = limit;
      parts.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    if (rest.trim()) parts.push(rest);
    return parts.filter(part => part.trim());
  }

  /** Terms from a glossary that appear in the text, longest first. */
  function matchingTerms(text, glossary) {
    if (!Array.isArray(glossary)) return [];
    return glossary.filter(term => term?.source && text.includes(term.source))
      .sort((left, right) => right.source.length - left.source.length).slice(0, 12);
  }

  /** Parses "original → translation" lines (tab also accepted). Invalid lines are reported. */
  function parseGlossary(input) {
    const terms = new Map(), invalid = [];
    for (const [index, raw] of String(input || '').split(/\r?\n/u).entries()) {
      const line = raw.trim();
      if (!line) continue;
      const parts = line.split(/\s*(?:→|->|\t|=>)\s*/u);
      const [source, target] = parts.map(part => part?.trim());
      if (parts.length !== 2 || !source || !target || source.length > 80 || target.length > 80) { invalid.push(index + 1); continue; }
      terms.set(source, target);
    }
    return {terms: Array.from(terms, ([source, target]) => ({source, target})).slice(0, 500), invalid};
  }
  const formatGlossary = terms => (terms || []).map(term => `${term.source} → ${term.target}`).join('\n');

  // ---------- OCR: text boxes → speech bubbles / paragraphs ----------

  function quadBox(quad) {
    const xs = quad.map(point => point.x), ys = quad.map(point => point.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    return {x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y};
  }

  /**
   * Groups OCR regions into blocks a reader would translate together: one speech bubble,
   * one caption, one paragraph. Vertical columns read right to left; horizontal lines top
   * to bottom. Boxes join when they sit within about one character of each other.
   */
  function groupOcrRegions(regions, {minConfidence = 0.5} = {}) {
    const items = (regions || [])
      .filter(region => region && String(region.text || '').trim() && (region.recognitionConfidence ?? region.confidence ?? 1) >= minConfidence)
      .map(region => {
        const box = quadBox(region.quad);
        const vertical = region.vertical === true || box.h > box.w * 1.5;
        return {text: String(region.text).trim(), box, vertical, glyph: Math.max(4, vertical ? box.w : box.h)};
      });
    const parent = items.map((_, index) => index);
    const find = index => parent[index] === index ? index : (parent[index] = find(parent[index]));
    const near = (a, b) => {
      const reach = Math.min(a.glyph, b.glyph) * (a.vertical === b.vertical ? 1.0 : 0.4);
      const gapX = Math.max(0, Math.max(a.box.x, b.box.x) - Math.min(a.box.x + a.box.w, b.box.x + b.box.w));
      const gapY = Math.max(0, Math.max(a.box.y, b.box.y) - Math.min(a.box.y + a.box.h, b.box.y + b.box.h));
      const overlapX = Math.min(a.box.x + a.box.w, b.box.x + b.box.w) - Math.max(a.box.x, b.box.x);
      const overlapY = Math.min(a.box.y + a.box.h, b.box.y + b.box.h) - Math.max(a.box.y, b.box.y);
      const sameSize = Math.abs(a.glyph - b.glyph) <= Math.max(a.glyph, b.glyph) * 0.5;
      if (a.vertical && b.vertical) {
        // Neighbouring columns of one bubble share most of their height; pieces of one column stack.
        if (overlapY > Math.min(a.box.h, b.box.h) * 0.3) return gapX <= reach && sameSize;
        return gapY <= reach * 0.8 && overlapX > Math.min(a.box.w, b.box.w) * 0.5 && sameSize;
      }
      if (!a.vertical && !b.vertical) {
        // Pieces of one line sit side by side; lines of one paragraph stack with real horizontal
        // overlap. Two columns of a page share rows but never overlap, so they stay apart.
        if (overlapY > Math.min(a.box.h, b.box.h) * 0.5) return gapX <= reach * 0.8 && sameSize;
        return gapY <= reach * 0.9 && overlapX > Math.min(a.box.w, b.box.w) * 0.3 && sameSize;
      }
      return gapX <= reach && gapY <= reach;
    };
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) if (near(items[i], items[j])) parent[find(i)] = find(j);
    }
    const groups = new Map();
    items.forEach((item, index) => {
      const key = find(index);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    });
    // A column of a scanned page arrives as one group; cut it into paragraphs where the gap
    // between lines is clearly wider than the usual line spacing.
    const paragraphs = members => {
      const rows = [];
      for (const item of [...members].sort((a, b) => (a.box.y + a.box.h / 2) - (b.box.y + b.box.h / 2))) {
        const row = rows[rows.length - 1];
        if (row && Math.abs(item.box.y + item.box.h / 2 - row.center) < item.glyph * 0.5) {
          row.items.push(item); row.bottom = Math.max(row.bottom, item.box.y + item.box.h);
        } else rows.push({items: [item], center: item.box.y + item.box.h / 2, top: item.box.y, bottom: item.box.y + item.box.h, glyph: item.glyph});
      }
      if (rows.length < 3) return [members];
      const gaps = rows.slice(1).map((row, index) => row.top - rows[index].bottom);
      const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
      const out = [[...rows[0].items]];
      gaps.forEach((gap, index) => {
        const row = rows[index + 1];
        if (gap > Math.max(median * 1.6, median + row.glyph * 0.35)) out.push([]);
        out[out.length - 1].push(...row.items);
      });
      return out;
    };
    const blocks = [];
    for (const group of groups.values()) for (const members of group.some(item => item.vertical) ? [group] : paragraphs(group)) {
      const vertical = members.filter(item => item.vertical).length > members.length / 2;
      members.sort((a, b) => vertical
        ? (b.box.x + b.box.w / 2) - (a.box.x + a.box.w / 2) || a.box.y - b.box.y
        : (a.box.y + a.box.h / 2) - (b.box.y + b.box.h / 2) || a.box.x - b.box.x);
      const x = Math.min(...members.map(item => item.box.x)), y = Math.min(...members.map(item => item.box.y));
      const right = Math.max(...members.map(item => item.box.x + item.box.w));
      const bottom = Math.max(...members.map(item => item.box.y + item.box.h));
      const cjk = members.some(item => /[぀-ヿ㐀-鿿가-힯]/u.test(item.text));
      const text = members.map(item => item.text).join(cjk ? '' : ' ').replace(/\s+/gu, ' ').trim();
      if (!isTranslatable(text)) continue;
      blocks.push({text, vertical, box: {x, y, w: right - x, h: bottom - y}, glyph: Math.round(members.reduce((sum, item) => sum + item.glyph, 0) / members.length)});
    }
    // Manga reading order: top to bottom in rows, right to left within a row.
    return blocks.sort((a, b) => {
      const sameRow = Math.abs(a.box.y - b.box.y) < Math.min(a.box.h, b.box.h) * 0.5;
      return sameRow ? (b.box.x - a.box.x) : (a.box.y - b.box.y);
    });
  }

  // ---------- PDF: text items → paragraphs ----------

  /**
   * Groups pdf.js text items (already in viewport pixels: {str, x, y, w, h}) into lines and
   * paragraphs. Handles two-column pages by only joining lines that overlap horizontally.
   */
  function groupPdfItems(items) {
    const usable = (items || []).filter(item => item && String(item.str || '').trim() && item.h > 0);
    usable.sort((a, b) => (a.y - b.y) || (a.x - b.x));
    const lines = [];
    for (const item of usable) {
      const line = lines.find(candidate =>
        Math.abs(candidate.y + candidate.h / 2 - (item.y + item.h / 2)) < Math.min(candidate.h, item.h) * 0.5 &&
        item.x - (candidate.x + candidate.w) < item.h * 1.5 && item.x + item.w > candidate.x - item.h);
      if (line) {
        const cjk = /[぀-ヿ㐀-鿿]$/u.test(line.text) || /^[぀-ヿ㐀-鿿]/u.test(item.str);
        const gap = item.x - (line.x + line.w);
        line.text += (!cjk && gap > item.h * 0.15 && !line.text.endsWith(' ') ? ' ' : '') + item.str;
        const right = Math.max(line.x + line.w, item.x + item.w), bottom = Math.max(line.y + line.h, item.y + item.h);
        line.x = Math.min(line.x, item.x); line.y = Math.min(line.y, item.y);
        line.w = right - line.x; line.h = bottom - line.y;
      } else lines.push({text: item.str, x: item.x, y: item.y, w: item.w, h: item.h});
    }
    lines.sort((a, b) => (a.y - b.y) || (a.x - b.x));
    const blocks = [];
    for (const line of lines) {
      const block = blocks.findLast(candidate => {
        const overlap = Math.min(candidate.x + candidate.w, line.x + line.w) - Math.max(candidate.x, line.x);
        const gap = line.y - (candidate.y + candidate.h);
        return overlap > Math.min(candidate.w, line.w) * 0.5 && gap >= -line.h * 0.3 && gap < line.h * 0.9 &&
          Math.abs(candidate.lineHeight - line.h) < Math.max(candidate.lineHeight, line.h) * 0.3;
      });
      if (block) {
        const hyphen = /[A-Za-z]-$/u.test(block.text);
        const cjk = /[぀-ヿ㐀-鿿]$/u.test(block.text);
        block.text = hyphen ? block.text.slice(0, -1) + line.text : block.text + (cjk ? '' : ' ') + line.text;
        const right = Math.max(block.x + block.w, line.x + line.w), bottom = Math.max(block.y + block.h, line.y + line.h);
        block.x = Math.min(block.x, line.x); block.w = right - block.x; block.h = bottom - block.y;
        block.lines++;
      } else blocks.push({...line, lineHeight: line.h, lines: 1});
    }
    return blocks.map(block => ({text: block.text.replace(/\s+/gu, ' ').trim(), box: {x: block.x, y: block.y, w: block.w, h: block.h}, lineHeight: block.lineHeight, lines: block.lines}))
      .filter(block => isTranslatable(block.text));
  }

  root.VocaLumeReaderText = Object.freeze({
    SUPPORTED, pageLanguage, detectLanguage, directionFor, isTranslatable, elementText, splitLongText,
    matchingTerms, parseGlossary, formatGlossary, quadBox, groupOcrRegions, groupPdfItems
  });
})(typeof globalThis !== 'undefined' ? globalThis : window);
