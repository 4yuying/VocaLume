import { FittingSelect } from './FittingSelect'
import { t } from '../../ui-language'
import React, { useCallback, useEffect, useState } from 'react'
import { Section } from './Section'
import { buttonStyle, colorInputStyle, selectStyle, sliderLabelStyle } from './shared'
import type { DisplayInfo, SubtitlePositionType } from './shared'
import {
  captionFonts, CAPTION_FONT_MAX, CAPTION_FONT_MIN
} from '../../caption-style'

interface SubtitleSettingsProps {
  sourceFont: string
  onSourceFontChange: (v: string) => void
  translatedFont: string
  onTranslatedFontChange: (v: string) => void
  fontSize: number
  onFontSizeChange: (v: number) => void
  sourceColor: string
  onSourceColorChange: (v: string) => void
  translatedColor: string
  onTranslatedColorChange: (v: string) => void
  bgOpacity: number
  onBgOpacityChange: (v: number) => void
  bgColor: string
  onBgColorChange: (v: string) => void
  captionOpacity: number
  onCaptionOpacityChange: (v: number) => void
  showOutline: boolean
  onShowOutlineChange: (v: boolean) => void
  outlineColor: string
  onOutlineColorChange: (v: string) => void
  outlineWidth: number
  onOutlineWidthChange: (v: number) => void
  onResetAppearance: () => void
  position: SubtitlePositionType
  onPositionChange: (v: SubtitlePositionType) => void
  lowPowerRendering: boolean
  onLowPowerRenderingChange: (v: boolean) => void
  supportsHideOnHover: boolean
  /** Windows and macOS let the box take the pointer outside Reposition mode. */
  supportsDirectDrag: boolean
  hideOnHover: boolean
  onHideOnHoverChange: (v: boolean) => void
  showConfidenceIndicator: boolean
  onShowConfidenceIndicatorChange: (v: boolean) => void
  displays: DisplayInfo[]
  selectedDisplay: number
  onDisplayChange: (displayId: number) => void
}

function CaptionFontField({label, nameLabel, value, change}: {
  label: string; nameLabel: string; value: string; change: (value: string) => void
}): React.JSX.Element {
  const custom = captionFonts.localName(value)
  return <div style={{ minWidth: 0 }}>
    <div style={sliderLabelStyle}>{label}</div>
    <FittingSelect aria-label={label} style={selectStyle}
      value={custom === undefined ? captionFonts.normalize(value) : 'local:'}
      onChange={e => change(e.target.value)}>
      {captionFonts.options.map(([id, text]) => <option key={id} value={id}>{t(text)}</option>)}
    </FittingSelect>
    {custom !== undefined && <input type="text" aria-label={nameLabel} aria-describedby="caption-font-hint"
      autoComplete="off" spellCheck={false} list="caption-font-names" maxLength={64}
      value={custom} placeholder={t('字體名稱')} style={{ ...selectStyle, marginTop: 6, boxSizing: 'border-box' }}
      onChange={event => {
        const next = 'local:' + event.target.value
        if (captionFonts.valid(next)) change(next)
      }} />}
  </div>
}

export function SubtitleSettings({
  sourceFont, onSourceFontChange, translatedFont, onTranslatedFontChange,
  fontSize,
  onFontSizeChange,
  sourceColor,
  onSourceColorChange,
  translatedColor,
  onTranslatedColorChange,
  bgOpacity,
  onBgOpacityChange,
  bgColor,
  onBgColorChange,
  captionOpacity,
  onCaptionOpacityChange,
  showOutline,
  onShowOutlineChange,
  outlineColor,
  onOutlineColorChange,
  outlineWidth,
  onOutlineWidthChange,
  onResetAppearance,
  position,
  onPositionChange,
  lowPowerRendering,
  onLowPowerRenderingChange,
  supportsHideOnHover,
  supportsDirectDrag,
  hideOnHover,
  onHideOnHoverChange,
  showConfidenceIndicator,
  onShowConfidenceIndicatorChange,
  displays,
  selectedDisplay,
  onDisplayChange
}: SubtitleSettingsProps): React.JSX.Element {
  const [isDragMode, setIsDragMode] = useState(false)
  useEffect(() => {
    let useInitialMode = true
    const unsubscribe = window.api.onDragModeChanged?.(enabled => {
      useInitialMode = false
      setIsDragMode(enabled)
    })
    void window.api.getSubtitleInteractionMode?.().then(mode => {
      if (useInitialMode) setIsDragMode(mode === 'drag')
    })
    return () => { useInitialMode = false; unsubscribe?.() }
  }, [])

  const handleToggleDragMode = useCallback(() => {
    void window.api.toggleSubtitleDragMode?.(!isDragMode)
  }, [isDragMode])

  const handleResetPosition = useCallback(() => {
    void window.api.resetSubtitlePosition?.()
    if (isDragMode) void window.api.toggleSubtitleDragMode?.(false)
  }, [isDragMode])

  return (
    <>
      <Section label={t("字幕外觀")}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {/* The same controls, ranges and order as the extension's 字幕外觀 panel. */}
          <div>
            <div className="settings-range-head" style={sliderLabelStyle}><span>{t("文字大小")}</span><output>{fontSize}px</output></div>
            <input
              type="range"
              aria-label={t("Subtitle font size")}
              min={CAPTION_FONT_MIN}
              max={CAPTION_FONT_MAX}
              step={1}
              value={fontSize}
              onChange={(e) => onFontSizeChange(Number(e.target.value))}
              style={{ width: '100%' }}
            />
          </div>
          <div className="settings-grid settings-grid-2">
            <CaptionFontField label={t('原文字體')} nameLabel={t('原文字體名稱')} value={sourceFont} change={onSourceFontChange} />
            <CaptionFontField label={t('譯文字體')} nameLabel={t('譯文字體名稱')} value={translatedFont} change={onTranslatedFontChange} />
          </div>
          <datalist id="caption-font-names">
            {captionFonts.suggestions.map(face => <option key={face} value={face} />)}
          </datalist>
          {(sourceFont.startsWith('local:') || translatedFont.startsWith('local:')) &&
            <div id="caption-font-hint" style={sliderLabelStyle}>{t('輸入已安裝的字體名稱。找不到時會自動選字。')}</div>}
          <div className="settings-grid settings-grid-3">
            <div>
              <div style={sliderLabelStyle}>{t("原文顏色")}</div>
              <input
                type="color"
                value={sourceColor}
                onChange={(e) => onSourceColorChange(e.target.value)}
                aria-label={t("Source text color")}
                style={colorInputStyle}
              />
            </div>
            <div>
              <div style={sliderLabelStyle}>{t("譯文顏色")}</div>
              <input
                type="color"
                value={translatedColor}
                onChange={(e) => onTranslatedColorChange(e.target.value)}
                aria-label={t("Translated text color")}
                style={colorInputStyle}
              />
            </div>
            <div>
              <div style={sliderLabelStyle}>{t("描邊顏色")}</div>
              <input
                type="color"
                value={outlineColor}
                disabled={!showOutline}
                onChange={(e) => onOutlineColorChange(e.target.value)}
                aria-label={t("描邊顏色")}
                style={colorInputStyle}
              />
            </div>
          </div>
          <div className="settings-grid settings-grid-2 settings-grid-center">
            <label className="settings-check">
              <input type="checkbox" checked={showOutline} onChange={event => onShowOutlineChange(event.target.checked)} />
              <span>{t("文字描邊")}</span>
            </label>
            <div>
              <div className="settings-range-head" style={sliderLabelStyle}><span>{t("粗細")}</span><output>{outlineWidth}px</output></div>
              <input
                type="range"
                aria-label={t("粗細")}
                min={0}
                max={4}
                step={0.5}
                value={outlineWidth}
                disabled={!showOutline}
                onChange={(e) => onOutlineWidthChange(Number(e.target.value))}
                style={{ width: '100%' }}
              />
            </div>
          </div>
          <details>
            <summary style={{ cursor: 'pointer' }}>{t("背景與透明度")}</summary>
            <div className="settings-grid settings-grid-2" style={{ marginTop: '8px' }}>
              <div>
                <div style={sliderLabelStyle}>{t("字幕背景顏色")}</div>
                <input
                  type="color"
                  value={bgColor}
                  onChange={(e) => onBgColorChange(e.target.value)}
                  aria-label={t("字幕背景顏色")}
                  style={colorInputStyle}
                />
              </div>
              <div>
                <div className="settings-range-head" style={sliderLabelStyle}><span>{t("背景不透明度")}</span><output>{bgOpacity}%</output></div>
                <input
                  type="range"
                  aria-label={t("Subtitle background opacity")}
                  min={0}
                  max={100}
                  step={5}
                  value={bgOpacity}
                  onChange={(e) => onBgOpacityChange(Number(e.target.value))}
                  style={{ width: '100%' }}
                />
              </div>
              <div className="settings-span-all">
                <div className="settings-range-head" style={sliderLabelStyle}><span>{t("整體不透明度")}</span><output>{captionOpacity}%</output></div>
                <input
                  type="range"
                  aria-label={t("整體不透明度")}
                  min={0}
                  max={100}
                  step={5}
                  value={captionOpacity}
                  onChange={(e) => onCaptionOpacityChange(Number(e.target.value))}
                  style={{ width: '100%' }}
                />
              </div>
            </div>
          </details>
          {supportsHideOnHover && (
            <label className="settings-check">
              <input type="checkbox" checked={hideOnHover} onChange={event => onHideOnHoverChange(event.target.checked)} />
              <span>{t('滑鼠靠近時隱藏字幕')}</span>
            </label>
          )}
          <button
            type="button"
            onClick={onResetAppearance}
            style={{ ...buttonStyle, marginTop: 0, fontSize: '0.8125rem', padding: '8px 12px', background: 'var(--active)', fontWeight: 500 }}
          >
            {t("恢復預設字幕設定")}
          </button>
          <div className="settings-grid settings-grid-2 settings-grid-center">
            <div>
              <div style={sliderLabelStyle}>{t("Position")}</div>
              <FittingSelect
                value={position}
                onChange={(e) => onPositionChange(e.target.value as SubtitlePositionType)}
                aria-label={t("Subtitle position")}
                style={selectStyle}
              >
                <option value="bottom">{t("Bottom")}</option>
                <option value="top">{t("Top")}</option>
              </FittingSelect>
            </div>
            <div className="settings-checks">
              <label className="settings-check">
                <input type="checkbox" checked={lowPowerRendering} onChange={event => onLowPowerRenderingChange(event.target.checked)} />
                <span>{t('Low-power subtitle display')}</span>
              </label>
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={showConfidenceIndicator}
                  onChange={(e) => onShowConfidenceIndicatorChange(e.target.checked)}
                  aria-label={t("Show confidence indicator")}
                />
                <span>{t("Show confidence indicator")}</span>
              </label>
            </div>
          </div>
        </div>
      </Section>

      {/* Speaker color palette preview (#509) */}
      <Section label={t("Subtitle Display")}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div className="settings-display-row">
          <FittingSelect
            value={selectedDisplay}
            onChange={(e) => onDisplayChange(Number(e.target.value))}
            style={selectStyle}
            aria-label={t("Subtitle display")}
          >
            {displays.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </FittingSelect>

          {/* Drag mode toggle and reset position (#509) */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <button
              onClick={handleToggleDragMode}
              style={{
                ...buttonStyle,
                flex: '1 1 10rem',
                fontSize: '0.8125rem',
                padding: '8px 12px',
                marginTop: 0,
                background: isDragMode ? 'var(--danger)' : 'var(--active)',
                fontWeight: 600
              }}
            >
              {isDragMode ? t("Done Repositioning") : t("Reposition Subtitles")}
            </button>
            <button
              data-action="reset-position"
              onClick={handleResetPosition}
              style={{
                ...buttonStyle,
                flex: '0 0 auto',
                width: 'auto',
                fontSize: '0.8125rem',
                padding: '8px 12px',
                marginTop: 0,
                background: 'var(--active)',
                fontWeight: 500
              }}
            >{t("Reset")} </button>
          </div>
          </div>
          {isDragMode && (
            <div style={{ fontSize: '0.75rem', color: 'var(--warning)' }}>{t("Drag the box anywhere on the screen, or drag its edges and corners to resize it, then click \"Done Repositioning\"")} </div>
          )}
          {!isDragMode && (
            <span className="settings-note">
              {t(!supportsDirectDrag
                ? 'Use Reposition Subtitles to move or resize the box.'
                : supportsHideOnHover && hideOnHover
                ? 'Use Reposition Subtitles to move the box while hover hiding is on.'
                : 'Press and drag the subtitle box to move it anywhere on the screen, or drag its edges and corners to resize it. The position and size are saved for each display.')}
            </span>
          )}
        </div>
      </Section>
    </>
  )
}
