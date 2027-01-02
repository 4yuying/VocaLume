import { describe, expect, it, vi } from 'vitest'
import * as degenerate from './page-degenerate'
import * as sanitize from './page-sanitize'
import { pageOutput } from './page-prompt'

const invalid = '翻譯服務回傳格式不正確'
describe('website output guard from Sakutto', () => {
  it('rejects a collapsed repeat so the page request is decoded again on its own', () => {
    expect(degenerate.isBrokenTranslation('The ferry leaves at noon.', '的'.repeat(300))).toBe(true)
    expect(() => pageOutput('The ferry leaves at noon.', '的'.repeat(300))).toThrow(invalid)
    expect(() => pageOutput('The ferry leaves at noon.', '渡輪'.repeat(200))).toThrow(invalid)
  })
  it('checks each unchanged output once, including a retained invisible run', () => {
    const repeated = vi.spyOn(degenerate, 'isBrokenTranslation')
    const invisible = vi.spyOn(sanitize, 'isInvisibleRunawayOutput')
    try {
      const source = 'Turn left.'
      const text = '左轉。'
      const rtl = '\u05d0' + '\u200f'.repeat(16)
      expect(pageOutput(source, text)).toBe(text)
      expect(() => pageOutput(source, rtl)).toThrow(invalid)
      for (const guard of [repeated, invisible]) {
        expect(guard.mock.calls).toEqual([[source, text], [source, rtl]])
      }
    } finally {
      repeated.mockRestore()
      invisible.mockRestore()
    }
  })
  it('rejects a collapse visible only before or only after removing a model tag', () => {
    const run = '雨'.repeat(96)
    const tag = '<|plamo:tag|>'
    expect(() => pageOutput('Turn left.', '左轉。' + tag + run)).toThrow(invalid)
    expect(() => pageOutput('Turn left.', run + tag + 'a sufficiently long non-repeating suffix')).toThrow(invalid)
  })
  it('keeps real repeats, laughter and ordinary text', () => {
    expect(pageOutput('Ha'.repeat(40), '哈'.repeat(80))).toBe('哈'.repeat(80))
    expect(pageOutput('No, no, no, no!', '不、不、不、不！')).toBe('不、不、不、不！')
    expect(pageOutput('The ferry leaves at noon.', '渡輪中午出發。')).toBe('渡輪中午出發。')
    expect(pageOutput('One.\nTwo.', '一。\n二。')).toBe('一。\n二。')
  })
  it('keeps the readable text under a storm of invisible characters', () => {
    expect(pageOutput('The ferry leaves at noon.', '渡輪中午出發。' + '\u200d\u200c\u2060\u200d\u200d\u200c\u200c\u2060\u200c'.repeat(12))).toBe('渡輪中午出發。')
    expect(() => pageOutput('The ferry leaves at noon.', '\u200d'.repeat(200))).toThrow(invalid)
  })
})
