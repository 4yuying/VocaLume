import { word } from './model-words'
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

// Match the live capture branch of useSettingsState and buildEngineConfig.
// The first toggle owns the decision even if its service is unavailable.
export function liveAudioNotice(enabled: boolean, target: Language, cloud: {
  cloudRealtimeEnabled: boolean; hasOpenaiKey: boolean
  geminiLiveEnabled: boolean; hasGeminiLiveKey: boolean
}): string {
  if (!enabled || target === 'yue') return ''
  const provider = cloud.cloudRealtimeEnabled ? (cloud.hasOpenaiKey ? 'OpenAI' : '')
    : cloud.geminiLiveEnabled && cloud.hasGeminiLiveKey ? 'Gemini Live' : ''
  return provider ? word('liveAudio').replace('{provider}', provider) : ''
}

interface ConfigSummaryProps {
  speechChoice?: string
  sttEngine: SttEngineType
  whisperVariant: WhisperVariantType
  engineMode: EngineMode
  sourceLanguage: SourceLanguage
  targetLanguage: Language
  gpuInfo: { hasGpu: boolean; gpuNames: string[] } | null
}

export function ConfigSummary({
  speechChoice,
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
    <div className="model-summary">
      <div>
        <span>{t("Speech Recognition")}</span>
        <span style={{ color: 'var(--text)' }}>{speechChoice ?? t(getSttDisplayName(sttEngine, whisperVariant))}</span>
      </div>
      <div>
        <span>{t("Translation")}</span>
        <span style={{ color: 'var(--text)' }}>{targetLanguage === 'yue' ? 'Hy-MT3 1.8B' : t(getEngineDisplayName(engineMode))}</span>
      </div>
      <div>
        <span>{t("Language")}</span>
        <span style={{ color: 'var(--text)' }}>{sourceLanguage === 'zh' ? word('zh') : t(src)} → {t(tgt)}</span>
      </div>
      {gpuInfo && (
        <div>
          <span>GPU</span>
          <span style={{ color: gpuInfo.hasGpu ? 'var(--ok)' : 'var(--warning)' }}>
            {gpuInfo.hasGpu ? gpuInfo.gpuNames.join(', ') : t("Not detected")}
          </span>
        </div>
      )}
    </div>
  )
}
