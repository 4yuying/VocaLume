import '../../../extension/caption-fonts.js'
import type React from 'react'

/** The browser extension's caption look (extension/popup.js defaults). */
export const EXTENSION_CAPTION_DEFAULTS = {
  fontSize: 22,
  sourceFont: 'auto',
  translatedFont: 'auto',
  sourceTextColor: '#ffffff',
  translatedTextColor: '#ffffff',
  showOutline: true,
  outlineColor: '#000000',
  outlineWidth: 1,
  backgroundColor: '#000000',
  backgroundOpacity: 60,
  captionOpacity: 100
} as const

/** Font size range shared with the extension's 文字大小 slider. */
export const CAPTION_FONT_MIN = 14
export const CAPTION_FONT_MAX = 42

const HEX = /^#[0-9a-f]{6}$/i
const clamp = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback

export function captionBackground(color: unknown, opacity: unknown): string {
  const hex = typeof color === 'string' && HEX.test(color) ? color : '#000000'
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
  return `rgba(${rgb.join(', ')}, ${clamp(opacity, 0, 100, 60) / 100})`
}

/** Resolve reading preferences for both the settings preview and the live overlay. */
export function captionReadingStyle(config: {
  fontSize: number
  sourceTextColor: string
  translatedTextColor: string
  backgroundColor: string
  backgroundOpacity: number
  accessibility: { highContrast: boolean; dyslexiaFont: boolean; letterSpacing: number; wordSpacing: number }
}) {
  const a11y = config.accessibility
  const effectiveFontSize = a11y.highContrast ? Math.max(config.fontSize + 4, 34) : config.fontSize
  return {
    effectiveFontSize,
    translatedFontSize: Math.max(effectiveFontSize - 2, 16),
    effectiveSourceColor: a11y.highContrast ? '#ffffff' : config.sourceTextColor,
    effectiveTranslatedColor: a11y.highContrast ? '#ffff00' : config.translatedTextColor,
    effectiveBackground: a11y.highContrast ? captionBackground('#000000', 100) : captionBackground(config.backgroundColor, config.backgroundOpacity),
    effectiveFontFamily: a11y.dyslexiaFont
      ? '"Atkinson Hyperlegible", "Noto Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
      : '"Noto Sans", "Noto Sans CJK JP", "Hiragino Sans", "Hiragino Kaku Gothic ProN", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    spacingStyle: {
      letterSpacing: a11y.letterSpacing ? `${a11y.letterSpacing}em` : undefined,
      wordSpacing: a11y.wordSpacing ? `${a11y.wordSpacing}em` : undefined
    }
  }
}

/** Text outline as the extension draws it: a thin stroke plus four offset shadows.
 * Like the extension, the outline is on unless it was turned off. */
export function captionOutlineStyle(
  showOutline: boolean | undefined, outlineColor: unknown, outlineWidth: unknown
): React.CSSProperties {
  const width = clamp(outlineWidth, 0, 4, 1)
  if (showOutline === false || width <= 0) return { textShadow: 'none' }
  const color = typeof outlineColor === 'string' && HEX.test(outlineColor) ? outlineColor : '#000000'
  const w = `${width}px`
  return {
    // Draw the glyph last. A stroke on top can obscure thin CJK stems.
    paintOrder: 'stroke fill',
    WebkitTextStroke: `0.4px ${color}`,
    textShadow: [`-${w} -${w}`, `${w} -${w}`, `-${w} ${w}`, `${w} ${w}`].map(offset => `${offset} 1px ${color}`).join(', ')
  }
}

export function captionOpacityFraction(value: unknown): number {
  return clamp(value, 0, 100, 100) / 100
}

// Language and typeface belong to the caption, not the desktop UI locale.
// The app's ‘zh’ speech target is Traditional Chinese. Do not convert the
// text itself: punctuation, edits and exported files retain their codepoints.
export const captionFonts = VocaLumeCaptionFonts
export function captionLanguage(code?: string): string | undefined {
  return captionFonts.language(code) || undefined
}

export function captionFont(code: string | undefined, dyslexia: boolean, choice?: string): string | undefined {
  return captionFonts.family(choice, code, dyslexia)
}
