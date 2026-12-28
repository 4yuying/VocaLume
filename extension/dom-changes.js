(() => {
  const extensionUi = '[class^="jtl-"], [class*=" jtl-"], [id^="jtl-"]';
  const element = node => node?.nodeType === 1 ? node : node?.parentElement;
  const owned = node => Boolean(element(node)?.closest?.(extensionUi));

  function select(scope, selector) {
    if (!scope) return [...document.querySelectorAll(selector)];
    const matches = new Set();
    for (const target of scope.changed) {
      if (!target.isConnected) continue;
      const match = target.closest(selector);
      if (match && !owned(match)) matches.add(match);
    }
    for (const root of scope.added) {
      if (!root.isConnected) continue;
      // If the page appended a whole region and its children in one batch,
      // search the region only once.
      let parent = root.parentElement;
      while (parent && !scope.added.has(parent)) parent = parent.parentElement;
      if (parent) continue;
      if (root.matches(selector)) matches.add(root);
      for (const match of root.querySelectorAll(selector)) if (!owned(match)) matches.add(match);
    }
    return [...matches].sort((a, b) => {
      if (a === b || !a.compareDocumentPosition) return 0;
      return a.compareDocumentPosition(b) & 4 ? -1 : 1;
    });
  }

  function observe(scan, { active = () => true, delay = 250, onOwnedRemoved, onSourceRemoved, attributeFilter = ['contenteditable'] } = {}) {
    let timer, scheduled = false, observing = false, disconnected = false;
    const shouldObserve = () => !disconnected && !document.hidden && active();
    let added = new Set(), changed = new Set(), removed = false;
    const observer = new MutationObserver(records => {
      if (!shouldObserve()) return;
      for (const record of records) {
        const target = element(record.target);
        if (!target || owned(target)) continue;
        if (record.type !== 'childList') {
          changed.add(target);
          if (record.type === 'attributes') added.add(target);
          continue;
        }
        let pageChanged = false;
        for (const node of record.addedNodes) {
          if (owned(node)) continue;
          if (node.nodeType === 1) added.add(node);
          pageChanged = true;
        }
        for (const node of record.removedNodes) {
          if (owned(node)) { onOwnedRemoved?.(node, target); continue; }
          if (node.nodeType === 1) onSourceRemoved?.(node);
          removed = pageChanged = true;
        }
        if (pageChanged) changed.add(target);
      }
      if (scheduled || (!added.size && !changed.size && !removed)) return;
      scheduled = true;
      timer = setTimeout(() => {
        scheduled = false;
        const scope = { added, changed, removed };
        added = new Set(); changed = new Set(); removed = false;
        if (shouldObserve()) scan(scope);
      }, delay);
    });
    function sync() {
      const next = shouldObserve();
      if (next === observing) return;
      observing = next;
      if (next) {
        observer.observe(document.documentElement, {subtree:true,childList:true,characterData:true,attributes:true,attributeFilter});
      } else {
        observer.disconnect();
        if (scheduled) clearTimeout(timer);
        scheduled = false;
        added.clear(); changed.clear(); removed = false;
      }
    }
    document.addEventListener?.('visibilitychange', sync);
    sync();
    return {sync, disconnect() {
      disconnected = true;
      sync();
      document.removeEventListener?.('visibilitychange', sync);
    }};

  }

  // Only style translation lines created by this frame. No page-wide CSS or retranslation.
  function chatColors(selector) {
    const ownedLines = new WeakSet();
    let color = '';
    function paint(line) {
      if (color) line.style.setProperty('color', color, 'important');
      else line.style?.removeProperty?.('color');
    }
    return {
      attach(line) {
        ownedLines.add(line);
        if (color) paint(line);
      },
      update(value) {
        const next = typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value) ? value : '';
        if (next === color) return;
        color = next;
        for (const line of document.querySelectorAll(selector)) if (ownedLines.has(line)) paint(line);
      }
    };
  }

  // The background owns the deadline. Polling the same cue must not extend
  // it, and a callback already in the event queue cannot clear a newer cue.
  function captionLease() {
    let timer, generation = 0;
    function cancel() {
      generation++;
      clearTimeout(timer);
      timer = undefined;
    }
    function read(item, hide) {
      cancel();
      const group = Array.isArray(item?.recordingRows);
      const expiresAt = item?.expiresAt ?? (!group && Number.isFinite(item?.updatedAt) ? item.updatedAt + 3 : 0);
      const remaining = expiresAt * 1000 - Date.now();
      const fresh = item && !item.expired && Number.isFinite(expiresAt) && remaining > 0;
      const rows = fresh ? (group ? item.recordingRows : [item]).filter(row =>
        row && !row.expired && (String(row.original || '').trim() || String(row.translated || '').trim())
      ) : [];
      if (rows.length) {
        const current = generation;
        timer = setTimeout(() => {
          if (current === generation) { cancel(); hide(); }
        }, Math.ceil(remaining));
      }
      return {rows, group, expiresAt};
    }
    return {read, cancel};
  }

  // Only remember the requested public preference fields until the initial
  // storage read resolves. A newer stop must override an older snapshot.
  function initialSettings(keys) {
    let newer = Object.create(null);
    return {
      collect(changes) {
        if (!newer) return false;
        for (const key of keys) if (changes[key]) newer[key] = changes[key].newValue;
        return true;
      },
      load(apply) {
        return chrome.storage.local.get(keys).then(saved => {
          const latest = newer;
          newer = null;
          apply({...saved, ...latest}, Object.hasOwn(latest, 'translationEnabled') && latest.translationEnabled !== false);
        }, () => {
          newer = null;
          apply({websiteTextOptInEnabled:false, extensionEnabled:false, translationEnabled:false}, false);
        });
      }
    };
  }

  globalThis.VocaLumeDomChanges = { select, observe, chatColors, captionLease, initialSettings };
})();
