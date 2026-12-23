  // Match Sakutto 1.15.2 in-browser/engine.ts pieceChars with VocaLume's
  // smaller page envelope (the existing helper has 2,048 tokens per lane).
  function articlePieces(source, direction) {
    const cap = direction === 'ja-zh' ? 230 : 420;
    if (source.length <= cap || /<\/?i\d+>/iu.test(source)) return readerParts(source, cap);
    const perChar = (sakutto.estimateTokens(source) + sakutto.expectedCompletionTokens(source, 'zh-hant')) / source.length;
    const max = Math.max(24, Math.min(cap, Math.floor((2048 - 64) / perChar)));
    const parts = sakutto.chunkForTranslation(source, max);
    // Never lose a letter, split a name placeholder or introduce lone surrogates.
    // Keep the original URL guard for text exceeding this worker's envelope.
    if (!parts.length || parts.some(s => /[\uD800-\uDFFF]/u.test(s) || s.length > cap) ||
        parts.join('').replace(/\s/gu, '') !== source.replace(/\s/gu, '') ||
        (parts.length > 1 && /https?:\/\/|www\./iu.test(source))) return readerParts(source, cap);
    return parts;
  }
  const joinArticle = values => sakutto.joinTranslatedSentences(values, 'zh-hant');
