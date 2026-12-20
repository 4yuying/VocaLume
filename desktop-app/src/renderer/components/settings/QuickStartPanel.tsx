import { FittingSelect } from './FittingSelect'
import { t } from '../../ui-language'
import React, { useEffect, useState } from 'react'
import {
  LANGUAGE_LABELS,
  selectStyle,
  buttonStyle,
  errorContainerStyle
} from './shared'
import type { Language, SourceLanguage } from './shared'

interface QuickStartPanelProps {
  onSetupComplete: () => void
}

interface Recommendation {
  sttEngine: string
  translationEngine: string
  whisperVariant: string
  downloads: Array<{ type: string; filename: string; url: string; sizeMB: number; label: string }>
  totalDownloadMB: number
  needsDownload: boolean
  fallbackEngine: string | null
  reason: string
}

interface SystemInfo {
  platform: string
  totalMemoryMB: number
  gpuInfo: { hasGpu: boolean; gpuNames: string[] }
}

type SetupPhase = 'loading' | 'ready' | 'applying' | 'done'

export function QuickStartPanel({ onSetupComplete }: QuickStartPanelProps): React.JSX.Element {
  const [phase, setPhase] = useState<SetupPhase>('loading')
  const [recommendation, setRecommendation] = useState<Recommendation | null>(null)
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null)
  const [sourceLanguage, setSourceLanguage] = useState<SourceLanguage>('auto')
  const [targetLanguage, setTargetLanguage] = useState<Language>('en')
  const [error, setError] = useState<string | null>(null)
  const legacyWindowsTranslation = systemInfo?.platform === 'win32' &&
    ['offline-opus', 'offline-lfm2'].includes(recommendation?.translationEngine ?? '')

  // Load hardware recommendation on mount
  useEffect(() => {
    Promise.all([
      window.api.quickStartRecommend(),
      window.api.quickStartSystemInfo()
    ]).then(([rec, info]) => {
      setRecommendation(rec)
      setSystemInfo(info)
      setPhase('ready')
    }).catch((err) => {
      setError(`Failed to detect hardware: ${err instanceof Error ? err.message : String(err)}`)
      setPhase('ready')
    })
  }, [])

  const handleStart = async (): Promise<void> => {
    if (!recommendation) return
    setPhase('applying')
    try {
      await window.api.quickStartApply({
        sourceLanguage,
        targetLanguage,
        recommendation
      })
      setPhase('done')
      onSetupComplete()
    } catch (err) {
      setError(`Setup failed: ${err instanceof Error ? err.message : String(err)}`)
      setPhase('ready')
    }
  }

  const handleSkip = async (): Promise<void> => {
    await window.api.quickStartSkip()
    onSetupComplete()
  }

  if (phase === 'loading') {
    return (
      <div style={panelStyle}>
        <div style={headerStyle}>
          <h2 style={titleStyle}>{t("Quick Start")}</h2>
          <p style={subtitleStyle}>{t("Detecting your hardware...")}</p>
        </div>
        <div style={spinnerContainerStyle}>
          <style>{"@keyframes spin { to { transform: rotate(360deg) } }"}</style>
          <div role="status" aria-label={t("Loading")}>
            <div style={spinnerStyle} />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div style={panelStyle}>
      <div style={headerStyle}>
        <h2 style={titleStyle}>{t("Quick Start")}</h2>
        <p style={subtitleStyle}>{t("Set up live translation in one click. We've detected your hardware and selected the best engines.")} </p>
      </div>

      {error && (
        <div role="alert" style={errorContainerStyle}>{t(error)}</div>
      )}

      {/* Hardware info */}
      {systemInfo && (
        <div style={infoCardStyle}>
          <div style={infoRowStyle}>
            <span style={infoLabelStyle}>{t("Platform")}</span>
            <span style={infoValueStyle}>
              {systemInfo.platform === 'darwin' ? t("macOS") : systemInfo.platform === 'win32' ? t("Windows") : systemInfo.platform}
            </span>
          </div>
          <div style={infoRowStyle}>
            <span style={infoLabelStyle}>{t("Memory")}</span>
            <span style={infoValueStyle}>{Math.round(systemInfo.totalMemoryMB / 1024)}GB</span>
          </div>
          <div style={infoRowStyle}>
            <span style={infoLabelStyle}>GPU</span>
            <span style={{ color: systemInfo.gpuInfo.hasGpu ? 'var(--ok)' : 'var(--warning)', fontSize: '0.75rem' }}>
              {systemInfo.gpuInfo.hasGpu ? systemInfo.gpuInfo.gpuNames.join(', ') : t("Not detected")}
            </span>
          </div>
        </div>
      )}

      {/* Recommendation */}
      {recommendation && (
        <div style={infoCardStyle}>
          <div style={{ fontSize: '0.75rem', color: 'var(--label)', textTransform: 'uppercase' as const, letterSpacing: '0.05em', marginBottom: '8px', fontWeight: 600 }}>{t("Recommended Configuration")} </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--label)', marginBottom: '8px', lineHeight: '1.5' }}>
            {legacyWindowsTranslation
              ? t('Setup prepares the speech model for this PC. You can select the translation engine in Settings.')
              : recommendation.reason}
          </div>
          {recommendation.needsDownload && (
            <div style={downloadInfoStyle}>
              <span style={{ fontSize: '0.75rem' }}>
                {recommendation.downloads.length} {t("model")}{recommendation.downloads.length > 1 ? 's' : ''} {t("to download")} </span>
              <span style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                {recommendation.totalDownloadMB >= 1024
                  ? t("{0}GB", [(recommendation.totalDownloadMB / 1024).toFixed(1)])
                  : t("{0}MB", [recommendation.totalDownloadMB])
                }
              </span>
            </div>
          )}
          {!legacyWindowsTranslation && recommendation.needsDownload && recommendation.fallbackEngine && (
            <div style={{ fontSize: '0.75rem', color: 'var(--label)', marginTop: '6px' }}>{t("Translation will start immediately using a lightweight fallback while models download.")} </div>
          )}
        </div>
      )}

      {/* Language selection */}
      <div style={{ marginBottom: '16px' }}>
        <div style={sectionLabelStyle}>{t("Language")}</div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <div style={{ flex: 1 }}>
            <label style={fieldLabelStyle}>{t("Source")}</label>
            <FittingSelect
              value={sourceLanguage}
              onChange={(e) => {
                const source = e.target.value as SourceLanguage
                setSourceLanguage(source)
                if (source === 'yue' && targetLanguage === 'yue') setTargetLanguage('zh')
              }}
              style={selectStyle}
              disabled={phase === 'applying'}
            >
              <option value="auto">{t("Auto-detect")}</option>
              <option value="yue">{t("Cantonese")}</option>
              {Object.entries(LANGUAGE_LABELS).filter(([code]) => code !== 'yue').map(([code, label]) => (
                <option key={code} value={code}>{t(label)}</option>
              ))}
            </FittingSelect>
          </div>
          <div style={{ flex: 0, display: 'flex', alignItems: 'flex-end', paddingBottom: '8px', color: 'var(--label)' }}>
            →
          </div>
          <div style={{ flex: 1 }}>
            <label style={fieldLabelStyle}>{t("Target")}</label>
            <FittingSelect
              value={targetLanguage}
              onChange={(e) => {
                const target = e.target.value as Language
                setTargetLanguage(target)
                if (target === 'yue' && sourceLanguage === 'yue') setSourceLanguage('auto')
              }}
              style={selectStyle}
              disabled={phase === 'applying'}
            >
              {Object.entries(LANGUAGE_LABELS).map(([code, label]) => (
                <option key={code} value={code}>{code === 'yue' ? t("Spoken Cantonese") + ' · Hy-MT3' : t(label)}</option>
              ))}
            </FittingSelect>
          </div>
        </div>
      </div>

      {/* Action buttons */}
      <button
        onClick={handleStart}
        disabled={phase === 'applying' || !recommendation}
        style={{
          ...buttonStyle,
          background: phase === 'applying' ? 'var(--active)' : 'var(--primary)',
          opacity: phase === 'applying' ? 0.7 : 1
        }}
      >
        {phase === 'applying' ? t("Setting up...") : t("Start Translating")}
      </button>

      <button
        onClick={handleSkip}
        disabled={phase === 'applying'}
        style={skipButtonStyle}
      >{t("Skip — I'll configure manually")} </button>
    </div>
  )
}

// --- Styles ---

const panelStyle: React.CSSProperties = {
  padding: '20px',
  marginBottom: '16px'
}

const headerStyle: React.CSSProperties = {
  marginBottom: '20px'
}

const titleStyle: React.CSSProperties = {
  fontSize: '1.25rem',
  fontWeight: 700,
  color: 'var(--text)',
  marginBottom: '6px',
  letterSpacing: '-0.02em'
}

const subtitleStyle: React.CSSProperties = {
  fontSize: '0.8125rem',
  color: 'var(--label)',
  lineHeight: '1.5'
}

const infoCardStyle: React.CSSProperties = {
  background: 'var(--inset)',
  borderRadius: '5px',
  padding: '12px 14px',
  marginBottom: '16px'
}

const infoRowStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  padding: '3px 0'
}

const infoLabelStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  color: 'var(--label)'
}

const infoValueStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  color: 'var(--text)'
}

const downloadInfoStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  background: 'var(--canvas)',
  borderRadius: '6px',
  padding: '8px 10px',
  color: 'var(--warning)'
}

const sectionLabelStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  fontWeight: 600,
  color: 'var(--label)',
  textTransform: 'uppercase',
  letterSpacing: '0.05em',
  marginBottom: '8px'
}

const fieldLabelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '0.75rem',
  color: 'var(--label)',
  marginBottom: '4px'
}

const skipButtonStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px',
  fontSize: '0.8125rem',
  fontWeight: 500,
  border: 'none',
  borderRadius: '5px',
  cursor: 'pointer',
  color: 'var(--label)',
  background: 'transparent',
  marginTop: '8px'
}

const spinnerContainerStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'center',
  padding: '32px 0'
}

const spinnerStyle: React.CSSProperties = {
  width: '24px',
  height: '24px',
  border: '2px solid var(--active)',
  borderTopColor: 'var(--primary)',
  borderRadius: '50%',
  animation: 'spin 0.8s linear infinite'
}

