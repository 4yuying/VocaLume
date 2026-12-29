import { describe, expect, it } from 'vitest'
import { captionFont, captionLanguage, captionBackground, captionReadingStyle, captionOpacityFraction, captionOutlineStyle } from './caption-style'

describe('caption style', () => {
  it('applies reading overrides without replacing the saved colors, background or size', () => {
    const config = {
      fontSize: 22, sourceTextColor: '#ff9900', translatedTextColor: '#abcdef',
      backgroundColor: '#112233', backgroundOpacity: 0,
      accessibility: { highContrast: true, dyslexiaFont: true, letterSpacing: 0.12, wordSpacing: 0.16 }
    }
    expect(captionReadingStyle(config)).toMatchObject({
      effectiveFontSize: 34, translatedFontSize: 32,
      effectiveSourceColor: '#ffffff', effectiveTranslatedColor: '#ffff00',
      effectiveBackground: 'rgba(0, 0, 0, 1)', effectiveFontFamily: expect.stringContaining('Atkinson Hyperlegible'),
      spacingStyle: { letterSpacing: '0.12em', wordSpacing: '0.16em' }
    })
    config.accessibility.highContrast = false
    expect(captionReadingStyle(config)).toMatchObject({
      effectiveFontSize: 22, translatedFontSize: 20,
      effectiveSourceColor: '#ff9900', effectiveTranslatedColor: '#abcdef',
      effectiveBackground: 'rgba(17, 34, 51, 0)'
    })
  })

  it('draws the extension outline unless it is turned off', () => {
    expect(captionOutlineStyle(undefined, '#112233', 2)).toEqual({
      paintOrder: 'stroke fill',
      WebkitTextStroke: '0.4px #112233',
      textShadow: '-2px -2px 1px #112233, 2px -2px 1px #112233, -2px 2px 1px #112233, 2px 2px 1px #112233'
    })
    expect(captionOutlineStyle(false, '#112233', 2)).toEqual({ textShadow: 'none' })
    expect(captionOutlineStyle(true, '#112233', 0)).toEqual({ textShadow: 'none' })
    expect(captionOutlineStyle(true, 'red', 9).WebkitTextStroke).toBe('0.4px #000000')
  })

  it('turns a hex color and percentage into the box background', () => {
    expect(captionBackground('#1e3a8a', 60)).toBe('rgba(30, 58, 138, 0.6)')
    expect(captionBackground('nope', undefined)).toBe('rgba(0, 0, 0, 0.6)')
    expect(captionOpacityFraction(80)).toBe(0.8)
    expect(captionOpacityFraction('x')).toBe(1)
  })
})

describe('subtitle line language', () => {
  it('uses a Taiwanese font for Traditional Chinese even under a Japanese UI', () => {
    expect(captionLanguage('zh')).toBe('zh-Hant-TW')
    for (const lang of ['zh', 'zh-TW', 'zh-Hant', 'zh-Hant-TW']) {
      const regular = captionFont(lang, false)
      expect(regular).toContain('PingFang TC')
      expect(regular).toContain('Microsoft JhengHei')
      expect(regular).toContain('Noto Sans CJK TC')
      expect(captionFont(lang, true)).toMatch(/^"Atkinson Hyperlegible".+PingFang TC/)
    }
  })

  it('preserves Cantonese and uses Traditional Chinese fallback without changing the language', () => {
    expect(captionLanguage('yue')).toBe('yue')
    expect(captionFont('yue', false, 'serif')).toContain('Songti TC')
    expect(captionFont('yue', false, 'local:Absent Face')).toMatch(/^"Absent Face", "PingFang TC"/)
    expect(captionFont('yue', false, 'legacy-invalid')).toBe(captionFont('zh', false))
    expect(captionLanguage('yue ')).toBeUndefined()
    expect(captionLanguage('xyz')).toBeUndefined()
  })

  it('leaves other scripts on their existing fonts and rejects malformed tags', () => {
    for (const lang of ['ja', 'en', 'de', 'ko', 'zh-CN', 'zh-Hans']) {
      expect(captionLanguage(lang)).toBe(lang)
      expect(captionFont(lang, false)).toBeUndefined()
    }
    for (const invalid of [undefined, '', 'ja ', 'note', 'zh"><div>']) {
      expect(captionLanguage(invalid)).toBeUndefined()
      expect(captionFont(invalid, true)).toBeUndefined()
    }
  })
})

describe('independent local caption fonts', () => {
  it('keeps the appropriate fallback for each script and honors the accessibility font', () => {
    expect(captionFont('ja', false, 'serif')).toContain('Mincho')
    expect(captionFont('zh', false, 'serif')).toContain('Songti TC')
    expect(captionFont('ko', false, 'serif')).toContain('Batang')
    expect(captionFont('en', false, 'mono')).toContain('Menlo')
    expect(captionFont('zh', true, 'kai')).toMatch(/^"Atkinson Hyperlegible".+Kaiti TC/)
    expect(captionFont('zh', false, 'local:My Font')).toMatch(/^"My Font", "PingFang TC"/)
    expect(captionFont('ja', false, 'local:')).toBeUndefined()
    expect(captionFont('ja', false, 'local:  ')).toBeUndefined()
    expect(captionFont('zh', false, 'local:  ')).toBe(captionFont('zh', false))
  })
  it('never interprets malformed saved values as CSS', () => {
    for (const invalid of ['toString', '__proto__', 'local:../', 'local:url(x)', 'local:' + 'a'.repeat(65)]) {
      expect(captionFont('zh', false, invalid)).toBe(captionFont('zh', false))
    }
  })
})
