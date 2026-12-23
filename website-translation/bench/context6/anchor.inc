    // Require a visible, uninterrupted chain in a short section. Prefer
    // a nearby sentence for negation, contrast, people and time.
    if (/(?:[「」『』]|まで|以来|以降|以前|前後|この間|その間|その後|そのあと|それから|その前|この前|その時|直後|直前)/u.test(current)) return '';
    if (/(?:わけで|限らな|限りませ|ではなく|一方|しかし|ところが|[一二三四両]人|彼ら|彼女)/u.test(current)) return excerpt;
    let first = prev;
    for (let n = 1; n < 8 && first.previousElementSibling?.matches('p'); ++n) {
      const prior = first.previousElementSibling;
      if (!readableParagraph(prior, blocks, run, direction)) return excerpt;
      first = prior;
    }
    if (first === prev || !first.previousElementSibling?.matches('h1,h2,h3')) return excerpt;
    const subject = previousExcerpt(blocks.get(first).source, direction);
    if (!subject) return excerpt;
    // An explicit link to the nearby subject outranks an older topic.
    const terms = current.match(/[\p{Script=Han}]{2,}|[\p{Script=Katakana}ー]{3,}/gu) || [];
    if (terms.some(word => excerpt.includes(word) && !subject.includes(word))) return excerpt;
    return subject;
