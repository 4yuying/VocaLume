  // A following paragraph may refer directly to an object in the last
  // sentence. Do not use a previous sentence to reinterpret chronology.
  function refersBack(text) {
    return /^(?:この|その|これら?(?:が|を|は|も)|それら?(?:が|を|は|も))/u.test(text) &&
      !/(?:まで|以来|以降|以前|前後|この間|その間|その後|そのあと|これまで|それから|その前|この前|その時|そのとき|直後|直前|さん|ちゃん|くん|さま|様|氏|君|[「」『』@<>])/u.test(text);
  }

  // Only remove adjacent duplicate function words in a plain, final
  // editorial translation. Do not rewrite quoted speech or glossaries.
  function fluentProse(value, source, direction) {
    if (!['en-zh', 'ja-zh'].includes(direction) ||
        /[「」『』“”"<>@#\x60]/u.test(source + value) ||
        /(?:さん|ちゃん|さま|くん|様)/u.test(source) ||
        /(?:\b([a-z]{2,})\s+\1\b|([ぁ-んァ-ン一-龥]{2,6})\2)/iu.test(source)) return value;
    return value.replace(/(仍然|已經|同時|其實|依然|原本|必須|只能|應該|可以|因此|於是|但是|如果|由於|後來|然後)\1(?=[\p{Script=Han}])/gu, '$1')
      .replace(/(?:可以能夠|能夠可以)(?=[\p{Script=Han}])/gu, '可以')
      .replace(/(?:依然仍然|仍然依然)(?=[\p{Script=Han}])/gu, '仍然')
      .replace(/(?:因為由於|由於因為)(?=[\p{Script=Han}])/gu, '因為');
  }

