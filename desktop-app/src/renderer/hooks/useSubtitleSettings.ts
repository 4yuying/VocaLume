import { captionFonts } from '../caption-style'
import { useEffect, useRef, useState } from 'react'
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
  subtitleReady: boolean
  retrySubtitleLoad: () => void
  subtitleIssue: 'load' | 'save' | null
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

  // A newer edit retires both an older rejection and any readback in flight.
  const revision = useRef(0)
  const shortcut = useRef(0)
  const recover = useRef<((epoch: number, size: number) => void) | null>(null)
  const [subtitleReady, setSubtitleReady] = useState(false)
  const [subtitleIssue, setSubtitleIssue] = useState<SubtitleSettingsState['subtitleIssue']>(null)
  useEffect(() => {
    // A global shortcut already saved the new size. Keep later style edits
    // from writing back a stale size, even if the initial read is pending.
    let active = true
    const unsubscribe = window.api.onSubtitleSettingsChanged?.(settings => {
      const size = rec(settings)?.fontSize
      if (!active || typeof size !== 'number' || !Number.isFinite(size) || size <= 0) return
      shortcut.current++
      setSubtitleFontSize(size)
    })
    const load = async (epoch: number, size: number): Promise<void> => {
      const s = await window.api.getSettings()
      if (!active || revision.current !== epoch) return
      const sub = rec(s.subtitleSettings)
      if (sub) {
        setSourceFont(captionFonts.normalize(sub.sourceFont))
        setTranslatedFont(captionFonts.normalize(sub.translatedFont))
        if (size === shortcut.current) setSubtitleFontSize(num(sub.fontSize, 30))
        setSubtitleSourceColor(str(sub.sourceTextColor, '#ffffff'))
        setSubtitleTranslatedColor(str(sub.translatedTextColor, '#7dd3fc'))
        setSubtitleBgOpacity(num(sub.backgroundOpacity, 78))
        setSubtitleBgColor(str(sub.backgroundColor, '#000000'))
        setCaptionOpacity(num(sub.captionOpacity, 100))
        setShowOutline(bool(sub.showOutline, true))
        setOutlineColor(str(sub.outlineColor, '#000000'))
        setOutlineWidth(num(sub.outlineWidth, 1))
        setSubtitlePosition(str(sub.position, 'bottom') as SubtitlePositionType)
        setLowPowerRendering(bool(sub.lowPowerRendering, /Windows/i.test(navigator.userAgent)))
        setCaptionMode(sub.captionMode === 'record' ? 'record' : 'realtime')
        setHideOnHover(bool(sub.hideOnHover, false))

        const a11y = rec(sub.accessibility) ?? {}
        setHighContrast(bool(a11y.highContrast, false))
        setDyslexiaFont(bool(a11y.dyslexiaFont, false))
        setReducedMotion(bool(a11y.reducedMotion, false))
        setLetterSpacing(num(a11y.letterSpacing, 0))
        setWordSpacing(num(a11y.wordSpacing, 0))
      }
      setShowConfidenceIndicator(bool(s.showConfidenceIndicator, true))
      setSubtitleReady(true)
    }
    recover.current = (epoch, size) => {
      void load(epoch, size).catch(() => {
        if (active && epoch === revision.current) {
          setSubtitleReady(false)
          setSubtitleIssue('load')
        }
      })
    }
    recover.current(revision.current, shortcut.current)
    return () => {
      active = false
      revision.current++
      recover.current = null
      unsubscribe?.()
    }
  }, [])

  const pushSubtitleSettings = (overrides: Record<string, unknown> = {}): void => {
    // A full write before the first snapshot would replace unrelated saved fields.
    if (!subtitleReady) return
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
      showConfidenceIndicator,
      accessibility: {
        highContrast,
        dyslexiaFont,
        reducedMotion,
        letterSpacing,
        wordSpacing
      },
      ...overrides
    }
    // Do not resubscribe to IPC or rerender for every intermediate slider write.
    const epoch = ++revision.current
    const size = shortcut.current
    const save = async (): Promise<void> => {
      try {
        await window.api.saveSubtitleSettings(settings)
        if (epoch === revision.current) setSubtitleIssue(null)
      } catch {
        if (epoch !== revision.current) return
        setSubtitleIssue('save')
        recover.current?.(epoch, size)
      }
    }
    void save()
  }

  return {
    subtitleReady,
    retrySubtitleLoad: () => {
      if (subtitleReady || subtitleIssue !== 'load') return
      setSubtitleIssue(null)
      recover.current?.(++revision.current, shortcut.current)
    },
    subtitleIssue,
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
