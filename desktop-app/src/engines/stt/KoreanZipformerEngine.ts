import { app } from 'electron'
import { occupied, usable, verified, verifySpeechFile } from '../speech-files'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { downloadModelAsset, waitForTransfer } from '../model-transfer'
import type { SourceLanguage, SpeechEvidence, STTEngine, STTResult } from '../types'
import { createLogger } from '../../main/logger'
import { SenseVoiceSherpaEngine } from './SenseVoiceSherpaEngine'
import type { WhisperWorkerClient } from './whisper-worker-client'
import {
  KOREAN_ZIPFORMER_DIR,
  KOREAN_ZIPFORMER_FILES,
  KOREAN_ZIPFORMER_REPOSITORY,
  KOREAN_ZIPFORMER_REVISION,
  type KoreanZipformerRequest
} from './korean-zipformer-model'

export { KOREAN_ZIPFORMER_FILES } from './korean-zipformer-model'
export type { KoreanZipformerRequest } from './korean-zipformer-model'

const log = createLogger('korean-zipformer')
type ZipformerWorker = WhisperWorkerClient<KoreanZipformerRequest, STTResult | null>
type WorkerLike = Pick<ZipformerWorker, 'initialize' | 'transcribe' | 'dispose'>
const pendingModels = new Map<string, Promise<string>>()

export function koreanZipformerUrl(fileName: string): string {
  return `https://huggingface.co/${KOREAN_ZIPFORMER_REPOSITORY}/resolve/${KOREAN_ZIPFORMER_REVISION}/${fileName}`
}

function speechDirectory(root: string): string {
  const original = join(root, KOREAN_ZIPFORMER_DIR)
  const alternate = original + '.recovered'
  const files = Object.values(KOREAN_ZIPFORMER_FILES)
  const ready = (dir: string) => files.every(f => usable(join(dir,f.name), f.bytes, f.sha256))
  if (ready(alternate)) return alternate
  if (ready(original)) return original
  // Do not mix checkpoints from different directories or overwrite a bad final file.
  if (files.some(f => occupied(join(original,f.name)) && !usable(join(original,f.name), f.bytes, f.sha256))) return alternate
  return occupied(alternate) && !occupied(original) ? alternate : original
}

/** Polling reads metadata only. */
export function isKoreanZipformerModelInstalled(
  modelsRoot = join(app.getPath('userData'), 'models', 'sherpa-onnx')
): boolean {
  try {
    const dir = speechDirectory(modelsRoot)
    return Object.values(KOREAN_ZIPFORMER_FILES).every(f => usable(join(dir,f.name), f.bytes, f.sha256))
  } catch { return false }
}

/** Selection and worker startup must refer to the same complete, verified set. */
export async function verifyKoreanZipformerModel(
  root = join(app.getPath('userData'), 'models', 'sherpa-onnx'), signal?: AbortSignal
): Promise<string> {
  signal?.throwIfAborted()
  const dir = speechDirectory(root)
  const files = Object.values(KOREAN_ZIPFORMER_FILES)
  if (!files.every(f => usable(join(dir, f.name), f.bytes, f.sha256))) throw new Error('Incomplete Korean Zipformer model')
  for (const file of files) await verifySpeechFile(join(dir, file.name), file.bytes, file.sha256, signal)
  signal?.throwIfAborted()
  if (dir !== speechDirectory(root) || !files.every(f => verified(join(dir, f.name), f.bytes, f.sha256))) {
    throw new Error('Korean Zipformer model changed during verification')
  }
  return dir
}

export async function ensureKoreanZipformerModel(
  modelsRoot = join(app.getPath('userData'), 'models', 'sherpa-onnx'),
  onProgress?: (message: string) => void,
  signal?: AbortSignal,
  repair = false
): Promise<string> {
  signal?.throwIfAborted()
  const directory = speechDirectory(modelsRoot)
  if (!repair && directory !== join(modelsRoot, KOREAN_ZIPFORMER_DIR) && !isKoreanZipformerModelInstalled(modelsRoot)) {
    throw new Error('請在模型庫確認重新安裝 Zipformer。')
  }
  const pending = pendingModels.get(directory)
  if (pending) return waitForTransfer(pending, signal)
  const preparation = (async () => {
    await mkdir(directory, { recursive: true })
    for (const file of Object.values(KOREAN_ZIPFORMER_FILES)) {
      const path = join(directory, file.name)
      if (occupied(path)) {
        // Record failures even on automatic startup or an incomplete four-file set.
        await verifySpeechFile(path, file.bytes, file.sha256, signal)
      } else {
        const original = join(modelsRoot, KOREAN_ZIPFORMER_DIR, file.name)
        const repairFrom = repair && path !== original ? original : undefined
        await downloadModelAsset(path, koreanZipformerUrl(file.name), file.name, onProgress, file.sha256, {
          signal, bytes: file.bytes, verifyExisting: true, repairFrom,
          reuseOriginal: !!repairFrom && usable(original, file.bytes, file.sha256)
        })
      }
    }
    return directory
  })()
  pendingModels.set(directory, preparation)
  try { return await preparation } finally { pendingModels.delete(directory) }
}

/** Korean streaming Zipformer, isolated from Electron's main loop. */
export class KoreanZipformerEngine implements STTEngine {
  readonly id = 'korean-zipformer'
  readonly name = 'Korean Zipformer 174M (streaming)'
  readonly isOffline = true
  private worker: WorkerLike | null = null
  private fallback: STTEngine
  private fallbackActive = false
  private fallbackPromise?: Promise<void>
  private initPromise?: Promise<void>
  private generation = 0

  constructor(private readonly options: {
    onProgress?: (message: string) => void
    installedOnly?: boolean
    fallback?: STTEngine
    prepareModel?: () => Promise<string>
    workerFactory?: (modelDir: string) => WorkerLike
  } = {}) {
    this.fallback = options.fallback ?? new SenseVoiceSherpaEngine({ onProgress: options.onProgress, sourceLanguage: 'ko' })
  }

  setLanguage(language: SourceLanguage): void { this.fallback.setLanguage?.(language === 'ko' ? 'ko' : 'auto') }

  initialize(): Promise<void> {
    if (!this.initPromise) {
      const generation = this.generation
      const job = this.initializePrimary(generation).catch(error => this.activateFallback(error, generation))
      this.initPromise = job
      void job.catch(() => { if (this.initPromise === job) this.initPromise = undefined })
    }
    return this.initPromise
  }

  private async initializePrimary(generation: number): Promise<void> {
    this.options.onProgress?.('Preparing Korean Zipformer speech model (~160MB)...')
    const modelDir = await (this.options.prepareModel?.() ?? (this.options.installedOnly
      ? verifyKoreanZipformerModel() : ensureKoreanZipformerModel(undefined, this.options.onProgress)))
    if (generation !== this.generation) throw new Error('Korean Zipformer initialization cancelled')
    if (this.options.workerFactory) this.worker = this.options.workerFactory(modelDir)
    else {
      const { WhisperWorkerClient } = await import('./whisper-worker-client')
      if (generation !== this.generation) throw new Error('Korean Zipformer initialization cancelled')
      this.worker = new WhisperWorkerClient<KoreanZipformerRequest, STTResult | null>({
        workerFile: 'korean-zipformer-worker.js', name: 'Korean Zipformer', initTimeoutMs: 2 * 60_000,
        initPayload: { modelDir }, onProgress: this.options.onProgress
      })
    }
    await this.worker.initialize()
    if (generation !== this.generation) throw new Error('Korean Zipformer initialization cancelled')
    this.options.onProgress?.('Korean Zipformer ready')
  }

  private async activateFallback(error: unknown, generation: number): Promise<void> {
    if (generation !== this.generation) throw new Error('Korean Zipformer initialization cancelled')
    if (this.options.installedOnly) {
      log.error('Selected Korean Zipformer failed:', error)
      throw new Error('所選 Zipformer 無法載入或辨識，請在 App 模型庫確認安裝或重選。')
    }
    if (this.fallbackPromise) return this.fallbackPromise
    log.warn('Using SenseVoice fallback:', error)
    this.options.onProgress?.('Korean Zipformer unavailable. Using SenseVoice.')
    this.worker?.dispose(); this.worker = null; this.fallbackActive = true
    this.fallback.setLanguage?.('ko')
    const fallback = this.fallback.initialize()
    this.fallbackPromise = fallback
    try {
      await fallback
    } catch (failure) {
      // A rejected standby must not mask a new primary on the next initialize().
      if (this.fallbackPromise === fallback) {
        this.initPromise = undefined
        this.fallbackPromise = undefined
        this.fallbackActive = false
      }
      throw failure
    }
  }

  async processAudio(audioChunk: Float32Array, sampleRate: number, evidence?: SpeechEvidence): Promise<STTResult | null> {
    const generation = this.generation
    try {
      if (!this.fallbackActive) {
        if (!this.worker) return null
        try {
          const result = await this.worker.transcribe({ samples: audioChunk, sampleRate, evidence })
          return generation === this.generation ? result : null
        } catch (error) {
          if (generation !== this.generation) return null
          if (this.options.installedOnly) throw error
          await this.activateFallback(error, generation)
        }
      } else {
        await this.fallbackPromise
      }
      if (generation !== this.generation) return null
      const result = await this.fallback.processAudio(audioChunk, sampleRate, evidence)
      return generation === this.generation ? result : null
    } catch (error) {
      if (generation !== this.generation) return null
      if (this.options.installedOnly) throw error
      log.error('Korean speech fallback failed:', error)
      return null
    }
  }

  async dispose(): Promise<void> {
    this.generation++; this.worker?.dispose(); this.worker = null; this.initPromise = undefined
    this.fallbackPromise = undefined; this.fallbackActive = false
    await this.fallback.dispose()
  }
}
