  // Local research scope: only a previous, fully visible, unedited sibling.
  // Preserve a full short paragraph. Never crop the end of a long sentence.
  const breakers = new Map();
  function previousExcerpt(text, direction) {
    const ja = direction === 'ja-zh';
    if ((!ja && direction !== 'en-zh') || typeof text !== 'string' ||
        text.length > 640 || /[\p{C}\p{N}@<>:/\\#=]|(?:https?|www\.|password|passcode|token|[A-Za-z0-9-]+\.[a-z]{2,}\b|電話番号|暗証|住所|パスワード)/iu.test(text)) return '';
    const valid = ja
      ? value => value.length >= 6 && value.length <= 56 && /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value) &&
          /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々ー、。！？・ ]+[。！？]$/u.test(value)
      : value => /^[A-Z][a-zA-Z ',!?().&’–—-]{5,110}[.!?]$/u.test(value) && !/(?:\b(?:Dr|Mr|Mrs|Prof|Ms|St|etc)|\b[A-Za-z])\.$/iu.test(value);
    if (text.length <= (ja ? 56 : 80)) return valid(text) ? text : '';
    if (!Intl.Segmenter) return '';
    const locale = ja ? 'ja' : 'en';
    if (!breakers.has(locale)) breakers.set(locale, new Intl.Segmenter(locale, {granularity: 'sentence'}));
    const last = breakers.get(locale).segment(text).containing(text.length - 1);
    if (!last) return '';
    if (last.index === 0) return valid(text) ? text : '';
    const before = text.slice(0, last.index).trimEnd();
    if (ja ? !/[。！？]$/u.test(before) : (!/[.!?]$/u.test(before) || /(?:\b(?:Dr|Mr|Mrs|Prof|Ms|St|etc)|\b[A-Za-z])\.$/iu.test(before))) return '';
    const tail = last.segment.trim();
    return valid(tail) ? tail : '';
  }
  function articleHeading(owner, blocks, direction) {
    if (location.protocol !== 'https:' || location.search || location.hash ||
        /(?:^|\.)(?:youtube\.com|twitch\.tv|discord\.com|x\.com|twitter\.com|tiktok\.com|bilibili\.com)$/iu.test(location.hostname) || window.top !== window ||
        !owner.isConnected || !owner.matches('main > article > p') || !owner.checkVisibility?.({opacityProperty:true,visibilityProperty:true})) return '';
    const prev = owner.previousElementSibling;
    if (!prev?.matches('main > article > p') || !prev.isConnected || !blocks.get(prev)?.source ||
        prev.closest('[hidden],[inert],[aria-hidden="true"],[contenteditable],.notranslate,[translate="no"],[aria-live],aside,nav,footer,blockquote,[role],[class*="chat" i],[class*="comment" i]') ||
        !prev.checkVisibility?.({opacityProperty:true,visibilityProperty:true}) ||
        owner.parentElement.querySelector('input,textarea,select,form,button,[contenteditable],a,iframe,[hidden],[aria-hidden="true"]')) return '';
    const b = prev.getBoundingClientRect();
    if (b.top < 0 || b.bottom > innerHeight ||
        b.left < 0 || b.right > innerWidth || !b.width || !b.height) return '';
    for (let el = prev; el; el = el.parentElement) {
      const css = getComputedStyle(el);
      if (css.clipPath !== 'none' || css.webkitLineClamp !== 'none' || css.contentVisibility === 'hidden' ||
          parseFloat(css.fontSize) < 8 || /hidden|clip/u.test(css.overflowY) && el.scrollHeight > el.clientHeight) return '';
    }
    const text = prev.firstChild;
    if (text?.nodeType !== 3 || [...prev.childNodes].slice(1).some(n => n.nodeType !== 1 || !n.matches('span.vlr-tr[data-vlr]'))) return '';
    const original = blocks.get(prev).source;
    if (original !== text.nodeValue.trim() || directionFor(original,'zh',prev.lang || document.documentElement.lang) !== direction) return '';
    return previousExcerpt(original,direction);
  }
