import { describe, expect, it } from 'vitest'
import { buildPlamo3Prompt, nearDuplicateCaption, plamoHistory, plamoTraditionalCaptionTerms } from './plamo-3-prompt'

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
