import type React from 'react'

/** The browser extension's caption look (extension/popup.js defaults). */
export const EXTENSION_CAPTION_DEFAULTS = {
  fontSize: 22,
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

/** The shadow the app used before it had an outline setting. */
const LEGACY_TEXT_SHADOW = '0 2px 4px rgba(0,0,0,0.8)'

const HEX = /^#[0-9a-f]{6}$/i
const clamp = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback

export function captionBackground(color: unknown, opacity: unknown): string {
  const hex = typeof color === 'string' && HEX.test(color) ? color : '#000000'
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
  return `rgba(${rgb.join(', ')}, ${clamp(opacity, 0, 100, 60) / 100})`
}

/** Text outline as the extension draws it: a thin stroke plus four offset shadows.
 * Settings saved before the outline option existed keep the old soft shadow. */
export function captionOutlineStyle(
  showOutline: boolean | undefined, outlineColor: unknown, outlineWidth: unknown
): React.CSSProperties {
  if (showOutline === undefined) return { textShadow: LEGACY_TEXT_SHADOW }
  const width = clamp(outlineWidth, 0, 4, 1)
  if (!showOutline || width <= 0) return { textShadow: 'none' }
  const color = typeof outlineColor === 'string' && HEX.test(outlineColor) ? outlineColor : '#000000'
  const w = `${width}px`
  return {
    WebkitTextStroke: `0.4px ${color}`,
    textShadow: [`-${w} -${w}`, `${w} -${w}`, `-${w} ${w}`, `${w} ${w}`].map(offset => `${offset} 1px ${color}`).join(', ')
  }
}

export function captionOpacityFraction(value: unknown): number {
  return clamp(value, 0, 100, 100) / 100
}
