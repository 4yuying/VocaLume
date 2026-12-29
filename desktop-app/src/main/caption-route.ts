import { canRewriteCantonese } from '../engine-selection'
import type { EngineConfig } from '../engines/types'
import { profileFor, whisperChoices, type SpeechModel, type SpeechSelections } from '../model-catalog'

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
  if (source !== 'yue' || lock === 'sensevoice-sherpa') return
  if (lock === 'whisper-local' && variant === whisperChoices.turbo) return 'turbo'
  throw new Error('管理設定指定的辨識引擎或模型不支援廣東話，請聯絡管理員。')
}

export function writesSpeechSelections(settings: Record<string, unknown>): boolean {
  return Object.keys(settings).some(key => key === 'speechSelections' || key.startsWith('speechSelections.'))
}
