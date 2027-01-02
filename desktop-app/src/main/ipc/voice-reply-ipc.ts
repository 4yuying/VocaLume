import { power } from '../translation-power'
import { ipcMain } from 'electron'
import { release } from 'os'
import { findAppleSttBinary } from '../../engines/stt/AppleSpeechTranscriberEngine'
import { WhisperLocalEngine } from '../../engines/stt/WhisperLocalEngine'
import type { WhisperVariant } from '../../engines/model-downloader'
import type { Language } from '../../engines/types'
import type { AppContext } from '../app-context'
import { store } from '../store'
import { createVoiceReply } from '../voice-reply'
import { createTextTranslator } from './text-translation-ipc'

/** Same idle window as the reply recognizer. */
const TRANSLATOR_KEEP_LOADED_MS = 3 * 60_000

/** SpeechTranscriber needs macOS 26 (Darwin 25). */
const APPLE_STT_MIN_DARWIN = 25

/**
 * Recognize replies with Apple's on-device recognizer when available: it covers the
 * user's own language, whereas the caption engine may be tuned for one heard language
 * (Kotoba-Whisper only outputs Japanese).
 */
function replySttEngine(from: Language): string {
  const appleReady = process.platform === 'darwin' && Number(release().split('.')[0]) >= APPLE_STT_MIN_DARWIN && findAppleSttBinary() !== null
  if (appleReady) return 'apple-speech-transcriber'
  const selected = store.get('sttEngine')
  const japaneseOnly = selected.startsWith('haas-ja-') || selected === 'kotoba-whisper' || selected === 'moonshine-tiny-ja'
  if (selected === 'apple-speech-transcriber' || (japaneseOnly && from !== 'ja') ||
    (selected === 'sensevoice-sherpa' && !['ja', 'zh', 'ko', 'en', 'yue'].includes(from))) {
    return process.platform === 'darwin' && process.arch === 'arm64' ? 'mlx-whisper' : 'whisper-local'
  }
  return selected
}

/** Speak your language, hear the translation: recognize, translate locally, voice it. */
export function registerVoiceReplyIpc(ctx: AppContext): void {
  // Replies come in bursts during a conversation; reloading the model each time cost ~4 s.
  const translate = createTextTranslator(ctx, undefined, { keepLoadedMs: TRANSLATOR_KEEP_LOADED_MS })
  const voiceReply = createVoiceReply({
    sttEngineId: replySttEngine,
    createSTT: id => {
      // The native Whisper add-on can terminate the process during model load.
      // Keep reply inference out of the main process on macOS, as on Windows.
      if (id === 'whisper-local' && process.platform === 'darwin') {
        return Promise.resolve(new WhisperLocalEngine({
          modelVariant: store.get('whisperVariant') as WhisperVariant,
          isolateVoiceReply: true
        }))
      }
      if (!ctx.pipeline) throw new Error('Speech recognition is not ready yet.')
      return ctx.pipeline.createSTT(id)
    },
    translate: (text, from, to, signal) => translate(text, from, to, signal),
    synthesize: (text, language) => {
      if (!ctx.ttsManager) throw new Error('Voice output is not ready yet.')
      return ctx.ttsManager.synthesize(text, language)
    }
  })
  ipcMain.handle('voice-reply', (_event, audio: unknown, from: unknown, to: unknown) => voiceReply.reply(audio, from, to, power.requireEnabled()))
}
