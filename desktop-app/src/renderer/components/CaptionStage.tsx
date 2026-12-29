import React, { useEffect, useState } from 'react'
import type { useSettingsState } from '../hooks/useSettingsState'
import { t } from '../ui-language'
import { captionFont, captionLanguage, captionReadingStyle, captionOpacityFraction, captionOutlineStyle } from '../caption-style'

type Settings = ReturnType<typeof useSettingsState>
type Pair = { sourceText: string; translatedText: string; sourceLanguage?: string; targetLanguage?: string }

/** A local monitor for the latest completed pair. Interim captions, edit mode,
 * history and correction delivery remain owned by the overlay. */
export function CaptionStage({ settings: s, monitor = false, transcriptionOnly = false }: {
  settings: Settings
  monitor?: boolean
  transcriptionOnly?: boolean
}): React.JSX.Element {
  const [pair, setPair] = useState<Pair>()
  const active = monitor && s.isRunning
  useEffect(() => {
    if (!active) { setPair(undefined); return }
    const offResult = window.api.onTranslationResult(data => {
      const row = data as Partial<Pair> | null
      if (typeof row?.sourceText === 'string' && typeof row.translatedText === 'string') {
        setPair({ sourceText: row.sourceText, translatedText: row.translatedText, sourceLanguage: row.sourceLanguage, targetLanguage: row.targetLanguage })
      }
    })
    const offClear = window.api.onSubtitleClear(() => setPair(undefined))
    return () => { offResult(); offClear() }
  }, [active])
  const row = active ? pair : undefined
  const source = row?.sourceLanguage ?? s.sourceLanguage
  const target = row?.targetLanguage ?? s.targetLanguage
  const style = captionReadingStyle({
    fontSize: s.subtitleFontSize, sourceTextColor: s.subtitleSourceColor, translatedTextColor: s.subtitleTranslatedColor,
    backgroundColor: s.subtitleBgColor, backgroundOpacity: s.subtitleBgOpacity, accessibility: s.accessibility
  })
  return <div className="caption-stage" role="group" aria-label={t('字幕外觀預覽')}>
    <div className="caption-sample" style={{
      background: style.effectiveBackground,
      opacity: captionOpacityFraction(s.captionOpacity),
      fontSize: style.effectiveFontSize,
      fontFamily: style.effectiveFontFamily,
      ...captionOutlineStyle(s.showOutline, s.outlineColor, s.outlineWidth)
    }}>
      <div lang={captionLanguage(source)} style={{ fontFamily: captionFont(source, s.accessibility.dyslexiaFont, s.sourceFont), color: style.effectiveSourceColor, ...style.spacingStyle }}>{row?.sourceText ?? t('原文字幕')}</div>
      {!transcriptionOnly && <div lang={captionLanguage(target)} style={{ fontFamily: captionFont(target, s.accessibility.dyslexiaFont, s.translatedFont), color: style.effectiveTranslatedColor, fontSize: style.translatedFontSize, ...style.spacingStyle }}>
        {row?.translatedText ?? t('翻譯字幕')}
      </div>}
    </div>
  </div>
}
