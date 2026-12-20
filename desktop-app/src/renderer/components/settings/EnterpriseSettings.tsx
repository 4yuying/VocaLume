import { FittingSelect } from './FittingSelect'
import { t } from '../../ui-language'
import React, { useEffect, useState } from 'react'
import { Section } from './Section'
import { selectStyle } from './shared'

interface MdmConfig {
  lockedEngine: string | null
  lockedSttEngine: string | null
  telemetryDisabled: boolean
  hasManagedApiKey: boolean
  hasManagedDeeplApiKey: boolean
  hasManagedGeminiApiKey: boolean
  hasManagedMicrosoftApiKey: boolean
  managedMicrosoftRegion: string | null
  organizationName: string | null
  autoUpdateDisabled: boolean
}

interface UsageSummary {
  totalSessions: number
  totalDurationMs: number
  totalCharacters: number
  averageSessionDurationMs: number
  engineBreakdown: Record<string, number>
}

interface TelemetryState {
  consent: boolean
  consentShown: boolean
  mdmDisabled: boolean
}

interface Props {
  disabled: boolean
}

function formatDuration(ms: number): string {
  if (ms < 60000) return `${Math.round(ms / 1000)}s`
  if (ms < 3600000) return `${Math.round(ms / 60000)}m`
  const h = Math.floor(ms / 3600000)
  const m = Math.round((ms % 3600000) / 60000)
  return `${h}h ${m}m`
}

export function EnterpriseSettings({ disabled }: Props): React.JSX.Element {
  const [mdmConfig, setMdmConfig] = useState<MdmConfig | null>(null)
  const [usage, setUsage] = useState<UsageSummary | null>(null)
  const [telemetry, setTelemetry] = useState<TelemetryState | null>(null)
  const [usagePeriod, setUsagePeriod] = useState(30)

  useEffect(() => {
    window.api.enterpriseGetMdmConfig().then(setMdmConfig).catch((err: unknown) => {
      const e = err instanceof Error ? err : new Error(String(err))
      console.warn('[enterprise] Failed to load MDM config:', e.message)
    })
    window.api.enterpriseGetTelemetryConsent().then(setTelemetry).catch((err: unknown) => {
      const e = err instanceof Error ? err : new Error(String(err))
      console.warn('[enterprise] Failed to load telemetry consent:', e.message)
    })
  }, [])

  useEffect(() => {
    window.api.enterpriseGetUsageSummary(usagePeriod).then((data) => {
      if (!('error' in data)) setUsage(data)
    }).catch((err: unknown) => {
      const e = err instanceof Error ? err : new Error(String(err))
      console.warn('[enterprise] Failed to load usage summary:', e.message)
    })
  }, [usagePeriod])

  const handleTelemetryToggle = async (): Promise<void> => {
    if (!telemetry || telemetry.mdmDisabled) return
    const newConsent = !telemetry.consent
    const result = await window.api.enterpriseSetTelemetryConsent(newConsent)
    if (result.success) {
      setTelemetry({ ...telemetry, consent: newConsent, consentShown: true })
    }
  }

  return (
    <>
      {/* MDM / Organization info */}
      {mdmConfig?.organizationName && (
        <Section label={t("Organization")}>
          <div style={infoBoxStyle}>
            <span style={orgNameStyle}>{mdmConfig.organizationName}</span>
            <span style={managedBadgeStyle}>{t("Managed")}</span>
          </div>
          {mdmConfig.lockedEngine && (
            <div style={infoLineStyle}>{t("Translation engine locked to:")} <strong>{mdmConfig.lockedEngine}</strong>
            </div>
          )}
          {mdmConfig.lockedSttEngine && (
            <div style={infoLineStyle}>{t("STT engine locked to:")} <strong>{mdmConfig.lockedSttEngine}</strong>
            </div>
          )}
          {mdmConfig.hasManagedApiKey && (
            <div style={infoLineStyle}>{t("Google API key provided by organization")}</div>
          )}
          {mdmConfig.hasManagedDeeplApiKey && (
            <div style={infoLineStyle}>{t("DeepL API key provided by organization")}</div>
          )}
          {mdmConfig.hasManagedGeminiApiKey && (
            <div style={infoLineStyle}>{t("Gemini API key provided by organization")}</div>
          )}
          {mdmConfig.hasManagedMicrosoftApiKey && (
            <div style={infoLineStyle}>{t("Microsoft Translator API key provided by organization")} {mdmConfig.managedMicrosoftRegion && (
                <> {t("(region:")} <strong>{mdmConfig.managedMicrosoftRegion}</strong>)</>
              )}
            </div>
          )}
          {mdmConfig.autoUpdateDisabled && (
            <div style={infoLineStyle}>{t("Auto-updates managed by organization")}</div>
          )}
        </Section>
      )}

      {/* Usage Analytics */}
      <Section label={t("Usage Analytics")}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
          <label htmlFor="usage-period-select" style={{ fontSize: '0.75rem', color: 'var(--label)' }}>{t("Period:")}</label>
          <FittingSelect
            id="usage-period-select"
            style={{ ...selectStyle, width: 'auto', padding: '4px 8px', fontSize: '0.75rem' }}
            value={usagePeriod}
            onChange={(e) => setUsagePeriod(Number(e.target.value))}
            disabled={disabled}
          >
            <option value={7}>{t("Last 7 days")}</option>
            <option value={30}>{t("Last 30 days")}</option>
            <option value={90}>{t("Last 90 days")}</option>
          </FittingSelect>
        </div>

        {usage ? (
          <div style={statsGridStyle}>
            <div style={statCardStyle}>
              <div style={statValueStyle}>{usage.totalSessions}</div>
              <div style={statLabelStyle}>{t("Sessions")}</div>
            </div>
            <div style={statCardStyle}>
              <div style={statValueStyle}>{formatDuration(usage.totalDurationMs)}</div>
              <div style={statLabelStyle}>{t("Total Time")}</div>
            </div>
            <div style={statCardStyle}>
              <div style={statValueStyle}>{usage.totalCharacters.toLocaleString()}</div>
              <div style={statLabelStyle}>{t("Characters")}</div>
            </div>
            <div style={statCardStyle}>
              <div style={statValueStyle}>{formatDuration(usage.averageSessionDurationMs)}</div>
              <div style={statLabelStyle}>{t("Avg Session")}</div>
            </div>
          </div>
        ) : (
          <div style={{ fontSize: '0.75rem', color: 'var(--dim)' }}>{t("Loading usage data...")}</div>
        )}

        {usage && Object.keys(usage.engineBreakdown).length > 0 && (
          <div style={{ marginTop: '8px' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--dim)', marginBottom: '4px' }}>{t("Engine Usage")}</div>
            {Object.entries(usage.engineBreakdown)
              .sort(([, a], [, b]) => b - a)
              .map(([engine, count]) => (
                <div key={engine} style={engineBarStyle}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--label)', minWidth: '120px' }}>{engine}</span>
                  <div style={barContainerStyle}>
                    <div style={{
                      ...barFillStyle,
                      width: `${Math.round((count / usage.totalSessions) * 100)}%`
                    }} />
                  </div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--dim)', minWidth: '30px', textAlign: 'right' }}>{count}</span>
                </div>
              ))}
          </div>
        )}
      </Section>

      {/* Telemetry Consent */}
      <Section label={t("Telemetry")}>
        <label style={checkboxLabelStyle}>
          <input
            type="checkbox"
            checked={telemetry?.consent ?? false}
            onChange={handleTelemetryToggle}
            disabled={disabled || telemetry?.mdmDisabled === true}
          />
          <span>{t("Send anonymous usage statistics to help improve the app")}</span>
        </label>
        {telemetry?.mdmDisabled && (
          <div style={mdmNoticeStyle}>{t("Telemetry is disabled by your organization's policy.")} </div>
        )}
        <div className="settings-description" style={telemetryInfoStyle}>{t("Data collected (when enabled): session count, duration, engine type, language pairs. No audio, text content, or personal information is ever collected.")} </div>
      </Section>
    </>
  )
}

const infoBoxStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  padding: '8px 12px',
  background: 'var(--inset)',
  borderRadius: '6px',
  marginBottom: '6px'
}

const orgNameStyle: React.CSSProperties = {
  fontSize: '0.875rem',
  fontWeight: 600,
  color: 'var(--text)'
}

const managedBadgeStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  fontWeight: 600,
  color: 'var(--link)',
  background: 'var(--inset)',
  padding: '2px 6px',
  borderRadius: '4px',
  textTransform: 'uppercase',
  letterSpacing: '0.05em'
}

const infoLineStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  color: 'var(--label)',
  padding: '2px 12px'
}

const statsGridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(2, 1fr)',
  gap: '8px'
}

const statCardStyle: React.CSSProperties = {
  padding: '10px',
  background: 'var(--inset)',
  borderRadius: '6px',
  textAlign: 'center'
}

const statValueStyle: React.CSSProperties = {
  fontSize: '1.125rem',
  fontWeight: 700,
  color: 'var(--text)'
}

const statLabelStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  color: 'var(--dim)',
  marginTop: '2px'
}

const engineBarStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  padding: '3px 0'
}

const barContainerStyle: React.CSSProperties = {
  flex: 1,
  height: '6px',
  background: 'var(--inset)',
  borderRadius: '3px',
  overflow: 'hidden'
}

const barFillStyle: React.CSSProperties = {
  height: '100%',
  background: 'var(--primary)',
  borderRadius: '3px',
  transition: 'width 0.3s ease'
}

const checkboxLabelStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: '8px',
  fontSize: '0.8125rem',
  color: 'var(--text)',
  cursor: 'pointer',
  padding: '4px 0'
}

const mdmNoticeStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  color: 'var(--warning)',
  padding: '4px 0',
  fontStyle: 'italic'
}

const telemetryInfoStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  color: 'var(--dim)',
  marginTop: '6px',
  lineHeight: '1.4'
}
