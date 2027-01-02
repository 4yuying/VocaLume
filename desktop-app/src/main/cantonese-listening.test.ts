import { expect, it } from 'vitest'
import { buildHyMt3Prompt } from './hy-mt3-prompt'
import { normalizeWrittenCantonese, plamoLiveTerms } from './plamo-3-prompt'

it.each([['en', 'tomorrow'], ['ja', '明日']])('protects listening phrases in %s hints', (to, target) => {
  for (const from of ['zh', 'yue']) {
    for (const text of ['聽日語廣播', '我哋想聽日本樂隊', '聽日常會話', '聽日記得聽日文課']) {
      expect(plamoLiveTerms(text, from, to).some(term => term.source === '聽日')).toBe(false)
      expect(buildHyMt3Prompt(text, from, to)).not.toContain('聽日 translates to ')
      expect(buildHyMt3Prompt(text, from, to)).not.toContain('聽日 翻译成 ')
    }
    expect(plamoLiveTerms('聽日見！', from, to)).toContainEqual({ source: '聽日', target })
  }
  const prompt = buildHyMt3Prompt('聽日見！', 'yue', to, {
    glossary: [{ source: '聽日', target: 'CUSTOM' }]
  })
  expect(prompt).toContain('聽日 translates to CUSTOM')
  expect(prompt).not.toContain('聽日 translates to ' + target)
})

it('preserves written listening phrases without losing a separate time or the source fallback', () => {
  expect(normalizeWrittenCantonese('聽日聽日文。')).toBe('明天聽日文。')
  expect(normalizeWrittenCantonese('聽日記得聽日文課。')).toBe('明天記得聽日文課。')
  expect(normalizeWrittenCantonese('聽晚再收聽晚間新聞。')).toBe('明天晚上再收聽晚間新聞。')
  expect(normalizeWrittenCantonese('听日语，也听晚间节目。')).toBe('听日语，也听晚间节目。')
  expect(normalizeWrittenCantonese('聽日文化節開幕。')).toBe('明天文化節開幕。')
  expect(normalizeWrittenCantonese('\uFFFD', '聽日常會話。')).toBe('聽日常會話。')
})
