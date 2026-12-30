import { t, uiLocale } from '../../ui-language'
import React from 'react'
import { ToolIcon } from '../ToolIcon'
import { watchSessionDuration } from './session-duration'
import { Section } from './Section'
import { buttonStyle, withIpcTimeout } from './shared'
import type { EngineMode, Language } from './shared'

interface SessionControlsProps {
  enabled?: boolean
  targetLanguage?: Language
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
  sessionDuration?: string
  sessionStartedAt?: number | null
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

function SessionDuration({ startedAt, label }: { startedAt?: number | null; label?: string }) {
  const [elapsed, setElapsed] = React.useState('')
  React.useEffect(() => {
    if (startedAt == null) return
    return watchSessionDuration(document, startedAt, setElapsed)
  }, [startedAt])
  const value = startedAt == null ? label : elapsed
  return value ? <span style={{ marginLeft: '8px', color: 'var(--label)' }}>({value})</span> : null
}

export function SessionControls({
  enabled = true,
  targetLanguage,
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
  sessionStartedAt,
  onStart,
  onStop,
  lastTranscriptPath,
  summaryText,
  isSummarizing,
  onGenerateSummary,
  onSetStatus,
  sessions
}: SessionControlsProps): React.JSX.Element {
  // Only the main process decides whether policy and model availability allow startup.
  const managedRefusal = status === 'Error: Your managed translation engine does not support Cantonese captions.'
  const statusText = managedRefusal ? ({
    en: 'The managed translator does not support Cantonese captions. Contact your administrator.',
    'zh-TW': '指定的翻譯器不支援廣東話字幕，請聯絡管理員。',
    'zh-CN': '指定的翻译器不支持粤语字幕，请联系管理员。',
    ja: '指定の翻訳エンジンは広東語の字幕に対応していません。管理者にお問い合わせください。',
    ko: '지정된 번역기는 광둥어 자막을 지원하지 않습니다. 관리자에게 문의하세요.'
  })[uiLocale()] : t(status)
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
        disabled={isStarting || (enabled && !isRunning && targetLanguage !== 'yue' && (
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
        <span>{statusText}</span>
        <SessionDuration key={sessionStartedAt ?? 'idle'} startedAt={sessionStartedAt} label={sessionDuration} />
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
