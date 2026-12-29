import { captionFonts } from '../caption-style'
import { useEffect, useState } from 'react'
import { bool, num, rec, str } from './settingsCastUtils'
import type { SubtitlePositionType } from '../components/settings/shared'

export interface AccessibilityState {
  highContrast: boolean
  setHighContrast: (v: boolean) => void
  dyslexiaFont: boolean
  setDyslexiaFont: (v: boolean) => void
  reducedMotion: boolean
  setReducedMotion: (v: boolean) => void
  letterSpacing: number
  setLetterSpacing: (v: number) => void
  wordSpacing: number
  setWordSpacing: (v: number) => void
}

export interface SubtitleSettingsState {
  sourceFont: string
  setSourceFont: (v: string) => void
  translatedFont: string
  setTranslatedFont: (v: string) => void
  subtitleFontSize: number
  setSubtitleFontSize: (v: number) => void
  subtitleSourceColor: string
  setSubtitleSourceColor: (v: string) => void
  subtitleTranslatedColor: string
  setSubtitleTranslatedColor: (v: string) => void
  subtitleBgOpacity: number
  setSubtitleBgOpacity: (v: number) => void
  subtitleBgColor: string
  setSubtitleBgColor: (v: string) => void
  captionOpacity: number
  setCaptionOpacity: (v: number) => void
  showOutline: boolean
  setShowOutline: (v: boolean) => void
  outlineColor: string
  setOutlineColor: (v: string) => void
  outlineWidth: number
  setOutlineWidth: (v: number) => void
  subtitlePosition: SubtitlePositionType
  setSubtitlePosition: (v: SubtitlePositionType) => void
  lowPowerRendering: boolean
  setLowPowerRendering: (v: boolean) => void
  captionMode: 'realtime' | 'record'
  setCaptionMode: (mode: 'realtime' | 'record') => void
  hideOnHover: boolean
  setHideOnHover: (v: boolean) => void
  showConfidenceIndicator: boolean
  setShowConfidenceIndicator: (v: boolean) => void
  accessibility: AccessibilityState
  pushSubtitleSettings: (overrides?: Record<string, unknown>) => void
}

export function useSubtitleSettings(): SubtitleSettingsState {
  const [sourceFont, setSourceFont] = useState('auto')
  const [translatedFont, setTranslatedFont] = useState('auto')
  const [subtitleFontSize, setSubtitleFontSize] = useState(30)
  const [subtitleSourceColor, setSubtitleSourceColor] = useState('#ffffff')
  const [subtitleTranslatedColor, setSubtitleTranslatedColor] = useState('#7dd3fc')
  const [subtitleBgOpacity, setSubtitleBgOpacity] = useState(78)
  const [subtitleBgColor, setSubtitleBgColor] = useState('#000000')
  const [captionOpacity, setCaptionOpacity] = useState(100)
  const [showOutline, setShowOutline] = useState(true)
  const [outlineColor, setOutlineColor] = useState('#000000')
  const [outlineWidth, setOutlineWidth] = useState(1)
  const [subtitlePosition, setSubtitlePosition] = useState<SubtitlePositionType>('bottom')
  const [lowPowerRendering, setLowPowerRendering] = useState(false)
  const [captionMode, setCaptionMode] = useState<'realtime' | 'record'>('realtime')
  const [hideOnHover, setHideOnHover] = useState(false)
  const [showConfidenceIndicator, setShowConfidenceIndicator] = useState(true)

  // Accessibility state
  const [highContrast, setHighContrast] = useState(false)
  const [dyslexiaFont, setDyslexiaFont] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(false)
  const [letterSpacing, setLetterSpacing] = useState(0)
  const [wordSpacing, setWordSpacing] = useState(0)

  // Load subtitle settings on mount
  useEffect(() => {
    // A global shortcut already saved the new size. Keep later style edits
    // from writing back a stale size, even if the initial read is pending.
    let active = true
    let shortcutSize = false
    const unsubscribe = window.api.onSubtitleSettingsChanged?.(settings => {
      const size = rec(settings)?.fontSize
      if (!active || typeof size !== 'number' || !Number.isFinite(size) || size <= 0) return
      shortcutSize = true
      setSubtitleFontSize(size)
    })
    window.api.getSettings().then((s) => {
      if (!active) return
      const sub = rec(s.subtitleSettings)
      if (sub) {
        setSourceFont(captionFonts.normalize(sub.sourceFont))
        setTranslatedFont(captionFonts.normalize(sub.translatedFont))
        if (!shortcutSize && sub.fontSize) setSubtitleFontSize(num(sub.fontSize, 30))
        if (sub.sourceTextColor) setSubtitleSourceColor(str(sub.sourceTextColor, '#ffffff'))
        if (sub.translatedTextColor) setSubtitleTranslatedColor(str(sub.translatedTextColor, '#7dd3fc'))
        if (sub.backgroundOpacity !== undefined) setSubtitleBgOpacity(num(sub.backgroundOpacity, 78))
        setSubtitleBgColor(str(sub.backgroundColor, '#000000'))
        setCaptionOpacity(num(sub.captionOpacity, 100))
        setShowOutline(bool(sub.showOutline, true))
        setOutlineColor(str(sub.outlineColor, '#000000'))
        setOutlineWidth(num(sub.outlineWidth, 1))
        if (sub.position) setSubtitlePosition(str(sub.position, 'bottom') as SubtitlePositionType)
        setLowPowerRendering(bool(sub.lowPowerRendering, /Windows/i.test(navigator.userAgent)))
        setCaptionMode(sub.captionMode === 'record' ? 'record' : 'realtime')
        setHideOnHover(bool(sub.hideOnHover, false))

        // Load accessibility settings
        const a11y = rec(sub.accessibility)
        if (a11y) {
          setHighContrast(bool(a11y.highContrast, false))
          setDyslexiaFont(bool(a11y.dyslexiaFont, false))
          setReducedMotion(bool(a11y.reducedMotion, false))
          setLetterSpacing(num(a11y.letterSpacing, 0))
          setWordSpacing(num(a11y.wordSpacing, 0))
        }
      }
      if (s.showConfidenceIndicator !== undefined) {
        setShowConfidenceIndicator(bool(s.showConfidenceIndicator, true))
      }
    })
    return () => { active = false; unsubscribe?.() }
  }, [])

  const pushSubtitleSettings = (overrides: Record<string, unknown> = {}): void => {
    const settings = {
      sourceFont, translatedFont,
      fontSize: subtitleFontSize,
      sourceTextColor: subtitleSourceColor,
      translatedTextColor: subtitleTranslatedColor,
      backgroundOpacity: subtitleBgOpacity,
      backgroundColor: subtitleBgColor,
      captionOpacity,
      showOutline,
      outlineColor,
      outlineWidth,
      position: subtitlePosition,
      lowPowerRendering,
      captionMode,
      hideOnHover,
      accessibility: {
        highContrast,
        dyslexiaFont,
        reducedMotion,
        letterSpacing,
        wordSpacing
      },
      ...overrides
    }
    window.api.saveSubtitleSettings(settings)
  }

  return {
    sourceFont, setSourceFont,
    translatedFont, setTranslatedFont,
    subtitleFontSize, setSubtitleFontSize,
    subtitleSourceColor, setSubtitleSourceColor,
    subtitleTranslatedColor, setSubtitleTranslatedColor,
    subtitleBgOpacity, setSubtitleBgOpacity,
    subtitleBgColor, setSubtitleBgColor,
    captionOpacity, setCaptionOpacity,
    showOutline, setShowOutline,
    outlineColor, setOutlineColor,
    outlineWidth, setOutlineWidth,
    subtitlePosition, setSubtitlePosition,
    lowPowerRendering, setLowPowerRendering,
    captionMode, setCaptionMode,
    hideOnHover, setHideOnHover,
    showConfidenceIndicator, setShowConfidenceIndicator,
    accessibility: {
      highContrast, setHighContrast,
      dyslexiaFont, setDyslexiaFont,
      reducedMotion, setReducedMotion,
      letterSpacing, setLetterSpacing,
      wordSpacing, setWordSpacing
    },
    pushSubtitleSettings
  }
}
