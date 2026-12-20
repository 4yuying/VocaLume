import React, { useEffect, useState } from 'react'
import type { useSettingsState } from '../hooks/useSettingsState'
import { t } from '../ui-language'
import { captionBackground, captionOpacityFraction, captionOutlineStyle } from '../caption-style'

type Settings = ReturnType<typeof useSettingsState>
type Pair = { sourceText: string; translatedText: string }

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
        setPair({ sourceText: row.sourceText, translatedText: row.translatedText })
      }
    })
    const offClear = window.api.onSubtitleClear(() => setPair(undefined))
    return () => { offResult(); offClear() }
  }, [active])
  const row = active ? pair : undefined
  return <div className="caption-stage" role="group" aria-label={t('字幕外觀預覽')}>
    <div className="caption-sample" style={{
      background: captionBackground(s.subtitleBgColor, s.subtitleBgOpacity),
      opacity: captionOpacityFraction(s.captionOpacity),
      fontSize: s.subtitleFontSize,
      ...captionOutlineStyle(s.showOutline, s.outlineColor, s.outlineWidth)
    }}>
      <div style={{ color: s.subtitleSourceColor }}>{row?.sourceText ?? t('原文字幕')}</div>
      {!transcriptionOnly && <div style={{ color: s.subtitleTranslatedColor, fontSize: Math.max(16, s.subtitleFontSize - 2) }}>
        {row?.translatedText ?? t('翻譯字幕')}
      </div>}
    </div>
  </div>
}
