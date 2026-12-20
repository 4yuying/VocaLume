import { t } from '../../ui-language'
import React, { useCallback, useEffect, useState } from 'react'
import { Section } from './Section'
import { buttonStyle } from './shared'

interface CorrectionEntry {
  sourceText: string
  originalTranslation: string
  correctedTranslation: string
  timestamp: number
}

export function CorrectionHistory(): React.JSX.Element {
  const [history, setHistory] = useState<CorrectionEntry[]>([])
  const [isEditMode, setIsEditMode] = useState(false)

  const loadHistory = useCallback(() => {
    window.api.getCorrectionHistory?.().then(setHistory).catch((err: unknown) => {
      const e = err instanceof Error ? err : new Error(String(err))
      console.warn('[correction-history] Failed to load correction history:', e.message)
    })
  }, [])

  useEffect(() => {
    loadHistory()

    // Reload history when edit mode changes (user may have just saved a correction)
    const unsub = window.api.onEditModeChanged?.((enabled: boolean) => {
      setIsEditMode(enabled)
      if (!enabled) loadHistory()
    })
    return () => { unsub?.() }
  }, [loadHistory])

  const handleToggleEditMode = useCallback(() => {
    void window.api.toggleSubtitleEditMode?.(!isEditMode).then(setIsEditMode)
  }, [isEditMode])

  const handleClearHistory = useCallback(() => {
    if (!window.confirm(t('Clear all corrections? This cannot be undone.'))) return
    window.api.clearCorrectionHistory?.().then(() => {
      setHistory([])
    }).catch((err: unknown) => {
      const e = err instanceof Error ? err : new Error(String(err))
      console.warn('[correction-history] Failed to clear correction history:', e.message)
    })
  }, [])

  return (
    <Section label={t("Translation Corrections")}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {/* Toggle edit mode button */}
        <button
          onClick={handleToggleEditMode}
          style={{
            ...buttonStyle,
            fontSize: '0.8125rem',
            padding: '8px 12px',
            marginTop: 0,
            background: isEditMode ? 'var(--danger)' : 'var(--active)',
            fontWeight: 600
          }}
        >
          {isEditMode ? t("Exit Edit Mode") : t("Edit Translations")}
        </button>
        {isEditMode && (
          <div style={{ fontSize: '0.75rem', color: 'var(--warning)' }}>{t("Click on translated text in the subtitle overlay to correct it. Corrections are saved as glossary entries.")} </div>
        )}

        {/* Correction history */}
        {history.length > 0 ? (
          <div style={historyContainerStyle}>
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '6px'
            }}>
              <span style={{ fontSize: '0.75rem', color: 'var(--label)' }}>
                {history.length} {t("correction")}{history.length !== 1 ? 's' : ''}
              </span>
              <button
                onClick={handleClearHistory}
                style={clearButtonStyle}
              >{t("Clear")} </button>
            </div>
            {history.slice(-10).reverse().map((entry, i) => (
              <div key={`${entry.timestamp}-${i}`} style={entryStyle}>
                <div style={{ fontSize: '0.75rem', color: 'var(--dim)', marginBottom: '2px' }}>
                  {new Date(entry.timestamp).toLocaleTimeString()}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text)' }}>
                  {entry.sourceText}
                </div>
                <div style={{ fontSize: '0.75rem' }}>
                  <span style={{ color: 'var(--error)', textDecoration: 'line-through' }}>
                    {entry.originalTranslation}
                  </span>
                  {' → '}
                  <span style={{ color: 'var(--ok)' }}>
                    {entry.correctedTranslation}
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="settings-description" style={{ fontSize: '0.75rem', color: 'var(--dim)' }}>{t("No corrections yet. Use Edit Mode to correct translations.")} </div>
        )}
      </div>
    </Section>
  )
}

const historyContainerStyle: React.CSSProperties = {
  background: 'var(--inset)',
  borderRadius: '6px',
  padding: '8px 12px',
  maxHeight: '200px',
  overflowY: 'auto'
}

const entryStyle: React.CSSProperties = {
  padding: '6px 0',
  borderBottom: '1px solid var(--active)'
}

const clearButtonStyle: React.CSSProperties = {
  background: 'transparent',
  color: 'var(--dim)',
  border: '1px solid var(--line)',
  borderRadius: '4px',
  padding: '6px 12px',
  fontSize: '0.75rem',
  cursor: 'pointer',
  minHeight: '44px'
}
