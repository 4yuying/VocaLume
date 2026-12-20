import './translation-guards.js';

const {termBoundary, literalSpans} = globalThis.VocaLumeTranslationGuards;

export const youtubeGlossaryPrefix = 'youtubeGlossary:';
export const isYoutubeChannelId = value => typeof value === 'string' && /^UC[A-Za-z0-9_-]{22}$/.test(value);
export const youtubeGlossaryKey = (channelId, direction='ja-zh') =>
  youtubeGlossaryPrefix + (isYoutubeChannelId(channelId) ? channelId : 'global') + ':' + direction;

export function cleanYoutubeGlossary(entries) {
  const terms = new Map();
  if (!Array.isArray(entries)) return [];
  for (const {source, target} of entries.slice(0, 200).filter(entry => entry && typeof entry === 'object')) {
    if (typeof source !== 'string' || typeof target !== 'string') continue;
    const original = source.trim(), translated = target.trim();
    if (!original || !translated || original.length > 80 || translated.length > 80 ||
      /[\r\n\u0000-\u001f<>]/u.test(original + translated)) continue;
    terms.set(original, translated);
  }
  return Array.from(terms, ([source, target]) => ({source, target}));
}

export function parseYoutubeGlossary(input) {
  const lines = input.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  if (lines.length > 200) throw new Error('limit');
  const terms = lines.map(line => {
    const parts = line.split(/(?:→|\t)/u);
    if (parts.length !== 2) throw new Error('format');
    const [source, target] = parts.map(part => part.trim());
    if (!cleanYoutubeGlossary([{source, target}]).length) throw new Error('format');
    return {source, target};
  });
  return cleanYoutubeGlossary(terms);
}

// Restrict compatibility folding to alphanumerics and half-width katakana.
// Symbols such as ① and the distinction between hiragana and katakana matter.
function matchKey(value, joined) {
  return value.replace(/[A-ZＡ-Ｚａ-ｚ０-９＿　]|[ｦ-ﾝ][ﾞﾟ]?/gu, (part, index) => {
    const key = part.normalize('NFKC').toLowerCase();
    if (joined && key.length < part.length) joined.add(index + 1);
    return key;
  });
}

function groupTerms(terms, foldedText) {
  const groups = new Map();
  for (const entry of terms) {
    if (typeof entry?.source !== 'string' || !entry.source || !entry.target) continue;
    const key = matchKey(entry.source);
    if (foldedText !== undefined && !foldedText.includes(key)) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return groups;
}

export function mergeYoutubeGlossary(globalEntries, channelEntries) {
  const groups = groupTerms(cleanYoutubeGlossary(globalEntries));
  for (const [key, entries] of groupTerms(cleanYoutubeGlossary(channelEntries))) groups.set(key, entries);
  return [...groups.values()].flat();
}

export function matchingYoutubeGlossary(text, terms) {
  if (!terms.length || !text) return [];
  const joined = new Set();
  const folded = matchKey(text, joined);
  // Only kana such as ｶﾞ → ガ need a map back to the original UTF-16 offsets.
  const offsets = [];
  if (joined.size) {
    for (let i = 0; i <= text.length; i++) if (!joined.has(i)) offsets.push(i);
  }
  const candidates = groupTerms(terms, folded);
  if (!candidates.size) return [];
  const literals = literalSpans(text);
  const matches = new Map();
  for (const [key, variants] of [...candidates].sort(([a], [b]) => b.length - a.length)) {
    for (let at = folded.indexOf(key); at >= 0; at = folded.indexOf(key, at + 1)) {
      const start = offsets[at] ?? at, end = offsets[at + key.length] ?? at + key.length;
      if (!termBoundary(text, start, end) || end - start > 80) continue;
      if (literals.some(part => part.index < end && part.index + part.text.length > start)) continue;
      const source = text.slice(start, end);
      if (matches.has(source)) continue;
      // Keep explicit case-sensitive alternatives and preserve-as-written names.
      const entry = variants.length === 1 ? variants[0] : variants.find(term => term.source === source) ??
        variants.find(term => term.source.normalize('NFKC') === source.normalize('NFKC')) ?? variants[0];
      matches.set(source, {source, target: entry.source === entry.target ? source : entry.target});
      if (matches.size === 12) return [...matches.values()];
    }
  }
  return [...matches.values()];
}
