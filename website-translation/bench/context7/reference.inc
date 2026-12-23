
  // A definite noun repeated within a short, uninterrupted section can
  // refer to an earlier paragraph. If the local sentence is sufficient, use it.
  function englishReference(prev, blocks, run, current, excerpt) {
    if (!excerpt || !/\b(?:the|their|its|these|those|same|another)\b/iu.test(current) ||
        /^(?:this|that|they|she|he|it|these|those|there|so|but|yet|however|then|instead|as a result)\b/iu.test(current)) return excerpt;
    const words = text => new Set((text.toLowerCase().match(/[a-z]{5,}/gu) || [])
      .filter(word => !/^(?:another|after|before|could|every|first|following|having|later|might|other|second|several|since|still|their|there|these|those|through|under|until|where|which|while|would|years?)$/u.test(word))
      .map(word => word.replace(/([^s])s$/u, '$1')));
    const nearby = words(excerpt);
    const targets = [...current.toLowerCase().matchAll(/\b(?:the|their|its|these|those|another) (?:same )?([a-z]{5,})\b/gu)]
      .flatMap(m => [...words(m[1])]);
    if (!targets.length || targets.some(w => nearby.has(w))) return excerpt;
    let cursor = prev;
    for (let i = 0; i < 3; i++) {
      cursor = precedingParagraph(cursor);
      if (!cursor) break;
      const text = readableParagraph(cursor, blocks, run, 'en-zh');
      if (!text) break;
      const complete = previousExcerpt(text, 'en-zh');
      if (!complete) break;
      const earlier = words(complete);
      if (targets.some(w => earlier.has(w))) return complete;
    }
    return excerpt;
  }
