  // The line identifier counts toward the token budget. The planner
  // operates on current neighbours only. It never waits for another row.
  function lineBatch(texts, direction) {
    const cap = direction === 'ja-zh' ? 230 : 420;
    if (texts.length < 2 || !['en-zh','ja-zh'].includes(direction)) return null;
    const input = [];
    let chars = 0;
    for (const text of texts.slice(0, 8)) {
      if (!text || sensitive.test(text) || /[\[\]【】「」『』“”"…\r\n]/u.test(text)) break;
      const id = input.length + 1;
      const value = '[0' + id + '] ' + text;
      chars += value.length + Number(id > 1);
      if (chars > cap) break;
      input.push({id, text: value});
    }
    const first = sakutto.planWork(input)[0];
    return first?.kind === 'batch' ? first : null;
  }

  // Sakutto runBatch/completeIndividually, with stricter line identity.
  // No provisional fragments for a pack. Restore none on any mismatch.
  function acceptLines(text, sources) {
    if (typeof text !== 'string' || sources.length < 2 || sources.length > 8) return null;
    const lines = text.trim().split(/\r?\n/u);
    if (lines.length !== sources.length) return null;
    const results = [];
    for (const [i, line] of lines.entries()) {
      const prefix = '[0' + (i + 1) + ']';
      const trimmed = line.trim();
      if (!trimmed.startsWith(prefix)) return null;
      const value = trimmed.slice(prefix.length).trim();
      if (!value || value === sources[i] || !/\p{Script=Han}/u.test(value) ||
          /[\p{N}\p{C}\p{Script=Hiragana}\p{Script=Katakana}<>[\]【】�]/u.test(value) ||
          /^翻譯[：:]/u.test(value) || value.endsWith('…') ||
          value.length > Math.max(24, sources[i].length * 3)) return null;
      results.push(value);
    }
    return results;
  }

  // Navigation/list labels must be plain visible text. The only accepted
  // wrapper is a single text-only navigation link. Never read its href.
  function safeLabel(owner, source) {
    if (!eligiblePage() || sensitive.test(source) || sensitive.test(source.normalize('NFKC')) ||
        !owner.matches('nav li, nav a, aside li, article li, article td, article th') ||
        owner.closest('form,button,dialog,iframe,details,[data-no-translate-context],[data-private],[data-personal],[data-sensitive],[data-secret],[data-nosnippet],[hidden],[inert],[role],[contenteditable],[aria-live],[aria-hidden="true" i],[autocomplete],[class*="chat" i],[class*="comment" i],[class*="private" i],[id*="chat" i],[id*="comment" i],[id*="private" i]')) return false;
    const leaf = owner.matches('nav li') && owner.children.length === 1 && owner.firstElementChild.matches('a') ? owner.firstElementChild : owner;
    const node = leaf.firstChild;
    return owner.childNodes.length === 1 && leaf.childNodes.length === 1 && node?.nodeType === 3 &&
      !leaf.matches('[role],[aria-live],[data-no-translate-context],[contenteditable]') &&
      node.nodeValue.trim() === source && visibleReference(leaf, node);
  }

  function safeShortBody(owner, source, blocks, run, direction) {
    if (sensitive.test(source.normalize('NFKC')) || !articleAllowed(owner) ||
        readableParagraph(owner, blocks, run, direction) !== source ||
        articleHeading(owner, blocks, direction, run)) return false;
    // Keep names, temporal qualifiers, negations and explicit referents
    // on their original individual paths even when the previous text is absent.
    return direction === 'en-zh'
      ? /^[A-Z][a-z '\u2019-]+[.!?]$/u.test(source) &&
        !/\b(?:it|they|them|he|she|him|her|this|that|these|those|then|before|after|yet|still|now|until|instead|same|its|his|their|no|not|never|only|neither|nor)\b/iu.test(source)
      : /^[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー々]+[。！？]$/u.test(source) &&
        !/(?:この|その|あの|それ|あれ|これ|彼|私|まで|から|あと|以前|以後|その後|直後|まだ|もう|ない|なかっ|なく|ません|ずに|だけ|しか|では|人|様|さん|氏|君)/u.test(source);
  }
