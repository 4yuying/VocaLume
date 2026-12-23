  // Sakutto v1.15.2 session.takeBatch: short neighbours share one prompt,
  // joined by a plain newline. No marker is added, so the model reads the
  // same input as upstream. Limits per line and per request are upstream's.
  function lineBatch(texts, width) {
    const lines = [];
    let tokens = 0;
    for (const text of texts.slice(0, width)) {
      const cost = sakutto.estimateTokens(text);
      if (!text || /[\p{Cc}\u2028\u2029<>]/u.test(text) || cost > 48 || (lines.length && tokens + cost > 160)) break;
      lines.push(text);
      tokens += cost;
    }
    return lines.length < 2 ? null : {segments: lines, text: lines.join('\n')};
  }

  // Lines are matched by position only. A missing, extra or empty line
  // rejects the whole answer and every member is translated on its own.
  function acceptLines(text, sources) {
    if (typeof text !== 'string' || sources.length < 2 || sources.length > 8) return null;
    const lines = text.trim().split(/\r?\n/u).map(line => line.trim());
    return lines.length === sources.length && lines.every(line => line && /\p{Script=Han}/u.test(line)) ? lines : null;
  }
