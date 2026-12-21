// Lab-only plain source. Refuse every other site, format or mode.
  function articleHeading(owner, blocks) {
    if (location.href !== 'https://example.invalid/fixture' || !owner.matches('main > article > p')) return '';
    const prior = owner.previousElementSibling;
    if (!prior?.matches('main > article > p') || !prior.isConnected || !blocks.has(prior) ||
        prior.closest('[hidden],[inert],[aria-hidden="true"],[contenteditable],.notranslate,[translate="no"],[aria-live],aside,nav,footer,blockquote,[role],[class*="chat" i],[class*="comment" i]') ||
        !prior.checkVisibility?.({opacityProperty:true,visibilityProperty:true}) ||
        prior.parentElement.querySelector('input,textarea,select,form,button,[contenteditable],a,iframe,[hidden],[aria-hidden="true"]')) return '';
    const box = prior.getBoundingClientRect();
    if (box.top < 0 || box.bottom > innerHeight || box.left < 0 || box.right > innerWidth || !box.width || !box.height) return '';
    const text = prior.firstChild;
    if (text?.nodeType !== 3 || [...prior.childNodes].slice(1).some(n => n.nodeType !== 1 || !n.matches('span.vlr-tr[data-vlr]'))) return '';
    const source = text.nodeValue.trim();
    if (blocks.get(prior).source !== source || !/^[A-Za-z][a-zA-Z ',:!?().&–—-]{3,78}[.!?]$/u.test(source)) return '';
    return source;
  }
