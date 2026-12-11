import React from 'react'
import { t } from '../ui-language'
import {
  FLOATING_FONT_MAX, FLOATING_FONT_MIN, FLOATING_FONT_STEP,
  FLOATING_OPACITY_MAX, FLOATING_OPACITY_MIN, FLOATING_OPACITY_STEP
} from '../../floating-window-limits'

interface FloatingToolbarProps {
  translationOnly: boolean
  fontSize: number
  backgroundOpacity: number
  settingsOpen: boolean
  onToggleSettings: () => void
}

const buttonStyle: React.CSSProperties = {
  width: 26, height: 26, padding: 0, border: 'none', borderRadius: 6, cursor: 'pointer',
  background: 'rgba(255,255,255,0.14)', color: '#fff', fontSize: 13, lineHeight: '26px'
}
const labelStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#fff', whiteSpace: 'nowrap' }

/**
 * The floating window's hover toolbar, top right: bilingual or translation
 * only, quick appearance (font size, background opacity), and close, which
 * turns subtitle translation off. Pointer presses here never start a drag.
 */
export function FloatingToolbar({ translationOnly, fontSize, backgroundOpacity, settingsOpen, onToggleSettings }: FloatingToolbarProps): React.JSX.Element {
  const stop = (event: React.PointerEvent): void => event.stopPropagation()
  const layoutLabel = translationOnly ? t('Show bilingual captions') : t('Show translation only')
  return (
    <div
      data-floating-toolbar=""
      onPointerDown={stop}
      onPointerUp={stop}
      style={{ position: 'absolute', top: 4, right: 4, zIndex: 2, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, cursor: 'default' }}
    >
      <div role="toolbar" aria-label={t('Quick appearance settings')} style={{ display: 'flex', gap: 4, padding: 3, borderRadius: 8, background: 'rgba(0,0,0,0.55)' }}>
        <button type="button" title={layoutLabel} aria-label={layoutLabel} aria-pressed={!translationOnly} style={buttonStyle}
          onClick={() => window.api.adjustFloatingWindow({ translationOnly: !translationOnly })}>
          {/* Two lines: bilingual; one line: translation only. */}
          {translationOnly ? '—' : '='}
        </button>
        <button type="button" title={t('Quick appearance settings')} aria-label={t('Quick appearance settings')} aria-expanded={settingsOpen} style={buttonStyle}
          onClick={onToggleSettings}>
          Aa
        </button>
        <button type="button" title={t('Turn off subtitle translation')} aria-label={t('Turn off subtitle translation')} style={buttonStyle}
          onClick={() => window.api.closeFloatingWindow()}>
          ✕
        </button>
      </div>
      {settingsOpen && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 10px', borderRadius: 8, background: 'rgba(0,0,0,0.72)' }}>
          <label style={labelStyle}>
            {t('Floating window font size')}
            <input type="range" min={FLOATING_FONT_MIN} max={FLOATING_FONT_MAX} step={FLOATING_FONT_STEP} value={fontSize}
              onChange={event => window.api.adjustFloatingWindow({ fontSize: Number(event.target.value) })} />
          </label>
          <label style={labelStyle}>
            {t('Floating window background opacity')}
            <input type="range" min={FLOATING_OPACITY_MIN} max={FLOATING_OPACITY_MAX} step={FLOATING_OPACITY_STEP} value={backgroundOpacity}
              onChange={event => window.api.adjustFloatingWindow({ backgroundOpacity: Number(event.target.value) })} />
          </label>
        </div>
      )}
    </div>
  )
}
