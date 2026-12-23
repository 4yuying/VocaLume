/* VocaLume page planner. Source: jammaru/sakutto v1.15.2
 * packages/core/src/engine/text/{sentences,tokens,plan}.ts
 *
 * MIT License
 *
 * Copyright (c) 2026 jammaru
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
const sakutto = (() => {
  // upstream/sentences.ts
  var DEFAULT_SENTENCE_THRESHOLD = 250;
  var DEFAULT_MAX_CHUNK_CHARS = 450;
  var DEFAULT_PIECE_CHARS = 600;
  var NO_SPACE_TARGETS = /* @__PURE__ */ new Set([
    "ja",
    "ja-easy",
    "zh-hans",
    "zh-hant",
    "th"
  ]);
  var TERMINATORS = /* @__PURE__ */ new Set([".", "!", "?", "。", "！", "？", "…"]);
  var CLOSERS = /* @__PURE__ */ new Set([
    '"',
    "'",
    "”",
    "’",
    ")",
    "]",
    "}",
    "）",
    "］",
    "」",
    "』",
    "】",
    "〕",
    "〉",
    "》"
  ]);
  var PLACEHOLDER_TAG_NAME = String.raw`i\d+|b|i|u|s|span|strong|small|sub|sup`;
  var PLACEHOLDER_TAG_SOURCE = `<(\\/?)(${PLACEHOLDER_TAG_NAME})>`;
  var PLACEHOLDER_TAG_EXACT = new RegExp(`^${PLACEHOLDER_TAG_SOURCE}$`);
  var HTML_LIKE_TAG_EXACT = /^<\/?[A-Za-z][\w-]*\d*>$/u;
  function placeholderTagPattern() {
    return new RegExp(PLACEHOLDER_TAG_SOURCE, "g");
  }
  function structuralTagOffsets(text) {
    const offsets = /* @__PURE__ */ new Set();
    const stack = [];
    for (const match of text.matchAll(placeholderTagPattern())) {
      if (match.index === void 0) continue;
      const name = match[2];
      if (!name) continue;
      if (match[1] !== "/") {
        stack.push({ name, start: match.index });
        continue;
      }
      let openIndex = -1;
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        if (stack[index]?.name === name) {
          openIndex = index;
          break;
        }
      }
      if (openIndex === -1) continue;
      const open = stack[openIndex];
      if (!open) continue;
      stack.length = openIndex;
      offsets.add(open.start);
      offsets.add(match.index);
    }
    return offsets;
  }
  var ABBREVIATIONS = /* @__PURE__ */ new Set([
    "approx",
    "corp",
    "dept",
    "dr",
    "e.g",
    "est",
    "etc",
    "fig",
    "i.e",
    "inc",
    "jr",
    "ltd",
    "mr",
    "mrs",
    "ms",
    "no",
    "prof",
    "sr",
    "st",
    "u.k",
    "u.s",
    "vol",
    "vs"
  ]);
  function findProtectedRanges(text, protectPlaceholderTags = true) {
    const ranges = [];
    const patterns = [
      /(?:https?:\/\/|www\.)[^\s<>"'）)】」』]+/giu,
      // Try an email once per run, even in paragraphs written without spaces.
      /(?<=^|[\s<>()"'])[^\s<>()"']+@[^\s<>()"']+\.[a-z]{2,}/giu,
      ...protectPlaceholderTags ? [placeholderTagPattern()] : []
    ];
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        if (match.index === void 0) continue;
        ranges.push({ start: match.index, end: match.index + match[0].length });
      }
    }
    return ranges.sort((a, b) => a.start - b.start);
  }
  function insideRange(ranges, index) {
    return ranges.some((range) => index >= range.start && index < range.end);
  }
  function isAsciiWordCharacter(character) {
    return /[A-Za-z0-9_]/u.test(character);
  }
  function isAbbreviation(text, periodIndex) {
    let start = periodIndex;
    while (start > 0 && /[A-Za-z.&]/.test(text[start - 1] ?? "")) start -= 1;
    const word = text.slice(start, periodIndex).toLowerCase().replace(/^[("\u2018\u201c]+/u, "");
    return word.length > 0 && (ABBREVIATIONS.has(word) || /^[a-z]$/u.test(word));
  }
  function isCjkTerminator(character) {
    return character !== "." && character !== "!" && character !== "?";
  }
  function pushTrimmedRange(ranges, text, start, end) {
    let first = start;
    let last = end;
    while (first < last && /\s/u.test(text[first] ?? "")) first += 1;
    while (last > first && /\s/u.test(text[last - 1] ?? "")) last -= 1;
    if (last > first) ranges.push({ start: first, end: last });
  }
  function rawSentenceRanges(text, ranges) {
    const sentences = [];
    let start = 0;
    let index = 0;
    while (index < text.length) {
      const character = text[index] ?? "";
      if (!TERMINATORS.has(character) || insideRange(ranges, index)) {
        index += 1;
        continue;
      }
      let end = index + 1;
      while (end < text.length && TERMINATORS.has(text[end] ?? "")) end += 1;
      while (end < text.length && CLOSERS.has(text[end] ?? "")) end += 1;
      const next = text[end];
      const followedBySpace = next === void 0 || /\s/u.test(next);
      const cjkBreak = isCjkTerminator(character) && next !== void 0 && !isAsciiWordCharacter(next);
      if (!followedBySpace && !cjkBreak) {
        index = end;
        continue;
      }
      if (character === "." && isAbbreviation(text, index)) {
        index = end;
        continue;
      }
      const before = text[index - 1] ?? "";
      if (character === "." && /\d/u.test(before) && next !== void 0 && /\d/u.test(next)) {
        index = end;
        continue;
      }
      pushTrimmedRange(sentences, text, start, end);
      start = end;
      index = end;
    }
    pushTrimmedRange(sentences, text, start, text.length);
    return sentences;
  }
  function structuralDepthAt(text) {
    const structural = structuralTagOffsets(text);
    const events = [];
    for (const match of text.matchAll(placeholderTagPattern())) {
      if (match.index === void 0 || !structural.has(match.index)) continue;
      events.push({ offset: match.index, delta: match[1] === "/" ? -1 : 1 });
    }
    return (offset) => {
      let depth = 0;
      for (const event of events) {
        if (event.offset >= offset) break;
        depth += event.delta;
      }
      return depth;
    };
  }
  function joinChunks(left, right) {
    const needsSpace = !/[\s\u3000-\u303f\uff00-\uffef]$/u.test(left);
    return needsSpace ? `${left} ${right}` : `${left}${right}`;
  }
  function mergeUnbalanced(text, ranges, protectPlaceholderTags = true) {
    const depthAt = protectPlaceholderTags ? structuralDepthAt(text) : () => 0;
    const merged = [];
    let current = "";
    for (const range of ranges) {
      const chunk = text.slice(range.start, range.end);
      current = current.length > 0 ? joinChunks(current, chunk) : chunk;
      if (depthAt(range.end) === 0) {
        merged.push(current);
        current = "";
      }
    }
    if (current.length > 0) merged.push(current);
    return merged;
  }
  function findSplitIndex(text, limit, protectPlaceholderTags = true) {
    const structural = protectPlaceholderTags ? structuralTagOffsets(text) : /* @__PURE__ */ new Set();
    let depth = 0;
    let bestSpace = -1;
    let bestSafe = -1;
    let index = 0;
    while (index < text.length) {
      if (text[index] === "<") {
        const end = text.indexOf(">", index + 1);
        if (end !== -1 && end > index + 1) {
          const tag = text.slice(index, end + 1);
          if (HTML_LIKE_TAG_EXACT.test(tag)) {
            if (protectPlaceholderTags && PLACEHOLDER_TAG_EXACT.test(tag) && structural.has(index)) {
              if (tag.startsWith("</")) {
                depth = Math.max(0, depth - 1);
              } else {
                depth += 1;
              }
            }
            index = end + 1;
            continue;
          }
        }
      }
      if (depth === 0 && index <= limit && index > 0) {
        bestSafe = index;
        if (/\s/u.test(text[index] ?? "")) bestSpace = index;
      }
      index += 1;
    }
    return bestSpace > 0 ? bestSpace : bestSafe;
  }
  function splitLongChunk(chunk, maxChunkChars, protectPlaceholderTags = true) {
    if (chunk.length <= maxChunkChars) return [chunk];
    const pieces = [];
    let rest = chunk;
    while (rest.length > maxChunkChars) {
      const splitIndex = findSplitIndex(rest, maxChunkChars, protectPlaceholderTags);
      if (splitIndex <= 0) break;
      const piece = rest.slice(0, splitIndex).trim();
      if (piece.length > 0) pieces.push(piece);
      rest = rest.slice(splitIndex).trim();
    }
    if (rest.length > 0) pieces.push(rest);
    return pieces;
  }
  function chunkForTranslationMode(text, maxChars, protectPlaceholderTags) {
    const trimmed = text.trim();
    if (trimmed.length === 0) return [];
    if (trimmed.length <= maxChars) return [trimmed];
    const sentences = mergeUnbalanced(
      trimmed,
      rawSentenceRanges(trimmed, findProtectedRanges(trimmed, protectPlaceholderTags)),
      protectPlaceholderTags
    );
    const pieces = [];
    let current = "";
    for (const sentence of sentences.flatMap(
      (chunk) => splitLongChunk(chunk, maxChars, protectPlaceholderTags)
    )) {
      const joined = current.length > 0 ? joinChunks(current, sentence) : sentence;
      if (current.length > 0 && joined.length > maxChars) {
        pieces.push(current);
        current = sentence;
        continue;
      }
      current = joined;
    }
    if (current.length > 0) pieces.push(current);
    return pieces;
  }
  function chunkForTranslation(text, maxChars = DEFAULT_PIECE_CHARS) {
    return chunkForTranslationMode(text, maxChars, true);
  }
  function sentenceSeparator(tgt) {
    return NO_SPACE_TARGETS.has(tgt.trim().toLowerCase()) ? "" : " ";
  }
  function joinTranslatedSentences(parts, tgt) {
    const cleaned = parts.map((part) => part.trim()).filter((part) => part.length > 0);
    if (cleaned.length === 0) return "";
    return cleaned.join(sentenceSeparator(tgt));
  }

  // upstream/tokens.ts
  var CJK_CHARACTER = /[\u2e80-\u2eff\u3000-\u303f\u3040-\u30ff\u3100-\u312f\u31a0-\u31bf\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef\uac00-\ud7af]/u;
  var WHITESPACE = /\s/u;
  var EXTENDED_PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
  var BYTE_FALLBACK_TOKENS = 8;
  var BMP_SYMBOL_TOKENS = 1;
  var DIGIT_TOKENS = 1;
  var PUNCTUATION_TOKENS = 0.5;
  var SCRIPT_TOKENS = [
    [256, 591, 1.7],
    // Latin Extended-A and -B: the letters of Polish, Turkish, Vietnamese
    [880, 1023, 1],
    // Greek
    [1024, 1327, 0.9],
    // Cyrillic
    [1328, 1423, 1.15],
    // Armenian
    [1424, 1535, 1],
    // Hebrew
    [1536, 1791, 1.1],
    // Arabic
    [1872, 1919, 1.1],
    // Arabic Supplement
    [2304, 2431, 1.3],
    // Devanagari
    [2432, 2559, 1.6],
    // Bengali
    [2560, 2687, 3.3],
    // Gurmukhi
    [2688, 2815, 3.3],
    // Gujarati
    [2816, 2943, 3.3],
    // Oriya
    [2944, 3071, 1.6],
    // Tamil
    [3072, 3199, 3.3],
    // Telugu
    [3200, 3327, 3.3],
    // Kannada
    [3328, 3455, 2.8],
    // Malayalam
    [3456, 3583, 3.3],
    // Sinhala
    [3584, 3711, 0.8],
    // Thai
    [3712, 4095, 3.3],
    // Lao, Tibetan
    [4096, 4255, 3.3],
    // Myanmar
    [4256, 4351, 1.05],
    // Georgian
    [4352, 4607, 1.2],
    // Hangul Jamo
    [4608, 5023, 3.3],
    // Ethiopic
    [6016, 6143, 3.3],
    // Khmer
    [7680, 7935, 1.7],
    // Latin Extended Additional: Vietnamese
    [44032, 55215, 1.2]
    // Hangul syllables
  ];
  function scriptTokens(point) {
    if (point < 256) return void 0;
    let low = 0;
    let high = SCRIPT_TOKENS.length - 1;
    while (low <= high) {
      const middle = low + high >> 1;
      const [first, last, tokens] = SCRIPT_TOKENS[middle];
      if (point < first) high = middle - 1;
      else if (point > last) low = middle + 1;
      else return tokens;
    }
    return void 0;
  }
  function isEmojiLike(point) {
    if (point === void 0) return false;
    if (point > 65535) return true;
    if (point === 65038 || point === 65039) return true;
    return EXTENDED_PICTOGRAPHIC.test(String.fromCodePoint(point));
  }
  function estimateTokens(text) {
    let cjk = 0;
    let other = 0;
    let spelled = 0;
    for (const character of text) {
      const dense = scriptTokens(character.codePointAt(0) ?? 0);
      if (dense !== void 0) {
        spelled += dense;
      } else if (CJK_CHARACTER.test(character)) {
        cjk += 1;
      } else if (!WHITESPACE.test(character)) {
        other += 1;
      }
    }
    return Math.max(1, Math.ceil(cjk / 2 + other / 4 + spelled));
  }
  var KANA = /[\u3040-\u30ff]/u;
  var HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u;
  var HAN_WITHOUT_KANA_TOKENS = 0.85;
  function countSource(text) {
    const hanTokens = KANA.test(text) ? 0.5 : HAN_WITHOUT_KANA_TOKENS;
    let letters = 0;
    let verbatim = 0;
    let previous;
    let offset = 0;
    for (const character of text) {
      const point = character.codePointAt(0) ?? 0;
      const nextOffset = offset + character.length;
      const whitespace = point === 32 || point >= 9 && point <= 13 || point > 127 && point <= 65535 && WHITESPACE.test(character);
      if (!whitespace) {
        if (point > 65535) verbatim += BYTE_FALLBACK_TOKENS;
        else if (point === 8205 && (isEmojiLike(previous) || isEmojiLike(text.codePointAt(nextOffset)))) {
          verbatim += BYTE_FALLBACK_TOKENS;
        } else if (point === 65039 && isEmojiLike(previous)) verbatim += BYTE_FALLBACK_TOKENS;
        else if (nextOffset < text.length && text.charCodeAt(nextOffset) === 65039 && isEmojiLike(point)) {
          verbatim += BYTE_FALLBACK_TOKENS;
        } else if (point < 128) {
          if (point >= 48 && point <= 57) verbatim += DIGIT_TOKENS;
          else if (point >= 33 && point <= 47 || point >= 58 && point <= 64 || point >= 91 && point <= 96 || point >= 123 && point <= 126) {
            verbatim += PUNCTUATION_TOKENS;
          } else letters += 0.25;
        } else if (HAN.test(character)) letters += hanTokens;
        else if (CJK_CHARACTER.test(character)) letters += 0.5;
        else if (EXTENDED_PICTOGRAPHIC.test(character)) verbatim += BMP_SYMBOL_TOKENS;
        else letters += 0.25;
      }
      previous = point;
      offset = nextOffset;
    }
    return { letters, verbatim };
  }
  var PLACEHOLDER_TAG = /<\/?i\d+>/gu;
  var OUTPUT_FACTOR_HEADROOM = 1.25;
  var DEFAULT_OUTPUT_FACTOR = 2;
  var UNLISTED_OUTPUT_FACTOR = 4;
  var OUTPUT_FACTORS = {
    ja: DEFAULT_OUTPUT_FACTOR,
    "ja-easy": DEFAULT_OUTPUT_FACTOR,
    en: DEFAULT_OUTPUT_FACTOR,
    "zh-hans": 2.5,
    "zh-hant": 2.5,
    ca: 3,
    de: 3,
    es: 3,
    fr: 3,
    id: 3,
    it: 3,
    ko: 3,
    nl: 3,
    ceb: 3.5,
    et: 3.5,
    eu: 3.5,
    hr: 3.5,
    jv: 3.5,
    ms: 3.5,
    sl: 3.5,
    sr: 3.5,
    tl: 3.5,
    uz: 3.5,
    hu: 4,
    lt: 4,
    lv: 4,
    pl: 4,
    sk: 4,
    sw: 4,
    az: 4.5,
    vi: 4.5,
    ar: 5,
    th: 5,
    be: 5.5,
    bg: 5.5,
    ru: 5.5,
    he: 6,
    fa: 6.5,
    kk: 7,
    ka: 7.5,
    hi: 8.5,
    hy: 8.5,
    ne: 8.5,
    ur: 8.5,
    mr: 11,
    bn: 12,
    ta: 14,
    pa: 20.5,
    gu: 21.5,
    ml: 21.5,
    si: 22.5,
    te: 22.5,
    km: 26.5,
    my: 28.5
  };
  function outputFactor(tgt) {
    if (tgt === void 0) return DEFAULT_OUTPUT_FACTOR;
    return OUTPUT_FACTORS[tgt.trim().toLowerCase()] ?? UNLISTED_OUTPUT_FACTOR;
  }
  function expectedCompletionTokens(text, tgt) {
    const { letters, verbatim } = countSource(text.replace(PLACEHOLDER_TAG, ""));
    return Math.ceil(verbatim + letters * outputFactor(tgt) / OUTPUT_FACTOR_HEADROOM);
  }

  // upstream/plan.ts
  var DEFAULT_BATCHING = Object.freeze({
    maxSegmentTokens: 48,
    maxBatchTokens: 160
  });
  var MAX_BATCH_SEGMENTS = 8;
  var DEFAULT_PLAN_CONFIG = Object.freeze({
    ...DEFAULT_BATCHING,
    sentenceThreshold: DEFAULT_SENTENCE_THRESHOLD,
    maxChunkChars: DEFAULT_MAX_CHUNK_CHARS,
    pieceChars: DEFAULT_PIECE_CHARS
  });
  function toBatch(segments) {
    return {
      kind: "batch",
      segments,
      text: segments.map((segment) => segment.text.trim()).join("\n")
    };
  }
  function isBatchable(segment, config) {
    return !(segment.text.trim().length === 0 || segment.noBatch === true || segment.text.includes("\n") || segment.text.length > config.maxChunkChars || estimateTokens(segment.text) > config.maxSegmentTokens);
  }
  function planSegments(segments, config) {
    const items = [];
    let batch = [];
    const flush = () => {
      if (batch.length === 1) {
        const only = batch[0];
        if (only) items.push({ kind: "single", segment: only });
      } else if (batch.length > 1) {
        items.push(toBatch(batch));
      }
      batch = [];
    };
    for (const segment of segments) {
      const needsOwnRequest = !isBatchable(segment, config);
      if (needsOwnRequest) {
        flush();
        items.push({ kind: "single", segment });
        continue;
      }
      if (batch.length > 0) {
        const candidate = [...batch, segment];
        const tokens = estimateTokens(candidate.map((entry) => entry.text.trim()).join("\n"));
        if (tokens > config.maxBatchTokens || batch.length >= MAX_BATCH_SEGMENTS) flush();
      }
      batch.push(segment);
    }
    flush();
    return items;
  }
  function planWork(segments, config = DEFAULT_PLAN_CONFIG, eagerFirst = false) {
    if (!eagerFirst) return planSegments(segments, config);
    const index = segments.findIndex((segment) => isBatchable(segment, config));
    const first = index >= 0 ? segments[index] : void 0;
    if (!first) return planSegments(segments, config);
    return [
      ...planSegments(segments.slice(0, index), config),
      { kind: "single", segment: first },
      ...planSegments(segments.slice(index + 1), config)
    ];
  }

  // VocaLumeReaderPlan.ts
  return { chunkForTranslation, joinTranslatedSentences, planWork, estimateTokens, expectedCompletionTokens };
})();
