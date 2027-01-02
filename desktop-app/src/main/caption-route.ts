import { canRewriteCantonese } from '../engine-selection'
import type { EngineConfig, SourceLanguage, TranslationResult } from '../engines/types'
import { modelNames, profileFor, whisperChoices, type SpeechModel, type SpeechSelections } from '../model-catalog'

export function captionSessionLabel(config: EngineConfig): string {
  if (config.mode === 'e2e') {
    if (config.e2eEngineId === 'cloud-realtime-e2e') return 'Cloud Realtime (gpt-realtime-translate)'
    if (config.e2eEngineId === 'gemini-live-e2e') return 'Cloud Realtime (Gemini Live)'
    return `E2E (${config.e2eEngineId})`
  }
  const speech = config.selectedSpeech ? modelNames[config.selectedSpeech] : config.sttEngineId
  return `Cascade (${speech} + ${config.translatorEngineId})`
}

// Keep the recognizer tag for alignment and revisions, but label explicit
// Cantonese in the transcript and overlay just as in shared browser captions.
export function captionForDisplay(result: TranslationResult, source?: SourceLanguage, selected?: SpeechModel): TranslationResult {
  return source === 'yue' && result.sourceLanguage === 'zh' && selected !== 'qasr'
    ? { ...result, sourceLanguage: 'yue' } : result
}

// SenseVoice and Whisper report Cantonese as zh. A zh-to-zh cue would
// otherwise be copied as a completed translation without calling the translator.
export function missingCantoneseRewrite(source: string, target: string,
  config: Pick<EngineConfig, 'mode' | 'selectedSpeech' | 'translatorEngineId'>, translator = config.translatorEngineId): boolean {
  return source === 'yue' && target === 'zh' && config.mode === 'cascade' &&
    config.selectedSpeech !== 'qasr' && translator !== 'transcription-only' && !canRewriteCantonese(translator)
}

export function isPrivateSpeechId(id: unknown): boolean {
  return id === 'speech-qwen3' || id === 'qasr'
}

export function requiresQasrRestart(saved: SpeechSelections | undefined, current: string, next: string, active?: SpeechModel): boolean {
  return current !== next && (active === 'qasr' || profileFor(saved, current) === 'qasr' || profileFor(saved, next) === 'qasr')
}

export interface CaptionPair { source: string; target: string }

export function changedCaptionRoute(current: CaptionPair, next: CaptionPair,
  active?: SpeechModel, selected?: SpeechModel): boolean {
  return active !== selected || current.source !== next.source || current.target !== next.target
}

// MDM chooses the engine. Do not resurrect a saved per-language override under a lock.
export function managedSpeech(source: string, lock: string, variant: unknown): SpeechModel | undefined {
  // A managed engine bypasses automatic language routing, including on a browser restart.
  const japaneseOnly = lock === 'haas-ja-fast' || lock === 'haas-ja-recommended' || lock === 'kotoba-whisper' ||
    (lock === 'whisper-local' && (!variant || variant === whisperChoices.kotoba))
  if ((japaneseOnly && ['zh', 'en', 'ko'].includes(source)) ||
      (lock === 'korean-zipformer' && ['zh', 'en', 'ja'].includes(source))) {
    throw new Error('管理設定指定的語音模型缺檔或本機不支援，請聯絡管理員。')
  }
  if (source !== 'yue' || lock === 'sensevoice-sherpa') return
  if (lock === 'whisper-local' && variant === whisperChoices.turbo) return 'turbo'
  throw new Error('管理設定指定的辨識引擎或模型不支援廣東話，請聯絡管理員。')
}

export function writesSpeechSelections(settings: Record<string, unknown>): boolean {
  return Object.keys(settings).some(key => key === 'speechSelections' || key.startsWith('speechSelections.'))
}
