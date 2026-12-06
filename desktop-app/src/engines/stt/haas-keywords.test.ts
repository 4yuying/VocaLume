import { describe, expect, it } from 'vitest'
import { haasKeywords } from './haas-keywords'

const entry = (source: string, misheard?: string[]) => ({ source, target: 'x', ...(misheard && { misheard }) })

describe('haasKeywords', () => {
  it('writes a term with its wrong spellings', () => {
    expect(haasKeywords([entry('星街すいせい', ['星街水星', ' 星街水生 ', '星街水星'])])).toEqual(['星街すいせい=星街水星,星街水生'])
  })

  it('drops short kana spellings that would match inside other words', () => {
    expect(haasKeywords([entry('星街すいせい', ['すい']), entry('とわ')])).toEqual(['星街すいせい'])
  })

  it('drops text that would break the keyword format', () => {
    expect(haasKeywords([entry('今日は、配信です。'), entry('推し活', ['おし=かつ', 'おし\nかつ'])])).toEqual(['推し活'])
  })

  it('sends Latin terms only when they have a spelling to correct', () => {
    expect(haasKeywords([entry('Program'), entry('hololive', ['ホロライブ'])])).toEqual(['hololive=ホロライブ'])
  })

  it('keeps corrected terms when the glossary is too long', () => {
    const many = Array.from({ length: 80 }, (_, i) => entry(`用語${i}`))
    const keywords = haasKeywords([...many, entry('鹿乃まほろ', ['かのまほろ'])])
    expect(keywords).toHaveLength(50)
    expect(keywords[0]).toBe('鹿乃まほろ=かのまほろ')
  })
})
