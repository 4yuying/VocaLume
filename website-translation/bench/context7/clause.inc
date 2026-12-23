  // Only for a single Japanese sentence on the local article path. These are
  // lexical senses, not completions. Do not attach the preceding paragraph.
  function articleSense(text, direction) {
    if (direction !== 'ja-zh' || text.length > 180 || !/^[^。！？\n「」『』“”"@#:<>]+。$/u.test(text) ||
        /(?:配信|実況|ゲーム|視聴者|コメント|チャンネル|ニックネーム|ハンドル|ユーザー|アカウント|投稿|[VＶ]Tuber)/iu.test(text)) return [];
    // A delivery containing a physical object. Do not infer this from the word
    // for an arrival alone, as the honorific and the counter are homographs.
    if (/(?:届いた|届いていた|運ばれた|送られた|送られてきた|配達された)方には、?[^、。]{1,26}が(?:何も|たくさん|すでに|まだ)?入ってい(?:た|ます|る|ました|ません|ない|なかった|ませんでした)。$/u.test(text) &&
        (text.match(/方/gu)||[]).length===1 &&
        !/(?:さん|くん|先生|氏|様|方々|体内|身体|体に|人|患者|職員|選手|参加者|連絡|案内|用事|予約|予定|気合|保険|心|電源|名前|気持ち|担当|依頼|電話)/u.test(text)) {
      return [{source:'方',target:'那個'}];
    }
    // Direction of a benefactive motion verb. Keep the source person intact
    // and let the model supply its own noun phrase and inflection.
    if (/(?:私|僕|わたし|うちの|おれ|俺|自分|あなた|君|こちら|あげた|もら|友人の|連絡先|暗証)/u.test(text) ||
        (text.match(/が/gu)||[]).length!==1 || (text.match(/を/gu)||[]).length!==1 ||
        !/が[^，、は]{1,24}(?:た|だ)[\p{Script=Han}\p{Script=Katakana}ーぁ-ん]{1,16}を/u.test(text)) return [];
    const m = /を((届けに来て|見せに来て)くれ(?:た|ました))。$/u.exec(text);
    if (!m) return [];
    return m[2] === '届けに来て' ? [{source:m[2],target:'送來'}] : [{source:m[1],target:'拿來給我看'}];
  }
