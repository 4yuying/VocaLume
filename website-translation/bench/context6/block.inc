  // Apply to automatic page requests only. Do not inspect the contents of controls.
  const restrictedBlock = '[hidden],[inert],[aria-hidden="true" i],[data-private],[data-personal],[data-sensitive],[data-secret],[data-nosnippet],[data-no-translate],[contenteditable]:not([contenteditable="false"]),input,textarea,select,[role="textbox"]';
  const restrictedText = /(?:[\p{L}\d._%+-]+@[\p{L}\d.-]+\.[\p{L}]{2,}|(?:\d[ -]?){13,19}\b|(?:暗証番号|認証コード|口座番号|パスワード|マイナンバー|身分證字號|驗證碼|登入密碼)|(?:password|passcode|security code|account number|secret key|access token|recovery phrase|verification code)\s*(?:is\b|[=:：]|\d))/iu;
  function automaticPageAllowed(node, text) {
    if (!node?.isConnected || node.closest(restrictedBlock) || restrictedText.test(text)) return false;
    const readable = el => {
      const css = getComputedStyle(el);
      if (css.display === 'none' || css.visibility !== 'visible' || css.contentVisibility === 'hidden' ||
          Number(css.opacity) === 0 || (css.webkitTextSecurity && css.webkitTextSecurity !== 'none')) return false;
      if (css.display !== 'contents' && el.checkVisibility &&
          !el.checkVisibility({opacityProperty:true, visibilityProperty:true})) return false;
      return ![css.color, css.webkitTextFillColor].some(color => /transparent|rgba\([^)]*,\s*0(?:\.0+)?\)$/iu.test(color));
    };
    if (!readable(node)) return false;
    for (const el of node.querySelectorAll('*')) {
      if (el.closest('[data-vlr],.jtl-social-translation,.jtl-social-controls,rt,rp')) continue;
      if (el.matches(restrictedBlock)) return false;
      if (el.firstChild && !readable(el)) return false;
    }
    return true;
  }
