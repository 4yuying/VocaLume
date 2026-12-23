from variants import change

def protect(c):
 from lab import C
 a='  function collectBlocks(root = document.body) {'
 c=change(c,a,(C/'block.inc').read_text()+a)
 c=change(c,"    return found.filter(element => !element.querySelector('[data-vlr-block]') && element.getClientRects().length &&\n      getComputedStyle(element).visibility === 'visible' && T.isTranslatable(T.elementText(element)));","""    return found.filter(element => {
      if (element.querySelector('[data-vlr-block]') || !element.getClientRects().length) return false;
      const text = T.elementText(element);
      return T.isTranslatable(text) && automaticPageAllowed(element, text);
    });""")
 c=change(c,"        if (generation !== epoch || !extensionOn || owner?.isConnected === false) return Promise.reject(new Error('cancelled'));","""        if (generation !== epoch || !extensionOn || owner?.isConnected === false ||
            (!priority && owner && (page.run !== run || location.href !== page.route ||
              !automaticPageAllowed(owner, source) || (page.mode === 'bilingual' && blockSource(owner) !== source)))) {
          return Promise.reject(new Error('cancelled'));
        }""")
 c=change(c,"const context = nearby?.matches('p,h1,h2,h3,h4,blockquote') && !nearby.matches(SKIP_SELECTOR) &&","const context = nearby?.matches('p,h1,h2,h3,h4,blockquote') && !nearby.matches(SKIP_SELECTOR) &&\n      automaticPageAllowed(nearby, T.elementText(nearby)) &&")
 c=change(c,'    if (entry.state === \'done\' && entry.source === source) return;',"""    if (entry.state === 'done' && entry.source === source) return;
    if (!automaticPageAllowed(element, source)) {
      detachBlock(element, entry);
      return;
    }""")
 return c
