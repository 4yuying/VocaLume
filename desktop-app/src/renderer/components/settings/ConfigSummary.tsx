import { t } from '../../ui-language'
import React from 'react'
import {
  LANGUAGE_LABELS,
  getEngineDisplayName,
  getSttDisplayName
} from './shared'
import type {
  EngineMode,
  Language,
  SourceLanguage,
  SttEngineType,
  WhisperVariantType
} from './shared'

interface ConfigSummaryProps {
  sttEngine: SttEngineType
  whisperVariant: WhisperVariantType
  engineMode: EngineMode
  sourceLanguage: SourceLanguage
  targetLanguage: Language
  gpuInfo: { hasGpu: boolean; gpuNames: string[] } | null
}

export function ConfigSummary({
  sttEngine,
  whisperVariant,
  engineMode,
  sourceLanguage,
  targetLanguage,
  gpuInfo
}: ConfigSummaryProps): React.JSX.Element {
  const src = sourceLanguage === 'auto' ? 'Auto-detect' : sourceLanguage === 'yue' ? 'Cantonese' : LANGUAGE_LABELS[sourceLanguage]
  const tgt = targetLanguage === 'yue' ? 'Spoken Cantonese' : LANGUAGE_LABELS[targetLanguage]

  return (
    <div className="model-summary" style={{
      background: 'var(--inset)',
      borderRadius: '5px',
      padding: '10px 14px',
      marginBottom: '16px',
      fontSize: '0.75rem',
      color: 'var(--label)'
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
        <span>{t("Speech Recognition")}</span>
        <span style={{ color: 'var(--text)' }}>{t(getSttDisplayName(sttEngine, whisperVariant))}</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>{t("Translation")}</span>
        <span style={{ color: 'var(--text)' }}>{targetLanguage === 'yue' ? 'Hy-MT3 1.8B' : t(getEngineDisplayName(engineMode))}</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '4px' }}>
        <span>{t("Language")}</span>
        <span style={{ color: 'var(--text)' }}>{t(src)} → {t(tgt)}</span>
      </div>
      {gpuInfo && (
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '4px' }}>
          <span>GPU</span>
          <span style={{ color: gpuInfo.hasGpu ? 'var(--ok)' : 'var(--warning)' }}>
            {gpuInfo.hasGpu ? gpuInfo.gpuNames.join(', ') : t("Not detected")}
          </span>
        </div>
      )}
    </div>
  )
}
