import { t, uiLocale } from '../../ui-language'
import React from 'react'
import { ToolIcon } from '../ToolIcon'
import { Section } from './Section'
import { buttonStyle, withIpcTimeout } from './shared'
import type { EngineMode } from './shared'

interface SessionControlsProps {
  enabled?: boolean
  view?: 'all' | 'controls' | 'history'
  isRunning: boolean
  isStarting: boolean
  engineMode: EngineMode
  apiKey: string
  deeplApiKey: string
  geminiApiKey: string
  microsoftApiKey: string
  microsoftRegion: string
  status: string
  sessionDuration: string
  onStart: () => void
  onStop: () => void
  // Meeting summary
  lastTranscriptPath: string | null
  summaryText: string | null
  isSummarizing: boolean
  onGenerateSummary: () => void
  onSetStatus: (s: string) => void
  // Session history
  sessions: Array<{ id: string; startedAt: number; engineMode: string; entryCount: number }>
}

export function SessionControls({
  enabled = true,
  view = 'all',
  isRunning,
  isStarting,
  engineMode,
  apiKey,
  deeplApiKey,
  geminiApiKey,
  microsoftApiKey,
  microsoftRegion,
  status,
  sessionDuration,
  onStart,
  onStop,
  lastTranscriptPath,
  summaryText,
  isSummarizing,
  onGenerateSummary,
  onSetStatus,
  sessions
}: SessionControlsProps): React.JSX.Element {
  const transcription = ({
    en: ['Start transcription', 'Stop transcription'], 'zh-TW': ['開始轉錄', '停止轉錄'],
    'zh-CN': ['开始转录', '停止转录'], ja: ['文字起こしを開始', '文字起こしを停止'], ko: ['받아쓰기 시작', '받아쓰기 중지']
  })[uiLocale()]
  const action = enabled ? (isRunning ? t("Stop translation") : t("Start translation")) : transcription[isRunning ? 1 : 0]
  return (
    <>
      {view !== 'history' && <>
      {/* Start/Stop Button */}
      <button
        className="transport"
        aria-label={action}
        onClick={isRunning ? onStop : onStart}
        style={{
          ...buttonStyle,
          background: isRunning ? 'var(--danger)' : isStarting ? 'var(--active)' : 'var(--primary)'
        }}
        disabled={isStarting || (enabled && !isRunning && (
          (engineMode === 'online' && !apiKey) ||
          (engineMode === 'online-deepl' && !deeplApiKey) ||
          (engineMode === 'online-gemini' && !geminiApiKey) ||
          (engineMode === 'online-microsoft' && (!microsoftApiKey || !microsoftRegion)) ||
          (engineMode === 'rotation' && !microsoftApiKey && !apiKey && !deeplApiKey && !geminiApiKey)
        ))}
      >
        <ToolIcon name={isRunning ? 'stop' : 'play'} />
        {isStarting ? t("Starting...") : action}
      </button>

      {/* Status */}
      <div className="session-status" aria-live="polite">
        <span aria-hidden="true" style={{ color: isRunning ? 'var(--ok)' : 'var(--dim)' }}>
          {isRunning ? '\u25CF' : '\u25CB'}
        </span>{' '}
        <span>{t(status)}</span>
        {sessionDuration && (
          <span style={{ marginLeft: '8px', color: 'var(--label)' }}>
            ({sessionDuration})
          </span>
        )}
      </div>

      </>}
      {view !== 'controls' && <>

      {/* Meeting Summary */}
      {lastTranscriptPath && !isRunning && (
        <div style={{
          marginTop: '12px',
          background: 'var(--inset)',
          border: '1px solid var(--active)',
          borderRadius: '5px',
          padding: '12px 16px'
        }}>
          {!summaryText && !isSummarizing && (
            <button
              onClick={onGenerateSummary}
              style={{
                ...buttonStyle,
                background: 'var(--primary)',
                fontSize: '0.8125rem',
                padding: '8px',
                marginTop: 0
              }}
            >{t("Generate Meeting Summary")} </button>
          )}
          {isSummarizing && (
            <div style={{ fontSize: '0.8125rem', color: 'var(--label)', textAlign: 'center' }}>{t("Generating summary...")} </div>
          )}
          {summaryText && (
            <div>
              <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--label)', marginBottom: '8px' }}>{t("MEETING SUMMARY")} </div>
              <pre style={{
                fontSize: '0.75rem',
                color: 'var(--text)',
                whiteSpace: 'pre-wrap',
                lineHeight: 1.5,
                margin: 0
              }}>
                {summaryText}
              </pre>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(summaryText)
                  onSetStatus('Summary copied to clipboard')
                }}
                style={{
                  ...buttonStyle,
                  background: 'var(--active)',
                  fontSize: '0.75rem',
                  padding: '6px',
                  marginTop: '8px'
                }}
              >{t("Copy to Clipboard")} </button>
            </div>
          )}
        </div>
      )}

      {/* Session History */}
      {sessions.length > 0 && (
        <Section label={t("Session History")}>
          <style>{"\n            .session-history-scroll::-webkit-scrollbar {\n              width: 6px;\n            }\n            .session-history-scroll::-webkit-scrollbar-track {\n              background: transparent;\n            }\n            .session-history-scroll::-webkit-scrollbar-thumb {\n              background: var(--line);\n              border-radius: 3px;\n            }\n            .session-history-scroll::-webkit-scrollbar-thumb:hover {\n              background: var(--dim);\n            }\n          "}</style>
          <div className="session-history-scroll" style={{ maxHeight: '200px', overflowY: 'auto' }}>
            {sessions.slice(0, 10).map((s) => (
              <div key={s.id} style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '6px 0',
                borderBottom: '1px solid var(--inset)',
                fontSize: '0.75rem'
              }}>
                <div>
                  <div style={{ color: 'var(--text)' }}>{new Date(s.startedAt).toLocaleString(uiLocale())}</div>
                  <div style={{ color: 'var(--label)' }}>{s.engineMode} — {s.entryCount} {t("entries")}</div>
                </div>
                <button
                  onClick={async () => {
                    const result = await withIpcTimeout(window.api.exportSession(s.id, 'text'), 10_000, 'exportSession')
                    if (result.content) {
                      navigator.clipboard.writeText(result.content)
                      onSetStatus('Session exported to clipboard')
                    }
                  }}
                  style={{
                    padding: '8px 12px',
                    minHeight: '44px',
                    fontSize: '0.75rem',
                    background: 'var(--active)',
                    color: 'var(--label)',
                    border: 'none',
                    borderRadius: '4px',
                    cursor: 'pointer'
                  }}
                >{t("Export")} </button>
              </div>
            ))}
          </div>
        </Section>
      )}
      </>}
    </>
  )
}
