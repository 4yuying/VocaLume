import { execFile } from 'child_process'
import { randomUUID } from 'crypto'
import { join } from 'path'
import { writeFileSync, unlinkSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import type { STTEngine, STTResult, Language, SourceLanguage, SpeechEvidence } from '../types'
import { createLogger } from '../../main/logger'
import { resolveBridgeScript } from '../SubprocessBridge'
import { isImplausibleTranscript } from './transcript-guard'
import {
  APPLE_STT_TRANSCRIBE_TIMEOUT_MS,
  APPLE_STT_INIT_TIMEOUT_MS
} from '../constants'

const log = createLogger('apple-stt')
const WARMUP_WITH_FALLBACK_MS = 60_000
const TRANSCRIBE_WITH_FALLBACK_MS = 5_000

/**
 * Well-known paths where the apple-stt binary may be installed.
 * Users build from scripts/apple-stt/ and place the binary in their PATH.
 */
const APPLE_STT_PATHS = [
  '/opt/homebrew/bin/apple-stt',
  '/usr/local/bin/apple-stt'
]

/**
 * Map from ISO 639-1 Language to BCP-47 locale identifier for SpeechTranscriber.
 */
const LANGUAGE_TO_LOCALE: Partial<Record<Language, string>> = {
  ja: 'ja-JP',
  en: 'en-US',
  zh: 'zh-CN',
  ko: 'ko-KR',
  fr: 'fr-FR',
  de: 'de-DE',
  es: 'es-ES',
  pt: 'pt-BR',
  ru: 'ru-RU',
  it: 'it-IT',
  nl: 'nl-NL',
  pl: 'pl-PL',
  ar: 'ar-SA',
  th: 'th-TH',
  vi: 'vi-VN',
  id: 'id-ID'
}

/**
 * Apple SpeechTranscriber STT engine (macOS 26+ / Tahoe).
 *
 * Uses Apple's on-device SpeechTranscriber API via a Swift CLI bridge
 * (scripts/apple-stt). macOS manages the speech assets for each locale.
 * The default Korean route can switch to SenseVoice for the rest of the
 * session if the system recognizer fails to initialize or transcribe.
 */
export class AppleSpeechTranscriberEngine implements STTEngine {
  readonly id = 'apple-speech-transcriber'
  readonly name = 'Apple SpeechTranscriber'
  readonly isOffline = true

  private binaryPath: string | null = null
  private initPromise: Promise<void> | null = null
  private fallbackInit: Promise<void> | null = null
  private readonly fallback?: STTEngine
  private generation = 0
  private sourceLocale: string
  private onProgress?: (message: string) => void

  constructor(options?: {
    /** BCP-47 locale for transcription (default: ja-JP) */
    locale?: string
    onProgress?: (message: string) => void
    fallback?: STTEngine
  }) {
    this.sourceLocale = options?.locale ?? 'ja-JP'
    this.onProgress = options?.onProgress
    this.fallback = options?.fallback
  }

  async initialize(): Promise<void> {
    if (this.initPromise) return this.initPromise
    const generation = this.generation
    const job = this.doInitialize(generation).catch(error => {
      if (!this.fallback || generation !== this.generation) throw error
      return this.useFallback(error)
    })
    this.initPromise = job
    void job.catch(() => { if (this.initPromise === job) this.initPromise = null })
    return job
  }

  private async doInitialize(generation: number): Promise<void> {
    if (this.binaryPath) return

    this.onProgress?.('Locating apple-stt binary...')

    const found = findAppleSttBinary()
    if (!found) {
      throw new Error(
        'apple-stt binary not found. Build from scripts/apple-stt: ' +
        'cd scripts/apple-stt && swift build -c release && ' +
        'cp .build/release/apple-stt /opt/homebrew/bin/'
      )
    }
    this.binaryPath = found
    log.info(`Using apple-stt binary: ${this.binaryPath}`)

    // Warmup: triggers language model download on first run
    this.onProgress?.('Warming up Apple SpeechTranscriber (model download on first run)...')

    const warmupPath = join(tmpdir(), `apple-stt-warmup-${randomUUID()}.wav`)
    try {
      writeSilentWav(warmupPath, 8000, 16000)
      await this.runTranscribe(warmupPath, this.fallback ? WARMUP_WITH_FALLBACK_MS : APPLE_STT_INIT_TIMEOUT_MS)
      if (generation !== this.generation) throw new Error('Apple Speech initialization cancelled')
      this.onProgress?.('Apple SpeechTranscriber ready')
    } catch (err) {
      if (generation !== this.generation) throw err
      if (this.fallback) {
        this.binaryPath = null
        throw err
      }
      log.warn('Warmup failed (language model may still be downloading):', err)
      this.onProgress?.('Apple SpeechTranscriber ready (warmup skipped)')
    } finally {
      try { unlinkSync(warmupPath) } catch { /* ignore */ }
    }
  }

  private useFallback(error: unknown): Promise<void> {
    if (!this.fallback) return Promise.reject(error)
    if (!this.fallbackInit) {
      log.warn('Apple Speech unavailable, using SenseVoice:', error)
      this.onProgress?.('Apple Speech unavailable. Loading SenseVoice.')
      const job = this.fallback.initialize()
      this.fallbackInit = job
      void job.catch(() => { if (this.fallbackInit === job) this.fallbackInit = null })
    }
    return this.fallbackInit
  }

  async processAudio(audioChunk: Float32Array, sampleRate: number, evidence?: SpeechEvidence): Promise<STTResult | null> {
    const generation = this.generation
    if (this.fallbackInit) return this.processFallback(this.fallbackInit, audioChunk, sampleRate, evidence, generation)
    if (!this.binaryPath) return null
    const locale = this.sourceLocale

    const tempPath = join(tmpdir(), `apple-stt-${randomUUID()}.wav`)
    try {
      writeWav(tempPath, audioChunk, sampleRate)

      const timeout = this.fallback ? TRANSCRIBE_WITH_FALLBACK_MS : APPLE_STT_TRANSCRIBE_TIMEOUT_MS
      const text = await this.runTranscribe(tempPath, timeout, locale)
      if (generation !== this.generation || !text.trim() ||
          (this.fallback && isImplausibleTranscript(text, audioChunk.length / sampleRate))) return null

      return {
        text: text.trim(),
        language: localeToLanguage(locale),
        isFinal: true,
        timestamp: Date.now()
      }
    } catch (err) {
      if (generation !== this.generation) return null
      log.error('Transcription error:', err instanceof Error ? err.message : err)
      if (this.fallback) {
        return this.processFallback(this.useFallback(err), audioChunk, sampleRate, evidence, generation)
      }
      return null
    } finally {
      try { unlinkSync(tempPath) } catch { /* ignore */ }
    }
  }

  private async processFallback(ready: Promise<void>, audio: Float32Array, rate: number, evidence: SpeechEvidence | undefined, generation: number): Promise<STTResult | null> {
    try {
      await ready
      if (generation !== this.generation || !this.fallback) return null
      const result = await this.fallback.processAudio(audio, rate, evidence)
      return generation === this.generation ? result : null
    } catch (error) {
      log.error('SenseVoice fallback failed:', error)
      return null
    }
  }

  setLanguage(language: SourceLanguage): void {
    if (language !== 'auto') {
      const locale = LANGUAGE_TO_LOCALE[language === 'yue' ? 'zh' : language]
      if (locale) this.setLocale(locale)
    }
    this.fallback?.setLanguage?.(language)
  }

  /** Check if a language is supported by the engine's locale map */
  isLanguageSupported(lang: Language): boolean {
    return lang in LANGUAGE_TO_LOCALE
  }

  /** Set the source locale for transcription */
  setLocale(locale: string): void {
    this.sourceLocale = locale
  }

  async dispose(): Promise<void> {
    log.info('Disposing resources')
    this.generation++
    this.binaryPath = null
    this.initPromise = null
    this.fallbackInit = null
    await this.fallback?.dispose()
  }

  /**
   * Run `apple-stt transcribe <file>` and return stdout text.
   */
  private runTranscribe(audioPath: string, timeoutMs: number, locale = this.sourceLocale): Promise<string> {
    return new Promise((resolve, reject) => {
      if (!this.binaryPath) {
        reject(new Error('Binary path not set'))
        return
      }

      const args = ['transcribe', audioPath, '--locale', locale]

      execFile(this.binaryPath, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
        if (err) {
          const msg = stderr?.trim() || err.message
          reject(new Error(`apple-stt error: ${msg}`))
          return
        }
        resolve(stdout)
      })
    })
  }
}

/** Find the apple-stt binary in well-known paths */
export function findAppleSttBinary(): string | null {
  // The app ships its own build; Homebrew installs remain a developer fallback.
  let bundled: string | null = null
  try { bundled = resolveBridgeScript('bin/apple-stt') } catch { /* Outside Electron (tests). */ }
  for (const p of bundled ? [bundled, ...APPLE_STT_PATHS] : APPLE_STT_PATHS) {
    if (existsSync(p)) return p
  }
  return null
}

/** Convert BCP-47 locale to ISO 639-1 Language code */
function localeToLanguage(locale: string): Language {
  const lang = locale.split('-')[0]
  const known: Language[] = [
    'ja', 'en', 'zh', 'ko', 'fr', 'de', 'es', 'pt', 'ru', 'it', 'nl', 'pl', 'ar', 'th', 'vi', 'id'
  ]
  if (known.includes(lang as Language)) return lang as Language
  return 'en'
}

/** Write Float32Array as a minimal WAV file */
function writeWav(path: string, samples: Float32Array, sampleRate: number): void {
  const numChannels = 1
  const bitsPerSample = 16
  const bytesPerSample = bitsPerSample / 8
  const dataSize = samples.length * bytesPerSample
  const buffer = Buffer.alloc(44 + dataSize)

  // WAV header
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20) // PCM
  buffer.writeUInt16LE(numChannels, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * numChannels * bytesPerSample, 28)
  buffer.writeUInt16LE(numChannels * bytesPerSample, 32)
  buffer.writeUInt16LE(bitsPerSample, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)

  // Convert Float32 [-1, 1] to Int16
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    buffer.writeInt16LE(Math.round(s * 32767), 44 + i * 2)
  }

  writeFileSync(path, buffer)
}

/** Write a short silent WAV file for warmup */
function writeSilentWav(path: string, numSamples: number, sampleRate: number): void {
  const samples = new Float32Array(numSamples)
  writeWav(path, samples, sampleRate)
}

/** Exported locale map for use by other modules */
export { LANGUAGE_TO_LOCALE }
