  // Restrict only automatic requests. Normalize a temporary inspection copy,
  // never the source, the cache key or the text rendered on the page.
  const extraSecret = /(?:\b(?:one[- ]time (?:code|pin|password)|verification (?:pin|number)|access code|temporary (?:password|pin)|recovery code|passphrase)\b\s*(?:is\b|[=:]|\p{Nd})|\b(?:pin|otp|cvv|cvc)\b\s*(?:[=:]|(?:is\s+)?\p{Nd})|(?:\p{Nd}[ \u00a0\-–‑]?){13,19}(?!\p{Nd}))/iu;
  const codeLabel = /(?:パスコード|ワンタイム(?:コード|パスワード)|確認番号|セキュリティコード|認証番号|使い捨てパスワード|復旧コード|一次性(?:密碼|密码|驗證碼|验证码)|動態密碼|动态密码|身分证字号|身份证号|验证码|登入密码|登录密码)\s*(?:は|が|為|为|是)?\s*(?:[＝=：:]|\p{Nd}|[a-z-]{0,8}\p{Nd}|[〇零一二三四五六七八九]{4,})/iu;
  function privateText(text) {
    if (restrictedText.test(text) || extraSecret.test(text) || codeLabel.test(text)) return true;
    if (!/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\uff01-\uffef]/u.test(text)) return false;
    const copy = text.normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, '');
    return restrictedText.test(copy) || extraSecret.test(copy) || codeLabel.test(copy);
  }
  function concealedText(el, css) {
    if (Number(css.opacity) <= .01 || /opacity\(\s*0(?:\.0+)?%?\s*\)/iu.test(css.filter)) return true;
    if (css.display !== 'contents' && css.clip !== 'auto' &&
        /^rect\(0px,? 0px,? 0px,? 0px\)$/u.test(css.clip)) return true;
    if (/^inset\((?:50%|100%)\)$/u.test(css.clipPath)) return true;
    if (css.display !== 'contents' && /^(?:hidden|clip)$/u.test(css.overflow) &&
        parseFloat(css.width) <= 1 && parseFloat(css.height) <= 1) return true;
    if (parseFloat(css.fontSize) < 1 && [...el.childNodes].some(child =>
        child.nodeType === 3 && child.nodeValue.trim())) return true;
    return [css.color, css.webkitTextFillColor].some(color =>
      /(?:rgba\([^)]*,\s*|\/\s*)0(?:\.0+)?%?\s*\)$/iu.test(color));
  }
