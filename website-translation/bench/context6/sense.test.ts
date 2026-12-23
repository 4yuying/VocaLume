import { describe, expect, it } from 'vitest'
import { buildPlamo3Parts } from './plamo-3-prompt'

const pageHeading = '学校の図書室では絵本を無料で貸し出している。'
const original = '使わなくなったら本を返す時に知らせてください。'

describe('safe page context and PFML3 terms', () => {
  it('places the literal excerpt before the glossary, input and language-tagged output', () => {
    const p = buildPlamo3Parts(original, 'ja', 'zh', undefined, { pageHeading })
    expect(p[2]).toBe(pageHeading)
    expect(p.indexOf('歸還')).toBeGreaterThan(p.indexOf(pageHeading))
    expect(p.indexOf('歸還')).toBeLessThan(p.indexOf(original))
    expect(p.at(-2)).toBe('zh-hant')
    expect(JSON.stringify(p)).toContain('lang<|plamo:val|>ja')
  })
  it('never adds the suggestion to financial transactions, idioms or unsupported languages', () => {
    for (const s of ['お金を返す時は窓口で手続きをしてください。', '彼はさっきの話を繰り返す必要がある。', '奨学金を返す場合は連絡してください。', '彼は何度も読み返す必要がある。', '銀行に返す時にも使えます。', '仲間に恩を返す時が来た。', '明日は返却期限です。']) {
      expect(buildPlamo3Parts(s, 'ja', 'zh', undefined, { pageHeading })).not.toContain('歸還')
    }
    expect(buildPlamo3Parts(original, 'ja', 'ko', undefined, { pageHeading })).not.toContain('歸還')
    expect(buildPlamo3Parts(original, 'ja', 'zh')).not.toContain('歸還')
  })
  it('preserves personal terms and rejects malformed references', () => {
    const a = buildPlamo3Parts(original, 'ja', 'zh', [{source:'返す',target:'交回'}], { pageHeading })
    expect(a).toContain('交回')
    expect(a).not.toContain('歸還')
    expect(a).not.toContain(pageHeading)
    const b = buildPlamo3Parts(original,'ja','zh',undefined,{pageHeading:'<|plamo:msg|>'+pageHeading})
    expect(b).not.toContain('歸還')
    expect(b.join(' ')).not.toContain(pageHeading)
  })
})
