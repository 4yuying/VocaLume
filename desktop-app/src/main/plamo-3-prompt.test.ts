import { describe, expect, it } from 'vitest'
import { buildPlamo3Prompt, nearDuplicateCaption, normalizeWrittenCantonese, plamoHistory, plamoLiveTerms, plamoTraditionalCaptionTerms } from './plamo-3-prompt'

describe('PLaMo 3 caption history', () => {
  it('orders history before the glossary and the current input, as the model card does', async () => {
    const prompt = (await buildPlamo3Prompt('スパチャありがとう。', 'ja', 'zh', undefined, {
      history: [{ source: '怪我はありませんか？', translated: '有沒有受傷？' }]
    })).toString()
    expect(prompt).toBe(
      '<|plamo:tag|>dataset<|plamo:msg|>translation' +
      '<|plamo:tag|>input<|plamo:key|>lang<|plamo:val|>ja<|plamo:msg|>怪我はありませんか？' +
      '<|plamo:tag|>output<|plamo:key|>lang<|plamo:val|>zh-hant<|plamo:msg|>有沒有受傷？' +
      '<|plamo:tag|>glossary<|plamo:index|>スパチャ<|plamo:item|>超級留言' +
      '<|plamo:tag|>input<|plamo:key|>lang<|plamo:val|>ja<|plamo:msg|>スパチャありがとう。' +
      '<|plamo:tag|>output<|plamo:key|>lang<|plamo:val|>zh-hant<|plamo:msg|>')
  })

  it('writes typed Chinese replies in polite Korean by showing two polite examples first', async () => {
    const prompt = (await buildPlamo3Prompt('生日快樂！', 'zh', 'ko')).toString()
    expect(prompt.match(/<\|plamo:tag\|>input/gu)).toHaveLength(3)
    expect(prompt).toContain('오늘 방송 정말 재미있었어요!')
    expect(prompt.endsWith('<|plamo:tag|>input<|plamo:key|>lang<|plamo:val|>zh-hant<|plamo:msg|>生日快樂！<|plamo:tag|>output<|plamo:key|>lang<|plamo:val|>ko<|plamo:msg|>')).toBe(true)
    // Other directions, and captions that bring their own history, are untouched.
    expect((await buildPlamo3Prompt('生日快樂！', 'zh', 'ja')).toString().match(/<\|plamo:tag\|>input/gu)).toHaveLength(1)
    const withHistory = (await buildPlamo3Prompt('生日快樂！', 'zh', 'ko', undefined, { history: [{ source: '你好', translated: '안녕하세요' }] })).toString()
    expect(withHistory).toContain('안녕하세요')
    expect(withHistory).not.toContain('오늘 방송 정말 재미있었어요!')
  })

  it('sends no history for written text, exactly as before', async () => {
    const withoutOptions = (await buildPlamo3Prompt('明日は休みます。', 'ja', 'zh')).toString()
    expect((await buildPlamo3Prompt('明日は休みます。', 'ja', 'zh', undefined, { history: [] })).toString()).toBe(withoutOptions)
    expect(withoutOptions.match(/<\|plamo:tag\|>input/gu)).toHaveLength(1)
  })

  it('keeps the two newest translated pairs within the character budget', () => {
    const pair = (n: number) => ({ source: `第${n}文です。`, translated: `第${n}句。` })
    expect(plamoHistory([pair(1), pair(2), pair(3)])).toEqual([pair(2), pair(3)])
    // Untranslated, passed-through and failed lines are not translation examples.
    expect(plamoHistory([pair(1), { source: 'OK', translated: 'OK' }, { source: '失敗した行', translated: ' ' }])).toEqual([pair(1)])
    expect(plamoHistory([{ source: 'あ'.repeat(200), translated: '啊'.repeat(100) }, pair(3)])).toEqual([pair(3)])
    expect(plamoHistory(undefined)).toEqual([])
  })

  it('drops a previous caption worded like the current one, but keeps the question of a short reply', () => {
    expect(nearDuplicateCaption('魚が逃げてしまいました。', '魚が逃げてしまいます。')).toBe(true)
    expect(nearDuplicateCaption('昨日は最後まで見られませんでした。', '今日は最後まで見られません。明日また来ます。')).toBe(true)
    expect(nearDuplicateCaption('準備はできましたか？', 'できました。')).toBe(false)
    expect(nearDuplicateCaption('明日は配信を休みます。', '来週の土曜に続きをやる予定です。')).toBe(false)
    const question = { source: '準備はできましたか？', translated: '準備好了嗎？' }
    expect(plamoHistory([question], 'できました。')).toEqual([question])
    expect(plamoHistory([{ source: '魚が逃げてしまいました。', translated: '魚跑掉了。' }], '魚が逃げてしまいます。')).toEqual([])
  })
})

describe('PLaMo 3 translation prompt', () => {
  it('uses target-specific Japanese livestream terms', async () => {
    const japanese = '枠取り直してからスパチャを読みます。'
    const koreanPrompt = (await buildPlamo3Prompt(japanese, 'ja', 'ko')).toString()
    expect(koreanPrompt).toContain('<|plamo:tag|>glossary')
    expect(koreanPrompt).toContain('<|plamo:index|>枠取り直して<|plamo:item|>방송을 다시 켜고')
    expect(koreanPrompt).toContain('<|plamo:index|>スパチャ<|plamo:item|>슈퍼챗')
    expect(koreanPrompt).not.toContain('雑談枠')
    expect(koreanPrompt).toContain(`<|plamo:tag|>input<|plamo:key|>lang<|plamo:val|>ja<|plamo:msg|>${japanese}`)
    expect(koreanPrompt).toMatch(/<\|plamo:tag\|>output<\|plamo:key\|>lang<\|plamo:val\|>ko<\|plamo:msg\|>$/u)
    const chinesePrompt = (await buildPlamo3Prompt(japanese, 'ja', 'zh')).toString()
    expect(chinesePrompt).toContain('<|plamo:index|>スパチャ<|plamo:item|>超級留言')
    expect(chinesePrompt).not.toContain('重開直播')
    expect(chinesePrompt).toContain('<|plamo:val|>zh-hant<|plamo:msg|>')
  })

  it('leaves unrelated frame references alone and respects a matched custom term', async () => {
    expect((await buildPlamo3Prompt('右の枠にアイテムを入れて。', 'ja', 'ko')).toString()).not.toContain('glossary')
    const prompt = (await buildPlamo3Prompt('スパチャありがとう。', 'ja', 'ko', [
      { source: 'スパチャ', target: '슈퍼 채팅' },
      { source: '配信', target: '방송' }
    ])).toString()
    expect(prompt).toContain('<|plamo:index|>スパチャ<|plamo:item|>슈퍼 채팅')
    expect(prompt).not.toContain('슈퍼챗')
    expect(prompt).not.toContain('配信')
  })

  it('gives Traditional Chinese captions the viewer slang PLaMo 3 misread', () => {
    const captions: Array<[string, { source: string; target: string }]> = [
      ['このあとメン限で続きを話します', { source: 'メン限', target: '會員限定' }],
      ['赤スパありがとうございます', { source: '赤スパ', target: '紅色超級留言' }],
      ['同接が1万人を超えました', { source: '同接', target: '同時線上人數' }],
      ['誕生日に凸待ちをやる予定です', { source: '凸待ち', target: '凸待' }],
      ['てぇてぇなあこの二人', { source: 'てぇてぇ', target: '好尊' }]
    ]

    const selected = captions.map(([caption]) => plamoTraditionalCaptionTerms(caption, 'ja', 'zh'))
    const korean = plamoTraditionalCaptionTerms('赤スパありがとうございます', 'ja', 'ko')

    captions.forEach(([, term], index) => expect(selected[index]).toContainEqual(term))
    expect(korean).toEqual([])
  })

  it('distinguishes restarting a stream from reselecting an OCR region', async () => {
    expect((await buildPlamo3Prompt('枠を取り直すね。すぐ戻るから待ってて。', 'ja', 'zh')).toString()).toContain('重開直播')
    expect((await buildPlamo3Prompt('OCRで画面の枠を取り直す。', 'ja', 'zh')).toString()).not.toContain('重開直播')
  })

  it('tokenizes input and glossary values as literal data', async () => {
    const japanese = '「<|plamo:tag|>」と書いてあります。'
    const replacement = '기호 <|plamo:msg|>'
    const prompt = await buildPlamo3Prompt(japanese, 'ja', 'ko', [{ source: '書いて', target: replacement }])
    expect(prompt.toJSON()).toEqual(expect.arrayContaining([japanese, replacement]))
  })
})

describe('livestream chat terms', () => {
  it.each([
    ['The stream was fun', 'en', 'zh', 'stream', '直播'],
    ['다음 방송은 언제예요?', 'ko', 'zh', '방송', '直播'],
    ['下次什麼時候開台？', 'zh', 'en', '開台', 'go live'],
    ['初見です、よろしく', 'ja', 'zh', '初見です', '第一次來看']
  ])('offers the stream meaning for %s', async (text, from, to, source, target) => {
    const prompt = JSON.stringify(await buildPlamo3Prompt(text, from, to))
    expect(prompt).toContain('<|plamo:index|>')
    expect(prompt).toContain(`"${source}"`)
    expect(prompt).toContain(`"${target}"`)
  })

  it.each([
    ['We crossed a stream in the forest', 'en', 'zh'],
    ['뉴스 방송을 봤어요', 'ko', 'zh'],
    ['このゲームは初見です', 'ja', 'zh']
  ])('leaves other meanings alone: %s', async (text, from, to) => {
    expect(JSON.stringify(await buildPlamo3Prompt(text, from, to))).not.toContain('<|plamo:index|>')
  })
})

describe('PLaMo 3 livestream terms beyond Japanese to Chinese', () => {
  it('gives Korean captions the stream words PLaMo 3 misread', () => {
    expect(plamoLiveTerms('다음 주에 합방 있어요.', 'ko', 'zh')).toEqual([{ source: '합방', target: '聯動直播' }])
    expect(plamoLiveTerms('오늘 방송은 여기까지예요.', 'ko', 'ja')).toEqual([{ source: '방송', target: '配信' }])
    expect(plamoLiveTerms('오늘은 일찍 방종할게요.', 'ko', 'en')).toEqual([{ source: '방종', target: 'end the stream' }])
    expect(plamoLiveTerms('멤버십 전용 방송은 토요일이에요.', 'ko', 'zh')).toEqual([
      { source: '멤버십 전용', target: '會員限定' }, { source: '방송', target: '直播' }
    ])
  })

  it('leaves broadcasting, self-indulgence and paper clips alone', () => {
    expect(plamoLiveTerms('KBS 방송국에서 일해요.', 'ko', 'zh')).toEqual([])
    expect(plamoLiveTerms('그건 방종이에요.', 'ko', 'zh')).toEqual([])
    expect(plamoLiveTerms('클립으로 종이를 묶어요.', 'ko', 'ja')).toEqual([])
    expect(plamoLiveTerms('클립 만들어 주셔서 고마워요.', 'ko', 'ja')).toEqual([{ source: '클립', target: '切り抜き' }])
  })

  it('writes Korean the way Korean stream chat does, from Japanese', () => {
    expect(plamoLiveTerms('コメント読んでいきます。', 'ja', 'ko')).toEqual([{ source: 'コメント', target: '채팅' }])
    expect(plamoLiveTerms('動画のコメント欄も読んでね。', 'ja', 'ko')).toEqual([])
    expect(plamoLiveTerms('私の推しはこの子です。', 'ja', 'ko')).toEqual([{ source: '推し', target: '최애' }])
    expect(plamoLiveTerms('最近推し活が忙しいです。', 'ja', 'ko')).toEqual([{ source: '推し活', target: '덕질' }])
    expect(plamoLiveTerms('背中を推してくれてありがとう。', 'ja', 'ko')).toEqual([])
  })

  it('matches English terms as words, in the case they were written', () => {
    expect(plamoLiveTerms('Thanks for the Super Chat!', 'en', 'zh')).toEqual([{ source: 'Super Chat', target: '超級留言' }])
    expect(plamoLiveTerms('Watch the VOD later.', 'en', 'ko')).toEqual([{ source: 'VOD', target: '다시보기' }])
    expect(plamoLiveTerms('The VODKA was cold.', 'en', 'ko')).toEqual([])
    expect(plamoLiveTerms('The river becomes a small stream.', 'en', 'zh')).toEqual([])
  })

  it('uses the meaning of stream and mods supported by the English sentence', async () => {
    expect(plamoLiveTerms('This stream is full of trout.', 'en', 'zh')).toEqual([{ source: 'stream', target: '溪流' }])
    expect(plamoLiveTerms('The live stream is full of trout.', 'en', 'zh')).toEqual([{ source: 'live stream', target: '直播' }])
    expect(plamoLiveTerms('I installed two mods for the game.', 'en', 'zh')).toEqual([{ source: 'mods', target: '模組' }])
    expect(plamoLiveTerms('Ask the mods to remove spam from chat.', 'en', 'zh')).toEqual([{ source: 'mods', target: '管理員' }])
    expect(plamoLiveTerms('The moderators installed game mods.', 'en', 'zh')).toEqual([
      { source: 'moderators', target: '管理員' }, { source: 'mods', target: '模組' }
    ])
    const custom = (await buildPlamo3Prompt('I installed two mods for the game.', 'en', 'zh', [{ source: 'mods', target: '改裝套件' }])).toString()
    expect(custom).toContain('<|plamo:index|>mods<|plamo:item|>改裝套件')
    expect(custom).not.toContain('模組')
  })

  it('puts the terms in the prompt, and lets a personal term replace an overlapping one', async () => {
    const prompt = (await buildPlamo3Prompt('謝謝你的超級留言。', 'zh', 'ja')).toString()
    expect(prompt).toContain('<|plamo:index|>超級留言<|plamo:item|>スパチャ')
    const personal = (await buildPlamo3Prompt('오늘 방송 시작!', 'ko', 'zh', [{ source: '오늘 방송', target: '今天的台' }])).toString()
    expect(personal).toContain('<|plamo:index|>오늘 방송<|plamo:item|>今天的台')
    expect(personal).not.toContain('直播')
    // Japanese to Traditional Chinese keeps its own measured list.
    expect(plamoLiveTerms('スパチャありがとう', 'ja', 'zh')).toEqual([])
  })
})

describe('PLaMo 3 proper nouns and Cantonese chat', () => {
  it('names platforms, agencies and stream words the model misread', () => {
    expect(plamoLiveTerms('치지직에서 방송해요', 'ko', 'zh')).toEqual([{ source: '치지직', target: 'CHZZK' }, { source: '방송', target: '直播' }])
    expect(plamoLiveTerms('숲에서도 방송해요', 'ko', 'ja')).toEqual([{ source: '방송', target: '配信' }, { source: '숲', target: 'SOOP' }])
    expect(plamoLiveTerms('にじさんじとオフコラボします', 'ja', 'zh')).toEqual([
      { source: 'にじさんじ', target: '彩虹社' }, { source: 'オフコラボ', target: '線下聯動' }
    ])
    expect(plamoLiveTerms('Thanks for the gifted subs and the raid!', 'en', 'zh')).toEqual([
      { source: 'gifted subs', target: '贈送訂閱' }, { source: 'raid', target: '突襲' }
    ])
  })

  it('reads Cantonese chat, which arrives as Chinese', () => {
    expect(plamoLiveTerms('唔該晒！聽日見！', 'zh', 'ja')).toEqual([
      { source: '唔該晒', target: 'ありがとうございます' }, { source: '聽日', target: '明日' }
    ])
    expect(plamoLiveTerms('多謝你今日開live！', 'zh', 'ko')).toEqual([{ source: '開live', target: '방송' }])
  })

  it('leaves the everyday meanings alone', () => {
    expect(plamoLiveTerms('숲에서 산책했어요', 'ko', 'zh')).toEqual([])
    expect(plamoLiveTerms('ママが晩ご飯を作ってくれた', 'ja', 'zh')).toEqual([])
    expect(plamoLiveTerms('マシュマロを焼いて食べた', 'ja', 'zh')).toEqual([])
    expect(plamoLiveTerms('The team members met today.', 'en', 'zh')).toEqual([])
    expect(plamoLiveTerms('The file is 64 bits.', 'en', 'zh')).toEqual([])
    expect(plamoLiveTerms('ママに新衣装を描いてもらいました', 'ja', 'zh')).toEqual([{ source: 'ママ', target: '繪師媽媽' }])
  })
})

describe('chat lines measured in the 4.7.0 preview test', () => {
  it.each([
    ['我第一次來', 'zh', 'en', "I'm here for the first time"],
    ['辛苦了，晚安', 'zh', 'ko', '수고하셨어요'],
    ['それな、まじでわかる', 'ja', 'zh', '沒錯'],
    ['草', 'ja', 'zh', '笑死'],
    ['それは草ｗｗ', 'ja', 'zh', '笑死']
  ])('gives %s its chat meaning', async (text, from, to, target) => {
    expect(JSON.stringify(await buildPlamo3Prompt(text, from, to))).toContain(target)
  })

  it('does not treat a first visit to a workplace as a chat greeting', async () => {
    expect(JSON.stringify(await buildPlamo3Prompt('這是我第一次來這裡', 'zh', 'en'))).not.toContain('first time"')
  })

  it('keeps 草 as a plant inside words and mid-sentence', () => {
    expect(plamoLiveTerms('薬草', 'ja', 'zh')).toEqual([])
    expect(plamoLiveTerms('庭の草を抜いた', 'ja', 'zh')).toEqual([])
  })

  it('shortens stretched English letters before translating', async () => {
    const prompt = JSON.stringify(await buildPlamo3Prompt('I LOVE THIS VIDEOOOO', 'en', 'zh'))
    expect(prompt).toContain('VIDEOO')
    expect(prompt).not.toContain('VIDEOOO')
  })
})


it('normalizes colloquial terms the Cantonese rewrite model leaves in its output', () => {
  expect(normalizeWrittenCantonese('大家好，今日我哋睇直播，听日會同朋友打機。'))
    .toBe('大家好，今天我們睇直播，明天會同朋友玩遊戲。')
})

it('preserves the source when the Cantonese rewrite contains a truncated character', () => {
  expect(normalizeWrittenCantonese('明天我會去\uFFFD', '聽日我哋去直播。')).toBe('明天我們去直播。')
  expect(normalizeWrittenCantonese('明天我們會去直播。', '聽日我哋去直播。')).toBe('明天我們會去直播。')
})

it('handles regional Chinese labels and limits live vocabulary to the right sense', async () => {
  const tw = (await buildPlamo3Prompt('今夜は配信します。', 'ja', 'zh_TW')).toString()
  expect(tw).toContain('zh-hant<|plamo:msg|>')
  expect(tw).toContain('配信<|plamo:item|>直播')
  const cn = (await buildPlamo3Prompt('今夜は配信します。', 'ja', 'zh-CN')).toString()
  expect(cn).toContain('zh-hans<|plamo:msg|>')
  expect(cn).not.toContain('配信<|plamo:item|>直播')
  expect(plamoTraditionalCaptionTerms('明日は新作アルバムを配信します。', 'ja', 'zh')).not.toContainEqual({source:'配信',target:'直播'})
  expect(plamoLiveTerms('新聞の切り抜きを公開します。', 'ja', 'zh')).not.toContainEqual({source:'切り抜き',target:'精華剪輯'})
  const personal = (await buildPlamo3Prompt('今夜は配信します。', 'ja', 'zh', [{ source:'配信します', target:'開台' }])).toString()
  expect(personal).toContain('配信します<|plamo:item|>開台')
  expect(personal).not.toContain('配信<|plamo:item|>直播')
})

it('uses a matched Japanese game sense only in Traditional Chinese and defers to personal terms', async () => {
  const text = '夜にサーマルで見た。'
  expect((await buildPlamo3Prompt(text,'ja','zh')).toString()).toContain('熱顯像')
  expect((await buildPlamo3Prompt(text,'ja','en')).toString()).not.toContain('熱顯像')
  const custom = (await buildPlamo3Prompt(text,'ja','zh',[{source:'サーマル',target:'熱成像儀'}])).toString()
  expect(custom).toContain('熱成像儀')
  expect(custom).not.toContain('熱顯像')
})

it('does not copy the previous municipality into the next Japanese list item', async () => {
  const history = [{ source: '根室市や浜中町、', translated: '根室市與濱中町，' }]
  const current = '中標津町などで震度5弱の強い揺れを観測しました。'
  const prompt = (await buildPlamo3Prompt(current, 'ja', 'zh', undefined, { history })).toString()
  expect(prompt).toContain(current)
  expect(prompt).not.toContain('根室市')
  for (const line of ['浜中町で観測しました。','続報をお伝えします。']) {
    expect((await buildPlamo3Prompt(line, 'ja', 'zh', undefined, { history })).toString()).toContain('根室市')
  }
})

it('disambiguates the microphone and a caption overlay without rewriting names or unrelated words', () => {
  for (const text of ['マイクはそのままで、ゲームの音を下げる。', 'マイクの音が小さくない？']) {
    expect(plamoLiveTerms(text, 'ja', 'zh')).toContainEqual({ source: 'マイク', target: '麥克風' })
  }
  for (const text of ['マイクさんの音声です。', 'マイクロ波の音を聞く。', 'マイクが来た。']) {
    expect(plamoLiveTerms(text, 'ja', 'zh')).not.toContainEqual(expect.objectContaining({ source: 'マイク' }))
  }
  const terms = plamoLiveTerms('OBS Overlay with background music', 'en', 'zh')
  expect(terms).toContainEqual({ source: 'Overlay', target: '浮動視窗' })
  expect(terms).toContainEqual({ source: 'background music', target: '背景音樂' })
  expect(plamoLiveTerms('The map overlay has captions.', 'en', 'zh')).toEqual([])
  expect(plamoLiveTerms('Background musicians on screen', 'en', 'zh')).toEqual([])
})

it('distinguishes negative volume conditions from questions, unrelated compounds and names', () => {
  for (const [text, target] of [['音が小さくないなら', '如果聲音不小'], ['音量は大きくないならば', '如果音量不大'],
    ['声が小さくなければ', '只要聲音不小'], ['音量は小さくないよ。', '音量不小']]) {
    expect(plamoLiveTerms(text, 'ja', 'zh')).toContainEqual(expect.objectContaining({ target }))
  }
  for (const text of ['足音が小さくないなら', '「音が小さくない」', '声が大きくない？', '声が小さくないですか。', '音が大きくなる。']) {
    expect(plamoLiveTerms(text, 'ja', 'zh')).toEqual([])
  }
  const muted = { source: 'muted', target: '靜音' }
  expect(plamoLiveTerms('Background music is muted.', 'en', 'zh')).toContainEqual(muted)
  expect(plamoLiveTerms('The waveform uses muted colors.', 'en', 'zh')).not.toContainEqual(muted)
})
