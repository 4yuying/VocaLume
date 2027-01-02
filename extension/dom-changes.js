(() => {
  const extensionUi = '[class^="jtl-"], [class*=" jtl-"], [id^="jtl-"]';
  const element = node => node?.nodeType === 1 ? node : node?.parentElement;
  const owned = node => Boolean(element(node)?.closest?.(extensionUi));

  // The reader also runs by itself on demand. Keep its automatic-request
  // policy in sync here, before language detection and queue admission.
  const email = /[\p{L}\d._%+-]+@[\p{L}\d.-]+\.[\p{L}]{2,}/iu;
  const restrictedText = /(?:(?:\d[ -]?){13,19}\b|(?:暗証番号|認証コード|口座番号|パスワード|マイナンバー|身分證字號|驗證碼|登入密碼)|(?:password|passcode|security code|account number|secret key|access token|recovery phrase|verification code)\s*(?:is\b|[=:：]|\d))/iu;
  // Restrict only automatic requests. Normalize a temporary inspection copy,
  // never the source, the cache key or the text rendered on the page.
  const extraSecret = /(?:\b(?:one[- ]time (?:code|pin|password)|verification (?:pin|number)|access code|temporary (?:password|pin)|recovery code|passphrase)\b\s*(?:is\b|[=:]|\p{Nd})|\b(?:pin|otp|cvv|cvc)\b\s*(?:[=:]|(?:is\s+)?\p{Nd})|(?:\p{Nd}[ \u00a0\-–‑]?){13,19}(?!\p{Nd}))/iu;
  const codeLabel = /(?:パスコード|ワンタイム(?:コード|パスワード)|確認番号|セキュリティコード|認証番号|使い捨てパスワード|復旧コード|一次性(?:密碼|密码|驗證碼|验证码)|動態密碼|动态密码|身分证字号|身份证号|验证码|登入密码|登录密码)\s*(?:は|が|為|为|是)?\s*(?:[＝=：:]|\p{Nd}|[a-z-]{0,8}\p{Nd}|[〇零一二三四五六七八九]{4,})/iu;
  function privateText(text) {
    if ((text.includes('@') && email.test(text)) || restrictedText.test(text) || extraSecret.test(text) || codeLabel.test(text)) return true;
    if (!/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\uff01-\uffef]/u.test(text)) return false;
    const copy = text.normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, '');
    return (copy.includes('@') && email.test(copy)) || restrictedText.test(copy) || extraSecret.test(copy) || codeLabel.test(copy);
  }

  const readerUi = '.vlr-tr[data-vlr],.vlr-subtitle[data-vlr],vocalume-reader-ui[data-vlr],vocalume-reader-layer[data-vlr],vocalume-reader-area[data-vlr],iframe[data-vlr]';
  const protectedSource = '[contenteditable]:not([contenteditable="false" i]),[role="textbox" i],input,textarea,select,[autocomplete],[data-private],[data-sensitive],[data-secret],[data-personal],[data-nosnippet],[data-no-translate],[translate="no" i],.notranslate';
  const hiddenSource = '[hidden],[inert],[aria-hidden="true" i],script,style,template,noscript,[data-vlr],' + readerUi +
    ',.jtl-social-translation,.jtl-social-controls,.jtl-translation,.jtl-title,.jtl-comment-action,.jtl-composer-controls,.jtl-x-controls';
  const sourceAttributes = ['contenteditable','hidden','inert','aria-hidden','role','autocomplete','translate',
    'data-private','data-sensitive','data-secret','data-personal','data-nosnippet','data-no-translate'];

  function readableSource(node) {
    return !!node && !node.hidden && !node.inert && node.ownerDocument?.designMode !== 'on' && !node.isContentEditable &&
      !node.closest?.(protectedSource + ',' + hiddenSource) &&
      (!node.firstElementChild || !node.querySelector(protectedSource));
  }

  // Only a single, intact text slot from this run and parent is reversible.
  // A reader-created segment can also be a child of the chat message.
  function originalSlot(page, node, text) {
    if (!node.hasAttribute?.('data-vlr-block') || node.firstChild !== node.lastChild) return text;
    const entry = page.blocks.get(node);
    const swap = entry && entry.run === page.run && entry.swaps?.length === 1 && entry.swaps[0];
    const slot = swap && swap.slots.length === 1 && swap.slots[0];
    if (!slot || slot.parent !== node || slot.node !== node.firstChild || slot.node.nodeValue !== slot.written ||
        slot.original.trim() !== entry.source) return text;
    if (slot.block === node && slot.host === node.parentNode) return slot.original;
    // textGroups records the enclosing block for an inline segment, while
    // applySwap records the segment itself and its immediate host.
    return readerSegment(node) && swap.base === node && swap.host === node.parentNode &&
      slot.block === node.parentNode && slot.block?.parentNode === slot.host ? slot.original : text;
  }

  // innerText on an unrendered element can itself return hidden text. Check
  // visibility first. Skip concealed subtrees without touching their text.
  function sourceText(node, automatic = true) {
    if (!readableSource(node)) return '';
    const reader = globalThis.__vocalumeReaderInternals?.page;
    const page = reader?.active && reader.mode === 'replace' && reader.route === globalThis.location?.href && reader;
    let text = '';
    function visit(el) {
      if (el !== node && el.matches(hiddenSource)) return;
      const css = globalThis.getComputedStyle?.(el);
      if (css && (css.display === 'none' || css.visibility !== 'visible' || css.contentVisibility === 'hidden' ||
          Number(css.opacity) <= .01 || (css.webkitTextSecurity && css.webkitTextSecurity !== 'none') ||
          /opacity\(\s*0(?:\.0+)?%?\s*\)/iu.test(css.filter) ||
          /^rect\(0px,? 0px,? 0px,? 0px\)$/u.test(css.clip) || /^inset\((?:50%|100%)\)$/u.test(css.clipPath) ||
          (css.display !== 'contents' && el.checkVisibility &&
            !el.checkVisibility({opacityProperty:true,visibilityProperty:true})))) return;
      if (el === node && css?.display === 'contents') {
        let ancestor = el.parentElement;
        while (ancestor && getComputedStyle(ancestor).display === 'contents') ancestor = ancestor.parentElement;
        if (ancestor?.checkVisibility && !ancestor.checkVisibility({opacityProperty:true,visibilityProperty:true})) return;
      }
      if (el.tagName === 'BR') { text += '\n'; return; }
      const line = el !== node && css?.display === 'block';
      if (line && text && !text.endsWith('\n')) text += '\n';
      const concealed = css && (parseFloat(css.fontSize) < 1 ||
        /transparent|rgba\([^)]*,\s*0(?:\.0+)?\)$/iu.test(css.color) ||
        /transparent|rgba\([^)]*,\s*0(?:\.0+)?\)$/iu.test(css.webkitTextFillColor));
      if (el === node && !el.firstElementChild) {
        // An empty rendered value is authoritative. Only non-HTML nodes
        // without innerText may use the text-only DOM interface.
        if (!concealed) text += el.innerText ?? el.textContent ?? '';
      } else {
        const collapse = /^(?:normal|nowrap)$/u.test(css?.whiteSpace);
        for (const child of el.childNodes) {
          if (child.nodeType === 3) {
            if (concealed) continue;
            const value = page && el !== node && readerSegment(el) ? originalSlot(page, el, child.nodeValue) : child.nodeValue;
            text += collapse ? value.replace(/[ \t\n\r]+/gu, ' ') : value;
          }
          else if (child.nodeType === 1) visit(child);
        }
      }
      if (line && text && !text.endsWith('\n')) text += '\n';
    }
    visit(node);
    text = text.trim();
    if (page && text && !node.firstElementChild) text = originalSlot(page, node, text).trim();
    return automatic && privateText(text) ? '' : text;
  }

  // A reader BR wrapper is transparent to message discovery. On an edit
  // scoped to that span, rediscover the original matching row, not the line.
  const readerSegment = el => globalThis.__vocalumeReaderInternals?.isSegment?.(el) === true;
  function messageRoots(nodes, selector) {
    const isSegment = globalThis.__vocalumeReaderInternals?.isSegment;
    if (!isSegment) return nodes;
    const first = nodes.findIndex(isSegment);
    if (first < 0) return nodes;
    const roots = new Set(nodes.slice(0, first));
    for (let i = first; i < nodes.length; i++) {
      const node = nodes[i];
      const row = isSegment(node) ? node.parentElement?.closest(selector) : node;
      if (row) roots.add(row);
    }
    return [...roots];
  }
  function hasMessageChild(node, matches) {
    for (const child of node.children || []) {
      if (readerSegment(child) ? hasMessageChild(child, matches) : matches(child)) return true;
    }
    return false;
  }

  // The same batch feeds all title, chat, post and composer selectors.
  // Resolve overlapping search roots once, without dropping changed ancestors.
  function outerRoots(added) {
    if (added.size < 2) return added;
    const roots = [];
    for (const root of added) {
      if (!root.isConnected) continue;
      let parent = root.parentElement;
      while (parent && !added.has(parent)) parent = parent.parentElement;
      if (!parent) roots.push(root);
    }
    return roots;
  }

  function select(scope, selector) {
    if (!scope) return [...document.querySelectorAll(selector)];
    const matches = new Set();
    for (const target of scope.changed) {
      if (!target.isConnected) continue;
      const match = target.closest(selector);
      if (match && !owned(match)) matches.add(match);
    }
    for (const root of scope.roots ?? outerRoots(scope.added)) {
      if (!root.isConnected) continue;
      if (root.matches(selector)) matches.add(root);
      for (const match of root.querySelectorAll(selector)) if (!owned(match)) matches.add(match);
    }
    return [...matches].sort((a, b) => {
      if (a === b || !a.compareDocumentPosition) return 0;
      return a.compareDocumentPosition(b) & 4 ? -1 : 1;
    });
  }

  function observe(scan, { active = () => true, delay = 250, onOwnedRemoved, onSourceRemoved, attributeFilter = ['contenteditable'], extraUi } = {}) {
    const ui = extraUi ? extensionUi + ',' + extraUi : extensionUi;
    const isUi = node => Boolean(element(node)?.closest?.(ui));
    let timer, scheduled = false, observing = false, disconnected = false;
    const shouldObserve = () => !disconnected && !document.hidden && active();
    let added = new Set(), changed = new Set(), removed = false;
    const observer = new MutationObserver(records => {
      if (!shouldObserve()) return;
      for (const record of records) {
        const target = element(record.target);
        if (!target || isUi(target)) continue;
        if (record.type !== 'childList') {
          changed.add(target);
          if (record.type === 'attributes') added.add(target);
          continue;
        }
        let pageChanged = false;
        for (const node of record.addedNodes) {
          if (isUi(node)) continue;
          if (node.nodeType === 1) added.add(node);
          pageChanged = true;
        }
        for (const node of record.removedNodes) {
          if (isUi(node)) { onOwnedRemoved?.(node, target); continue; }
          // Replacing textContent removes a Text node. Its source changed
          // but it cannot contain a detached post or control.
          if (node.nodeType === 1) { onSourceRemoved?.(node); removed = true; }
          pageChanged = true;
        }
        if (pageChanged) changed.add(target);
      }
      if (scheduled || (!added.size && !changed.size && !removed)) return;
      scheduled = true;
      timer = setTimeout(() => {
        scheduled = false;
        const scope = { added, changed, removed, roots: outerRoots(added) };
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
    let timer, deadline, onHide, generation = 0;
    // An older push can arrive after the tab was cleared or returned. A poll
    // may already be in flight too. Do not let either reopen an old view.
    let lastView = 0;
    function acceptView(message) {
      const view = message?.captionView;
      if (view === undefined) return !lastView || message?.running === false;
      if (!Number.isSafeInteger(view) || view < lastView) return false;
      lastView = view;
      return true;
    }
    function cancel() {
      if (timer === undefined) return;
      generation++;
      clearTimeout(timer);
      timer = undefined;
      deadline = onHide = undefined;
    }
    function read(item, hide) {
      const group = Array.isArray(item?.recordingRows);
      const expiresAt = item?.expiresAt ?? (!group && Number.isFinite(item?.updatedAt) ? item.updatedAt + 3 : 0);
      const remaining = expiresAt * 1000 - Date.now();
      const fresh = item && !item.expired && Number.isFinite(expiresAt) && remaining > 0;
      const rows = fresh ? (group ? item.recordingRows : [item]).filter(row =>
        row && !row.expired && (String(row.original || '').trim() || String(row.translated || '').trim())
      ) : [];
      // Keep translated groups first. Fill any free slots with the latest drafts.
      while (rows.length > 4) {
        const draft = rows.findIndex(row => !String(row.translated || '').trim());
        rows.splice(Math.max(0, draft), 1);
      }
      if (!rows.length) cancel();
      else {
        // Polls and preview revisions can share a deadline but replace the view.
        if (deadline !== expiresAt) {
          cancel();
          deadline = expiresAt;
          const current = generation;
          timer = setTimeout(() => {
            if (current !== generation) return;
            const callback = onHide;
            cancel();
            callback();
          }, Math.ceil(remaining));
        }
        onHide = hide;
      }
      return {rows, group, expiresAt};
    }
    return {read, cancel, acceptView};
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

  globalThis.VocaLumeDomChanges = { select, observe, chatColors, captionLease, initialSettings,
    readerUi, sourceAttributes, readableSource, sourceText, readerSegment, messageRoots, hasMessageChild };
})();
