  // Only a literal, current, visible first-party article paragraph may supply context.
  // Treat absent checks as denials. Never read form values, attributes or hidden siblings.
  const privateArea = 'form,input,textarea,select,button,a,dialog,iframe,frame,[contenteditable],[inert],[hidden],[aria-hidden="true" i],[aria-live],[role],[translate="no"],.notranslate,[data-private],[data-sensitive],[data-no-translate],[data-nosnippet],[autocomplete],[itemprop="comment"],[class*="chat" i],[class*="comment" i],[class*="private" i],[id*="chat" i],[id*="comment" i],[id*="private" i]';
  const sensitive = /(?:[\p{C}\p{N}@<>:/\\#=]|\b(?:password|passcode|personal|private|medical|address|phone|contact|account|email|secret|credential|token|bank|login|patient|passport|identification|confidential)\b|さん|ちゃん|くん|様|氏|さま|住所|番号|口座|連絡先|本名|氏名|秘密|鍵|勤務先|暗証|個人情報|病歴|認証|パスワード|メール|生年月日|電話|非公開|機密|ログイン|健康保険|振込|身分証|アカウント|マイナンバー|クレジット|取引先|患者)/iu;
  function readableParagraph(node, blocks, run, direction) {
    const entry = blocks.get(node);
    if (!node?.isConnected || !node.matches('main > article > p') || !entry?.source || entry.run !== run ||
        !node.checkVisibility?.({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true}) ||
        node.closest(privateArea + ',aside,nav,footer,blockquote,figure,details,pre,code')) return '';
    const text = node.firstChild;
    if (text?.nodeType !== 3 || entry.source !== text.nodeValue.trim() || sensitive.test(text.nodeValue) ||
        [...node.childNodes].slice(1).some(n => n.nodeType !== 1 || !n.matches('span.vlr-tr[data-vlr]'))) return '';
    const language = node.closest('[lang]')?.lang || document.documentElement.lang;
    if (directionFor(entry.source, 'zh', language) !== direction) return '';
    for (let el = node; el; el = el.parentElement) {
      const css = getComputedStyle(el);
      if (css.clipPath !== 'none' || css.webkitLineClamp !== 'none' || css.contentVisibility === 'hidden' ||
          css.clip !== 'auto' || Number(css.opacity) < .5 || parseFloat(css.fontSize) < 8 ||
          /hidden|clip/u.test(css.overflowX) && el.scrollWidth > el.clientWidth ||
          /hidden|clip/u.test(css.overflowY) && el.scrollHeight > el.clientHeight) return '';
    }
    const style = getComputedStyle(node);
    if (/transparent|rgba\([^)]*,\s*0\)$/iu.test(style.color + ' ' + style.webkitTextFillColor) ||
        style.visibility !== 'visible' || style.textSecurity === 'disc') return '';
    const range = document.createRange();
    range.selectNodeContents(text);
    const lines = [...range.getClientRects()];
    if (!lines.length || lines.some(r => !r.width || !r.height || r.top < 0 || r.bottom > innerHeight ||
        r.left < 0 || r.right > innerWidth || !node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)))) return '';
    return entry.source;
  }
  function articleHeading(owner, blocks, direction, run) {
    if (!run || location.protocol !== 'https:' || location.search || location.hash || location.username || location.password ||
        document.visibilityState !== 'visible' || window.top !== window ||
        /(?:^|\.)(?:youtube\.com|twitch\.tv|discord\.com|x\.com|twitter\.com|tiktok\.com|bilibili\.com)$/iu.test(location.hostname) ||
        /(?:^|[./_-])(?:inbox|mail|messages?|private|accounts?|settings|billing|profile|password|checkout|payments?|login|signup|secure|patients?)(?=[./_-]|$)/iu.test(location.hostname + location.pathname) ||
        !owner?.matches('main > article > p') || owner.parentElement?.querySelector(privateArea)) return '';
    const prev = owner.previousElementSibling;
    if (!prev || prev.parentElement !== owner.parentElement || !prev.matches('p')) return '';
    const current = readableParagraph(owner, blocks, run, direction);
    if (!current) return '';
    const original = readableParagraph(prev, blocks, run, direction);
    if (!original) return '';
    const excerpt = previousExcerpt(original, direction);
    if (!excerpt || direction !== 'ja-zh') return excerpt;
    // POLICY
    return excerpt;
  }
