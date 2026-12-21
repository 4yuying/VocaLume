    // Use one short, visible, plain-text editorial heading only if the
    // entire validated preceding excerpt still fits. Never truncate it.
    const reference = previousExcerpt(original, direction);
    if (!reference || direction !== 'en-zh' || reference.length > 100) return reference;
    const h = owner.parentElement?.firstElementChild;
    if (!h?.matches('main > article > h1') || !blocks.has(h) || !h.isConnected ||
        h.closest('[hidden],[inert],[aria-hidden="true"],.notranslate,[translate="no"],[aria-live],[contenteditable],[role]') ||
        !h.checkVisibility?.({opacityProperty:true,visibilityProperty:true}) ||
        h.firstChild?.nodeType !== 3 || [...h.childNodes].slice(1).some(n => n.nodeType !== 1 || !n.matches('span.vlr-tr[data-vlr]'))) return reference;
    const rect = h.getBoundingClientRect();
    const style = getComputedStyle(h);
    if (!rect.width || !rect.height || rect.left < 0 || rect.right > innerWidth || rect.top < 0 || rect.bottom > innerHeight ||
        style.clipPath !== 'none' || style.webkitLineClamp !== 'none' || parseFloat(style.fontSize) < 8 ||
        h.scrollWidth > h.clientWidth + 1 || h.scrollHeight > h.clientHeight + 1 ||
        !h.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))) return reference;
    const topic = h.firstChild.nodeValue.trim();
    if (!/^[A-Z][A-Za-z '’–—-]{8,52}$/u.test(topic) ||
        /\b(?:password|passcode|token|sign in|private|medical|account|address|invoice|patient|payment|balance|receipt|secret|personal|profile)\b/iu.test(topic) ||
        /\b(?:[A-Z][a-z]+ ){1,2}[A-Z][a-z]+\b/u.test(topic) ||
        (blocks.get(h)?.source && blocks.get(h).source !== topic)) return reference;
    const combined = topic + '. ' + reference;
    return combined.length <= 112 ? combined : reference;
