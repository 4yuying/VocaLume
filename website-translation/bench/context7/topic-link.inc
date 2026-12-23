
  // Prefer one previously introduced subject, never a concatenation. Reuse the
  // same guarded paragraph reader for every intervening paragraph. A setting
  // with competing meanings must not select a different reference on its own.
  function topicReference(prev, blocks, run, current, near) {
    if (!near || /\b(?:he|she|this|that|they|it|these|those|them|instead|however|therefore)\b/iu.test(current)) return '';
    const referent = /\b(?:the|its|their) (?:same )?(owners?|staff|crews?|teams?|operators?|members?|company|office|club|shop|station|centre|center|council|museum|hotel|theatre|theater|service|store|department|board|school|bank|coach|class|plant)\b/iu.exec(current);
    if (!referent) return '';
    const key = referent[1].toLowerCase().replace(/s$/u,'');
    const includes = s => s.toLowerCase().split(/[^a-z]+/u).some(w=>w.replace(/s$/u,'')===key);
    // An explicit introduction normally beats a more distant association.
    if (includes(near)) return near;
    const links = [
      [ /^(?:crew|operator|company)$/u, /\b(?:boats?|deck|docks?|fishing|ferr(?:y|ies)|ship|vessels?|sailing|sailors?|harbou?r|ports?)\b/iu ],
      [ /^(?:crew|operator|company)$/u, /\b(?:aircraft|airports?|airlines?|pilots?|flights?|plane|passenger jet)\b/iu ],
      [ /^(?:crew|operator|company)$/u, /\b(?:railways?|trains?|railroad|locomotive|subway|platforms?)\b/iu ],
      [ /^(?:crew|operator|company)$/u, /\b(?:actors?|cameras?|film|movies?|theatre|theater|studio|concerts?|rehearsals?|playwright)\b/iu ],
      [ /^(?:owner|shop|store|service)$/u, /\b(?:shops?|custom(?:er|ers)|retail|market|merchants?|business|sales|stalls?|traders?|store|bakery|restaurants?|cafes?)\b/iu ],
      [ /^(?:owner|office|store)$/u, /\b(?:houses?|residents?|tenants?|flats?|housing|properties|buildings?|apartments?|landlords?)\b/iu ],
      [ /^(?:member|coach|team|club)$/u, /\b(?:football|swimming|athletes?|soccer|baseball|basketball|tournament|players?|stadium|racing|championship)\b/iu ]
    ].filter(([noun]) => noun.test(key)).map(([,context])=>context);
    if (links.some(re=>re.test(near))) return near;
    const candidates = [];
    let cursor = prev;
    for (let n=0;n<7;n++) {
      cursor = precedingParagraph(cursor);
      if (!cursor) break;
      const source = readableParagraph(cursor, blocks, run, 'en-zh');
      if (!source) break;
      const line = previousExcerpt(source, 'en-zh');
      if (!line || /["“”]/u.test(line)) break;
      if (includes(line)) return line;
      links.forEach((re,i)=>{if (re.test(line)) candidates.push([i,line]);});
    }
    return candidates.length && new Set(candidates.map(([i])=>i)).size===1 ? candidates[0][1] : '';
  }
