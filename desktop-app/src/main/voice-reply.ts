import { ALL_LANGUAGES, type Language, type STTEngine, type TTSResult } from '../engines/types'
import { createLogger } from './logger'

const log = createLogger('voice-reply')

/** Recordings arrive as 16 kHz mono from the renderer. */
export const VOICE_REPLY_SAMPLE_RATE = 16_000
/** One reply at a time; also Whisper's single-pass window. */
export const VOICE_REPLY_MAX_SECONDS = 30
const MIN_SECONDS = 0.3
/** Release the reply recognizer once the user stops speaking replies for a while. */
const IDLE_DISPOSE_MS = 3 * 60_000

/** Locales for engines that take a fixed locale instead of a language (Apple SpeechTranscriber). */
// Every language needs an entry: a missing one would keep the previous reply's locale.
const STT_LOCALES: Record<Language, string> = {
  yue: 'yue-HK',
  ja: 'ja-JP', en: 'en-US', zh: 'zh-TW', ko: 'ko-KR', fr: 'fr-FR', de: 'de-DE', es: 'es-ES', pt: 'pt-BR', it: 'it-IT',
  ru: 'ru-RU', nl: 'nl-NL', pl: 'pl-PL', ar: 'ar-SA', th: 'th-TH', vi: 'vi-VN', id: 'id-ID'
}

export interface VoiceReplyResult {
  original: string
  translation: string
  audio: Float32Array
  sampleRate: number
  /** Set when the text translated but no voice could be made for it. */
  voiceError?: string
}

export interface VoiceReplyDeps {
  sttEngineId: (from: Language) => string
  createSTT: (id: string) => Promise<STTEngine>
  translate: (text: string, from: Language, to: Language, signal?: AbortSignal) => Promise<string>
  synthesize: (text: string, language: Language) => Promise<TTSResult>
}

const isLanguage = (value: unknown): value is Language => typeof value === 'string' && ALL_LANGUAGES.includes(value as Language)

/** Recognize one spoken reply, translate it, and voice the translation. */
export function createVoiceReply(deps: VoiceReplyDeps) {
  let engine: { id: string; stt: STTEngine } | null = null
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let busy = false

  const release = async (): Promise<void> => {
    clearTimeout(idleTimer)
    const current = engine
    engine = null
    await current?.stt.dispose().catch(err => log.warn('Reply recognizer dispose failed:', err))
  }

  const recognizer = async (from: Language): Promise<STTEngine> => {
    const id = deps.sttEngineId(from)
    const configure = (stt: STTEngine & { setLocale?: (locale: string) => void }): void => {
      stt.setLanguage?.(from)
      stt.setLocale?.(STT_LOCALES[from])
    }
    if (engine?.id === id) {
      configure(engine.stt)
      return engine.stt
    }
    await release()
    const stt = await deps.createSTT(id)
    try {
      configure(stt)
      await stt.initialize()
    } catch (err) {
      await stt.dispose().catch(disposeError => log.warn('Reply recognizer dispose failed:', disposeError))
      throw err
    }
    engine = { id, stt }
    return stt
  }

  const reply = async (audio: unknown, from: unknown, to: unknown, signal?: AbortSignal): Promise<VoiceReplyResult> => {
    if (!isLanguage(from) || !isLanguage(to) || from === to) throw new Error('Choose two different languages.')
    if (!(audio instanceof Float32Array) || audio.length > VOICE_REPLY_SAMPLE_RATE * VOICE_REPLY_MAX_SECONDS) {
      throw new Error('Invalid recording')
    }
    if (audio.length < VOICE_REPLY_SAMPLE_RATE * MIN_SECONDS) throw new Error('No speech was heard.')
    if (busy) throw new Error('A voice reply is already being prepared.')
    busy = true
    clearTimeout(idleTimer)
    try {
      for (const sample of audio) {
        if (!Number.isFinite(sample)) throw new Error('Invalid recording')
      }
      signal?.throwIfAborted()
      const stt = await recognizer(from)
      signal?.throwIfAborted()
      const heard = await stt.processAudio(audio, VOICE_REPLY_SAMPLE_RATE, undefined, signal)
      signal?.throwIfAborted()
      const original = heard?.text.trim()
      if (!original) throw new Error('No speech was heard.')
      const translation = (await (signal ? deps.translate(original, from, to, signal) : deps.translate(original, from, to))).trim()
      signal?.throwIfAborted()
      if (!translation) throw new Error('Could not translate. Please try again.')
      try {
        const voice = await deps.synthesize(translation, to)
        signal?.throwIfAborted()
        return { original, translation, audio: voice.audio, sampleRate: voice.sampleRate }
      } catch (err) {
        signal?.throwIfAborted()
        log.warn('Voice reply synthesis failed:', err)
        return { original, translation, audio: new Float32Array(), sampleRate: 0, voiceError: 'No voice is available for this language.' }
      }
    } finally {
      busy = false
      idleTimer = setTimeout(() => { void release() }, IDLE_DISPOSE_MS)
      idleTimer.unref?.()
    }
  }

  return { reply, dispose: release }
}
