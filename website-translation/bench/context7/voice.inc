
  // Only a boolean leaves this function. The evidence is re-read at paint time,
  // from the same visible section. Never attach a person, a node or its text to a message.
  const firstPerson = /(?:私|わたし|わたくし|僕|ぼく|あたし|俺|おれ|我々|われわれ|自分|うちの|我が|当社|当店|弊社|皆さん|あなた|君|こちら|[「」『』“”"!?！？])/u;
  const reportedActor = /(?:[一-龥]{1,6}(?:員|士|長|者|師|手|生|民|部|隊|班|局|係|会|組合|協会|委員会)|たち|一行|職人|子ども|子供|彼女|彼|チーム|グループ|スタッフ|ボランティア|メンバー)(?:ら|たち)?(?:が|は|も|により|によって)/u;
  function reportedAction(owner, blocks, run) {
    if (!run || !articleAllowed(owner)) return false;
    const current = readableParagraph(owner, blocks, run, 'ja-zh');
    // Preserve narrative voice in first-person accounts, dialogue and requests.
    if (!current || firstPerson.test(current) ||
        !/(?:した|った|いた|れた|せた|んだ|なかった|決めた|べた|めた|えた|けた|ねた|ったという)。$/u.test(current) ||
        /(?:気がし|と思|考え|感じ|嬉し|ほしい|欲しい|お願い|気持ち|たかった|たいと|もら|くれ|いただ|下さ|ください|らしい|かもしれ|そうです|でした|ました)/u.test(current)) return false;
    let actor = false;
    let node = owner;
    for (let count = 0; count < 8; count++) {
      const prior = precedingParagraph(node);
      if (!prior) break;
      const text = readableParagraph(prior, blocks, run, 'ja-zh');
      if (!text || firstPerson.test(text)) return false;
      if (reportedActor.test(text)) actor = true;
      node = prior;
    }
    // A cut-off section, an intervening node or an unobserved paragraph
    // may contain a speaker change. Leave the generated text alone.
    let heading = node.previousSibling;
    while (heading?.nodeType === 3 && !heading.nodeValue.trim()) heading = heading.previousSibling;
    return actor && heading?.nodeType === 1 && heading.matches('h1,h2,h3') &&
      heading.firstChild?.nodeType === 3 &&
      ![...heading.childNodes].slice(1).some(n => n.nodeType !== 1 || !n.matches('span.vlr-tr[data-vlr]')) &&
      heading.checkVisibility?.({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true}) === true &&
      !firstPerson.test(heading.firstChild.nodeValue);
  }

  function omitAddedSpeaker(value, source, report) {
    // Chinese supports the same unexpressed subject as Japanese. Do not
    // guess gender or number. Keep objects, possessives and explicit speakers.
    if (!report || firstPerson.test(source) || (source.match(/。/gu) || []).length !== 1 ||
        (value.match(/我/gu) || []).length !== 1 || /[「」『』“”"!?！？]/u.test(value)) return value;
    return value.replace(/(^|[，。；])我(?=(?:也|曾|還|又|就|便|才|再|只|已|沒有|並未|先|隨後|於是|接著|決定|開始|試著|嘗試|把|將|用|去|回到|前往|走|來到|進入|沿著|根據|依[據靠照]|參考|詢問|問|檢查|查看|確認|調查|發現|進行|比較|記錄|逐[一個]|往返|選擇|安排|改用|準備|製作|找[出到]|請|向|在|從|到|等[到待]|完成|讓|要求|最後|繼續|寄|收到|打開|關閉|取出|搬[出到運]|拿[起出著]|派|送[到往出]|告訴|試用|看[到見]|重新|更換|測量|調整))/u, '$1');
  }
