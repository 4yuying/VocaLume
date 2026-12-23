import { describe, expect, it } from 'vitest'
import { ALL_LANGUAGES } from '../engines/types'
import { LANG_NAMES_EN, LANG_NAMES_ZH } from '../engines/language-names'
import { buildHyMt3Prompt, hyMt3PromptEcho } from './hy-mt3-prompt'

describe('Hy-MT3 single-turn instructions', () => {
  it('preserves the current Japanese cue and its markers, omitting history and absent terms', () => {
    const context = {
      previousSegments: [{ source: '古い質問', translated: '舊問題' }],
      glossary: [{ source: '赤スパ', target: '紅色斗內' }, { source: '配信', target: '直播' }]
    }
    const text = '[VNAME0]の赤スパ、まだ読んでないらしい。'
    const prompt = buildHyMt3Prompt(text, 'ja', 'zh', context)
    expect(prompt).toContain('日语文本翻译为台湾繁体中文')
    expect(prompt).toContain('赤スパ 翻译成 紅色斗內')
    expect(prompt).toContain('方括号')
    expect(prompt).toContain('傳聞')
    expect(prompt).not.toMatch(/古い質問|舊問題|配信|紅色超級留言/u)
    expect(prompt.endsWith('\n\n' + text)).toBe(true)
  })

  it('distinguishes a live stream from a software update', () => {
    expect(buildHyMt3Prompt('今夜は配信します', 'ja', 'zh')).toContain('配信 翻译成 直播')
    expect(buildHyMt3Prompt('今夜は更新データを配信します', 'ja', 'zh')).not.toContain('配信 翻译成 直播')
  })

  it('applies the selected register for Japanese replies only', () => {
    expect(buildHyMt3Prompt('今晚我會來。', 'zh', 'ja', { writingStyle: 'polite' })).toContain('です／ます')
    expect(buildHyMt3Prompt('今晚我會來。', 'zh', 'ja', { writingStyle: 'viewer' })).toContain('观众留言')
    expect(buildHyMt3Prompt('今晚我會來。', 'zh', 'ko', { writingStyle: 'viewer' })).not.toContain('观众留言')
  })

  it('uses full language names for each selectable target and keeps non-Chinese prompts in English', () => {
    for (const to of ALL_LANGUAGES.filter(code => code !== 'zh')) {
      expect(buildHyMt3Prompt('你好', 'zh', to)).toContain('翻译为' + LANG_NAMES_ZH[to])
      if (to !== 'ja') expect(buildHyMt3Prompt('ありがとう', 'ja', to)).toContain('into ' + LANG_NAMES_EN[to])
    }
    expect(buildHyMt3Prompt('メン限です', 'ja', 'en')).toContain('メン限 translates to members-only stream')
  })

  it.each([
    ['AI', 'TRAIN と MAIL', 'AI の研究'],
    ['AI', 'https://example.org/AI', 'https://example.org/AI と AI'],
    ['AI', '@AI の配信', 'AIの配信'],
    ['マイク', 'マイクロ波を測る', '新しいマイクを使う'],
    ['理科中', 'この学校は理科中心の授業です。', '理科中はまだ倒れていません。'],
    ['日語', '毎日語学を学びます。', '日語の辞書です。'],
    ['NAME0', '[NAME0]はまだです。', 'NAME0を選択']
  ])('only offers the personal term %s for a whole occurrence in %s', (source, other, text) => {
    const context = { glossary: [{ source, target: '指定譯詞' }] }
    const prompt = buildHyMt3Prompt(other, 'ja', 'zh', context)
    expect(prompt).not.toContain('指定譯詞')
    expect(prompt.endsWith('\n\n' + other)).toBe(true)
    expect(buildHyMt3Prompt(text, 'ja', 'zh', context)).toContain(source + ' 翻译成 指定譯詞')
  })

  it('honors Japanese compounds at word boundaries and keeps Chinese language rules independent', () => {
    const glossary = [{ source: '東京', target: '東京市' }, { source: '理科中', target: '理科老師' }]
    expect(buildHyMt3Prompt('東京大学です。', 'ja', 'zh', { glossary })).toContain('東京 翻译成 東京市')
    expect(buildHyMt3Prompt('理科中心', 'zh', 'ja', { glossary })).toContain('理科中 翻译成 理科老師')
  })

  it('bounds glossary data and omits entries that would create extra instruction lines', () => {
    const glossary = Array.from({ length: 12 }, (_, index) => ({ source: 'term_' + index + '_', target: 'word' }))
    const text = glossary.map(entry => entry.source).join(' ')
    glossary[0].target = 'first\nsecond'
    glossary[1].target = 'A'.repeat(350)
    const prompt = buildHyMt3Prompt(text, 'en', 'it', { glossary })
    expect(prompt).not.toMatch(/second|AAAA/u)
    expect(prompt.match(/ translates to /gu)).toHaveLength(8)
  })
})

describe('Hy-MT3 output guard', () => {
  it.each(['将以下日语', '參考下面', 'Translate the fol', 'Reference the following', 'Translat'])('holds back a partial header %s', value => {
    expect(hyMt3PromptEcho(value, true)).toBe(true)
  })
  it.each(['将以下日语文本翻译为台湾繁体中文。', '參考下面的翻譯：', '正文\n只输出译文，不要额外解释', '<｜hy_Assistant｜>', 'Translation: hello'])('rejects a leaked header %s', value => {
    expect(hyMt3PromptEcho(value)).toBe(true)
  })
  it.each(['今天的直播提到了翻譯。', 'The translation is ready.', '請將以下物品分類。'])('keeps ordinary translation %s', value => {
    expect(hyMt3PromptEcho(value)).toBe(false)
  })
})

it('keeps a personal term ahead of the built-in volume condition', () => {
  const text = '音が小さくないなら、そのままにします。'
  expect(buildHyMt3Prompt(text, 'ja', 'zh')).toContain('如果聲音不小')
  const prompt = buildHyMt3Prompt(text, 'ja', 'zh', { glossary: [{ source: '音が小さくないなら', target: '音量夠的話' }] })
  expect(prompt).toContain('音量夠的話')
  expect(prompt).not.toContain('如果聲音不小')
})
