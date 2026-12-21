    // Avoid waiting for IntersectionObserver's initial frame for the
    // first visible plain paragraph. The observer still owns all other
    // nodes and reuses translateBlock's pending and completion guards.
    if (settings.desktop && page.mode === 'bilingual' && extensionOn && document.visibilityState === 'visible') {
      for (const [el, entry] of page.blocks) {
        if (!entry.initial || !el.isConnected || !el.matches('p') || readingRank(el) !== 0) continue;
        if (el.closest('aside,nav,footer,form,blockquote,[role],[hidden],[inert],[aria-live],[aria-hidden="true"],[contenteditable]') ||
            !el.checkVisibility?.({opacityProperty:true,visibilityProperty:true})) break;
        const area = el.getBoundingClientRect();
        const x = (Math.max(0,area.left) + Math.min(innerWidth,area.right))/2;
        const y = (Math.max(0,area.top) + Math.min(innerHeight,area.bottom))/2;
        if (area.width && area.height && x >= 0 && x < innerWidth && y >= 0 && y < innerHeight &&
            el.contains(document.elementFromPoint(x,y))) void translateBlock(el);
        break;
      }
    }
