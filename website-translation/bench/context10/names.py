"""Second candidate change: Japanese common nouns followed by an honorific are not names.
apply(files) takes the round 9 source files and returns them changed.
Reason: "noun + san" was locked as a personal name (left in Japanese), and any paragraph
with "san" was kept out of the ported Sakutto grouping, which also split its neighbours."""
EDITS=[]
def sub(name,a,b):EDITS.append(('extension/'+name,a,b))
sub('translation-guards.js',"  const latinName = ","""  // Trades, posts, relations and businesses take さん as well. A list of word classes, with
  // endings such as 士, 長, 師 or 屋 spelled out because they also end real names
  // (敦士, 信長, 泰師, 土屋). An unknown word is still treated as a name.
  const roleNoun = new RegExp('^(?:' + [
    '(?:.*(?:職人|業者|農家|担当|係員|係|店主|家主|地主|亭主|住民|住人|役人|商人|常連|夫婦|家族|親子|兄弟|姉妹|息子|娘|同僚|友達|上司|部下|後任|代理|助手|旦那|若旦那|女将|若女将|花嫁|花婿|近所|親戚|子供|お子))',
    '(?:.*[店駅乗社職会係隊組教議工作船業局委役団党駐究査備掃務達売])員', '(?:大|石|細|鉄|左官|塗装|配管|溶接|機械|設備|電|印刷|整備|見習)工', '名人|新人|隣人|知人|友人|本人|他人|老人|大人|大工|左官|板前|庭師|棟梁|親方|運転手|助産師',
    '(?:.*(?:医|看護|理容|美容|薬剤|調理|漁|猟|牧|講|教|技|整体|調律|写真|庭|占い|花火|獣医|保健|助産|検査技|放射線技))師',
    '(?:.*(?:弁護|税理|会計|消防|保育|介護|栄養|建築|整備|司法書|行政書|社会保険労務|操縦|航海|理学療法|作業療法))士',
    '(?:会|部|課|係|店|駅|校|院|園|町|村|市|館|所|局|社|班|船|機|議|組合|自治会|区|支店|工場|編集)長',
    '(?:パン|魚|肉|花|本|薬|八百|酒|米|豆腐|和菓子|菓子|豆|茶|時計|靴|服|呉服|クリーニング|不動産|電気|古本|古着|そば|蕎麦|うどん|寿司|床|金物|荒物|文房具|自転車|ペンキ|植木|便利)屋',
    '(?:.*(?:担当|責任|参加|利用|来場|出演|主催|経営|管理|編集|記|研究|読|技術|労働|高齢|患|開発|運営|発表|受賞|出席|応募|購入|契約|飼育|生産))者'
  ].join('|') + ')$', 'u');
  const latinName = """)
sub('translation-guards.js',"        if (!suffix && /[\\p{Script=Han}].*","""        if (/^(?:さん|さま|様)$/u.test(suffix) && roleNoun.test(name) && !mapped?.(start, nameEnd)) continue;
        if (!suffix && /[\\p{Script=Han}].*""")
sub('reader/content.js',"""    const prose = direction === 'ja-zh' && source.includes('さん') && !user.length && !priority &&
""","""    // The page flag also keeps 様子 (a state) from being read as a name.
    // さん after a common noun needs no name handling, so that paragraph is grouped normally.
    const prose = direction === 'ja-zh' && source.includes('さん') && !user.length && !priority &&
      !!(globalThis.VocaLumeTranslationGuards?.protectNames(source, [], [], true).entries.length ?? 1) &&
""")
sub('translation-guards.js',"  function inferredNames(text, japanesePage = false) {","  function inferredNames(text, japanesePage = false, mapped) {")
sub('translation-guards.js',"    for (const {start,nameEnd,end} of inferredNames(text, japanesePage)) {","""    // A word the user has given a translation for keeps that exact translation.
    const mapped = (start, end) => overrides.some(entry => entry.start === start && entry.end === end);
    for (const {start,nameEnd,end} of inferredNames(text, japanesePage, mapped)) {""")
def apply(files):
 for f,a,b in EDITS:
  assert files[f].count(a)==1,(f,files[f].count(a),a[:60]);files[f]=files[f].replace(a,b)
 return files
