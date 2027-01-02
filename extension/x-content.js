// X uses a separate script so YouTube's player and composer stay independent.
(() => {
  if(window.__jtlX)return;window.__jtlX=true;
  let websiteTextOptInEnabled=false, textEpoch=0;
  let languageSettings={readSource:'ja',readTarget:'zh',typeSource:'zh',typeTarget:'ja',speechSource:'ja',speechTarget:'zh',syncTextLanguages:true};
  const pageUi = globalThis.VocaLumePageLanguage;
  const domChanges = globalThis.VocaLumeDomChanges;
  function setUi(element, value, property = 'textContent') {
    if (!element) return;
    if (pageUi) { pageUi.bind(element, value, property); return; }
    const text = typeof value === 'function' ? value() : value;
    if (property === 'textContent') { if (element.textContent !== text) element.textContent = text; }
    else element.setAttribute(property, text);
  }
  const langLabel=code=>{const label=({ja:'日',zh:'中',en:'英',ko:'韓',es:'西',fr:'法',de:'德',pt:'葡',it:'義',ru:'俄',th:'泰',vi:'越',id:'印尼',ar:'阿'})[code]||code.toUpperCase();return pageUi?.label(code,label)??label;};
  const direction=kind=>`${languageSettings[kind+'Source']}-${languageSettings[kind+'Target']}`;
  const matchesLanguage=(text,lang)=>globalThis.VocaLumeTranslationGuards.shouldTranslateWriting(text,lang);
  const matchesReadLanguage=text=>globalThis.VocaLumeTranslationGuards.shouldTranslateReading(text,languageSettings.readSource,languageSettings.readTarget);
  const composers = new WeakMap();
  function dispatchComposerKey(event) {
    const path = event.composedPath?.() || [event.target];
    for (const node of path) {
      const controls = composers.get(node);
      if (controls?.isConnected) { controls.translateKey?.(event); return; }
    }
  }
  // Run before document/editor capture handlers from other page integrations.
  // Only consume the explicit translation shortcut in our mounted composers.
  window.addEventListener('keydown', dispatchComposerKey, true);
  const posts = new WeakMap();
  const postControls = new Set();
  let panel,captionBox;
  let spaceHost, spaceControl, spacePath;
  let listening = false;
  let subtitleRevision = 0;
  const subtitleLease = domChanges.captionLease();
  let subtitleSignature;

  function message(payload) {
    return new Promise((resolve, reject) => chrome.runtime.sendMessage(payload, reply => {
      if (chrome.runtime.lastError || !reply?.ok) {
        reject(new Error(reply?.error || chrome.runtime.lastError?.message || '請先開啟 VocaLume App'));
      } else resolve(reply.text);
    }));
  }

  function button(label, action) {
    const el = document.createElement('button');
    el.type = 'button';
    setUi(el, label);
    el.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      action();
    });
    return el;
  }

  function read(box, post = false) {
    return post ? domChanges.sourceText(box, false) : (box.innerText ?? box.textContent ?? '').trim();
  }

  function composerToolbar(box) {
    // The rich-text area has a clipped height. Mount next to the toolbar instead.
    for (let host = box.parentElement; host && host !== document.body; host = host.parentElement) {
      const editors = host.querySelectorAll('[contenteditable="true"][data-testid^="tweetTextarea_"]');
      if (editors.length > 1) break;
      const toolbar = host.querySelector('[data-testid="toolBar"]');
      if (toolbar) return toolbar;
    }
    return null;
  }
  function addComposer(box) {
    const toolbar = composerToolbar(box);
    const previous = composers.get(box);
    if (previous?.isConnected) {
      if (toolbar && previous.nextElementSibling !== toolbar) toolbar.insertAdjacentElement('beforebegin', previous);
      return;
    }
    const controls = document.createElement('div');
    controls.className = 'jtl-x-controls jtl-x-composer';
    controls.setAttribute('data-vlr', '');
    controls.jtlSource = box;
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    const preview = document.createElement('textarea');
    setUi(preview, '翻譯草稿', 'aria-label');
    preview.hidden = true;
    let source = '', appliedDraft, applying = false;
    // An editor can outlive its toolbar. Edits invalidate a pending reply
    // even if the user cancels composition or types the original text again.
    const editor = controls.editor = previous?.editor || {revision:0, composing:false};
    if (!previous) {
      box.addEventListener('compositionstart',()=>{editor.composing=true;editor.revision++;},true);
      box.addEventListener('compositionend',()=>{editor.composing=false;editor.revision++;},true);
      box.addEventListener('input',()=>{editor.revision++;},true);
    } else box.removeEventListener('keydown',previous.translateKey);
    let requestedRevision;
    const current = () => websiteTextOptInEnabled && controls.isConnected && box.isConnected && composers.get(box)===controls;
    const unchanged = () => editor.revision===requestedRevision && read(box)===source;
    const apply = button('放入留言框', async () => {
      if (applying || apply.hidden || !current()) return;
      if(editor.composing){setUi(status, '請先完成輸入法選字。');return;}
      if (!unchanged()) {
        setUi(status, '原文已修改，請重新翻譯');
        return;
      }
      const draft = preview.value.trim();
      if (!draft) { setUi(status, '請先輸入留言。'); return; }
      if (draft === source) {
        appliedDraft = draft;
        setUi(status, '已放入譯文，確認後自行送出');
        return;
      }
      applying = true;
      apply.disabled = true;
      let nativeInput = false;
      const observeInput = event => { nativeInput ||= event.isTrusted; };
      box.addEventListener('input', observeInput, true);
      try {
        box.focus();
        if (!current() || !unchanged() || editor.composing || document.activeElement!==box) {
          applying=false;apply.disabled=false;return;
        }
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(box);
        selection.removeAllRanges();
        selection.addRange(range);
        document.execCommand?.('insertText', false, draft);
      } catch (_) {
        // Keep the editable preview available when the page refuses insertion.
      } finally {
        box.removeEventListener('input', observeInput, true);
      }
      // Let the site's controlled editor render its committed draft first.
      // A synthetic input event could report success while leaving its model stale.
      await new Promise(resolve => setTimeout(resolve, 0));
      applying = false;
      apply.disabled = false;
      if (!current() || editor.composing) return;
      const inserted = nativeInput && read(box) === draft;
      if (inserted) appliedDraft = draft;
      setUi(status, inserted
        ? '已放入譯文，確認後自行送出'
        : '網站未接受這次修改。請複製上方譯文，手動貼上再送出。');
    });
    apply.hidden = true;
    async function translateDraft(applyWhenReady) {
      if (translate.disabled || applying || !current()) return;
      if(editor.composing){setUi(status, '請先完成輸入法選字。');return;}
      apply.hidden = true;
      preview.hidden = true;
      source = read(box);
      requestedRevision = editor.revision;
      const epoch = textEpoch;
      if (!source) { setUi(status, '請先輸入留言。'); return; }
      if (source === appliedDraft) return;
      translate.disabled = true;
      setUi(status, '翻譯中…');
      try {
        const result = await message({type: 'make-draft', text: source, direction: direction('type')});
        if (epoch !== textEpoch || !current()) return;
        if(editor.composing){setUi(status, '請先完成輸入法選字。');return;}
        if(!unchanged()){setUi(status, '原文已修改，請重新翻譯');return;}
        if (!result?.draft?.trim()) throw new Error('沒有收到翻譯草稿');
        preview.value = result.draft;
        preview.hidden = false;
        apply.hidden = false;
        setUi(status, '可以修改草稿，再放入留言框。');
        if (applyWhenReady && (document.activeElement === box || box.contains(document.activeElement))) apply.click();
      } catch (error) {
        if (epoch === textEpoch && current()) setUi(status, !unchanged() ? '原文已修改，請重新翻譯' : error?.message === 'TRANSLATION_DISABLED' ? '請在 VocaLume 桌面 App 開啟翻譯。' : '翻譯失敗，請再試一次。');
      } finally { translate.disabled = false; }
    }
    const translate = button(() => `${langLabel(languageSettings.typeSource)}/${langLabel(languageSettings.typeTarget)}`, () => translateDraft(false));
    // Tab translates the focused draft and replaces it only if it is unchanged.
    // Enter/posting always remains a separate action. IME and Shift+Tab pass through.
    controls.translateKey = event=>{
      if(!websiteTextOptInEnabled||!controls.isConnected||event.key!=='Tab'||event.shiftKey||event.ctrlKey||event.altKey||event.metaKey||event.isComposing||event.keyCode===229||editor.composing||translate.disabled||applying)return;
      const value = read(box);
      const lang = languageSettings.typeSource;
      if (!value || value === appliedDraft || !matchesLanguage(value, lang)) return;
      event.preventDefault();event.stopImmediatePropagation?.();event.stopPropagation();
      void translateDraft(true);
    };
    box.addEventListener('keydown',controls.translateKey);
    setUi(translate, 'Tab：翻譯並放入留言框；確認後自行送出', 'title');
    setUi(translate, '翻譯留言草稿', 'aria-label');
    translate.classList.add('jtl-x-language');
    controls.append(translate, status, preview, apply);
    const anchor = box.closest('[data-testid$="RichTextInputContainer"]') || box.parentElement;
    if (toolbar) toolbar.insertAdjacentElement('beforebegin', controls);
    else anchor?.parentElement?.insertAdjacentElement('afterend', controls);
    composers.set(box, controls);
  }

  function addPost(text) {
    const existing=posts.get(text);
    const body = read(text, true), route = globalThis.location?.href;
    if (existing && (existing.jtlBody !== body || existing.jtlRoute !== route)) {
      existing.remove(); postControls.delete(existing); posts.delete(text);
    }
    if (!matchesReadLanguage(body)) return;
    if(existing?.isConnected && existing.jtlBody === body){if(text.nextElementSibling!==existing)text.insertAdjacentElement('afterend',existing);return;}
    const controls = document.createElement('div');
    controls.className = 'jtl-x-controls';controls.jtlSource=text;controls.jtlBody=body;
    controls.jtlRoute = route;
    controls.setAttribute('data-vlr', '');
    const result = document.createElement('div');
    result.setAttribute('role', 'status');
    const translate = button(() => `${langLabel(languageSettings.readSource)}/${langLabel(languageSettings.readTarget)}`, async () => {
      if (!websiteTextOptInEnabled || !controls.isConnected || posts.get(text)!==controls || !text.isConnected ||
          route !== globalThis.location?.href || read(text, true)!==body) return;
      const epoch = textEpoch, source = body;
      translate.disabled = true;
      setUi(result, '翻譯中…');
      try {
        const value = await message({type: 'translate', text: source, direction: direction('read'), priority: true});
        if (epoch !== textEpoch || !websiteTextOptInEnabled || !controls.isConnected || posts.get(text)!==controls || !text.isConnected) return;
        if (route === globalThis.location?.href && read(text, true) === source) setUi(result, () => value);
        else setUi(result, '貼文已更新，請再按一次翻譯。');
      } catch (error) {
        if (epoch === textEpoch && websiteTextOptInEnabled && controls.isConnected && text.isConnected &&
            posts.get(text)===controls && route === globalThis.location?.href && read(text, true)===body) {
          setUi(result, error?.message === 'TRANSLATION_DISABLED' ? '請在 VocaLume 桌面 App 開啟翻譯。' : '翻譯失敗，請再試一次。');
        }
      }
      finally { translate.disabled = false; }
    });
    setUi(translate, '翻譯貼文', 'aria-label');
    translate.classList.add('jtl-x-language');
    controls.append(translate, result);
    text.insertAdjacentElement('afterend', controls);
    posts.set(text, controls);
    postControls.add(controls);
  }

  function installPanel() {
    if (panel) {
      // A body redraw can detach either sibling. Keep the same controller,
      // lease and in-flight action while this Space is still present.
      if (!captionBox.isConnected) {
        document.body.append(captionBox);
        captionBox.controller.syncPointerTracking();
      }
      if (!panel.isConnected) {
        document.body.append(panel);
        void refreshSubtitles();
      }
      return;
    }
    subtitleSignature = undefined;
    panel = document.createElement('section');
    panel.className = 'jtl-x-live';
    panel.setAttribute('data-vlr', '');
    setUi(panel, '直播語音字幕', 'aria-label');
    const status = document.createElement('div');
    status.className = 'jtl-x-live-status';
    setUi(status, '直播語音字幕');
    const toggle = button('開始語音字幕', async () => {
      toggle.disabled = true;
      try {
        if (listening) {
          await message({type:'subtitle-control',action:'stop'});
          listening = false;
          subtitleRevision++;
          subtitleLease.cancel();
          paintRows([]);
          setUi(status, '字幕已停止。');
        } else {
          await message({type: 'subtitle-control', action: 'start'});
          listening = true;
          setUi(status, '等待此分頁的聲音。');
        }
        setUi(toggle, listening ? '停止語音字幕' : '開始語音字幕');
      } catch (error) { setUi(status, '直播字幕暫時無法使用。'); }
      finally { toggle.disabled = false; }
    });
    panel.append(toggle, status);
    captionBox=document.createElement('div');captionBox.className='jtl-caption-window';captionBox.hidden=true;
    captionBox.setAttribute('data-vlr', '');
    captionBox.controller=new window.JtlCaptionWindow(captionBox,'xCaptionRect');document.body.append(captionBox);
    // Keep extension UI outside React-owned dialog layout. Changing a fixed
    // host to relative made host detection alternate on every mutation.
    document.body.append(panel);
    void refreshSubtitles();
  }

  function isSpaceControl(button) {
    return button?.isConnected && !button.closest('.jtl-x-live') &&
      /^(離開|离开|Leave|開始收聽|开始收听|開始匿名收聽|开始匿名收听|Start listening|Start anonymous listening|退出|リスニングを開始|匿名でリスニングを開始|나가기|듣기 시작|익명으로 듣기 시작)$/i.test(read(button));
  }

  function findSpaceHost(scope) {
    const controls = domChanges.select(scope, 'button').find(isSpaceControl);
    if (controls) {
      const dialog = controls.closest('[role="dialog"], [aria-modal="true"]');
      if (dialog) return {host: dialog, controls};
      let ancestor = controls.parentElement;
      while (ancestor && ancestor !== document.body) {
        const box = ancestor.getBoundingClientRect();
        const style = getComputedStyle(ancestor);
        if ((style.position === 'fixed' || style.position === 'absolute') && box.width >= 360 && box.height >= 260) return {host: ancestor, controls};
        ancestor = ancestor.parentElement;
      }
    }
    if (/\/i\/spaces\//i.test(location.pathname)) {
      return {host: document.querySelector('[role="dialog"], main') || document.body};
    }
    return null;
  }

  function syncSpacePanel(scope) {
    const path = location.pathname, routeChanged = path !== spacePath;
    spacePath = path;
    if (scope && !routeChanged && spaceHost?.isConnected && (!spaceControl || isSpaceControl(spaceControl))) {
      if (!panel?.isConnected || !captionBox?.isConnected) installPanel();
      return;
    }
    const space = findSpaceHost(routeChanged || spaceHost ? undefined : scope);
    spaceHost = space?.host; spaceControl = space?.controls;
    if (spaceHost) {
      if (!panel?.isConnected || !captionBox?.isConnected) installPanel();
    } else if (panel) {
      subtitleRevision++; subtitleLease.cancel();
      panel.remove();captionBox?.controller.dispose();captionBox?.remove();captionBox=null;
      panel = null;subtitleSignature=undefined;
      if (listening) {
        listening = false;
        message({type: 'subtitle-control', action: 'stop'}).catch(() => {});
      }
    }
  }

  function renderSubtitles(data) {
    if (!panel?.isConnected || document.hidden) {
      subtitleLease.cancel();
      paintRows([]);
      return;
    }
    listening = Boolean(data.running);
    setUi(panel.querySelector('button'), listening ? '停止語音字幕' : '開始語音字幕');
    const {rows} = subtitleLease.read(listening ? data.items?.at(-1) : null, () => paintRows([]));
    paintRows(rows);
    setUi(panel.querySelector('.jtl-x-live-status'), listening ? '正在接收分頁聲音' : '字幕已停止，可重新開始。');
  }

  // Expiry changes only visibility, never the Space's listening state.
  function paintRows(rows) {
    const signature = JSON.stringify(rows);
    if (captionBox) {
      if (subtitleSignature !== signature) { captionBox.controller.render(rows); subtitleSignature = signature; }
      captionBox.hidden = !rows.length;
    }
  }

  async function refreshSubtitles() {
    if (!panel?.isConnected || document.hidden) return;
    const currentPanel = panel;
    const revision = ++subtitleRevision;
    try {
      const data = await message({type: 'subtitles'});
      // A response for a closed Space must not change a newly opened panel.
      if (revision === subtitleRevision && panel === currentPanel && subtitleLease.acceptView(data)) renderSubtitles(data);
    } catch (error) {
      if (revision === subtitleRevision && panel === currentPanel && currentPanel.isConnected) setUi(currentPanel.querySelector('.jtl-x-live-status'), '直播字幕暫時無法使用。');
    }
  }

  const composerSelector = '[contenteditable="true"][data-testid^="tweetTextarea_"], [data-testid^="tweetTextarea_"] [contenteditable="true"]';
  // Post text is usually [data-testid="tweetText"]. Some posts render their text as a bare
  // div[lang] inside the article, without that test id. Take the outermost such block,
  // never one that holds or sits in a tweetText, the composer or VocaLume's own controls.
  const postSelector = '[data-testid="tweetText"], article div[lang]';
  function isPostBody(element) {
    if (element.closest?.('[contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], .jtl-x-controls')) return false;
    if (element.matches?.('[data-testid="tweetText"]')) return true;
    if (element.closest?.('[data-testid="tweetText"]')) return false;
    if (element.querySelector?.('[data-testid="tweetText"]')) return false;
    return !element.parentElement?.closest?.('div[lang]');
  }
  function scan(scope) {
    if (!scope || scope.removed) for (const control of postControls) {
      if (!control.isConnected || !control.jtlSource.isConnected) {
        control.remove(); postControls.delete(control);
      }
    }
    if(websiteTextOptInEnabled){
      domChanges.select(scope, composerSelector).forEach(addComposer);
      for (const text of domChanges.select(scope, postSelector)) {
        if (isPostBody(text)) addPost(text);
        else if (posts.has(text)) {
          const control = posts.get(text);
          control.remove(); postControls.delete(control); posts.delete(text);
        }
      }
    }
    syncSpacePanel(scope);
  }
  let translateOn=true,extensionOn=true,optedIn=false;
  function removeOwnedControls() {
    for (const control of document.querySelectorAll('.jtl-x-controls')) {
      const source = control.jtlSource;
      if (posts.get(source) !== control && composers.get(source) !== control) continue;
      postControls.delete(control);
      control.remove();
    }
  }
  function setWebsiteText(enabled){
    optedIn=enabled;enabled=enabled&&extensionOn&&translateOn;
    websiteTextOptInEnabled=enabled;textEpoch++;
    if(!enabled)removeOwnedControls();
    scan();
  }
  const initialAccess = domChanges.initialSettings(['websiteTextOptInEnabled','languageSettings','extensionEnabled','translationEnabled']);
  initialAccess.load(s=>{
    translateOn=s.translationEnabled!==false;
    extensionOn=s.extensionEnabled!==false;
    languageSettings={...languageSettings,...(s.languageSettings||{})};
    setWebsiteText(s.websiteTextOptInEnabled === true);
  });
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area!=='local'||initialAccess.collect(changes))return;
    if(changes.websiteTextOptInEnabled)optedIn=changes.websiteTextOptInEnabled.newValue===true;
    if(changes.translationEnabled)translateOn=changes.translationEnabled.newValue!==false;
    if(changes.extensionEnabled)extensionOn=changes.extensionEnabled.newValue!==false;
    if(changes.languageSettings){
      languageSettings={...languageSettings,...changes.languageSettings.newValue};
      removeOwnedControls();
    }
    if(changes.websiteTextOptInEnabled||changes.translationEnabled||changes.extensionEnabled||changes.languageSettings)setWebsiteText(optedIn);
  });
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.subtitleSettings)captionBox?.controller.apply(changes.subtitleSettings.newValue);});
  chrome.runtime.onMessage.addListener(message => {
    if (message.type !== 'subtitle-update' || !panel?.isConnected || !subtitleLease.acceptView(message)) return;
    subtitleRevision++;
    renderSubtitles({running: message.running ?? Boolean(message.item), items: [message.item]});
  });
  domChanges.observe(scan, {delay: 400, extraUi: domChanges.readerUi,
    attributeFilter: [...domChanges.sourceAttributes, 'data-testid', 'aria-modal']});
  document.addEventListener("focusin", event => {
    if (!websiteTextOptInEnabled) return;
    const box = event.target?.closest?.(composerSelector);
    if (box) addComposer(box);
  });
  document.addEventListener('visibilitychange',()=>{
    subtitleRevision++;
    if(document.hidden){subtitleLease.cancel();paintRows([]);return;}
    // Mounting or restoring a missing panel already requests current status.
    const mounted = panel?.isConnected;
    scan();
    if (mounted) void refreshSubtitles();
  });
  window.addEventListener('popstate', () => syncSpacePanel());
  scan();
})();
