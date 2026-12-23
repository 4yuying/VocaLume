import { describe, expect, it } from 'vitest'
import { isBrokenTranslation } from './page-degenerate'
import { pageOutput } from './page-prompt'

const invalid = '翻譯服務回傳格式不正確'
describe('website output guard from Sakutto', () => {
  it('rejects a collapsed repeat so the page request is decoded again on its own', () => {
    expect(isBrokenTranslation('The ferry leaves at noon.', '的'.repeat(300))).toBe(true)
    expect(() => pageOutput('The ferry leaves at noon.', '的'.repeat(300))).toThrow(invalid)
    expect(() => pageOutput('The ferry leaves at noon.', '渡輪'.repeat(200))).toThrow(invalid)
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
