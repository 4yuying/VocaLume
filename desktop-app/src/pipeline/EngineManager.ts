import { isLocalCaptionTranslator } from '../engine-selection'
import type {
  EngineConfig,
  STTEngine,
  TranslatorEngine,
  E2ETranslationEngine,
  SpeakerDiarizer,
  SourceLanguage
} from '../engines/types'
import { HybridTranslator } from '../engines/translator/HybridTranslator'
import type { EventEmitter } from 'events'
import { createLogger } from '../main/logger'

const log = createLogger('pipeline')

const ENGINE_INIT_TIMEOUT_MS = 5 * 60_000 // 5 minutes for model download
type EngineLifecycle = { initialize(): Promise<void>; dispose(): Promise<void> }

async function disposeEngine(engine: EngineLifecycle | null): Promise<void> {
  try {
    await engine?.dispose()
  } catch (err) {
    log.warn('Error during engine disposal:', err)
  }
}

/** Optional engines never block the primary engine's startup or its first cue. */
class OptionalEngine<T extends EngineLifecycle> {
  private current?: T
  private attempted = false
  private ready = false
  private retirement?: Promise<void>

  get(create: () => T, initialize: (engine: T) => Promise<void>, onError: (error: unknown) => void): T | null {
    if (this.ready) return this.current ?? null
    if (this.attempted || this.retirement) return null
    this.attempted = true
    try {
      const engine = this.current = create()
      void Promise.resolve().then(() => {
        if (this.current === engine) return initialize(engine)
      }).then(() => {
        if (this.current === engine) this.ready = true
      }).catch(async (error: unknown) => {
        if (this.current !== engine) return
        this.current = undefined
        this.retirement = disposeEngine(engine).finally(() => { this.retirement = undefined })
        onError(error)
        await this.retirement
      })
    } catch (error) {
      onError(error)
    }
    return null
  }

  release(afterUse: Promise<void>): Promise<void> {
    const engine = this.current
    this.current = undefined
    this.attempted = false
    this.ready = false
    if (this.retirement || !engine) return this.retirement ?? Promise.resolve()
    this.retirement = afterUse.then(() => disposeEngine(engine)).finally(() => { this.retirement = undefined })
    return this.retirement
  }
}

/**
 * Manages engine registration, creation, initialization, and disposal.
 * Extracted from TranslationPipeline to separate engine lifecycle from pipeline orchestration.
 */
export class EngineManager {
  private sttFactories = new Map<string, (selected?: EngineConfig['selectedSpeech']) => STTEngine>()
  private translatorFactories = new Map<string, () => TranslatorEngine>()
  private qualityFactories = new Map<string, () => TranslatorEngine>()
  private e2eFactories = new Map<string, () => E2ETranslationEngine>()
  private diarizerFactories = new Map<string, () => SpeakerDiarizer>()

  private lifecycle = 0
  sttEngine: STTEngine | null = null
  translator: TranslatorEngine | null = null
  private failedCaptureTranslator: TranslatorEngine | null = null

  get captureTranslatorFailed(): boolean {
    return !!this.translator && this.translator === this.failedCaptureTranslator
  }

  e2eEngine: E2ETranslationEngine | null = null
  private readonly draftStt = new OptionalEngine<STTEngine>()
  /** Secondary quality translator for adaptive routing (#547) */
  qualityTranslator: TranslatorEngine | null = null
  private qualityLoad?: {
    id: string
    owner?: AbortSignal
    cancel: AbortController
    done: Promise<void>
  }
  /** Speaker diarizer for multi-speaker identification (#549) */
  private readonly diarizer = new OptionalEngine<SpeakerDiarizer>()
  config: EngineConfig | null = null

  registerSTT(id: string, factory: (selected?: EngineConfig['selectedSpeech']) => STTEngine): void {
    this.sttFactories.set(id, factory)
  }

  /** Build a standalone STT engine that the live pipeline does not own. */
  async createSTT(id: string): Promise<STTEngine> {
    const factory = this.sttFactories.get(id)
    if (!factory) throw new Error(`STT engine not found: ${id}`)
    return factory()
  }

  registerTranslator(id: string, factory: () => TranslatorEngine, forQuality?: () => TranslatorEngine): void {
    this.translatorFactories.set(id, factory)
    if (forQuality) this.qualityFactories.set(id, forQuality)
    else this.qualityFactories.delete(id)
  }

  registerE2E(id: string, factory: () => E2ETranslationEngine): void {
    this.e2eFactories.set(id, factory)
  }

  registerDiarizer(id: string, factory: () => SpeakerDiarizer): void {
    this.diarizerFactories.set(id, factory)
  }

  /**
   * Initialize engines for the given configuration.
   * Emits 'engine-loading' status updates via the provided emitter.
   */
  async initializeEngines(config: EngineConfig, emitter: EventEmitter, sourceLanguage: SourceLanguage = 'auto', signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    this.config = config
    const owner = this.lifecycle
    // A factory may resolve after stop and even after the next session has started.
    const requireOwner = (candidate?: EngineLifecycle): void => {
      if (owner === this.lifecycle) return
      if (candidate && candidate !== this.sttEngine && candidate !== this.translator && candidate !== this.e2eEngine) {
        void disposeEngine(candidate)
      }
      throw new Error('Engine startup stopped')
    }

    if (config.mode === 'cascade') {
      const sttId = config.sttEngineId
      const translatorId = config.translatorEngineId
      if (!sttId || !translatorId) {
        throw new Error('cascade mode requires sttEngineId and translatorEngineId')
      }

      const sttFactory = this.sttFactories.get(sttId)
      const translatorFactory = this.translatorFactories.get(translatorId)
      if (!sttFactory) throw new Error(`STT engine not found: ${sttId}`)
      if (translatorId !== 'transcription-only' && !translatorFactory) throw new Error(`Translator engine not found: ${translatorId}`)

      let speechReady = false
      try {
        emitter.emit('engine-loading', 'Loading STT model...')
        const stt = await Promise.resolve(sttFactory(config.selectedSpeech))
        requireOwner(stt)
        this.sttEngine = stt
        stt.setLanguage?.(sourceLanguage)
        signal?.throwIfAborted()
        const startWithCapture = config.separateLiveVoices ||
          ((config.parallelHaasStartup || config.browserHaasStartup) && config.overlapLocalStream && translatorId === 'plamo-3')
        const speechFailed = (error: unknown): void => {
          if (owner !== this.lifecycle || this.sttEngine !== stt) return
          // A tab can switch to transcription while still using this recognizer.
          emitter.emit('recognizer-failed', error)
          if (!signal?.aborted) emitter.emit('error', error)
        }
        const capturing = startWithCapture && stt.id === 'haas-ja-fast' && stt.isOffline &&
          stt.startDuringCapture?.(speechFailed, config.browserHaasStartup === true)
        if (!capturing) {
          // Adaptive routing can require serial startup even on a live browser tab.
          // Preserve the normal wait, cancellation and failure handler in that case.
          let startup: Promise<void>
          if (config.selectedSpeech === 'qasr') startup = stt.initialize(signal)
          else if (config.tabCapture && sttId === 'haas-ja-fast' && sourceLanguage === 'ja' && stt.initializeForTab) {
            startup = stt.initializeForTab()
          } else startup = stt.initialize()
          await this.withTimeout(startup, ENGINE_INIT_TIMEOUT_MS, 'STT initialization')
          requireOwner()
          stt.watchRuntimeFailure?.(speechFailed)
        }

        speechReady = true
        signal?.throwIfAborted()
        if (!translatorFactory || translatorId === 'transcription-only') return
        emitter.emit('engine-loading', 'Initializing translator...')
        const translator = await Promise.resolve(translatorFactory())
        requireOwner(translator)
        this.translator = translator
        signal?.throwIfAborted()
        const overlapping = config.overlapLocalStream && isLocalCaptionTranslator(translator.id) && translator.isOffline &&
          translator.startDuringCapture?.(error => {
            if (owner !== this.lifecycle || this.translator !== translator) return
            // The browser may keep the recognizer while suspending translation.
            // A cancelled startup owner must stay silent, but the model is still unusable.
            this.failedCaptureTranslator = translator
            if (signal?.aborted) return
            emitter.emit('translator-failed', error)
            emitter.emit('error', error)
          })
        if (!overlapping) {
          // Allow time for the 1.35 GB first download before the UI deadline.
          const timeout = translator.id === 'hunyuan-mt-3' || translator.id === 'hunyuan-mt-3-cantonese'
            ? 14 * 60_000 : ENGINE_INIT_TIMEOUT_MS
          await this.withTimeout(translator.initialize(), timeout, 'Translator initialization')
          requireOwner()
        }

        // Wire up draft callback for hybrid translator (#235)
        if (this.translator instanceof HybridTranslator) {
          this.translator.setOnDraft((draft) => {
            emitter.emit('draft-result', draft)
          })
        }
      } catch (err) {
        if (owner !== this.lifecycle) throw err
        await this.disposeEngines()
        if (!speechReady && config.selectedSpeech && !signal?.aborted) {
          const failure = new Error('所選語音模型無法啟動，請在 App 模型庫確認安裝或重選。', { cause: err })
          failure.name = 'SelectedSpeechError'
          throw failure
        }
        throw err
      }
    } else if (config.mode === 'e2e') {
      const e2eId = config.e2eEngineId
      if (!e2eId) throw new Error('e2e mode requires e2eEngineId')

      const e2eFactory = this.e2eFactories.get(e2eId)
      if (!e2eFactory) throw new Error(`E2E engine not found: ${e2eId}`)

      emitter.emit('engine-loading', 'Loading translation model...')
      const e2e = await Promise.resolve(e2eFactory())
      requireOwner(e2e)
      this.e2eEngine = e2e
      signal?.throwIfAborted()
      await this.withTimeout(e2e.initialize(), ENGINE_INIT_TIMEOUT_MS, 'E2E engine initialization')
      requireOwner()
    }
  }

  /**
   * Initialize a secondary quality translator for adaptive routing (#547).
   * Called separately from initializeEngines since it's optional.
   */
  async initQualityTranslator(engineId: string, emitter: EventEmitter, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    const pending = this.qualityLoad
    if (pending) {
      if (pending.id === engineId && pending.owner === signal) return pending.done
      throw new Error('Another quality translator is loading')
    }
    if (this.qualityTranslator?.id === engineId) return
    if (this.qualityTranslator) throw new Error('Dispose the current quality translator before replacing it')
    const factory = this.qualityFactories.get(engineId) ?? this.translatorFactories.get(engineId)
    if (!factory) throw new Error(`Quality translator engine not found: ${engineId}`)

    const cancel = new AbortController()
    const turn = signal ? AbortSignal.any([signal, cancel.signal]) : cancel.signal
    let candidate: TranslatorEngine | undefined
    const stopped = Promise.withResolvers<never>()
    const onAbort = () => {
      stopped.reject(turn.reason)
      try { candidate?.cancelPendingLoad?.() } catch (err) { log.warn('Quality load cancellation failed', err) }
    }
    turn.addEventListener('abort', onAbort, { once: true })
    let timer: ReturnType<typeof setTimeout> | undefined
    // Register ownership before invoking even a synchronous factory or listener.
    const loading = Promise.resolve().then(async () => {
      turn.throwIfAborted()
      emitter.emit('engine-loading', 'Loading quality translation model for adaptive routing...')
      turn.throwIfAborted()
      const engine = await Promise.resolve(factory())
      if (engine === this.translator) throw new Error('The quality factory returned the primary translator')
      candidate = engine
      turn.throwIfAborted()
      // A stale quality preference must not send longer captions off device.
      if (this.translator?.isOffline && !engine.isOffline) throw new Error('Offline captions require an offline quality engine')
      timer = setTimeout(() => cancel.abort(new Error(
        `Quality translator initialization timed out after ${ENGINE_INIT_TIMEOUT_MS / 1000}s`
      )), ENGINE_INIT_TIMEOUT_MS)
      await engine.initialize()
      return engine
    })
    const done = Promise.race([loading, stopped.promise]).then(engine => {
      turn.throwIfAborted()
      this.qualityTranslator = engine
      log.info(`Quality translator initialized: ${engineId}`)
    }).catch(error => {
      // Shared workers must not be terminated. A late acquire still owns
      // one reference, so dispose only once its initialization settles.
      const retire = () => disposeEngine(candidate ?? null)
      void loading.then(retire, retire)
      throw error
    }).finally(() => {
      clearTimeout(timer)
      turn.removeEventListener('abort', onAbort)
      if (this.qualityLoad?.cancel === cancel) this.qualityLoad = undefined
    })
    this.qualityLoad = { id: engineId, owner: signal, cancel, done }
    return done
  }

  getDraftStt(engineId: string): STTEngine | null {
    return this.draftStt.get(() => {
      const factory = this.sttFactories.get(engineId)
      if (!factory) throw new Error(`Draft STT engine not found: ${engineId}`)
      return factory()
    }, engine => this.withTimeout(engine.initialize(), ENGINE_INIT_TIMEOUT_MS, 'Draft STT initialization'),
    error => log.warn('Draft STT initialization failed (non-fatal):', error))
  }

  getDiarizer(engineId: string): SpeakerDiarizer | null {
    return this.diarizer.get(() => {
      const factory = this.diarizerFactories.get(engineId)
      if (!factory) throw new Error(`Diarizer engine not found: ${engineId}`)
      return factory()
    }, engine => this.withTimeout(engine.initialize(), ENGINE_INIT_TIMEOUT_MS, 'Diarizer initialization'),
    error => log.warn('Speaker diarization initialization failed (non-fatal):', error))
  }

  async releaseOptionalEngines(afterUse = Promise.resolve(), keepLiveSpeaker = false): Promise<void> {
    await Promise.all([this.draftStt.release(afterUse), keepLiveSpeaker ? undefined : this.diarizer.release(afterUse)])
  }

  /** Hand the loaded caption translator to another owner instead of disposing it. */
  detachTranslator(id: string): TranslatorEngine | null {
    const translator = this.translator
    if (!translator || translator.id !== id || this.captureTranslatorFailed) return null
    this.translator = null
    return translator
  }

  /** Dispose all active engines and clear references */
  async disposeEngines(): Promise<void> {
    this.lifecycle++
    const pending = this.qualityLoad
    this.qualityLoad = undefined
    pending?.cancel.abort()
    const optionalDisposal = this.releaseOptionalEngines()
    const engines = [
      this.sttEngine, this.translator, this.e2eEngine, this.qualityTranslator
    ]
    this.sttEngine = null
    this.failedCaptureTranslator = null
    this.translator = null
    this.e2eEngine = null
    this.qualityTranslator = null

    for (const engine of engines) await disposeEngine(engine)
    await optionalDisposal
  }

  /** Clear config reference (used on initialization failure) */
  clearConfig(): void {
    this.config = null
  }

  /** Run a promise with a timeout */
  private withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout>
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms)
    })
    return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer))
  }
}
