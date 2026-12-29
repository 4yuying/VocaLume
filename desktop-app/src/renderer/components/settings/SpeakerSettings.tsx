import { t } from '../../ui-language'
import React from 'react'
import { Section } from './Section'

interface SpeakerSettingsProps {
  speakerDiarizationEnabled: boolean
  onSpeakerDiarizationEnabledChange: (v: boolean) => void
  available: boolean
  platform: string
  disabled: boolean
}

/**
 * Speaker diarization settings panel (#549).
 * Uses local speaker models on macOS and Windows.
 */
export function SpeakerSettings({
  speakerDiarizationEnabled,
  onSpeakerDiarizationEnabledChange,
  available,
  platform,
  disabled
}: SpeakerSettingsProps): React.JSX.Element | null {
  if (!available) return null

  return (
    <Section label={t("Speaker Diarization")}>
      <label style={{
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        fontSize: '0.8125rem',
        color: 'var(--text)',
        cursor: 'pointer'
      }}>
        <input
          type="checkbox"
          checked={speakerDiarizationEnabled}
          onChange={(e) => onSpeakerDiarizationEnabledChange(e.target.checked)}
          disabled={disabled}
          style={{ width: '16px', height: '16px', flexShrink: 0 }}
        />{t("Enable speaker identification")} </label>
      <div style={{ marginTop: '4px', fontSize: '0.75rem', color: 'var(--label)' }}>{platform === 'win32'
        ? t('Identifies speakers locally. Color-coded labels appear on completed subtitles. Downloads about 28 MB on first use.')
        : t("Identifies speakers via FluidAudio (CoreML). Color-coded labels appear on subtitles. Downloads about 32 MB of model data. Speaker labels are estimates.")} </div>
    </Section>
  )
}
