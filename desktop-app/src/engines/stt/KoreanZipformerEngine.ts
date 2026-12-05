import { app } from 'electron'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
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
let sharedModelPreparation: Promise<string> | undefined

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), new Transform({
    transform(chunk: Buffer, _encoding, callback) { hash.update(chunk); callback() }
  }))
  return hash.digest('hex')
}

async function validFile(path: string, expected: string): Promise<boolean> {
  try { return (await stat(path)).size > 0 && await sha256(path) === expected } catch { return false }
}

export function koreanZipformerUrl(fileName: string): string {
  return `https://huggingface.co/${KOREAN_ZIPFORMER_REPOSITORY}/resolve/${KOREAN_ZIPFORMER_REVISION}/${fileName}`
}

async function downloadFile(directory: string, file: { name: string; sha256: string }, onProgress?: (message: string) => void): Promise<void> {
  const destination = join(directory, file.name)
  if (await validFile(destination, file.sha256)) return
  const temporary = `${destination}.${process.pid}.${Date.now()}.part`
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10 * 60_000)
  try {
    const response = await fetch(koreanZipformerUrl(file.name), { redirect: 'follow', signal: controller.signal })
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)
    const total = Number(response.headers.get('content-length')) || 0
    let received = 0, previousPercent = -1
    const progress = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length
        const percent = total ? Math.floor(received / total * 100) : 0
        if (percent !== previousPercent && (percent === 100 || percent % 5 === 0)) {
          previousPercent = percent
          onProgress?.(`Downloading Korean speech model: ${percent}%`)
        }
        callback(null, chunk)
      }
    })
    await pipeline(Readable.from(response.body as unknown as AsyncIterable<Uint8Array>), progress, createWriteStream(temporary, { flags: 'wx' }))
    if (!await validFile(temporary, file.sha256)) throw new Error(`SHA-256 mismatch for ${file.name}`)
    await rm(destination, { force: true })
    await rename(temporary, destination)
  } catch (error) {
    throw new Error(`Korean Zipformer download failed for ${file.name}: ${error instanceof Error ? error.message : error}`)
  } finally {
    clearTimeout(timeout)
    await rm(temporary, { force: true }).catch(() => {})
  }
}

export async function ensureKoreanZipformerModel(modelsRoot = join(app.getPath('userData'), 'models', 'sherpa-onnx'), onProgress?: (message: string) => void): Promise<string> {
  if (sharedModelPreparation) return sharedModelPreparation
  const preparation = (async () => {
    const directory = join(modelsRoot, KOREAN_ZIPFORMER_DIR)
    await mkdir(directory, { recursive: true })
    for (const file of Object.values(KOREAN_ZIPFORMER_FILES)) await downloadFile(directory, file, onProgress)
    return directory
  })()
  sharedModelPreparation = preparation
  try { return await preparation } catch (error) {
    if (sharedModelPreparation === preparation) sharedModelPreparation = undefined
    throw error
  }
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
    const modelDir = await (this.options.prepareModel?.() ?? ensureKoreanZipformerModel(undefined, this.options.onProgress))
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
    if (this.fallbackPromise) return this.fallbackPromise
    log.warn('Using SenseVoice fallback:', error)
    this.options.onProgress?.('Korean Zipformer unavailable. Using SenseVoice.')
    this.worker?.dispose(); this.worker = null; this.fallbackActive = true
    this.fallback.setLanguage?.('ko')
    this.fallbackPromise = this.fallback.initialize()
    return this.fallbackPromise
  }

  async processAudio(audioChunk: Float32Array, sampleRate: number, evidence?: SpeechEvidence): Promise<STTResult | null> {
    const generation = this.generation
    try {
      if (this.fallbackActive) {
        await this.fallbackPromise
        return generation === this.generation ? await this.fallback.processAudio(audioChunk, sampleRate, evidence) : null
      }
      if (!this.worker) return null
      const result = await this.worker.transcribe({ samples: audioChunk, sampleRate, evidence })
      return generation === this.generation ? result : null
    } catch (error) {
      try {
        await this.activateFallback(error, generation)
        return generation === this.generation ? await this.fallback.processAudio(audioChunk, sampleRate, evidence) : null
      } catch (fallbackError) {
        log.error('Korean speech fallback failed:', fallbackError)
        return null
      }
    }
  }

  async dispose(): Promise<void> {
    this.generation++; this.worker?.dispose(); this.worker = null; this.initPromise = undefined
    this.fallbackPromise = undefined; this.fallbackActive = false
    await this.fallback.dispose()
  }
}
