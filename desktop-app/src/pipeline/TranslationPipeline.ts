import { EventEmitter } from 'events'
import { availableParallelism, totalmem } from 'node:os'
import type {
  EngineConfig,
  STTEngine,
  TranslatorEngine,
  E2ETranslationEngine,
  E2EStreamingSession,
  SpeakerDiarizer,
  TranslationResult,
  Language,
  SourceLanguage,
  GlossaryEntry,
  SpeechEvidence,
  STTResult
} from '../engines/types'
import { E2EStreamingAdapter } from './E2EStreamingAdapter'
import { LocalAgreement } from './LocalAgreement'
import { ContextBuffer } from './ContextBuffer'
import { TranslationCache } from './TranslationCache'
import { recoverFinalTranslation } from './FinalTranslationRecovery'
import { EngineManager } from './EngineManager'
import { StreamingProcessor } from './StreamingProcessor'
import { RecognitionCheckpoint } from './RecognitionCheckpoint'
import { isSpeechToneMode, type SpeechToneMode } from './SpeechTone'
import { GERProcessor } from './GERProcessor'
import { MemoryMonitor } from './MemoryMonitor'
import { AdaptiveRouter } from './AdaptiveRouter'
import { canRewriteCantonese, isLocalCaptionTranslator } from '../engine-selection'
import { plamoHistory } from '../main/plamo-3-prompt'
import type { AdaptiveRoutingConfig, FinalRoutingAttempt } from './AdaptiveRouter'
import { createLogger } from '../main/logger'
import { isNetworkCascadeTranslator } from '../engine-selection'
import { contextualShortReply } from '../engines/translator/contextual-short-reply'
import { dialogueBudget, performanceState, subscribePerformanceState } from '../main/performance-state'

const log = createLogger('pipeline')

export interface PipelineEvents {
  result: (result: TranslationResult) => void
  'interim-result': (result: TranslationResult) => void
  /** Draft result from hybrid translation mode — shown immediately before LLM refinement */
  'draft-result': (result: TranslationResult) => void
  /** Draft STT interim result — fast Moonshine Tiny JA result before primary STT (#536) */
  'draft-stt-result': (result: TranslationResult) => void
  /** GER-corrected result — async post-correction of STT errors (#409) */
  'ger-corrected': (result: TranslationResult) => void
  'translation-failed': (result: TranslationResult) => void
  /** The translator could not load although captions already run */
  'translator-failed': (error: unknown) => void
  'recognizer-failed': (error: unknown) => void
  error: (error: Error) => void
  'engine-loading': (message: string) => void
  'engine-ready': () => void
  'state-change': (state: PipelineState) => void
}

/**
 * Pipeline lifecycle states (#52).
 * Valid transitions:
 *   IDLE → INITIALIZING → IDLE → start() → RUNNING (normal lifecycle)
 *   RUNNING → RECOVERING → IDLE → INITIALIZING → IDLE → RUNNING (auto-recovery)
 *   RUNNING → INITIALIZING → RUNNING (hot-swap engine)
 *   any → IDLE (dispose/stop)
 */
export enum PipelineState {
  /** Not running, engines may or may not be loaded */
  IDLE = 'idle',
  /** Engine switch or initialization in progress */
  INITIALIZING = 'initializing',
  /** Running and ready to process audio */
  RUNNING = 'running',
  /** Auto-recovering from consecutive errors */
  RECOVERING = 'recovering'
}

const MAX_CONSECUTIVE_ERRORS = 3
const RECOVERY_DELAY_MS = 1000

/** File imports resolve overlapping source speech before machine translation. */
export interface FileSegmentOptions {
  prepareSource: (recognized: STTResult) => string | null
  onTranslationFailure: (result: TranslationResult) => void
  publish: () => boolean
  signal: AbortSignal
}

/**
 * Manages the STT → Translation pipeline.
 * Supports two modes:
 * - cascade: STTEngine + TranslatorEngine (online mode)
 * - e2e: E2ETranslationEngine (offline mode)
 *
 * Engines are swappable at runtime via switchEngine().
 *
 * Delegates to:
 * - EngineManager — engine registration, creation, lifecycle
 * - StreamingProcessor — streaming audio processing and lock management
 * - MemoryMonitor — periodic memory usage logging
 */
export class TranslationPipeline extends EventEmitter {
  private _state: PipelineState = PipelineState.IDLE
  private agreement = new LocalAgreement()
  private contextBuffer = new ContextBuffer()
  private translationCache = new TranslationCache()

  // Language configuration
  private suspended = false
  private translationTurn = new AbortController()
  private transcriptPreview?: { checkpoint: RecognitionCheckpoint; owner?: AbortSignal }

  get transcriptionOnly(): boolean {
    return this.suspended || this.engineManager.config?.translatorEngineId === 'transcription-only'
  }

  /** Invalidate pending finals without disposing an active browser recognizer. */
  setTranslationSuspended(suspended: boolean): void {
    if (this.suspended === suspended) return
    this.suspended = suspended
    this.generation++
    this.transcriptPreview = undefined
    this.translationTurn.abort()
    this.translationTurn = new AbortController()
    if (suspended) this.engineManager.qualityTranslator?.releaseOptionalModel?.('suspended')
    this.streaming.reset()
    this.ger.reset()
    this.agreement.reset()
    this.contextBuffer.reset()
    this.translationCache.clear()
  }

  async transcribe(audio: Float32Array, rate: number, interim = false, evidence?: SpeechEvidence, signal?: AbortSignal): Promise<TranslationResult | null> {
    const generation = this.generation
    const recognizer = this.engineManager.sttEngine
    if (!this.running || !recognizer || signal?.aborted) return null
    if (evidence?.glance || evidence?.recoveryOnly || evidence?.preparationOnly) return null
    signal ??= this.translationTurn.signal
    const revision = this.configurationRevision
    // Only reuse a complete, local reading of this exact window. A changing
    // voice guard or even one extra frame must go through the decoder again.
    const key = evidence?.segment && recognizer.isOffline && !recognizer.warming
      ? JSON.stringify([recognizer.id, audio.length, evidence]) : undefined
    const preview = this.transcriptPreview
    const cached = key && preview && !preview.owner?.aborted
      ? preview.checkpoint.reuse(audio, rate, evidence, key, interim ? undefined : recognizer) : null
    if (!cached || !interim) this.transcriptPreview = undefined
    const heard = cached ?? await recognizer.processAudio(audio, rate, evidence?.checkpointOnly ? undefined : evidence, signal)
    if (!this.running || generation !== this.generation || revision !== this.configurationRevision ||
        signal?.aborted || !heard?.text.trim()) return null
    if (!cached && interim && key && heard.isFinal) {
      const checkpoint = new RecognitionCheckpoint()
      checkpoint.remember(audio, rate, evidence, heard, key, recognizer)
      this.transcriptPreview = { checkpoint, owner: signal }
    }
    const result = { sourceText: heard.text, translatedText: '', transcriptionOnly: true, sourceLanguage: heard.language,
      targetLanguage: this.targetLanguage, timestamp: interim ? Date.now() : this.streaming.nextFinalTimestamp(), isInterim: interim }
    this.emit(interim ? 'interim-result' : 'result', result)
    return result
  }

  private sourceLanguage: SourceLanguage = 'auto'
  private speechToneMode: SpeechToneMode = 'off'
  private targetLanguage: Language = 'en'

  // SimulMT state
  private simulMtEnabled = false
  private simulMtWaitK = 3

  // Draft STT state (#536)
  private draftSttEnabled = false
  private draftSttEngineId = 'moonshine-tiny-ja'

  // Speaker diarization state (#549)
  private diarizationEnabled = false

  // Batch processing mutex — STT engines assume sequential access (#217)
  private batchLock = false

  // Processing lock — prevents disposeEngines() while processAudio is in-flight
  private processingCount = 0
  private processingDoneResolvers: (() => void)[] = []

  // Auto-recovery state
  private consecutiveErrors = 0

  // Session generation counter (#719). Bumped on every engine switch / stop so
  // async results scheduled under a previous engine are dropped instead of emitted.
  private generation = 0
  private stopRevision = 0
  private configurationRevision = 0

  // E2E streaming session state (#719)
  private streamingSession: E2EStreamingSession | null = null
  private sessionAbort: AbortController | null = null
  private sessionStartPromise: Promise<E2EStreamingSession | null> | null = null

  // Glossary terms for context-aware translation
  private glossary: GlossaryEntry[] = []

  // Adaptive quality routing (#547)
  private adaptiveRouter = new AdaptiveRouter()
  private adaptiveRoutingQualityEngineId: string | null = null

  // Delegates
  private engineManager = new EngineManager()
  private memoryMonitor = new MemoryMonitor()
  private streaming: StreamingProcessor
  private ger: GERProcessor
  private unsubscribePerformance?: () => void

  constructor() {
    super()
    this.streaming = new StreamingProcessor({
      emitter: this,
      agreement: this.agreement,
      contextBuffer: this.contextBuffer,
      getSTTEngine: () => this.engineManager.sttEngine,
      getTranslator: () => this.engineManager.translator,
      getGlossary: () => this.glossary,
      getCachedTranslation: (text, from, to) => {
        // These local models intentionally ignore previous utterance context.
        if (!['hunyuan-mt-15', 'hunyuan-mt-2', 'hunyuan-mt-3'].includes(this.engineManager.translator?.id ?? '') || this.canRouteQuality) return undefined
        return this.translationCache.get(text, from, to)
      },
      canReuseInterimTranslation: () => !this.canRouteQuality,
      // An optional preview can stay visible longer on a constrained Windows
      // machine. The first preview and all acoustic finals bypass this floor.
      previewMinIntervalMs: process.platform === 'win32' && availableParallelism() <= 8 && totalmem() <= 9 * 1024 ** 3
        ? 1600 : 0,
      translateFinal: this.translateFinal.bind(this),
      rewritesCantonese: () => this.rewritesCantonese(),
      getSimulMtConfig: () => ({ enabled: this.simulMtEnabled, waitK: this.simulMtWaitK }),
      getSpeechToneMode: () => this.speechToneMode,
      getSourceLanguage: () => this.sourceLanguage === 'yue' && this.engineManager.config?.selectedSpeech !== 'qasr'
        ? 'zh' : this.sourceLanguage,
      resolveTargetLanguage: (lang) => this.resolveTargetLanguage(lang),
      incrementProcessing: () => { this.processingCount++ },
      decrementProcessing: () => {
        this.processingCount--
        if (this.processingCount === 0) {
          for (const resolve of this.processingDoneResolvers) resolve()
          this.processingDoneResolvers = []
        }
      },
      getGER: () => this.ger,
      getDraftSTTEngine: () => {
        if (!this.draftSttEnabled) return null
        if (this.draftSttEngineId === 'moonshine-tiny-ja' && this.sourceLanguage !== 'ja' && this.sourceLanguage !== 'auto') return null
        return this.engineManager.getDraftStt(this.draftSttEngineId)
      },
      useOverlap: () => this.diarizationEnabled && !!this.engineManager.config?.separateLiveVoices,
      getDiarizer: () => this.diarizationEnabled
        ? process.platform === 'win32' ? this.engineManager.getDiarizer('sherpa-speaker')
          : process.platform === 'darwin' && process.arch === 'arm64' ? this.engineManager.getDiarizer('fluid-audio') : null
        : null,
      getGeneration: () => this.generation
    })
    this.ger = new GERProcessor({
      emitter: this,
      getTranslator: () => this.engineManager.translator,
      getGlossary: () => this.glossary,
      getGeneration: () => this.generation,
      rewritesCantonese: () => this.rewritesCantonese(),
      getConfigurationRevision: () => this.configurationRevision
    })
  }

  // --- State management ---

  get state(): PipelineState {
    return this._state
  }

  private setState(newState: PipelineState): void {
    const prev = this._state
    this._state = newState
    this.emit('state-change', newState)
    log.info(`${prev} → ${newState}`)
  }

  /** Whether the pipeline is actively processing audio */
  get running(): boolean {
    return this._state === PipelineState.RUNNING
  }

  /** Whether the pipeline is in any active state (running or recovering) */
  get active(): boolean {
    return this._state === PipelineState.RUNNING || this._state === PipelineState.RECOVERING
  }

  get currentConfig(): EngineConfig | null {
    return this.engineManager.config
  }

  get captureTranslatorFailed(): boolean {
    return this.engineManager.captureTranslatorFailed
  }

  get captionPair(): { source: SourceLanguage; target: Language } {
    return { source: this.sourceLanguage, target: this.targetLanguage }
  }

  getTranslator(): TranslatorEngine | null {
    return this.engineManager.translator
  }

  getTranslatorForBackgroundText(): TranslatorEngine | null {
    const translator = this.getTranslator()
    const completeSentencePair = ['ja', 'zh'].includes(this.sourceLanguage) && ['ja', 'zh'].includes(this.targetLanguage)
    return this.running && !this.captureTranslatorFailed && translator && isLocalCaptionTranslator(translator.id) && (!this.simulMtEnabled || completeSentencePair) ? translator : null
  }

  get sessionStartTime(): number | null {
    return this.memoryMonitor.sessionStartTime
  }

  /** Get translation cache hit/miss statistics */
  get cacheStats() {
    return this.translationCache.stats
  }

  /** Check if a specific transition is allowed */
  private canTransitionTo(target: PipelineState): boolean {
    switch (target) {
      case PipelineState.INITIALIZING:
        return this._state === PipelineState.IDLE || this._state === PipelineState.RUNNING
      case PipelineState.RUNNING:
        return this._state === PipelineState.INITIALIZING || this._state === PipelineState.RECOVERING
      case PipelineState.RECOVERING:
        return this._state === PipelineState.RUNNING
      case PipelineState.IDLE:
        return true // can always go to IDLE (dispose/stop)
      default:
        return false
    }
  }

  private resetCaptionContext(): void {
    this.configurationRevision++
    this.transcriptPreview = undefined
    this.translationTurn.abort()
    this.translationTurn = new AbortController()
    this.translationCache.clear()
    this.streaming.resetSourceContext()
    this.agreement.reset()
    this.ger.reset()
    this.contextBuffer.reset()
    if (this.simulMtEnabled) this.engineManager.translator?.resetSimulMtSession?.()
  }

  /** Set glossary terms for context-aware translation */
  setGlossary(glossary: GlossaryEntry[]): void {
    this.resetCaptionContext()
    this.glossary = glossary.map(entry => ({ ...entry }))
    this.engineManager.sttEngine?.setVocabularyHints?.(this.glossary.map(entry => entry.source))
    this.engineManager.sttEngine?.setGlossary?.(this.glossary)
    this.adaptiveRouter.setGlossary(glossary)
  }

  /** Configure source and target languages */
  setLanguageConfig(source: SourceLanguage, target: Language): void {
    const changed = this.sourceLanguage !== source || this.targetLanguage !== target
    // A recognizer bound to a library selection can reject a new source.
    this.engineManager.sttEngine?.setLanguage?.(source)
    this.sourceLanguage = source
    this.targetLanguage = target
    if (changed) {
      // Retire audio still waiting for desktop admission, before it reaches STT.
      if (this.engineManager.config?.mode === 'cascade') this.generation++
      this.resetCaptionContext()
    }
  }

  /** Configure optional speech punctuation and laughter presentation. */
  setSpeechToneMode(mode: unknown): void {
    this.speechToneMode = isSpeechToneMode(mode) ? mode : 'off'
    if (this.speechToneMode === 'off') this.streaming.stopToneAnalysis()
  }

  /** Configure simultaneous translation (Wait-k policy) */
  setSimulMt(enabled: boolean, waitK: number): void {
    if (this.simulMtEnabled && !enabled) this.streaming.retireSimulMtPreview()
    this.simulMtEnabled = enabled
    this.simulMtWaitK = Math.max(1, Math.min(waitK, 10))
  }

  /** Enable or disable GER (Generative Error Correction) post-processing (#409) */
  setGEREnabled(enabled: boolean): void {
    this.ger.setEnabled(enabled)
  }

  /** Enable or disable draft STT for fast interim results (#536) */
  setDraftSttEnabled(enabled: boolean, engineId = 'moonshine-tiny-ja'): void {
    this.draftSttEnabled = enabled
    this.draftSttEngineId = engineId
  }

  /** Enable or disable speaker diarization (#549) */
  setDiarizationEnabled(enabled: boolean): void {
    this.diarizationEnabled = enabled
    if (!enabled) this.streaming.stopOverlap()
  }

  /** Configure adaptive quality routing (#547) */
  setAdaptiveRouting(config: Partial<AdaptiveRoutingConfig>, qualityEngineId?: string): void {
    this.adaptiveRouter.setConfig(config)
    if (qualityEngineId !== undefined) {
      this.adaptiveRoutingQualityEngineId = qualityEngineId
    }
  }

  // An enabled checkbox alone does not mean a second engine was installed,
  // started or distinct from the requested primary engine.
  private get canRouteQuality(): boolean {
    return this.adaptiveRouter.isReady && this.adaptiveRouter.enabled
  }

  /** Get adaptive routing telemetry summary (#547) */
  getRoutingTelemetry() {
    return this.adaptiveRouter.getTelemetrySummary()
  }

  // --- Engine registration (delegated to EngineManager) ---

  registerSTT(id: string, factory: (selected?: EngineConfig['selectedSpeech']) => STTEngine): void {
    this.engineManager.registerSTT(id, factory)
  }

  /** Standalone STT engine for one-off recognition outside the live session. */
  createSTT(id: string): Promise<STTEngine> {
    return this.engineManager.createSTT(id)
  }

  registerTranslator(id: string, factory: () => TranslatorEngine, forQuality?: () => TranslatorEngine): void {
    this.engineManager.registerTranslator(id, factory, forQuality)
  }

  registerE2E(id: string, factory: () => E2ETranslationEngine): void {
    this.engineManager.registerE2E(id, factory)
  }

  registerDiarizer(id: string, factory: () => SpeakerDiarizer): void {
    this.engineManager.registerDiarizer(id, factory)
  }

  // --- Processing lock ---

  /** Wait until all in-flight processAudio calls complete */
  private async waitForProcessing(): Promise<void> {
    if (this.processingCount === 0) return
    return new Promise((resolve) => {
      this.processingDoneResolvers.push(resolve)
    })
  }

  // --- Lifecycle ---

  /** Switch to a new engine configuration. Disposes previous engines. */
  async switchEngine(config: EngineConfig, signal?: AbortSignal): Promise<void> {
    if (!this.canTransitionTo(PipelineState.INITIALIZING)) {
      throw new Error(`Cannot switch engine in state: ${this._state}`)
    }

    const owner = this.stopRevision
    const requireOwner = (): void => {
      if (owner !== this.stopRevision) throw new Error('Engine startup stopped')
    }
    const prevState = this._state
    this.setState(PipelineState.INITIALIZING)

    try {
      // A live recognizer or translator may itself be waiting for cancellation.
      // Keep the engines and the recognition lock until their callers unwind.
      if (prevState === PipelineState.RUNNING && this.engineManager.config?.mode === 'cascade') {
        requireOwner()
        this.resetCaptionContext()
      }
      await this.waitForProcessing()
      requireOwner()
      // stop()-equivalent reset (#719): bump the generation and clear all streaming
      // state so results scheduled under the previous engine are never emitted after
      // the switch (stale LocalAgreement / ContextBuffer / SimulMT / GER / e2e output).
      this.generation++
      this.transcriptPreview = undefined
      await this.teardownStreamingSession(false)
      requireOwner()
      this.agreement.reset()
      this.contextBuffer.reset()
      this.streaming.reset()
      this.ger.reset()
      this.translationCache.clear()
      // A replacement may fail before either new route is installed.
      this.adaptiveRouter.detachEngines()
      await this.engineManager.disposeEngines()
      requireOwner()
      signal?.throwIfAborted()
      // Start the opt-in helper concurrently. It never owns the caption startup barrier.
      const pressure = performanceState()
      if (this.diarizationEnabled && config.mode === 'cascade' && config.translatorEngineId !== 'transcription-only' &&
          process.platform === 'darwin' && process.arch === 'arm64' && dialogueBudget(pressure, !!config.separateLiveVoices) !== 'off') this.engineManager.getDiarizer('fluid-audio')
      await this.engineManager.initializeEngines(config, this, this.sourceLanguage, signal)
      requireOwner()
      signal?.throwIfAborted()
      this.engineManager.sttEngine?.setLanguage?.(this.sourceLanguage)
      this.engineManager.sttEngine?.setVocabularyHints?.(this.glossary.map(entry => entry.source))
      this.engineManager.sttEngine?.setGlossary?.(this.glossary)

      // Initialize adaptive routing quality engine if enabled (#547)
      if (!this.transcriptionOnly && this.adaptiveRouter.enabled && config.mode === 'cascade') {
        try {
          const qualityEngineId = this.adaptiveRoutingQualityEngineId
          // Only init quality engine if it's different from the primary translator
          if (qualityEngineId && qualityEngineId !== config.translatorEngineId) {
            await this.engineManager.initQualityTranslator(qualityEngineId, this, signal)
            requireOwner()
            signal?.throwIfAborted()
            this.adaptiveRouter.setFastEngine(this.engineManager.translator)
            this.adaptiveRouter.setQualityEngine(this.engineManager.qualityTranslator)
            log.info(`Adaptive routing: fast=${config.translatorEngineId}, quality=${qualityEngineId}`)
          } else {
            log.info('Adaptive routing: quality engine same as primary — routing disabled')
          }
        } catch (err) {
          if (owner !== this.stopRevision || signal?.aborted) throw err
          log.warn('Quality translator initialization failed (non-fatal):', err)
          this.emit('engine-loading', 'Quality engine not available — using single engine mode')
          this.adaptiveRouter.detachEngines()
        }
      }

      signal?.throwIfAborted()
      // If was RUNNING (hot-swap), go back to RUNNING; otherwise stay IDLE until start()
      if (prevState === PipelineState.RUNNING) {
        this.setState(PipelineState.RUNNING)
      } else {
        // Stay in INITIALIZING — caller will call start() to transition to RUNNING
        // Actually, transition to IDLE so start() can be called
        this.setState(PipelineState.IDLE)
      }
      this.emit('engine-ready')
    } catch (err) {
      // A stopped load no longer owns this manager or the next session.
      if (owner !== this.stopRevision) throw err
      this.engineManager.clearConfig()
      this.adaptiveRouter.detachEngines()
      await this.engineManager.disposeEngines()
      if (owner !== this.stopRevision) throw err
      // A failed restart is terminal. Observers release capture only when the clock is clear.
      this.endMonitoring()
      this.setState(PipelineState.IDLE)
      if (!signal?.aborted) this.emit('error', err instanceof Error ? err : new Error(String(err)))
      throw err
    }
  }

  start(): void {
    if (this._state !== PipelineState.IDLE) {
      log.warn(`Cannot start in state: ${this._state}`)
      return
    }
    this.setState(PipelineState.RUNNING)
    this.consecutiveErrors = 0
    this.memoryMonitor.start()
    // Pressure may have changed during speech engine startup, before subscription.
    let underPressure = false
    const applyBudget = (state: ReturnType<typeof performanceState>) => {
      const constrained = state.memoryPressure === 'warning' || state.memoryPressure === 'critical'
      // Once per pressure transition. Repeated notifications must not turn
      // every translated sentence into a fresh model load.
      if (constrained && !underPressure) this.engineManager.qualityTranslator?.releaseOptionalModel?.('memory')
      underPressure = constrained
      if (state.auxiliaryWorkPaused) this.streaming.pauseAuxiliaryWork()
      const mode = dialogueBudget(state, this.liveDialogueActive)
      if (mode === 'off') this.streaming.stopOverlap()
      if (state.speculativeTranslationPaused || state.lowPowerMode) {
        void this.engineManager.releaseOptionalEngines(this.streaming.waitForOptionalWork(), mode === 'limited')
      }
    }
    applyBudget(performanceState())
    this.unsubscribePerformance ??= subscribePerformanceState(applyBudget)
  }

  private endMonitoring(): void {
    this.unsubscribePerformance?.()
    this.unsubscribePerformance = undefined
    this.memoryMonitor.stop()
  }

  /** Stop the session. With `retainTranslator`, a loaded translator of that id is
   * returned to the caller undisposed, so text translation can keep using it. */
  async stop(options: { retainTranslator?: string } = {}): Promise<TranslatorEngine | null> {
    this.stopRevision++
    this.translationTurn.abort()
    this.translationTurn = new AbortController()
    this.consecutiveErrors = 0
    this.adaptiveRouter.detachEngines()
    this.endMonitoring()
    this.setState(PipelineState.IDLE)
    // Bump generation and tear down the e2e session so no stale async result is
    // emitted after stop (#719).
    this.generation++
    this.transcriptPreview = undefined
    await this.teardownStreamingSession(false)
    this.streaming.reset()
    this.ger.reset()
    this.agreement.reset()
    this.contextBuffer.reset()
    this.translationCache.clear()
    const retained = options.retainTranslator ? this.engineManager.detachTranslator(options.retainTranslator) : null
    // Dispose engines to free memory (#211)
    await this.engineManager.disposeEngines()
    return retained
  }

  // --- Audio processing ---

  async process(audioChunk: Float32Array, sampleRate: number, file?: FileSegmentOptions): Promise<TranslationResult | null> {
    if (file?.signal.aborted) return null
    if (this._state !== PipelineState.RUNNING || !this.engineManager.config) return null
    if (this.batchLock) return null
    if (this.transcriptionOnly) return file ? null : this.transcribe(audioChunk, sampleRate)

    this.processingCount++
    this.batchLock = true
    const generation = this.generation, revision = this.configurationRevision
    const current = (): boolean => !file?.signal.aborted && this.running &&
      generation === this.generation && revision === this.configurationRevision
    try {
      let result: TranslationResult | null = null

      if (this.engineManager.config.mode === 'e2e' && this.engineManager.e2eEngine) {
        // E2E recognizers cannot apply the source check used by file review.
        if (file && !file.publish()) return null
        result = await this.engineManager.e2eEngine.processAudio(audioChunk, sampleRate)
      } else if (this.engineManager.config.mode === 'cascade' && this.engineManager.sttEngine) {
        result = await this.processCascade(audioChunk, sampleRate, current, file)
      }

      if (!current()) return null
      if (result && (!file || file.publish())) {
        this.consecutiveErrors = 0
        this.emit('result', result)
      }
      return result
    } catch (err) {
      if (!current() || file && !file.publish()) return null
      this.consecutiveErrors++
      const error = err instanceof Error ? err : new Error(String(err))
      this.emit('error', error)

      if (this.consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        this.scheduleRecovery()
      }

      return null
    } finally {
      this.batchLock = false
      this.processingCount--
      if (this.processingCount === 0) {
        for (const resolve of this.processingDoneResolvers) resolve()
        this.processingDoneResolvers = []
      }
    }
  }

  private rewritesCantonese(): boolean {
    return this.sourceLanguage === 'yue' && canRewriteCantonese(this.engineManager.translator?.id)
  }

  private async translateFinal(
    text: string, from: Language, to: Language, recognitionConfidence?: number, sourceContext?: string, signal?: AbortSignal,
    onPartial?: (text: string) => void
  ): Promise<string> {
    if (this.transcriptionOnly) throw new Error('TRANSLATION_DISABLED')
    // File jobs already own a dedicated signal cancelled by media-file-ipc on power-off.
    signal ??= this.translationTurn.signal
    signal.throwIfAborted()
    const translator = this.engineManager.translator
    const generation = this.generation
    const revision = this.configurationRevision
    const current = (): boolean => !signal?.aborted && this.running && generation === this.generation &&
      revision === this.configurationRevision && translator === this.engineManager.translator && to === this.targetLanguage
    if (from === to) {
      if (from !== 'zh' || !translator || !this.rewritesCantonese()) return text
      // Explicit Cantonese reported as zh still needs a real translation.
      return recoverFinalTranslation(() => translator.translate(text, from, to, {
        cantoneseToWrittenChinese: true, previousSegments: [], glossary: this.glossary, signal
      }), current)
    }
    const contextual = contextualShortReply(text, from, to, sourceContext)
    if (contextual !== undefined && !this.glossary.some(entry => entry.source && text.includes(entry.source))) return contextual
    if (!translator) throw new Error('Translator engine not initialized')
    const context = { ...this.contextBuffer.forCaption(from, to, this.glossary.length ? this.glossary : undefined, sourceContext, translator.id),
      ...(this.sourceLanguage === 'yue' && (translator.id === 'hunyuan-mt-3' ||
        (isLocalCaptionTranslator(translator.id) && this.canRouteQuality && this.engineManager.qualityTranslator?.id === 'hunyuan-mt-3')) && { captionSource: 'yue' as const }),
      ...(signal && { signal }), ...(onPartial && { onPartial }) }
    // For other directions some engines still consume generated history. Avoid
    // carrying an answer from a different previous segment over to this cue.
    const allowCache = !this.canRouteQuality && ((from === 'ja' && to === 'zh') ||
      !['gemini-translate', 'deepl-translate', 'rotation-controller'].includes(translator.id))
    const cacheContext = allowCache ? translationCacheContext(translator.id, context.previousSegments, sourceContext) : undefined
    if (allowCache) {
      const cached = this.translationCache.get(text, from, to, cacheContext)
      if (cached !== undefined) return cached
    }
    // Share rejection evidence only with this final's existing, time-bounded retry.
    const attempt: FinalRoutingAttempt | undefined = this.canRouteQuality ? {} : undefined
    const translated = await recoverFinalTranslation(async () => {
      if (this.canRouteQuality) {
        return (await this.adaptiveRouter.translate(text, from, to, context, recognitionConfidence, attempt)).translated
      }
      if (attempt?.rejected) throw attempt.rejected.error
      return translator.translate(text, from, to, context)
    }, current)
    if (current() && allowCache) this.translationCache.set(text, from, to, translated, cacheContext)
    return translated
  }

  private async processCascade(
    audioChunk: Float32Array,
    sampleRate: number,
    current: () => boolean,
    file?: FileSegmentOptions
  ): Promise<TranslationResult | null> {
    const recognizer = this.engineManager.sttEngine
    if (!recognizer) return null

    const t0 = performance.now()
    const stopFileRecognition = (): void => {
      // File IPC owns this session. Retire only the recognizer that took the
      // job, including any native worker or sidecar currently decoding it.
      if (this.engineManager.sttEngine !== recognizer) return
      this.engineManager.sttEngine = null
      void recognizer.dispose().catch(error => log.warn('File recognizer cleanup failed:', error))
    }
    file?.signal.addEventListener('abort', stopFileRecognition, { once: true })
    let sttResult: STTResult | null
    try {
      sttResult = file ? await recognizer.processAudio(audioChunk, sampleRate)
        : await recognizer.processAudio(audioChunk, sampleRate, undefined, this.translationTurn.signal)
    } finally {
      file?.signal.removeEventListener('abort', stopFileRecognition)
    }
    if (!current()) return null
    const sttMs = (performance.now() - t0).toFixed(0)
    if (!sttResult || !sttResult.isFinal || !sttResult.text.trim()) {
      log.info(`STT: ${sttMs}ms → (no result)`)
      return null
    }
    log.info(`STT: ${sttMs}ms → length=${sttResult.text.length} [${sttResult.language}]`)

    const sourceText = file ? file.prepareSource(sttResult) : sttResult.text
    if (!sourceText?.trim()) return null
    const targetLang = this.resolveTargetLanguage(sttResult.language)
    const publish = !file || file.publish()
    if (publish) this.emit('source-result', sourceText)
    if (!current()) return null

    try {
      const t1 = performance.now()
      const translated = await this.translateFinal(sourceText, sttResult.language, targetLang,
        file ? undefined : sttResult.confidence, undefined, file?.signal)

      if (!current()) return null
      log.info(`Translate: ${(performance.now() - t1).toFixed(0)}ms → length=${translated.length}`)
      if (publish) {
        const passThrough = sttResult.language === targetLang && !(targetLang === 'zh' && this.rewritesCantonese())
        this.contextBuffer.add(sourceText, passThrough ? null : translated)
      }

      // Fire-and-forget GER correction (async, non-blocking)
      const timestamp = file ? Date.now() : this.streaming.nextFinalTimestamp()
      if (!file) this.ger.maybeCorrect(
        sourceText,
        sttResult.confidence,
        sttResult.language,
        targetLang,
        timestamp,
        translated || undefined
      )

      return {
        sourceText,
        translatedText: translated,
        sourceLanguage: sttResult.language,
        targetLanguage: targetLang,
        timestamp,
        confidence: sttResult.confidence
      }
    } catch (translatorErr) {
      if (!current()) return null
      log.error('Translator error:', translatorErr)
      const failed = {
        sourceText, translatedText: '', sourceLanguage: sttResult.language,
        targetLanguage: targetLang, timestamp: Date.now()
      } satisfies TranslationResult
      file?.onTranslationFailure(failed)
      if (publish) {
        this.emit('translation-failed', failed)
        this.emit('error', new Error(`Translation failed: ${translatorErr instanceof Error ? translatorErr.message : translatorErr}`))
      }
      return null
    }
  }

  /** Fire-and-forget recovery — does not block the IPC handler (#218) */
  private scheduleRecovery(): void {
    this.attemptRecovery().catch((err) => {
      log.error('Background recovery error:', err)
    })
  }

  private async attemptRecovery(): Promise<void> {
    if (!this.canTransitionTo(PipelineState.RECOVERING) || !this.engineManager.config) return
    const owner = this.stopRevision
    const config = this.engineManager.config
    this.setState(PipelineState.RECOVERING)

    log.info('Attempting auto-recovery after consecutive errors...')
    this.emit('engine-loading', 'Recovering from errors...')

    try {
      await new Promise((resolve) => setTimeout(resolve, RECOVERY_DELAY_MS))
      // stop() may have retired this session or a new caption pair may own it.
      if (owner !== this.stopRevision || this._state !== PipelineState.RECOVERING ||
          this.engineManager.config !== config) return

      // Reset streaming state before re-initializing engines
      this.agreement.reset()
      this.contextBuffer.reset()
      this.streaming.lastTranslatedConfirmed = ''
      this.streaming.simulMtPreviousOutput = ''

      // Temporarily go to IDLE so switchEngine can transition to INITIALIZING
      this.setState(PipelineState.IDLE)
      if (owner !== this.stopRevision) return
      await this.switchEngine(config)
      if (owner !== this.stopRevision) return
      this.consecutiveErrors = 0

      // switchEngine leaves us in IDLE, so start again
      this.setState(PipelineState.RUNNING)
      this.memoryMonitor.start()
      log.info('Auto-recovery successful')
    } catch (err) {
      if (owner !== this.stopRevision) return
      log.error('Auto-recovery failed:', err)
      this.consecutiveErrors = 0 // reset to prevent re-triggering
      this.setState(PipelineState.IDLE)
      this.emit('error', new Error('Auto-recovery failed. Please restart manually.'))
    }
  }

  get liveDialogueActive(): boolean {
    return this.diarizationEnabled && !!this.engineManager.config?.separateLiveVoices
  }

  // --- Streaming (delegated to StreamingProcessor) ---

  async processStreaming(audioBuffer: Float32Array, sampleRate: number, evidence?: SpeechEvidence,
    onGlanceDecoded?: () => void): Promise<TranslationResult | null> {
    if (this._state !== PipelineState.RUNNING || !this.engineManager.config) return null
    if (this.engineManager.config.mode !== 'cascade') return null
    if (this.transcriptionOnly) return evidence?.glance ? null : this.transcribe(audioBuffer, sampleRate, true, evidence)
    return onGlanceDecoded ? this.streaming.processStreaming(audioBuffer, sampleRate, evidence, onGlanceDecoded)
      : this.streaming.processStreaming(audioBuffer, sampleRate, evidence)
  }

  get audioPreviewDelayMs(): number {
    return this.running && this.engineManager.config?.mode === 'cascade' ? this.streaming.previewDelayMs() : 1500
  }

  interruptStreamingPreview(ending?: Pick<SpeechEvidence, 'segment' | 'speechEndSample' | 'speechSeconds'>): void {
    this.streaming.interruptStreamingPreview(ending)
  }

  /** GPU-local translation and recognition competed in matched load tests.
   * Only network translators can overlap without increasing local GPU pressure. */
  get canOverlapFinalTranslation(): boolean {
    return !this.transcriptionOnly && isNetworkCascadeTranslator(this.engineManager.config?.translatorEngineId) && !this.simulMtEnabled
  }

  /** Whether results tell the capture where Japanese captions end. */
  get guidesCaptions(): boolean {
    return !this.transcriptionOnly && this.sourceLanguage === 'ja' && this.engineManager.config?.mode === 'cascade' && !!this.engineManager.sttEngine?.recognizeWords
  }

  /** Identity for captured audio waiting to be accepted by this session. */
  get audioSessionGeneration(): number {
    return this.generation
  }

  async prepareFinalStreaming(audioChunk: Float32Array, sampleRate: number, evidence?: SpeechEvidence) {
    if (!this.running || this.engineManager.config?.mode !== 'cascade') return null
    if (this.transcriptionOnly) return null
    return this.streaming.prepareFinalStreaming(audioChunk, sampleRate, evidence)
  }

  async finalizeStreaming(audioChunk: Float32Array, sampleRate: number, evidence?: SpeechEvidence): Promise<TranslationResult | null> {
    if (!this.running || !this.engineManager.config) return null
    if (this.engineManager.config.mode !== 'cascade') return null
    if (this.transcriptionOnly) return this.transcribe(audioChunk, sampleRate, false, evidence)
    return this.streaming.finalizeStreaming(audioChunk, sampleRate, evidence)
  }

  // --- E2E streaming (#719) ---

  /**
   * Feed a live audio chunk to the e2e streaming session (e2e mode only).
   * The session emits interim/final results via the existing pipeline events
   * ('interim-result' / 'result') through {@link E2EStreamingAdapter}.
   * No-op in cascade mode — use processStreaming/finalizeStreaming there.
   */
  async pushRealtimeAudio(chunk: Float32Array): Promise<void> {
    if (this._state !== PipelineState.RUNNING || !this.engineManager.config) return
    if (this.engineManager.config.mode !== 'e2e') return

    const session = await this.ensureStreamingSession()
    if (!session) return

    const backpressure = await session.pushAudio(chunk)
    if (backpressure) {
      await backpressure.drained
    }
  }

  /**
   * Signal a speech segment boundary (e.g. VAD pause) to the e2e session so it can
   * finalize the current segment. No-op in cascade mode or when the session has no
   * flush capability.
   */
  async onSpeechBoundary(): Promise<void> {
    if (this.engineManager.config?.mode !== 'e2e') return
    await this.streamingSession?.flushSegment?.()
  }

  /**
   * Lazily start the e2e streaming session on first realtime audio. Concurrent
   * callers share a single in-flight start. Returns null when the active e2e
   * engine does not support streaming.
   */
  private async ensureStreamingSession(): Promise<E2EStreamingSession | null> {
    if (this.streamingSession) return this.streamingSession
    if (this.sessionStartPromise) return this.sessionStartPromise

    const engine = this.engineManager.e2eEngine
    if (!engine || typeof engine.createStreamingSession !== 'function') return null

    const abort = new AbortController()
    const generation = this.generation
    const adapter = new E2EStreamingAdapter(
      this,
      abort.signal,
      () => this.generation === generation
    )
    const session = engine.createStreamingSession()
    this.sessionAbort = abort

    const startPromise = (async (): Promise<E2EStreamingSession | null> => {
      try {
        await session.start({ sink: adapter, signal: abort.signal })
        // A switch/stop may have raced ahead while start() was in-flight.
        if (abort.signal.aborted) {
          await session.stop({ flush: false }).catch(() => {})
          return null
        }
        this.streamingSession = session
        return session
      } catch (err) {
        log.warn('Failed to start e2e streaming session:', err)
        await session.stop({ flush: false }).catch(() => {})
        return null
      } finally {
        // Only clear the shared reference if this attempt is still the current one —
        // a newer switch may have already replaced it while start() was pending.
        if (this.sessionAbort === abort) {
          this.sessionStartPromise = null
        }
      }
    })()

    this.sessionStartPromise = startPromise
    return startPromise
  }

  /**
   * Abort and close the current e2e streaming session. Aborting first guarantees
   * the adapter drops any late results before stop() completes its drain.
   */
  private async teardownStreamingSession(flush: boolean): Promise<void> {
    const session = this.streamingSession
    const abort = this.sessionAbort
    this.streamingSession = null
    this.sessionAbort = null
    this.sessionStartPromise = null

    abort?.abort()
    if (session) {
      try {
        await session.stop({ flush })
      } catch (err) {
        log.warn('Error stopping e2e streaming session:', err)
      }
    }
  }

  /**
   * Resolve the target language based on user settings and detected source language.
   * Keep the user's target even when recognition already returns that language.
   * A Chinese sentence in a Japanese stream must not silently switch to Japanese.
   */
  private resolveTargetLanguage(_detectedLang: Language): Language {
    return this.targetLanguage
  }

  // --- Cleanup ---

  async dispose(): Promise<void> {
    await this.stop()
    await this.adaptiveRouter.dispose()
    this.removeAllListeners()
  }
}

/** A caption translated with earlier caption pairs is reused only with those
 * same pairs. Models that ignore history keep the text-only key. The key uses
 * every pair the model could receive; the worker may only leave some out. */
export function translationCacheContext(
  translatorId: string | undefined,
  previousSegments: Array<{ source: string; translated: string }> | undefined,
  sourceContext?: string
): string | undefined {
  if (translatorId !== 'plamo-3') return sourceContext
  const history = plamoHistory(previousSegments)
  return history.length ? JSON.stringify([sourceContext ?? '', history]) : sourceContext
}
