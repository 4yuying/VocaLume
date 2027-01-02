import { join } from 'path'
import { fileURLToPath } from 'node:url'
import { downloadModelAsset, matches, waitForTransfer } from '../model-transfer'
import { occupied } from '../speech-files'
import { copyFile, link, mkdtemp, rename, rm } from 'node:fs/promises'
import { accessSync, closeSync, constants, existsSync, mkdirSync, openSync, statSync } from 'node:fs'
import { execFile } from 'child_process'
import { promisify } from 'node:util'
import { app } from 'electron'
import type { STTEngine, STTResult, Language, SourceLanguage, SpeechEvidence } from '../types'
import { ALL_LANGUAGES } from '../types'
import { createLogger } from '../../main/logger'
import type { WhisperWorkerClient } from './whisper-worker-client'
import { SpeechLanguageStabilizer } from './SpeechLanguageStabilizer'
import { joinSpelledInitials } from './cantonese-initials'
import { normalizeCantoneseTranscript } from '../../../../extension/taiwan-chinese.mjs'
import { isImplausibleTranscript } from './transcript-guard'

const log = createLogger('sensevoice-sherpa')

/**
 * SenseVoice Small model configuration for sherpa-onnx.
 *
 * Model: sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17
 * - Non-autoregressive: ~70ms for 10s audio (15x faster than Whisper-Large)
 * - 234M params, int8 quantized model ~229MB
 * - Languages: JA, EN, ZH, KO, Cantonese (yue)
 * - Features: emotion detection, audio event detection, ITN (punctuation)
 */
const SENSEVOICE_MODEL = {
  dirName: 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17',
  /** tar.bz2 download URL from sherpa-onnx releases */
  downloadUrl:
    'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2',
  sha256: '7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e',
  modelFile: 'model.int8.onnx',
  tokensFile: 'tokens.txt',
  sizeMB: 229
} as const

const SUPPORTED_SOURCE_LANGUAGES = new Set<SourceLanguage>(['ja', 'en', 'zh', 'ko', 'yue'])

// Conservative truncation guards for the 2024 INT8 export, not exact sizes.
// The release checksum covers the archive, not the individual legacy files.
function hasSenseVoiceFiles(directory: string): boolean {
  let complete = true
  for (const [name, minimum] of [[SENSEVOICE_MODEL.modelFile, 200_000_000], [SENSEVOICE_MODEL.tokensFile, 32_768]] as const) {
    const path = join(directory, name)
    try {
      const file = statSync(path)
      if (!file.isFile()) { complete = false; continue }
      accessSync(path, constants.R_OK)
      // Windows R_OK can succeed even when a read handle is denied.
      if (process.platform === 'win32') closeSync(openSync(path, 'r'))
      if (file.size < minimum) complete = false
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') { complete = false; continue }
      throw Object.assign(new Error('暫時無法讀取 SenseVoice 模型或詞表。請確認模型庫檔案的讀取權限，關閉占用檔案的程式後重試。'),
        { code: code === 'EPERM' || code === 'EBUSY' ? 'EACCES' : code })
    }
  }
  return complete
}

function installedSenseVoiceDirectory(root: string, statusOnly = false): string | undefined {
  const current = join(root, SENSEVOICE_MODEL.dirName)
  const legacy = join(root, 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17')
  // A complete fallback wins. Otherwise only a confirmed gap may start a transfer.
  let failure: unknown
  for (const directory of [current, current + '.recovered', legacy]) {
    try {
      if (hasSenseVoiceFiles(directory)) return directory
    } catch (error) { failure ??= error }
  }
  if (failure && !statusOnly) throw failure
}

export function isSenseVoiceModelInstalled(modelsRoot = join(app.getPath('userData'), 'models', 'sherpa-onnx')): boolean {
  return installedSenseVoiceDirectory(modelsRoot, true) !== undefined
}

interface SenseVoiceRequest {
  samples: Float32Array
  sampleRate: number
  evidence?: SpeechEvidence
}
type SenseVoiceWorker = WhisperWorkerClient<SenseVoiceRequest, STTResult | null>

/** Minimal sherpa-onnx-node types for SenseVoice offline recognizer */
interface SherpaOnnxModule {
  OfflineRecognizer: {
    new (config: SherpaOnnxConfig): SherpaOnnxRecognizer
    createAsync(config: SherpaOnnxConfig): Promise<SherpaOnnxRecognizer>
  }
}

interface SherpaOnnxRecognizer {
  createStream(): SherpaOnnxStream
  decode(stream: SherpaOnnxStream): void
  decodeAsync(stream: SherpaOnnxStream): Promise<SherpaOnnxResult>
  getResult(stream: SherpaOnnxStream): SherpaOnnxResult
}

interface SherpaOnnxStream {
  acceptWaveform(params: { sampleRate: number; samples: Float32Array }): void
}

interface SherpaOnnxResult {
  text: string
  lang?: string
  tokens?: string[]
  timestamps?: number[]
}

interface SherpaOnnxConfig {
  featConfig: { sampleRate: number; featureDim: number }
  modelConfig: {
    senseVoice: { model: string; language: string; useItn: number }
    tokens: string
    numThreads: number
    provider: string
    debug: number
  }
}

/**
 * SenseVoice Small STT engine via sherpa-onnx native addon.
 *
 * Unlike the FunASR-based SenseVoiceEngine, this uses sherpa-onnx's
 * C++ ONNX Runtime — no Python dependency, lower overhead, and
 * cross-platform (macOS, Windows, Linux).
 *
 * SenseVoice Small (~234M params) is non-autoregressive, achieving
 * ~70ms inference for 10s audio. Supports JA/EN/ZH/KO with built-in
 * language detection, emotion recognition, and ITN (punctuation).
 *
 * Requires: `npm install sherpa-onnx-node` (optional dependency)
 * Model auto-downloads on first use (~229MB int8 quantized).
 *
 * TODO: Benchmark evaluation (#554)
 * - [ ] JA CER on standard test set (compare against MLX Whisper 8.1%)
 * - [ ] EN WER on standard test set (compare against MLX Whisper 3.8%)
 * - [ ] Latency measurement: cold start, per-chunk inference
 * - [ ] Memory usage: RSS after model load
 * - [ ] Streaming mode viability: test with short chunks (1-3s)
 * - [ ] Compare against Whisper Local (whisper.cpp) and Moonshine Tiny JA
 */
const preparations = new Map<string, Promise<void>>()
export class SenseVoiceSherpaEngine implements STTEngine {
  readonly id = 'sensevoice-sherpa'
  readonly name = 'SenseVoice Small (sherpa-onnx, ultra-fast)'
  readonly isOffline = true

  private recognizer: SherpaOnnxRecognizer | null = null
  private initPromise: Promise<void> | null = null
  private generation = 0
  private mutex: Promise<void> = Promise.resolve()
  private onProgress?: (message: string) => void
  private workerClient: SenseVoiceWorker | null = null
  private workerPreparation?: AbortController
  private nativeFactory?: (language: SourceLanguage) => Promise<SherpaOnnxRecognizer>
  private sourceLanguage: SourceLanguage = 'auto'
  private loadedLanguage: SourceLanguage | null = null
  private languageStabilizer = new SpeechLanguageStabilizer()
  private inWorker = false
  private readonly installedOnly: boolean
  private modelsRoot?: string

  constructor(options?: {
    onProgress?: (message: string) => void
    installedOnly?: boolean
    inWorker?: boolean
    modelsRoot?: string
    sourceLanguage?: SourceLanguage
  }) {
    this.onProgress = options?.onProgress
    this.installedOnly = !!options?.installedOnly
    this.inWorker = options?.inWorker || false
    this.modelsRoot = options?.modelsRoot
    if (options?.sourceLanguage) this.setLanguage(options.sourceLanguage)
  }

  setLanguage(language: SourceLanguage): void {
    // On unsupported input, keep the model's detected language. Never claim
    // the recognizer transcribed in a language its model cannot accept.
    const supported = SUPPORTED_SOURCE_LANGUAGES.has(language) ? language : 'auto'
    if (this.sourceLanguage !== supported) this.languageStabilizer.reset()
    this.sourceLanguage = supported
  }

  async initialize(): Promise<void> {
    if (this.initPromise) return this.initPromise
    const job = this.doInitialize()
    this.initPromise = job
    void job.catch(() => { if (this.initPromise === job) this.initPromise = null })
    return this.initPromise
  }

  /** Model library and lazy startup share the same extraction. No recognizer or mic is opened. */
  async installWeights(signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted()
    const root = this.modelsRoot || join(app.getPath('userData'), 'models', 'sherpa-onnx')
    const existing = installedSenseVoiceDirectory(root)
    if (existing) return existing
    if (this.installedOnly) throw new Error('所選 SenseVoice 模型或詞表已失效，請在 App 模型庫安裝或重選。')
    mkdirSync(root, {recursive:true})
    const current = join(root, SENSEVOICE_MODEL.dirName)
    // Never repair an incomplete pair by replacing just one of its files.
    const job = preparations.get(current)
    if (job) {
      await waitForTransfer(job, signal)
    } else {
      const dir = occupied(current) ? current + '.recovered' : current
      if (occupied(dir)) throw new Error('Incomplete SenseVoice directories preserved. No free install location.')
      const preparation = this.downloadModel(root, dir, signal)
      preparations.set(current, preparation)
      try { await preparation } finally { preparations.delete(current) }
    }
    signal?.throwIfAborted()
    const installed = installedSenseVoiceDirectory(root)
    if (!installed) throw new Error('SenseVoice model and vocabulary are incomplete')
    return installed
  }

  private async doInitialize(): Promise<void> {
    if (this.recognizer) return
    const generation = this.generation
    if (process.platform === 'win32' && !this.inWorker) {
      // The library's transfer and extraction locks live in this process.
      // Let workers read the installed pair only, including on language changes.
      if (!this.installedOnly) {
        const control = new AbortController()
        this.workerPreparation = control
        try { await this.installWeights(control.signal) } finally {
          if (this.workerPreparation === control) this.workerPreparation = undefined
        }
      }
      await this.prepareWorker(this.sourceLanguage, generation)
      return
    }

    this.onProgress?.('Loading SenseVoice Small (sherpa-onnx)...')

    const modelDir = await this.installWeights()

    // Verify required files exist after download
    const modelPath = join(modelDir, SENSEVOICE_MODEL.modelFile)
    const tokensPath = join(modelDir, SENSEVOICE_MODEL.tokensFile)

    if (!existsSync(modelPath)) {
      throw new Error(
        `[sensevoice-sherpa] Model file not found: ${modelPath}. ` +
        `Check the model and vocabulary together in ${modelDir}.`
      )
    }
    if (!existsSync(tokensPath)) {
      throw new Error(
        `[sensevoice-sherpa] Tokens file not found: ${tokensPath}. ` +
        `Check the model and vocabulary together in ${modelDir}.`
      )
    }

    // Load sherpa-onnx-node native addon (optional dependency)
    let sherpaOnnx: SherpaOnnxModule
    try {
      sherpaOnnx = (await import('sherpa-onnx-node')).default as SherpaOnnxModule
    } catch (err) {
      throw new Error(
        '[sensevoice-sherpa] Failed to load sherpa-onnx-node. ' +
        'Install it with: npm install sherpa-onnx-node. ' +
        `Error: ${err instanceof Error ? err.message : err}`
      )
    }

    const config = (language: SourceLanguage): SherpaOnnxConfig => ({
      featConfig: {
        sampleRate: 16000,
        featureDim: 80
      },
      modelConfig: {
        senseVoice: {
          model: modelPath,
          language,
          useItn: 1
        },
        tokens: tokensPath,
        numThreads: 2,
        provider: 'cpu',
        debug: 0
      }
    })

    try {
      // Both model construction and decoding otherwise block Electron's main
      // loop. The pinned native package supplies asynchronous N-API methods.
      if (generation !== this.generation) throw new Error('SenseVoice initialization cancelled')
      this.nativeFactory = language => sherpaOnnx.OfflineRecognizer.createAsync(config(language))
      await this.prepareRecognizer(this.sourceLanguage, generation)
    } catch (err) {
      throw new Error(
        `[sensevoice-sherpa] Failed to create recognizer: ${err instanceof Error ? err.message : err}`
      )
    }

    this.onProgress?.('SenseVoice Small (sherpa-onnx) ready')
    log.info('SenseVoice Small initialized successfully')
  }

  private async prepareWorker(language: SourceLanguage, generation: number): Promise<SenseVoiceWorker> {
    const { WhisperWorkerClient } = await import('./whisper-worker-client')
    if (generation !== this.generation) throw new Error('SenseVoice initialization cancelled')
    if (!this.workerClient || this.loadedLanguage !== language) {
      // Switching a manual language releases the old native model. Preserve
      // only one worker/model on low-memory systems.
      this.workerClient?.dispose()
      this.workerClient = new WhisperWorkerClient({
        workerFile: 'sensevoice-worker.js',
        name: 'SenseVoice',
        initTimeoutMs: 12 * 60_000,
        initPayload: { installedOnly: true, modelsRoot: this.modelsRoot || join(app.getPath('userData'), 'models', 'sherpa-onnx'), sourceLanguage: language },
        onProgress: this.onProgress
      })
      this.loadedLanguage = language
    }
    const client = this.workerClient
    await client.initialize()
    return client
  }

  private async prepareRecognizer(language: SourceLanguage, generation: number): Promise<SherpaOnnxRecognizer> {
    if (this.recognizer && this.loadedLanguage === language) return this.recognizer
    if (!this.nativeFactory) throw new Error('SenseVoice is not initialized')
    // Recreate to preserve model-specific feature settings derived by sherpa.
    this.recognizer = null
    const recognizer = await this.nativeFactory(language)
    if (generation !== this.generation) throw new Error('SenseVoice initialization cancelled')
    this.recognizer = recognizer
    this.loadedLanguage = language
    return recognizer
  }

  async processAudio(audioChunk: Float32Array, sampleRate: number, evidence?: SpeechEvidence): Promise<STTResult | null> {
    if (!this.nativeFactory && !this.workerClient) return null
    const useWorker = this.workerClient !== null
    const generation = this.generation
    const requestedLanguage = this.sourceLanguage
    const previous = this.mutex
    let release!: () => void
    this.mutex = new Promise<void>(resolve => { release = resolve })
    await previous

    try {
      if (generation !== this.generation) return null
      if (useWorker) {
        const client = this.workerClient && this.loadedLanguage === requestedLanguage
          ? this.workerClient : await this.prepareWorker(requestedLanguage, generation)
        if (generation !== this.generation || client !== this.workerClient) return null
        const result = await client.transcribe({ samples: audioChunk, sampleRate, evidence })
        return generation === this.generation ? result : null
      }
      const recognizer = await this.prepareRecognizer(requestedLanguage, generation)
      if (generation !== this.generation) return null
      const stream = recognizer.createStream()
      stream.acceptWaveform({ sampleRate, samples: audioChunk })
      // Windows runs recognition in a dedicated utility process.
      let result: SherpaOnnxResult
      if (this.inWorker) {
        recognizer.decode(stream)
        result = recognizer.getResult(stream)
      } else {
        result = await recognizer.decodeAsync(stream)
      }
      if (generation !== this.generation) return null

      const rawText = (result.text ?? '').trim()
      const text = requestedLanguage === 'yue' ? normalizeCantoneseTranscript(joinSpelledInitials(rawText)) : rawText
      if (!text || isImplausibleTranscript(text, audioChunk.length / sampleRate)) return null

      // SenseVoice returns lang field (e.g., 'en', 'ja', 'zh', 'ko')
      const tag = result.lang?.replace(/^<\|([a-z]+)\|>$/, '$1')
      // Keep the existing Chinese result contract even for mixed-script
      // speech tagged as Cantonese. Only a manual choice changes MT prompts.
      const detectedLang = tag === 'yue' ? 'zh' : tag
      const candidate: Language = (detectedLang && ALL_LANGUAGES.includes(detectedLang as Language))
        ? (detectedLang as Language)
        : this.detectLanguageFallback(text)
      const timestamp = Date.now()
      const language = requestedLanguage === 'yue' ? 'zh' : requestedLanguage !== 'auto' ? requestedLanguage :
        this.sourceLanguage === 'auto' ? this.languageStabilizer.detect(candidate, text, timestamp, evidence) : candidate

      return {
        text,
        language,
        isFinal: true,
        timestamp
      }
    } catch (err) {
      log.error('Transcription error:', err)
      return null
    } finally { release() }
  }

  async dispose(): Promise<void> {
    log.info('Disposing SenseVoice sherpa-onnx resources')
    this.generation++
    const preparing = this.workerPreparation && this.initPromise
    this.workerPreparation?.abort()
    this.workerPreparation = undefined
    this.workerClient?.dispose()
    this.workerClient = null
    this.recognizer = null
    this.nativeFactory = undefined
    this.loadedLanguage = null
    this.languageStabilizer.reset()
    this.initPromise = null
    // Let an aborted owner release its checkpoint before a new initialization.
    if (preparing) await preparing.catch(() => {})
  }

  /**
   * Download and extract the SenseVoice model tar.bz2 archive.
   * On Windows the packaged 7-Zip executable handles both layers without PATH utilities.
   */
  private async downloadModel(modelsRoot: string, modelDir: string, signal?: AbortSignal): Promise<void> {
    const staging = await mkdtemp(join(modelsRoot, 'sensevoice-download-'))
    const tarName = `${SENSEVOICE_MODEL.dirName}.tar`
    const archivePath = join(staging, tarName + '.bz2')
    const shared = join(modelsRoot, tarName + '.bz2')
    let fresh = false
    try {
      const saved = await downloadModelAsset(shared, SENSEVOICE_MODEL.downloadUrl,
        'SenseVoice Small', this.onProgress, SENSEVOICE_MODEL.sha256, { signal, verifyExisting: true, archiveSink: archivePath })
      fresh = saved === archivePath
      signal?.throwIfAborted()
      if (fresh) this.onProgress?.('SenseVoice Small download complete')
      // A shared archive can change after download verification. Extract only a checked private copy.
      if (!fresh) await copyFile(saved, archivePath, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL)
      if (!(await matches(archivePath, SENSEVOICE_MODEL.sha256, signal))) {
        fresh = false
        throw new Error('SenseVoice archive changed before extraction')
      }
      signal?.throwIfAborted()
      this.onProgress?.('Extracting SenseVoice model...')
      const run = promisify(execFile)
      const options = { timeout: 120_000, windowsHide: true, signal }
      if (process.platform === 'win32') {
        const bundled = join(process.resourcesPath, '7zip', '7za.exe')
        const executable = existsSync(bundled) ? bundled
          : fileURLToPath(new URL('../../vendor/7zip/windows-x64/7za.exe', import.meta.url))
        await run(executable, ['x', '-tbzip2', archivePath, '-o' + staging, '-y'], options)
        await run(executable, ['x', '-ttar', join(staging, tarName), '-o' + staging, '-y'], options)
      } else {
        await run('tar', ['-xjf', archivePath, '-C', staging], options)
      }
      const extracted = join(staging, SENSEVOICE_MODEL.dirName)
      if (!hasSenseVoiceFiles(extracted)) throw new Error('SenseVoice archive is missing the int8 model or tokens')

      signal?.throwIfAborted()
      const pair = await mkdtemp(join(staging, 'pair-'))
      for (const file of [SENSEVOICE_MODEL.modelFile, SENSEVOICE_MODEL.tokensFile]) {
        await rename(join(extracted, file), join(pair, file))
      }
      signal?.throwIfAborted()
      if (occupied(modelDir)) throw new Error('SenseVoice destination changed during installation')
      await rename(pair, modelDir)
    } catch (error) {
      // Keep a complete checkpoint after interruption. Never replace another writer's file.
      if (fresh) {
        const part = shared + '.partial'
        try {
          await copyFile(archivePath, part, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL)
        } catch (restoreError) {
          // Extraction can fill the volume. A same-volume link also refuses existing entries.
          const code = (restoreError as NodeJS.ErrnoException).code
          if (code === 'ENOSPC' || code === 'EDQUOT') await link(archivePath, part).catch(() => {})
        }
      }
      throw error
    } finally {
      // Only the private staging directory belongs to this attempt.
      await rm(staging, { recursive: true, force: true }).catch(() => {})
    }
  }

  /**
   * Fallback script-based language detection when the model
   * does not provide a lang field in the result.
   */
  private detectLanguageFallback(text: string): Language {
    if (!text) return 'en'

    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja'

    const cjk = text.match(/[\u4E00-\u9FFF\u3400-\u4DBF]/g)
    const cjkCount = cjk?.length ?? 0
    if (cjkCount / text.length > 0.3) return 'zh'

    const ko = text.match(/[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/g)
    const koCount = ko?.length ?? 0
    if (koCount / text.length > 0.3) return 'ko'

    return 'en'
  }
}
