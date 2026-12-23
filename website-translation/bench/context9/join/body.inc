  // Every member is about to be sent by itself after the same page checks.
  // Require in addition one plain text node in an ordinary public article.
  function safeShortBody(owner, source) {
    const text = owner.firstChild;
    return articleAllowed(owner) && text?.nodeType === 3 && text.nodeValue.trim() === source &&
      ![...owner.childNodes].slice(1).some(n => n.nodeType !== 1 || !n.matches('span.vlr-tr[data-vlr]'));
  }
