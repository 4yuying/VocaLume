
  // Repair an explicit multiplier only when the same multiplier is present
  // exactly once on both sides. Never estimate numbers or reverse the operands.
  function proseStructure(value, source, direction) {
    if (source.length>420 || /[!?:;“”"'‘’\n！？「」『』；：]/u.test(source + value) ||
        (value.match(/。/gu) || []).length!==1) return value;
    if (direction === 'en-zh' && /^[A-Za-z][^.]*\.$/u.test(source)) {
      const multiplier = /\b(twice|three times|four times) as long as\b/iu.exec(source);
      if (multiplier && /\b(?:takes?|took|taken|taking)\b/iu.test(source) &&
          !/\b(?:at (?:most|least)|only|almost|about|roughly|not|never|half|nearly|more|less|no|over|under|approximately)\b/iu.test(source) &&
          (source.match(/\b(?:twice|times)\b/giu)||[]).length===1 &&
          (value.match(/倍/gu)||[]).length===1) {
        const n = {'twice':'兩二2','three times':'三3','four times':'四4'}[multiplier[1].toLowerCase()];
        value = value.replace(/花(了)?比([\p{Script=Han}]{1,8}?)(?:更?久|更?長)?的?([兩二三四234])倍的?時間/u,
          (s,aspect,baseline,num) => n.includes(num) && !/[比花倍長久的多少大約近不]/u.test(baseline)
            ? '花'+(aspect||'')+baseline+num+'倍的時間' : s);
      }
    }
    // Limit edits to duplicated grammatical markers. Intentional repetition
    // and quoted speech are excluded in the caller.
    if (!/(?:\bagain\b.*\bagain\b|\bstill\b.*\bstill\b|(?:まだ|すでに|また|もう一度).*(?:まだ|すでに|また|もう一度))/iu.test(source)) {
      value = value.replace(/(?:已經已|已已經)(?=開始|決定|宣布|完成|恢復|離開|離去|結束|送達|停止|到達)/gu,'已經')
        .replace(/(?:仍然還是|仍然還|依然還)(?=在|是|有|沒|需要|得|不|要|能|可以|會|繼續|無法|保留|維持)/gu,'仍然')
        .replace(/必須(?:要|得)(?=由|在|等|先|將|把|出示|提供|提交|確認|填寫|攜帶|取得|遵守|支付|繳交|歸還|簽|完成)/gu,'必須');
    }
    return value;
  }
