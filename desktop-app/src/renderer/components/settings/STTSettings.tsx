import { FittingSelect } from './FittingSelect'
import { resolveMacSpeechEngine, resolveSpeechEngine, type MacEngineAvailability } from '../../../engine-selection'
import type { ModelStatus } from '../../../model-catalog'
import { t } from '../../ui-language'
import React from 'react'
import { Section } from './Section'
import { selectStyle } from './shared'
import type { SttEngineType, WhisperVariantType, SourceLanguage } from './shared'

interface STTSettingsProps {
  modelAssigned?: boolean
  windowsJapanese?: ModelStatus['windowsJapanese']
  sttEngine: SttEngineType
  onSttEngineChange: (v: SttEngineType) => void
  whisperVariant: WhisperVariantType
  onWhisperVariantChange: (v: WhisperVariantType) => void
  platform: string
  macEngines: MacEngineAvailability | null
  disabled: boolean
  sourceLanguage: SourceLanguage
  draftSttEnabled: boolean
  onDraftSttEnabledChange: (v: boolean) => void
}

export function resolveSettingsSpeechEngine(source: SourceLanguage, engine: SttEngineType, platform: string,
  mac: MacEngineAvailability | null, windowsJapanese?: ModelStatus['windowsJapanese']): SttEngineType {
  if (platform === 'win32' && source === 'ja' && windowsJapanese === 'sensevoice-sherpa') return windowsJapanese
  return mac ? resolveMacSpeechEngine(source, engine, mac)
    : resolveSpeechEngine(source, engine, platform === 'win32' && windowsJapanese === 'haas-ja-fast', 'whisper-local',
      platform === 'win32' || platform === 'linux' ? 'korean-zipformer' : 'sensevoice-sherpa')
}

export function STTSettings({
  modelAssigned,
  windowsJapanese,
  sttEngine,
  onSttEngineChange,
  whisperVariant,
  onWhisperVariantChange,
  platform,
  macEngines,
  disabled,
  sourceLanguage,
  draftSttEnabled,
  onDraftSttEnabledChange
}: STTSettingsProps): React.JSX.Element {
  // Kotoba-Whisper outputs JA only — show when source is JA or auto, on Apple Silicon
  const showKotobaWhisper = macEngines?.appleSilicon && (sourceLanguage === 'ja' || sourceLanguage === 'auto')

  const route = (engine: SttEngineType) => resolveSettingsSpeechEngine(sourceLanguage, engine, platform, macEngines, windowsJapanese)
  const effectiveEngine = route(sttEngine)
  const usesHaas = effectiveEngine.startsWith('haas-ja-')
  const hasLanguageDefault = /^(zh|yue|en|ko)(?:-|$)/i.test(sourceLanguage)
  const automaticEngine = (usesHaas && platform !== 'win32') || hasLanguageDefault || (macEngines?.appleSilicon && sourceLanguage === 'ja')

  const engineControls = !modelAssigned && (
    <Section label={t("Speech Recognition")} helpText={t("Choose a speech recognition engine. Whisper Local is recommended for most users.")}>
      <FittingSelect
        value={effectiveEngine}
        onChange={(e) => onSttEngineChange(e.target.value as SttEngineType)}
        style={selectStyle}
        disabled={disabled || automaticEngine}
        aria-label={t("STT engine")}
      >
        {sourceLanguage === 'ja' && route('haas-ja-fast') === 'haas-ja-fast' && <>
          <option value="haas-ja-recommended">Haas-ja · {t("Recommended")}</option>
          <option value="haas-ja-fast">Haas-ja · {t("Fastest recognition")}</option>
        </>}
        {macEngines?.appleSpeech && (
          <option value="apple-speech-transcriber">{t("Apple Speech (Zero Setup, macOS 26+)")}</option>
        )}
        {showKotobaWhisper && (
          <option value="kotoba-whisper">{t("Kotoba-Whisper v2.0 (JA-optimized, Apple Silicon)")}</option>
        )}
        {route('sensevoice-sherpa') === 'sensevoice-sherpa' && (
          <option value="sensevoice-sherpa">{t("SenseVoice Small (Offline)")}</option>
        )}
        {route('korean-zipformer') === 'korean-zipformer' && (
          <option value="korean-zipformer">{t("Korean Zipformer 174M (Offline)")}</option>
        )}
        {macEngines?.qwenAsr && (
          <option value="qwen3-asr">Qwen3-ASR 0.6B · Apple Silicon</option>
        )}
        {macEngines?.appleSilicon && (
          <option value="mlx-whisper">{t("mlx-whisper (Apple Silicon, recommended)")}</option>
        )}
        {route('whisper-local') === 'whisper-local' && (
          <option value="whisper-local">{t("Whisper (whisper.cpp)")}</option>
        )}
      </FittingSelect>
      {usesHaas && <label>
        <input type="checkbox" disabled={disabled} checked={effectiveEngine === 'haas-ja-recommended'}
          onChange={event => onSttEngineChange(event.target.checked ? 'haas-ja-recommended' : 'haas-ja-fast')} />
        {t("Use limited phrase hints")}
      </label>}
      {effectiveEngine === 'whisper-local' && (
        <div style={{ marginTop: '8px' }}>
          <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--label)', marginBottom: '4px' }}>{t("Whisper Model")} </div>
          <FittingSelect
            value={whisperVariant}
            onChange={(e) => onWhisperVariantChange(e.target.value as WhisperVariantType)}
            style={selectStyle}
            disabled={disabled}
            aria-label={t("Whisper model variant")}
          >
            <option value="kotoba-v2.0">{t("Kotoba Whisper v2.0 (Japanese-optimized, ~540MB)")}</option>
            <option value="large-v3-turbo">{t("Large v3 Turbo (Multilingual, 6x faster, ~600MB)")}</option>
            {whisperVariant === 'distil-large-v3' && <option value="distil-large-v3">{t("Distil Large v3 (5x faster, ~1.5GB)")}</option>}
            {whisperVariant === 'small' && <option value="small">{t("Small (Fast mode, ~466MB)")}</option>}
            <option value="base">{t("Base (Fastest mode, ~142MB)")}</option>
          </FittingSelect>
          {whisperVariant === 'small' && (
            <div className="settings-description" style={{ marginTop: '4px', fontSize: '0.75rem', color: 'var(--warning)' }}>{t("Fast mode: lower latency (~1-2s) but reduced accuracy. Good for real-time with acceptable quality.")} </div>
          )}
          {whisperVariant === 'base' && (
            <div className="settings-description" style={{ marginTop: '4px', fontSize: '0.75rem', color: 'var(--warning)' }}>{t("Fastest mode: minimal latency (<1s) but significantly lower accuracy. Best for speed-critical use cases.")} </div>
          )}
        </div>
      )}
      {showKotobaWhisper && effectiveEngine === 'kotoba-whisper' && sourceLanguage !== 'ja' && (
        <p className="settings-notice">{t("Warning: this model only outputs Japanese. Set source language to JA for best results.")}</p>
      )}
      {macEngines?.qwenAsr && effectiveEngine === 'qwen3-asr' && (
        <div style={{ marginTop: '4px', fontSize: '0.75rem', color: 'var(--label)' }}>{t("Qwen3-ASR 0.6B: JA CER 6.8%, EN WER 1.9% — best combined JA+EN accuracy. Requires")}{' '}
          <span style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>{t("speech-swift")}</span>
          {' '}(
          <span style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>{t("brew tap soniqo/speech https://github.com/soniqo/speech-swift && brew install speech")} </span>{t("). Model (~600MB) auto-downloads on first use.")} <div style={{ marginTop: '2px', color: 'var(--warning)' }}>{t("Latency: ~2.2s per chunk (65% slower than MLX Whisper ~1.3s). Best for accuracy over speed.")} </div>
        </div>
      )}
      {macEngines?.appleSpeech && effectiveEngine === 'apple-speech-transcriber' && (
        <div style={{ marginTop: '4px', fontSize: '0.75rem', color: 'var(--label)' }}>{t("Apple SpeechTranscriber: zero model management, ANE-optimized, 2.2x faster than Whisper Turbo. 40+ languages. Requires")}{' '}
          <span style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>{t("apple-stt")}</span>
          {' '}{t("CLI (")} <span style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>{t("cd scripts/apple-stt && swift build -c release && cp .build/release/apple-stt /opt/homebrew/bin/")} </span>
          ).
        </div>
      )}
    </Section>
  )
  return <>
      {engineControls}
      {(sourceLanguage === 'ja' || sourceLanguage === 'auto' || draftSttEnabled) && (
        <div style={{ marginTop: '12px', borderTop: '1px solid var(--active)', paddingTop: '10px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.8125rem', color: 'var(--text)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={draftSttEnabled}
              onChange={(e) => onDraftSttEnabledChange(e.target.checked)}
              disabled={disabled}
              style={{ width: '16px', height: '16px', flexShrink: 0 }}
            />{t("Fast interim results (Moonshine Tiny JA)")} </label>
          {draftSttEnabled && <p className="settings-notice">{t("Shows an early Japanese draft while the primary recognizer prepares the result. Experimental: uses extra memory and may revise words.")}</p>}
          {draftSttEnabled && sourceLanguage !== 'ja' && (
            <div style={{ marginTop: '2px', fontSize: '0.75rem', color: 'var(--warning)' }}>{t("Warning: draft STT outputs Japanese only. Non-JA audio will produce incorrect interim results.")} </div>
          )}
        </div>
      )}
  </>
}
