import { independentMessage } from '../engines/translator/spoken-japanese'
import { CaptionLoopError } from '../engines/translator/caption-loop'
import { openingPhrase, dialogueDraft, gameCaptionTerms, unreliableSpeakerCue } from '../engines/japanese-game-context'
import { prepareLongTurn, canPrepareClause } from './CaptionBoundary'
import { OverlappingSpeech } from './OverlappingSpeech'
import { FinalCaptionQueue } from './FinalCaptionQueue'
import { dialogueBudget, performanceState } from '../main/performance-state'
import { completeSentence, unfinishedSentence } from '../../../extension/sentence-boundary.mjs'
import { RecognitionCheckpoint } from './RecognitionCheckpoint'
import { captionStream } from './RecognitionBoundary'
import { StreamingRecognition } from './StreamingRecognition'
import { recoverFinalTranslation } from './FinalTranslationRecovery'
import { recognitionVocabulary, boundedRecognitionVocabulary } from '../engines/stt/recognition-vocabulary'
import { JapaneseCaptionContext } from './JapaneseCaptionContext'
import { addJapaneseCaptionBoundaries } from '../engines/translator/japanese-caption-boundaries'
import { SpeechToneAnalyzer } from './SpeechToneAnalyzer'
import { applySpeechTone, laughterMarker, type SpeechToneMode } from './SpeechTone'
import type { EventEmitter } from 'events'
import type {
  TranslationResult,
  Language,
  GlossaryEntry,
  TranslatorEngine,
  SpeakerDiarizer,
  DiarizationResult
} from '../engines/types'
import type { STTEngine, SpeechEvidence } from '../engines/types'
import type { LocalAgreement } from './LocalAgreement'
import type { ContextBuffer } from './ContextBuffer'
import type { GERProcessor } from './GERProcessor'
import { detectClauseBoundary, detectTranslationBoundary, countUnits } from './ClauseBoundaryDetector'
import { createLogger } from '../main/logger'
import { isLocalCaptionTranslator } from '../engine-selection'

const log = createLogger('pipeline:stream')
const logPreview = process.env.VOCALUME_CAPTION_TIMING === '1' ? log.info : log.debug

const MAX_STREAMING_LOCK_RESOLVERS = 50
const STREAMING_LOCK_TIMEOUT_MS = 10_000
/** Debounce delay before translating interim text (ms) */
const TRANSLATE_DEBOUNCE_MS = 250
const canReadSourceReference = (translator?: TranslatorEngine | null): boolean =>
  !!translator && ['deepl-translate', 'gemini-translate', 'rotation-controller'].includes(translator.id)
const MAX_SUPERSEDED_DRAFTS = 2
function isLocalJaToZh(engineId: string | undefined, from: Language, to: Language): boolean {
  return isLocalCaptionTranslator(engineId) && from === 'ja' && to === 'zh'
}

function prefersCompleteSentence(engineId: string | undefined, from: Language, to: Language): boolean {
  return ['hunyuan-mt', 'hunyuan-mt-15', 'hunyuan-mt-2', 'hunyuan-mt-3', 'plamo-3'].includes(engineId ?? '') &&
    ['ja', 'zh'].includes(from) && ['ja', 'zh'].includes(to)
}
const emptyWorkStats = () => ({ previewDecodes: 0, previewCancellations: 0, reusedPreviews: 0, reusedFinals: 0, provisionalStarted: 0, provisionalPublished: 0, provisionalSuperseded: 0, sentencePreparations: 0, usedPreparations: 0 })

export interface PreparedStreamingFinal {
  sourceText: string
  completion: Promise<TranslationResult | null>
}

export interface StreamingDeps {
  readonly emitter: EventEmitter
  readonly agreement: LocalAgreement
  readonly contextBuffer: ContextBuffer
  getSTTEngine(): STTEngine | null
  getTranslator(): TranslatorEngine | null
  getGlossary(): GlossaryEntry[]
  getCachedTranslation?(text: string, from: Language, to: Language): string | undefined
  canReuseInterimTranslation?(): boolean
  rewritesCantonese?(): boolean
  previewMinIntervalMs?: number
  translateFinal?(text: string, from: Language, to: Language, recognitionConfidence?: number, sourceContext?: string, signal?: AbortSignal, onPartial?: (text: string) => void): Promise<string>
  getSimulMtConfig(): { enabled: boolean; waitK: number }
  resolveTargetLanguage(detectedLang: Language): Language
  /** Notify that processing count changed */
  incrementProcessing(): void
  decrementProcessing(): void
  /** GER processor for async STT post-correction */
  getGER?(): GERProcessor | null
  /** Draft STT engine for fast interim results (#536) */
  getDraftSTTEngine?(): STTEngine | null
  /** Speaker diarizer for multi-speaker identification (#549) */
  useOverlap?(): boolean
  getDiarizer?(): SpeakerDiarizer | null
  /** Current pipeline session generation — used to drop stale async emits (#719) */
  getGeneration?(): number
  getSpeechToneMode?(): SpeechToneMode
  getSourceLanguage?(): Language | 'auto'
  detectLaughter?(audio: Float32Array, sampleRate: number): Promise<number>
}

/**
 * Handles streaming audio processing: processStreaming(), finalizeStreaming(),
 * and the streaming lock mechanism.
 * Extracted from TranslationPipeline to isolate streaming-specific logic.
 */
export class StreamingProcessor {
  private captionSource(id: string) {
    return id === 'hunyuan-mt-3' && this.deps.rewritesCantonese?.() ? { captionSource: 'yue' as const } : {}
  }

  private readonly recognitionCheckpoint = new RecognitionCheckpoint()
  private readonly recognition = new StreamingRecognition(() => this.deps.getSourceLanguage?.() || 'auto')
  private recognitionSource?: { segment?: string; text: string }
  private captionTurn?: { speaker?: number; stream?: string; end?: number; rate: number }
  private recognitionContextRevision = 0
  private readonly japaneseContext = new JapaneseCaptionContext()
  private readonly toneAnalyzer = new SpeechToneAnalyzer()
  private preparation?: {
    text: string; from: Language; to: Language; translator: TranslatorEngine; glossary: string
    /** Caption pairs the candidate was translated with, as the final would send them. */
    history: string
    segment?: string
    newTurn: boolean
    controller: AbortController; completion: Promise<string | CaptionLoopError | null>
    progress: { last?: string; publish?: (text: string) => void }
  }
  private readonly preparations = new Set<AbortController>()
  private preparedThisCue = false
  private readonly finalQueue = new FinalCaptionQueue()
  private readonly finalRequests = new Set<AbortController>()
  private independentFinals = 0
  private finalGeneration = 0
  private readonly overlap = new OverlappingSpeech()
  private checkedOverlap = false
  private lastFinalTimestamp = 0
  private lastPreviewStartedAt = -Infinity
  private lockSession = 0
  private streamingLock = false
  private streamingLockResolvers: Array<() => void> = []

  // Streaming translation state
  private lastTranslatedSource = ''
  private lastInterimWasIncremental = false
  lastTranslatedConfirmed = ''
  simulMtPreviousOutput = ''

  /** Debounced translation: timer and last source text for change detection */
  private translateDebounceTimer: ReturnType<typeof setTimeout> | null = null
  private debouncedTranslationInFlight = false
  private pendingTranslation: (() => void) | null = null
  private interimAbort = new AbortController()
  private draftSegment?: string
  private activeDraftSource = ''
  private supersededDrafts = 0
  private readonly measureWork = process.env.VOCALUME_CAPTION_TIMING === '1'
  private workStats = emptyWorkStats()
  private previewRecognition?: { controller: AbortController; evidence?: SpeechEvidence }
  private draftSttInFlight?: Promise<void>
  private diarizationInFlight?: Promise<void>
  private nextSpeakerAt = 0
  private recognitionRevision = 0
  private primaryRevision = 0
  private lastSourceTextForTranslate = ''
  private translationDirectionKey = ''
  private translationDirectionRevision = 0

  /** SimulMT state: last boundary we translated up to (#550) */
  private simulMtLastBoundaryText = ''
  /** SimulMT: in-flight translation promise to prevent concurrent requests */
  private simulMtInFlight = false
  /** Latest recognition revision that arrived while SimulMT was busy. */
  private simulMtPending: (() => void) | null = null
  private simulMtResetPending = false

  /** Last diarization result for merging with STT output (#549) */
  private lastDiarizationResult: DiarizationResult | null = null

  /** Clause-level overlap: source text already sent for translation (#615) */
  private clauseTranslatedPrefix = ''
  /** Clause-level overlap: translation result for the translated prefix (#615) */
  private clauseTranslation = ''
  /** Clause-level overlap: in-flight flag to prevent concurrent clause translations */
  private clauseTranslationInFlight = false

  private deps: StreamingDeps

  constructor(deps: StreamingDeps) {
    this.deps = deps
  }

  get isLocked(): boolean {
    return this.streamingLock
  }

  /**
   * Whether a result scheduled under generation `gen` may still be emitted (#719).
   * Returns true when generation tracking is unavailable (no getGeneration dep).
   */
  private samePrefix(prefix: string, text: string): boolean {
    const normalize = (s: string) => s.replace(/[\p{P}\s]/gu, '')
    return normalize(text).startsWith(normalize(prefix))
  }

  private utteranceGeneration = 0

  private isCurrentGeneration(gen: number | undefined, utterance: number, contextRevision: number): boolean {
    return contextRevision === this.recognitionContextRevision && utterance === this.utteranceGeneration && (gen === undefined || this.deps.getGeneration?.() === gen)
  }

  /**
   * Keep interim work scoped to the current source/target pair. In auto-source
   * mode the detected language can change mid-cue; old translations must not
   * overwrite a pass-through caption or seed a new SimulMT direction.
   */
  private updateTranslationDirection(from: Language, to: Language): number {
    const key = `${from}\u0000${to}`
    if (key === this.translationDirectionKey) return this.translationDirectionRevision

    const hadDirection = this.translationDirectionKey !== ''
    this.translationDirectionKey = key
    this.translationDirectionRevision++
    if (!hadDirection) return this.translationDirectionRevision

    this.interimAbort.abort()
    this.interimAbort = new AbortController()
    this.activeDraftSource = ''
    this.supersededDrafts = 0
    if (this.translateDebounceTimer) {
      clearTimeout(this.translateDebounceTimer)
      this.translateDebounceTimer = null
    }
    this.pendingTranslation = null
    this.lastSourceTextForTranslate = ''
    this.lastTranslatedSource = ''
    this.lastTranslatedConfirmed = ''
    this.clauseTranslatedPrefix = ''
    this.clauseTranslation = ''
    this.clauseTranslationInFlight = false
    this.debouncedTranslationInFlight = false
    this.preparation?.controller.abort()
    this.preparation = undefined
    this.preparedThisCue = false
    this.simulMtPending = null

    if (this.simulMtInFlight) {
      // Reset the shared KV session after its current non-reentrant request
      // completes; starting a new direction before then could corrupt both.
      this.simulMtResetPending = true
    } else {
      this.simulMtPreviousOutput = ''
      this.simulMtLastBoundaryText = ''
      this.deps.getTranslator()?.resetSimulMtSession?.()
    }
    return this.translationDirectionRevision
  }

  /** Let the non-reentrant request finish, but retire work accepted before disable. */
  retireSimulMtPreview(): void {
    if (!this.simulMtInFlight) return
    this.simulMtPending = null
    this.simulMtResetPending = true
  }

  private isCurrentTranslationDirection(revision: number): boolean {
    return revision === this.translationDirectionRevision
  }

  /** Revisions are routed by timestamp, including when several cached finals finish together. */
  nextFinalTimestamp(): number {
    return this.lastFinalTimestamp = Math.max(Date.now(), this.lastFinalTimestamp + 1)
  }

  private releaseStreamingLock(session: number): void {
    if (session !== this.lockSession) return
    this.previewRecognition = undefined
    this.streamingLock = false
    for (const resolve of this.streamingLockResolvers) resolve()
    this.streamingLockResolvers = []
  }

  /** Reset all streaming state */
  reset(): void {
    if (this.measureWork && Object.values(this.workStats).some(Boolean)) {
      log.info('Caption work:', JSON.stringify(this.workStats))
      this.workStats = emptyWorkStats()
    }
    this.resetSourceContext()
    this.toneAnalyzer.dispose()
    this.resetUtterance()
    this.releaseStreamingLock(++this.lockSession)
  }

  /** A newer final may have a different ending. Free speculative inference
   * promptly, but let a matching in-flight decode produce a reusable checkpoint. */
  interruptStreamingPreview(ending?: Pick<SpeechEvidence, 'segment' | 'speechEndSample' | 'speechSeconds'>): void {
    const preview = this.previewRecognition
    if (!preview) return
    const current = preview.evidence
    if (ending?.segment && ending.segment === current?.segment &&
        ending.speechEndSample === current.speechEndSample && ending.speechSeconds === current.speechSeconds) return
    if (!preview.controller.signal.aborted && this.measureWork) this.workStats.previewCancellations++
    preview.controller.abort()
  }

  private updateDraftSource(source: string): void {
    // A growing hypothesis can still use its last translation as a prefix.
    // A corrected hypothesis cannot. Cancel the actual native job in that case.
    if (this.activeDraftSource && !this.samePrefix(this.activeDraftSource, source)) {
      this.interimAbort.abort()
      this.interimAbort = new AbortController()
      this.activeDraftSource = ''
      this.supersededDrafts++
      if (this.measureWork) this.workStats.provisionalSuperseded++
    }
  }

  stopToneAnalysis(): void { this.toneAnalyzer.dispose() }

  pauseAuxiliaryWork(): void {
    this.stopToneAnalysis()
    this.lastDiarizationResult = null
  }

  async waitForOptionalWork(): Promise<void> {
    await Promise.all([this.draftSttInFlight, this.diarizationInFlight])
  }

  stopOverlap(): void {
    this.checkedOverlap = false
    this.overlap.reset()
  }

  private feedOverlap(audio: Float32Array, rate: number, cue?: SpeechEvidence, final = false): void {
    if (process.env.VOCALUME_CAPTION_TIMING === '1' && !this.checkedOverlap) {
      this.checkedOverlap = true
      log.info('[overlap] Capture', this.deps.useOverlap?.(), rate, !!cue?.guided, this.deps.getSTTEngine()?.id,
        this.deps.getTranslator()?.id, this.deps.getSourceLanguage?.(), this.deps.resolveTargetLanguage('ja'))
    }
    if (process.platform !== 'darwin' || process.arch !== 'arm64' || rate !== 16000 ||
        !this.deps.useOverlap?.() || !cue?.guided || this.deps.getSourceLanguage?.() !== 'ja' ||
        this.deps.resolveTargetLanguage('ja') !== 'zh') return
    const stt = this.deps.getSTTEngine()
    const translator = this.deps.getTranslator()
    if (stt?.id !== 'haas-ja-fast' || !translator || !isLocalCaptionTranslator(translator.id) || !translator.isOffline) return
    const gen = this.finalGeneration
    const session = this.deps.getGeneration?.()
    this.overlap.push(audio, cue, {
      foregroundBusy: () => this.finalQueue.pending > 0,
      stt, translator, glossary: this.deps.getGlossary().map(term => ({ ...term })),
      current: () => gen === this.finalGeneration && session === this.deps.getGeneration?.() &&
        !!this.deps.useOverlap?.() && stt === this.deps.getSTTEngine() && translator === this.deps.getTranslator() &&
        this.deps.getSourceLanguage?.() === 'ja' && this.deps.resolveTargetLanguage('ja') === 'zh',
      publish: (sourceText, translatedText) => this.deps.emitter.emit('overlap-caption', { sourceText, translatedText })
    }, final)
  }

  resetSourceContext(): void {
    this.draftSegment = undefined
    this.stopOverlap()
    this.nextSpeakerAt = 0
    // Invalidate settings-bound work without releasing a busy recognition lock.
    this.finalGeneration++
    this.lastPreviewStartedAt = -Infinity
    // Repetitions belong to the old source. Preserve the decoder cost and pressure limits.
    this.recognition.budget.resetSource()
    for (const request of this.finalRequests) request.abort()
    this.interruptStreamingPreview()
    this.interimAbort.abort()
    this.interimAbort = new AbortController()
    this.activeDraftSource = ''
    this.supersededDrafts = 0
    for (const controller of this.preparations) controller.abort()
    this.preparations.clear()
    this.preparation = undefined
    this.preparedThisCue = false
    this.lastSourceTextForTranslate = ''
    this.lastTranslatedSource = ''
    this.lastTranslatedConfirmed = ''
    this.pendingTranslation = null
    this.debouncedTranslationInFlight = false
    this.clauseTranslationInFlight = false
    this.simulMtInFlight = false
    this.simulMtPending = null
    this.simulMtPreviousOutput = ''
    this.simulMtLastBoundaryText = ''
    this.clauseTranslatedPrefix = ''
    this.clauseTranslation = ''
    if (this.translateDebounceTimer) { clearTimeout(this.translateDebounceTimer); this.translateDebounceTimer = null }
    this.japaneseContext.reset()
    this.lastDiarizationResult = null
    this.captionTurn = undefined
    this.recognitionSource = undefined
    this.recognitionContextRevision++
    this.translationDirectionKey = ''
    this.translationDirectionRevision++
    this.simulMtResetPending = false
    this.recognitionCheckpoint.clear()
    this.recognition.clearContext()
  }

  private beginTone(audio: Float32Array, sampleRate: number) {
    const mode = this.deps.getSpeechToneMode?.() || 'off'
    const state = { mode, confidence: 0 }
    if (mode === 'off') return state
    const policy = performanceState()
    if (process.platform === 'win32' ? policy.optionalAnalysisAllowed : !policy.auxiliaryWorkPaused) {
      const work = this.deps.detectLaughter
        ? this.deps.detectLaughter(audio, sampleRate) : this.toneAnalyzer.analyze(audio, sampleRate)
      // A late classification never delays or rewrites a delivered caption.
      void work.then(confidence => { state.confidence = confidence }).catch(() => {})
    }
    return state
  }

  private toneOnly(tone: { mode: SpeechToneMode; confidence: number }) {
    if (tone.mode === 'off' || tone.mode !== this.deps.getSpeechToneMode?.() || tone.confidence < .93) return null
    const source = this.deps.getSourceLanguage?.()
    const language = source && source !== 'auto' ? source : 'ja'
    return { text: laughterMarker('natural', language), language, timestamp: Date.now(), isFinal: true }
  }

  private decorateTone(source: string, translated: string, to: Language, tone: { mode: SpeechToneMode; confidence: number }): string {
    return applySpeechTone(source, translated, to,
      tone.mode === this.deps.getSpeechToneMode?.() ? tone.mode : 'off', tone.confidence)
  }

  private resetUtterance(alreadyReset?: TranslatorEngine): void {
    this.lastPreviewStartedAt = -Infinity
    this.recognition.clearPreviews()
    this.recognition.budget.resetSource()
    this.recognitionCheckpoint.clear()
    // Rolling diarization belongs to this cue only. A delayed or missing
    // estimate on the next cue must not inherit the last person's label.
    this.lastDiarizationResult = null
    this.recognitionSource = undefined
    this.preparation?.controller.abort()
    this.preparation = undefined
    this.preparedThisCue = false
    this.interimAbort.abort()
    this.interimAbort = new AbortController()
    this.activeDraftSource = ''
    this.supersededDrafts = 0
    this.utteranceGeneration++
    this.lastTranslatedSource = ''
    this.lastTranslatedConfirmed = ''
    this.simulMtPreviousOutput = ''
    if (this.translateDebounceTimer) {
      clearTimeout(this.translateDebounceTimer)
      this.translateDebounceTimer = null
    }
    this.lastSourceTextForTranslate = ''
    this.translationDirectionKey = ''
    this.translationDirectionRevision++
    this.pendingTranslation = null
    this.simulMtLastBoundaryText = ''
    this.simulMtInFlight = false
    this.simulMtPending = null
    this.simulMtResetPending = false
    this.clauseTranslatedPrefix = ''
    this.clauseTranslation = ''
    this.clauseTranslationInFlight = false
    this.debouncedTranslationInFlight = false

    // Reset persistent SimulMT session in worker
    const translator = this.deps.getTranslator()
    if (translator?.resetSimulMtSession && translator !== alreadyReset) {
      translator.resetSimulMtSession()
    }
  }

  /** Resume only the latest ready revision when the worker finishes. No polling. */
  private drainPendingTranslation(): void {
    if (this.finalQueue.pending || this.clauseTranslationInFlight || this.debouncedTranslationInFlight) return
    const pending = this.pendingTranslation
    this.pendingTranslation = null
    pending?.()
  }

  private finalCheckpoint(stt: STTEngine, audio: Float32Array, rate: number, evidence: SpeechEvidence | undefined, key: string) {
    if (this.recognition.guides(stt, evidence)) return null
    const cached = this.recognitionCheckpoint.reuse(audio, rate, evidence, key, stt)
    if (!cached) return null
    // A preview sees only this fragment. After a forced cut the final may
    // need the preceding audio too, even when the fragment is byte-identical.
    if (!evidence?.checkpointOnly &&
        this.recognition.boundary.needsOverlap(audio, rate, evidence, this.deps.getSourceLanguage?.() || 'auto')) return null
    return cached
  }

  private recognitionKey(stt: STTEngine, segment?: string): string {
    const language = this.deps.getSourceLanguage?.() || 'auto'
    // A cue can introduce new names without changing the decoder input.
    if (!stt.setVocabularyHints) return JSON.stringify([stt.id, language, null, this.recognitionContextRevision])
    const personal = this.deps.getGlossary().map(term => term.source)
    const source = this.recognitionSource
    const vocabulary = language === 'ja' ? recognitionVocabulary(personal, source && source.segment === segment ? source.text : '')
      : language === 'zh' ? boundedRecognitionVocabulary(personal.filter(term => !/[ぁ-んァ-ヶ]/u.test(term))) : []
    stt.setVocabularyHints(vocabulary)
    return JSON.stringify([stt.id, language, vocabulary, this.recognitionContextRevision])
  }

  /** Stop carrying a subject or game sense across a known speaker change,
   * a new capture, or a long break. Missing labels do not imply a new voice. */
  private changesTurn(speaker: number | undefined, evidence: SpeechEvidence | undefined, rate: number): boolean {
    const prior = this.captionTurn
    const stream = evidence?.segment === undefined ? undefined : captionStream(evidence.segment)
    const start = evidence?.captureStartSample
    return !!prior && (prior.rate !== rate ||
      (speaker !== undefined && prior.speaker !== undefined && speaker !== prior.speaker) ||
      (stream !== undefined && prior.stream !== undefined && stream !== prior.stream) ||
      (start !== undefined && prior.end !== undefined && (start < prior.end - rate || start - prior.end >= 8 * rate)))
  }

  private beginCaptionTurn(engine: string | undefined, speaker: number | undefined, evidence: SpeechEvidence | undefined, rate: number): boolean {
    if (!isLocalCaptionTranslator(engine)) {
      this.captionTurn = undefined
      return false
    }
    const prior = this.captionTurn
    const stream = evidence?.segment === undefined ? undefined : captionStream(evidence.segment)
    const changed = this.changesTurn(speaker, evidence, rate)
    this.captionTurn = { speaker: speaker ?? (changed ? undefined : prior?.speaker), stream, end: evidence?.captureEndSample, rate }
    // A preparation can already have used the new turn's empty history.
    // Even identical sentences on different cues need independent ownership.
    if (this.preparation && (this.preparation.segment !== evidence?.segment || this.preparation.newTurn !== changed)) {
      this.preparation.controller.abort()
      this.preparation = undefined
    }
    if (changed) {
      this.japaneseContext.reset()
      this.lastTranslatedSource = ''
      this.lastTranslatedConfirmed = ''
    }
    return changed
  }

  private currentSpeaker(): DiarizationResult | null {
    // Paused speaker analysis must not present a previous speaker as current.
    if (performanceState().auxiliaryWorkPaused) this.lastDiarizationResult = null
    return this.lastDiarizationResult
  }

  private beginFinalSpeaker(audio: Float32Array, sampleRate: number, evidence?: SpeechEvidence) {
    const pressure = performanceState()
    const budget = dialogueBudget(pressure, !!this.deps.useOverlap?.())
    if (budget === 'off') return
    const diarizer = this.deps.getDiarizer?.()
    if (!diarizer?.finalOnly) return
    const live = diarizer.id === 'fluid-audio'
    if (budget === 'limited' && (!live || !evidence?.guided)) return
    // Do not train a live speaker profile on the background after a pause.
    // Leave recognition and source separation on the original samples.
    if (live && evidence?.guided && evidence.speechEndSample !== undefined) {
      if (evidence.speechSeconds < (evidence.speakerRegion ? .44 : .64) || evidence.speakerRegion === null) return
      if (evidence.speakerRegion) audio = audio.subarray(...evidence.speakerRegion)
      else audio = audio.subarray(0, Math.min(audio.length, evidence.speechEndSample + Math.round(sampleRate * .08)))
    }
    if (budget === 'limited') audio = audio.subarray(0, Math.round(sampleRate * 2.5))
    const generation = this.finalGeneration
    const session = this.deps.getGeneration?.()
    const current = (): boolean => {
      const state = performanceState()
      return generation === this.finalGeneration && session === this.deps.getGeneration?.() &&
        dialogueBudget(state, !!this.deps.useOverlap?.()) !== 'off' &&
        this.deps.getDiarizer?.() === diarizer
    }
    let speaker: DiarizationResult | null = null
    let timestamp: number | undefined
    // One final per cue at most. Never queue audio behind an overloaded helper.
    if (live ? !this.diarizationInFlight && audio.length >= sampleRate * (evidence?.speakerRegion ? .9 : 1) && performance.now() >= this.nextSpeakerAt
      : pressure.optionalAnalysisAllowed) {
      if (live) this.nextSpeakerAt = performance.now() + (budget === 'limited' ? 1200 : pressure.auxiliaryWorkPaused ? 900 : 240)
      const done = diarizer.processAudio(audio, sampleRate).then(result => {
        if (!result || !current()) return
        speaker = result
        if (live && timestamp !== undefined) this.deps.emitter.emit('caption-speaker', {
          timestamp, speakerIndex: speaker.speakerIndex, speakerLabel: speaker.speakerLabel
        })
      }).catch(() => {})
      if (live) this.diarizationInFlight = done.finally(() => { this.diarizationInFlight = undefined })
    }
    return (publishedAt?: number): DiarizationResult | null => {
      if (publishedAt !== undefined) timestamp = publishedAt
      return current() ? speaker : null
    }
  }

  /** Advisory only. The final path never takes a preview admission hint. */
  // One cancellable, local draft during the packet gap. A shifted second
  // reading must agree. It never commits a caption, history or a speaker.
  private previewOpening(source: string, pcm: Float32Array, stt: STTEngine, translator: TranslatorEngine, cue: SpeechEvidence): void {
    const text = cue.opening && openingPhrase(source) ? source : dialogueDraft(source)
    if (!text || !cue.segment || this.draftSegment === cue.segment ||
        dialogueBudget(performanceState()) === 'off' || (!cue.opening && performanceState().speculativeTranslationPaused)) return
    this.draftSegment = cue.segment
    this.activeDraftSource = text
    const signal = AbortSignal.any([this.interimAbort.signal, AbortSignal.timeout(1500)])
    const current = () => !signal.aborted && !this.finalQueue.pending && this.deps.useOverlap?.() &&
      this.deps.getTranslator() === translator && this.deps.getSTTEngine() === stt &&
      this.deps.resolveTargetLanguage('ja') === 'zh' && dialogueBudget(performanceState()) !== 'off'
    const shifted = new Float32Array(pcm.length + 3200)
    shifted.set(pcm, 1280)
    const clean = (s: string) => s.normalize('NFKC').replace(/[\s、,。!…]/gu, '')
    void stt.processAudio(shifted, 16000, undefined, signal).then(async check => {
      if (!check || !current()) return
      const agrees = (reading: string) => clean(reading) === clean(text) ||
        (text !== source && dialogueDraft(reading) === text)
      if (!agrees(check.text)) {
        // A plosive at the beginning of a packet can change its first
        // syllable. Keep the real leading PCM, shift only the trailing edge,
        // and still require two exact readings of the original phrase.
        if (clean(check.text).slice(-6) !== clean(source).slice(-6)) return
        const tail = new Float32Array(pcm.length + 2560)
        tail.set(pcm)
        const third = await stt.processAudio(tail, 16000, undefined, signal)
        if (!third || !agrees(third.text) || !current()) return
      }
      const glossary = this.deps.getGlossary().map(entry => ({ ...entry }))
      const hints = gameCaptionTerms(text, []).filter(h => !glossary.some(g =>
        g.source && (h.source.includes(g.source) || g.source.includes(h.source))))
      // A clipped onset can turn これって into 俺って. They are both
      // topic markers here. Leave the subject to the full-sentence read.
      const phrase = text.replace(/^(?:俺|これ)って(?=.{4,}最中に$)/u, '')
      const translatedText = (await translator.translate(phrase, 'ja', 'zh', { previousSegments: [], glossary: [...glossary, ...hints], signal })).trim()
      if (!current() || !translatedText || /[ぁ-ん]/u.test(translatedText) || translatedText === text) return
      this.deps.emitter.emit('interim-result', {
        sourceText: phrase, translatedText, timestamp: Date.now(), sourceLanguage: 'ja',
        targetLanguage: 'zh', isInterim: true, openingPreview: true
      })
    }).catch(() => { /* A confirmed final always has priority. */ })
  }

  previewDelayMs(): number {
    if (this.streamingLock || this.finalQueue.pending) return 250
    const now = performance.now()
    const wait = Math.max(this.recognition.budget.remainingMs(now, performanceState()),
      this.lastPreviewStartedAt + (this.deps.previewMinIntervalMs ?? 0) - now)
    return Number.isFinite(wait) ? Math.min(5000, Math.ceil(wait)) : 1500
  }

  /** Put words of the open caption on screen. Nothing else may rely on them. */
  private showWords(text: string | undefined, sourceLanguage: Language, evidence?: SpeechEvidence): void {
    if (!text?.trim()) return
    const targetLanguage = this.deps.resolveTargetLanguage(sourceLanguage)
    const speaker = this.currentSpeaker()
    const words = this.japaneseContext.resolve(text.trim(), sourceLanguage, targetLanguage, evidence, speaker?.speakerIndex)
    this.deps.emitter.emit('interim-result', {
      sourceText: words, confirmedText: '', interimText: words, translatedText: '', sourceLanguage, targetLanguage, timestamp: Date.now(), isInterim: true,
      ...(evidence?.guided && sourceLanguage === 'ja' && { displayOnlySource: true as const }),
      ...(speaker && { speakerLabel: speaker.speakerLabel, speakerIndex: speaker.speakerIndex })
    } satisfies TranslationResult)
  }

  async processStreaming(
    audioBuffer: Float32Array,
    sampleRate: number,
    evidence?: SpeechEvidence,
    onGlanceDecoded?: () => void
  ): Promise<TranslationResult | null> {
    const sttEngine = this.deps.getSTTEngine()
    if (!sttEngine) return null
    if (evidence?.recoveryOnly) {
      this.feedOverlap(audioBuffer, sampleRate, evidence)
      return null
    }
    this.deps.getGER?.()?.preempt()
    // Drop chunk if another streaming call is in-flight — acceptable because
    // the rolling buffer re-sends accumulated audio on the next interval (#103)
    if (this.streamingLock) return null
    const recognitionKey = this.recognitionKey(sttEngine, evidence?.segment)
    const recognitionContextRevision = this.recognitionContextRevision
    const guided = this.recognition.guides(sttEngine, evidence)
    // An extra look between two regular previews, outside their interval.
    const glance = evidence?.glance === true
    if (glance && !guided) return null
    if (!glance) this.feedOverlap(audioBuffer, sampleRate, evidence)
    const checkpoint = guided ? null : this.recognitionCheckpoint.reuse(audioBuffer, sampleRate, evidence, recognitionKey)
    const captureEvidence = evidence
    const acousticPause = !!captureEvidence?.speechEndSample &&
      audioBuffer.length - captureEvidence.speechEndSample >= sampleRate * .192
    const localDesktopPause = acousticPause && captureEvidence?.preparationOnly && captureEvidence.checkpointOnly &&
      this.deps.getSourceLanguage?.() === 'ja' &&
      isLocalJaToZh(this.deps.getTranslator()?.id, 'ja', this.deps.resolveTargetLanguage('ja'))
    if (captureEvidence?.preparationOnly && (!localDesktopPause || performanceState().speculativeTranslationPaused)) return null
    if (evidence?.checkpointOnly) evidence = undefined
    // A complete sentence waiting for translation has priority over another
    // speculative decode of the rolling buffer. Accepted finals are retained.
    // A captured pause is the one local desktop preparation; it is not a
    // rolling preview and neither waits for nor resets the preview interval.
    if (this.finalQueue.pending || (!checkpoint && !localDesktopPause && !glance && this.previewDelayMs() > 0)) {
      if (!guided) return null
      // Tell the capture to ask again, and show what was already heard with the caption before.
      this.showWords(this.recognition.recall(sttEngine, sampleRate, evidence), 'ja', evidence)
      return { sourceText: '', translatedText: '', sourceLanguage: 'ja', targetLanguage: this.deps.resolveTargetLanguage('ja'), timestamp: Date.now(), isInterim: true, busy: true }
    }
    if (!checkpoint && !localDesktopPause && !glance) this.lastPreviewStartedAt = performance.now()

    this.deps.incrementProcessing()
    const revision = ++this.recognitionRevision
    const session = this.lockSession
    this.streamingLock = true
    const gen = this.deps.getGeneration?.()
    const contextRevision = this.recognitionContextRevision
    const utterance = this.utteranceGeneration
    try {
      // Fire draft STT in parallel for fast interim results (#536)
      const pressure = performanceState()
      if (!checkpoint && !glance && !pressure.auxiliaryWorkPaused) {
        const draftSttEngine = this.deps.getDraftSTTEngine?.()
        if (draftSttEngine) this.runDraftStt(draftSttEngine, audioBuffer, sampleRate, revision)
      }

      // Fire diarization in parallel with STT (#549)
      const diarizer = pressure.previewDutyCycle < 0.85 ? null : this.deps.getDiarizer?.()
      if (diarizer && !diarizer.finalOnly && !checkpoint && !glance) {
        this.runDiarization(diarizer, audioBuffer, sampleRate)
      }

      const t0 = performance.now()
      const controller = new AbortController()
      if (!checkpoint) this.previewRecognition = { controller, evidence: captureEvidence }
      if (this.measureWork) {
        if (checkpoint) this.workStats.reusedPreviews++
        else this.workStats.previewDecodes++
      }
      const sttResult = checkpoint || await this.recognition.process(sttEngine, audioBuffer, sampleRate, evidence, false, controller.signal)
      if (session === this.lockSession) this.previewRecognition = undefined
      if (controller.signal.aborted || !this.isCurrentGeneration(gen, utterance, contextRevision)) return null
      const sttMs = (performance.now() - t0).toFixed(0)
      // A display-only result still ran recognition. A skipped or cancelled look did not.
      if (glance && sttResult) onGlanceDecoded?.()
      if (glance && !sttResult?.guide) {
        // Nothing to prepare or compare: the regular previews do that.
        this.showWords(sttResult?.shown, 'ja', evidence)
        return null
      }
      if (!sttResult || !sttResult.text.trim()) {
        this.showWords(sttResult?.shown, 'ja', evidence)
        logPreview(`STT: ${sttMs}ms → (no result, ${(audioBuffer.length / sampleRate).toFixed(1)}s audio)`)
        // Reset agreement on silence to prevent stale state accumulation (#75)
        this.deps.agreement.reset()
        this.resetUtterance()
        return sttResult?.guide ? {
          sourceText: '', translatedText: '', sourceLanguage: sttResult.language,
          targetLanguage: this.deps.resolveTargetLanguage(sttResult.language),
          timestamp: Date.now(), isInterim: true, guide: sttResult.guide
        } : null
      }
      // Keep the new pause decode speculative. The final must still confirm its text.
      if (recognitionContextRevision === this.recognitionContextRevision && !localDesktopPause) {
        if (!checkpoint && !guided) {
          this.recognitionCheckpoint.remember(audioBuffer, sampleRate, captureEvidence, sttResult, recognitionKey, sttEngine)
        }
        this.recognitionSource = sttEngine.setVocabularyHints && sttResult.language === 'ja'
          ? { segment: captureEvidence?.segment, text: sttResult.text.slice(-120) } : undefined
      }
      this.primaryRevision = revision
      if (!guided) this.recognition.budget.observeSource(sttResult.text)
      logPreview(`STT: ${sttMs}ms → length=${sttResult.text.length} [${sttResult.language}]`)

      const agreement = this.deps.agreement.update(sttResult.text)
      const targetLang = this.deps.resolveTargetLanguage(sttResult.language)
      const translationDirectionRevision = this.updateTranslationDirection(sttResult.language, targetLang)
      const sameLanguage = sttResult.language === targetLang
      const rewriteCantonese = sameLanguage && targetLang === 'zh' && this.deps.rewritesCantonese?.()

      const fullSourceText = this.japaneseContext.resolve(agreement.confirmedText + agreement.interimText,
        sttResult.language, targetLang, evidence, this.currentSpeaker()?.speakerIndex)
      this.updateDraftSource(fullSourceText)

      const simulMtConfig = this.deps.getSimulMtConfig()
      const translator = this.deps.getTranslator()
      const useSimulMt = simulMtConfig.enabled && translator?.translateSimulMt

      const completeSentenceOnly = prefersCompleteSentence(translator?.id, sttResult.language, targetLang)
      if (sameLanguage) {
        // Keep text already in the selected target language verbatim and avoid
        // spending a model decode on a no-op translation.
        if (this.translateDebounceTimer) {
          clearTimeout(this.translateDebounceTimer)
          this.translateDebounceTimer = null
        }
        this.pendingTranslation = null
        this.lastSourceTextForTranslate = fullSourceText
        this.lastTranslatedSource = fullSourceText
        this.lastTranslatedConfirmed = rewriteCantonese ? '' : fullSourceText
        this.clauseTranslatedPrefix = fullSourceText
        this.clauseTranslation = this.lastTranslatedConfirmed
      } else if (targetLang === 'yue') {
        // Publish the original preview and translate once the spoken cue is complete.
        this.lastTranslatedConfirmed = ''
      } else if (completeSentenceOnly) {
        // Prepare at most one agreed, complete sentence. Never publish a
        // speculative Chinese/Japanese result before the final source agrees.
        if (!this.japaneseContext.referenceFor(fullSourceText, sttResult.language, targetLang, evidence, this.currentSpeaker()?.speakerIndex)) {
          // Rolling desktop text can look complete halfway through a longer
          // utterance. Use captured silence to avoid translating it twice.
          const ended = sttResult.guide?.endSample !== undefined
          const prepareLong = guided && !ended && !acousticPause && captureEvidence?.liveDialogue &&
            captureEvidence.speechEndSample !== undefined && translator?.isOffline &&
            isLocalJaToZh(translator.id, sttResult.language, targetLang) &&
            prepareLongTurn(fullSourceText, (audioBuffer.length - captureEvidence.speechEndSample) / sampleRate)
          // A guided final-particle prediction can overlap the end-of-turn
          // silence on a healthy local device. Keep the translation private
          // until the final text, session, glossary and history all match.
          const measuredEnding = guided && !ended && !acousticPause &&
            !captureEvidence?.liveDialogue && translator?.isOffline && translator.id === 'plamo-3' &&
            sttResult.language === 'ja' && targetLang === 'zh' && !performanceState().auxiliaryWorkPaused &&
            (sttResult.guide?.closedTurn === true || (sttResult.guide && (captureEvidence?.speechSeconds ?? 0) >= 1.2 &&
              independentMessage(fullSourceText)))
          // A subordinate predicate can be the complete next caption. Only
          // use spare local capacity after two readings agree on the stem.
          // It stays private. Never advance the audio boundary or send a
          // partial to the renderer until the final source matches exactly.
          const clause = !!(guided && !ended && !measuredEnding && !captureEvidence?.liveDialogue &&
            sttResult.guide && sttEngine.id === 'haas-ja-fast' && sttEngine.isOffline && !sttEngine.warming &&
            translator?.isOffline && translator.id === 'plamo-3' &&
            sttResult.language === 'ja' && targetLang === 'zh' && !performanceState().auxiliaryWorkPaused &&
            !this.preparedThisCue && (captureEvidence?.speechSeconds ?? 0) >= 1.2 &&
            canPrepareClause(fullSourceText, agreement.confirmedText) &&
            this.deps.contextBuffer.getContext().previousSegments?.length && !this.deps.getGlossary().length)
          const ready = guided ? ended || acousticPause || !!prepareLong || !!measuredEnding || clause
            : captureEvidence?.checkpointOnly && isLocalJaToZh(translator?.id, sttResult.language, targetLang)
              ? localDesktopPause === true
              : acousticPause || (!captureEvidence?.checkpointOnly && fullSourceText === agreement.confirmedText)
          if (!ready && guided && captureEvidence?.liveDialogue && (captureEvidence.opening || captureEvidence.speechSeconds >= 1.35) &&
              captureEvidence.speechSeconds >= .8 && sampleRate === 16000 && this.deps.useOverlap?.() &&
              sttEngine.id === 'haas-ja-fast' && sttEngine.isOffline && translator?.isOffline &&
              isLocalJaToZh(translator.id, sttResult.language, targetLang) && !sttEngine.warming) {
            this.previewOpening(fullSourceText, audioBuffer, sttEngine, translator, captureEvidence)
          }
          const newTurn = isLocalCaptionTranslator(translator?.id) &&
            this.changesTurn(this.currentSpeaker()?.speakerIndex, captureEvidence, sampleRate)
          this.prepareSentence(fullSourceText, sttResult.language, targetLang, ready, guided || localDesktopPause === true,
            ended, clause, captureEvidence?.segment, newTurn)
        }
      } else if (this.supersededDrafts >= MAX_SUPERSEDED_DRAFTS) {
        // This cue keeps revising already translated words. Keep recognizing
        // and let the final translate the complete source.
        this.pendingTranslation = null
        this.simulMtPending = null
        if (this.translateDebounceTimer) { clearTimeout(this.translateDebounceTimer); this.translateDebounceTimer = null }
      } else if (useSimulMt) {
        // SimulMT mode (#550): translate at clause boundaries using KV cache reuse
        this.handleSimulMtStreaming(
          fullSourceText,
          sttResult.language,
          targetLang,
          agreement.confirmedText,
          agreement.interimText,
          simulMtConfig.waitK,
          translationDirectionRevision
        )
      } else if (!performanceState().speculativeTranslationPaused) {
        // Fire clause-level overlap translation when new confirmed text is available (#615).
        // This runs in parallel (fire-and-forget) so translation starts before STT
        // finishes the next chunk, reducing perceived latency.
        if (agreement.newConfirmed) {
          this.runClauseTranslation(
            agreement.confirmedText,
            fullSourceText,
            sttResult.language,
            targetLang,
            translationDirectionRevision
          )
        }

        // Start the first hypothesis immediately; briefly coalesce subsequent revisions.
        // Busy requests retain only the latest pending source, so recognition continues
        // independently without building a translation backlog.
        if (fullSourceText !== this.lastSourceTextForTranslate) {
          this.lastSourceTextForTranslate = fullSourceText
          if (this.translateDebounceTimer) clearTimeout(this.translateDebounceTimer)
          this.pendingTranslation = null
          const translateWhenIdle = (): void => {
            this.translateDebounceTimer = null
            if (!this.isCurrentTranslationDirection(translationDirectionRevision)) return
            if (!this.isCurrentGeneration(gen, utterance, contextRevision)) return
            if (performanceState().speculativeTranslationPaused) {
              if (this.lastSourceTextForTranslate === fullSourceText) this.lastSourceTextForTranslate = ''
              return
            }
            if (this.finalQueue.pending || this.clauseTranslationInFlight || this.debouncedTranslationInFlight) {
              this.pendingTranslation = translateWhenIdle
              return
            }
            if (fullSourceText === this.lastTranslatedSource) return
            const dbTranslator = this.deps.getTranslator()
            if (!dbTranslator || !fullSourceText.trim()) return
            const glossaryEntries = this.deps.getGlossary()
            const glossary = glossaryEntries.length > 0 ? glossaryEntries : undefined
            // Partial speech must not borrow words from earlier complete utterances.
            const ctx = { glossary, previousSegments: [], signal: this.interimAbort.signal,
              ...this.captionSource(dbTranslator.id),
              onPartial: (translatedText: string): void => {
                if (!this.isCurrentTranslationDirection(translationDirectionRevision) ||
                    !this.isCurrentGeneration(gen, utterance, contextRevision) || fullSourceText !== this.lastSourceTextForTranslate) return
                this.deps.emitter.emit('interim-result', {
                  sourceText: this.lastSourceTextForTranslate, confirmedText: agreement.confirmedText,
                  interimText: agreement.interimText, translatedText, sourceLanguage: sttResult.language,
                  targetLanguage: targetLang, timestamp: Date.now(), isInterim: true
                })
              }
            }

            // Use SSBD for re-translation when we have a previous translation,
            // since most of the output likely remains valid (#607)
            this.debouncedTranslationInFlight = true
            this.activeDraftSource = fullSourceText
            if (this.measureWork) this.workStats.provisionalStarted++
            const cached = this.deps.getCachedTranslation?.(fullSourceText, sttResult.language, targetLang)
            const translatePromise = cached !== undefined ? Promise.resolve(cached) : (dbTranslator.translateSSBD && this.lastTranslatedConfirmed)
              ? dbTranslator.translateSSBD(
                  fullSourceText,
                  this.lastTranslatedConfirmed,
                  sttResult.language,
                  targetLang,
                  ctx
                ).catch((ssbdErr) => {
                  if (ctx.signal.aborted || performanceState().speculativeTranslationPaused ||
                      /Translation (timed out|exceeded its output limit|cancelled)/.test(String(ssbdErr))) throw ssbdErr
                  log.warn('SSBD debounced translation failed, falling back:', ssbdErr)
                  return dbTranslator.translate(fullSourceText, sttResult.language, targetLang, ctx)
                })
              : dbTranslator.translate(fullSourceText, sttResult.language, targetLang, ctx)

            translatePromise.then((translated) => {
              // Drop stale results before mutating shared state, so a switch mid-flight
              // cannot leave a resurfacing translatedText for the next generation (#719).
              if (ctx.signal.aborted || !this.isCurrentTranslationDirection(translationDirectionRevision) ||
                  !this.isCurrentGeneration(gen, utterance, contextRevision) || !this.samePrefix(fullSourceText, this.lastSourceTextForTranslate)) return
              this.lastTranslatedSource = fullSourceText
              this.lastTranslatedConfirmed = translated
              this.lastInterimWasIncremental = false
              const debouncedResult: TranslationResult = {
                sourceText: this.lastSourceTextForTranslate,
                confirmedText: agreement.confirmedText,
                interimText: agreement.interimText,
                translatedText: translated,
                sourceLanguage: sttResult.language,
                targetLanguage: targetLang,
                timestamp: Date.now(),
                isInterim: true
              }
              if (this.measureWork) this.workStats.provisionalPublished++
              this.deps.emitter.emit('interim-result', debouncedResult)
            }).catch((err) => {
              if (!ctx.signal.aborted && this.isCurrentTranslationDirection(translationDirectionRevision) && this.isCurrentGeneration(gen, utterance, contextRevision)) {
                log.warn('Debounced translation failed:', err)
              }
            }).finally(() => {
              if (this.isCurrentTranslationDirection(translationDirectionRevision) && this.isCurrentGeneration(gen, utterance, contextRevision)) {
                this.debouncedTranslationInFlight = false
                this.activeDraftSource = ''
                this.drainPendingTranslation()
              }
            })
          }
          this.translateDebounceTimer = setTimeout(translateWhenIdle, this.lastTranslatedSource ? TRANSLATE_DEBOUNCE_MS : 0)
        }
      }

      const speaker = this.currentSpeaker()
      const interimResult: TranslationResult = {
        sourceText: fullSourceText,
        confirmedText: agreement.confirmedText,
        interimText: agreement.interimText,
        translatedText: this.samePrefix(this.lastTranslatedSource, fullSourceText) ? this.lastTranslatedConfirmed : '',
        sourceLanguage: sttResult.language,
        targetLanguage: targetLang,
        timestamp: Date.now(),
        isInterim: true,
        ...(speaker && {
          speakerLabel: speaker.speakerLabel,
          speakerIndex: speaker.speakerIndex
        }),
        ...(sttResult.guide && { guide: sttResult.guide })
      }

      if (sttResult.shown && sttResult.shown !== sttResult.text) this.showWords(sttResult.shown, sttResult.language, evidence)
      else this.deps.emitter.emit('interim-result', interimResult)
      return interimResult
    } catch (err) {
      if (!this.previewRecognition?.controller.signal.aborted && this.isCurrentGeneration(gen, utterance, contextRevision)) this.deps.emitter.emit('error', err instanceof Error ? err : new Error(String(err)))
      return null
    } finally {
      this.releaseStreamingLock(session)
      this.deps.decrementProcessing()
    }
  }

  /** Recognize now, then translate accepted sentences in order without holding STT. */
  async prepareFinalStreaming(audioChunk: Float32Array, sampleRate: number, evidence?: SpeechEvidence): Promise<PreparedStreamingFinal | null> {
    this.deps.getGER?.()?.preempt()
    // Persistent SimulMT sessions share mutable KV state; retain their serial boundary.
    if (this.deps.getSimulMtConfig().enabled && this.deps.getTranslator()?.translateSimulMt) {
      const result = await this.finalizeStreamingSerial(audioChunk, sampleRate, evidence)
      return result ? { sourceText: result.sourceText, completion: Promise.resolve(result) } : null
    }
    const stt = this.deps.getSTTEngine()
    if (!stt) return null
    const session = this.lockSession
    const contextRevision = this.recognitionContextRevision
    if (this.streamingLock) {
      await this.waitForStreamingLock()
      if (session !== this.lockSession || contextRevision !== this.recognitionContextRevision) return null
      if (this.streamingLock) return null
    }
    this.streamingLock = true
    this.deps.incrementProcessing()
    const gen = this.deps.getGeneration?.()
    const finalStartedAt = performance.now()
    const finalGeneration = this.finalGeneration
    this.interimAbort.abort()
    this.interimAbort = new AbortController()
    const utterance = ++this.utteranceGeneration
    this.pendingTranslation = null
    if (this.translateDebounceTimer) { clearTimeout(this.translateDebounceTimer); this.translateDebounceTimer = null }
    let handedOff = false
    const captureEvidence = evidence
    this.feedOverlap(audioChunk, sampleRate, captureEvidence, true)
    if (evidence?.checkpointOnly) evidence = undefined
    const tone = this.beginTone(audioChunk, sampleRate)
    let finalSpeaker = captureEvidence?.liveDialogue ? undefined : this.beginFinalSpeaker(audioChunk, sampleRate, captureEvidence)
    try {
      const recognitionKey = this.recognitionKey(stt, captureEvidence?.segment)
      const checkpoint = this.finalCheckpoint(stt, audioChunk, sampleRate, captureEvidence, recognitionKey)
      if (checkpoint && this.measureWork) this.workStats.reusedFinals++
      let sttResult = checkpoint ? this.recognition.confirm(checkpoint, sampleRate, evidence)
        : await this.recognition.process(stt, audioChunk, sampleRate, evidence, true)
      const nonverbal = !sttResult?.text.trim()
      if (!sttResult?.text.trim()) sttResult = this.toneOnly(tone)
      if (!this.isCurrentGeneration(gen, utterance, contextRevision) || finalGeneration !== this.finalGeneration) return null
      if (!sttResult?.text.trim()) {
        this.deps.agreement.reset()
        this.resetUtterance()
        return null
      }
      const agreedText = this.deps.agreement.finalize(sttResult.text).confirmedText
      const targetLanguage = this.deps.resolveTargetLanguage(sttResult.language)
      const recognizedText = sttResult.language === 'ja' && targetLanguage === 'zh' ? addJapaneseCaptionBoundaries(agreedText) : agreedText
      if (captureEvidence?.liveDialogue && !nonverbal) {
        finalSpeaker = sttResult.mixedAnnouncement || (sttResult.language === 'ja' && unreliableSpeakerCue(recognizedText))
          ? () => null : this.beginFinalSpeaker(audioChunk, sampleRate, captureEvidence)
      }
      this.overlap.remember(recognizedText, captureEvidence)
      this.recognition.boundary.remember(audioChunk, sampleRate, evidence, recognizedText, sttResult.language)
      this.updateTranslationDirection(sttResult.language, targetLanguage)
      const rewriteCantonese = sttResult.language === 'zh' && targetLanguage === 'zh' && this.deps.rewritesCantonese?.()
      const sameLanguage = sttResult.language === targetLanguage && !rewriteCantonese
      const translator = this.deps.getTranslator()
      const speaker = finalSpeaker ? finalSpeaker() : this.currentSpeaker()
      const turnChanged = this.beginCaptionTurn(translator?.id, speaker?.speakerIndex, captureEvidence, sampleRate)
      const sourceText = nonverbal ? recognizedText : this.japaneseContext.resolve(recognizedText,
        sttResult.language, targetLanguage, evidence, speaker?.speakerIndex)
      const sourceContext = !nonverbal && sourceText===recognizedText ? this.japaneseContext.referenceFor(recognizedText,
        sttResult.language,targetLanguage,evidence,speaker?.speakerIndex,canReadSourceReference(translator)) : undefined
      if (nonverbal) this.japaneseContext.reset()
      else this.japaneseContext.remember(recognizedText, sttResult.language, targetLanguage, evidence, speaker?.speakerIndex)
      // The pipeline owns its glossary and invalidates queued finals on edits.
      // Only the standalone translator needs a per-cue snapshot.
      const glossary = this.deps.translateFinal ? undefined : this.deps.getGlossary().map(entry => ({ ...entry }))
      const preparation = this.preparation
      const prepared = !sameLanguage && !rewriteCantonese && !sourceContext && preparation && preparation.segment === captureEvidence?.segment &&
        preparation.text === sourceText && preparation.from === sttResult.language &&
        preparation.to === targetLanguage && preparation.translator === translator &&
        preparation.glossary === JSON.stringify(glossary ?? this.deps.getGlossary()) &&
        preparation.history === (turnChanged ? '[]' : this.captionHistoryKey(sttResult.language, targetLanguage, translator)) &&
        this.deps.canReuseInterimTranslation?.() !== false
        ? preparation.completion : null
      // A matching candidate becomes an accepted final. Resetting the next cue
      // must not cancel it; session reset still cancels every live preparation.
      if (prepared) this.preparation = undefined
      const reused = !sameLanguage && !rewriteCantonese && !sourceContext && this.canPromoteInterim(sourceText, sttResult.language, targetLanguage, translator)
        ? this.lastTranslatedConfirmed.trim() : ''
      const valid = (): boolean => contextRevision === this.recognitionContextRevision && finalGeneration === this.finalGeneration &&
        (gen === undefined || gen === this.deps.getGeneration?.())
      const sourceReadyAt = performance.now()
      this.deps.emitter.emit('source-result', sourceText)
      if (!valid()) return null
      this.resetUtterance()
      handedOff = true
      const network = translator?.isOffline === false
      const independent = network && sttResult.language === 'ja' && targetLanguage === 'zh' && !sourceContext &&
        ['google-public-translate', 'google-translate', 'microsoft-translate', 'gemini-translate', 'deepl-translate'].includes(translator.id) &&
        this.deps.canReuseInterimTranslation?.() !== false
      const localStream = isLocalCaptionTranslator(translator?.id) && this.deps.canReuseInterimTranslation?.() !== false
      const request = network || localStream ? new AbortController() : undefined
      const onPartial = localStream ? (value: string): void => {
        if (!valid() || request?.signal.aborted || !value.trim()) return
        this.deps.emitter.emit('interim-result', {
          sourceText, translatedText: value, sourceLanguage: sttResult.language, targetLanguage,
          timestamp: Date.now(), isInterim: true, finalPreview: true
        })
      } : undefined
      if (request) this.finalRequests.add(request)
      const translate = (): Promise<string> => {
        const signal = request && (independent
          ? AbortSignal.any([request.signal, AbortSignal.timeout(8000)])
          : request.signal)
        signal?.throwIfAborted()
        if (this.deps.translateFinal) return this.deps.translateFinal(
          sourceText, sttResult.language, targetLanguage, sttResult.confidence, sourceContext, signal, onPartial)
        return recoverFinalTranslation(() => translator!.translate(sourceText, sttResult.language, targetLanguage, {
          ...this.deps.contextBuffer.forCaption(sttResult.language, targetLanguage, glossary?.length ? glossary : undefined, sourceContext, translator!.id),
          ...this.captionSource(translator!.id),
          signal, ...(onPartial && { onPartial })
        }), () => valid() && !signal?.aborted)
      }
      // Only context-independent cloud calls can start before publication of
      // the previous cue. Reused previews and local inference stay serial.
      const eager = independent && !prepared && !reused && !nonverbal && this.independentFinals < 2 &&
        this.finalQueue.pending === this.independentFinals
      if (eager) this.independentFinals++
      const pretranslated = eager
        ? Promise.resolve().then(translate).then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }))
        : undefined
      const completion = this.finalQueue.enqueue(async (): Promise<TranslationResult | null> => {
        if (!valid()) return null
        // Ordered publication can still add an earlier speaker's sentence
        // after recognition. Flush history here, immediately before decoding.
        if (turnChanged) this.deps.contextBuffer.reset()
        const translationStartedAt = performance.now()
        try {
          if (prepared && preparation && onPartial) {
            preparation.progress.publish = onPartial
            if (preparation.progress.last) onPartial(preparation.progress.last)
          }
          const candidate = sameLanguage ? '' : reused || (prepared ? await prepared : '')
          if (!valid()) return null
          if (candidate instanceof CaptionLoopError) throw candidate
          if (candidate && !reused && this.measureWork) this.workStats.usedPreparations++
          const ready = pretranslated ? await pretranslated : undefined
          if (ready && !ready.ok) throw ready.error
          const translatedText = nonverbal ? '' : sameLanguage ? sourceText : candidate || (translator
            ? ready?.value ?? await translate() : '')
          if (!valid()) return null
          if (!nonverbal) this.deps.contextBuffer.add(sourceText, sameLanguage ? null : translatedText)
          const publishedSpeaker = finalSpeaker ? finalSpeaker() : speaker
          const result: TranslationResult = {
            sourceText, translatedText: this.decorateTone(sourceText, translatedText, targetLanguage, tone), sourceLanguage: sttResult.language, targetLanguage,
            spokenText: translatedText,
            timestamp: this.nextFinalTimestamp(), isInterim: false, confidence: sttResult.confidence,
            ...(publishedSpeaker && { speakerLabel: publishedSpeaker.speakerLabel, speakerIndex: publishedSpeaker.speakerIndex })
          }
          if (process.env.VOCALUME_CAPTION_TIMING === '1') {
            log.info(`Caption timing: final audio to source ${Math.round(sourceReadyAt - finalStartedAt)}ms, queue ${Math.round(translationStartedAt - sourceReadyAt)}ms, translation ${Math.round(performance.now() - translationStartedAt)}ms`)
          }
          this.deps.emitter.emit('result', result)
          // A synchronous result listener can retire the session before GER starts.
          if (!valid()) return result
          if (!publishedSpeaker) finalSpeaker?.(result.timestamp)
          if (!nonverbal && this.finalQueue.pending <= 1 && performanceState().previewDutyCycle >= .85) this.deps.getGER?.()?.maybeCorrect(sourceText, sttResult.confidence, sttResult.language,
            targetLanguage, result.timestamp, translatedText || undefined)
          return result
        } catch (error) {
          if (valid()) {
            this.publishTranslationFailure(sourceText, sttResult.language, targetLanguage, error)
          }
          return null
        }
      }, () => {
        if (prepared && preparation) preparation.progress.publish = undefined
        if (request) this.finalRequests.delete(request)
        if (eager) this.independentFinals--
        this.deps.decrementProcessing()
        this.drainPendingTranslation()
      })
      return { sourceText, completion }
    } catch (error) {
      if (contextRevision === this.recognitionContextRevision && finalGeneration === this.finalGeneration) {
        this.deps.agreement.reset()
        this.resetUtterance()
        this.deps.emitter.emit('error', error instanceof Error ? error : new Error(String(error)))
      }
      return null
    } finally {
      this.releaseStreamingLock(session)
      if (!handedOff) this.deps.decrementProcessing()
    }
  }

  async finalizeStreaming(audioChunk: Float32Array, sampleRate: number, evidence?: SpeechEvidence): Promise<TranslationResult | null> {
    const prepared = await this.prepareFinalStreaming(audioChunk, sampleRate, evidence)
    return prepared ? prepared.completion : null
  }

  private publishTranslationFailure(sourceText: string, sourceLanguage: Language, targetLanguage: Language, error: unknown): void {
    this.deps.emitter.emit('translation-failed', {
      sourceText, translatedText: '', sourceLanguage, targetLanguage, timestamp: Date.now()
    } satisfies TranslationResult)
    const message = error instanceof Error ? error.message : String(error)
    this.deps.emitter.emit('error', new Error(`Translation failed: ${message}`, { cause: error }))
  }

  private prepareSentence(source: string, from: Language, to: Language, ready: boolean, duringPause: boolean,
      ended: boolean, clause: boolean, segment: string | undefined, newTurn: boolean): void {
    if (!ready && !this.preparation) return
    // Match the final's sentence joins without changing the visible STT preview.
    const text = from === 'ja' && to === 'zh' ? addJapaneseCaptionBoundaries(source) : source
    if (this.preparation && this.preparation.segment !== segment) this.preparedThisCue = false
    if (this.preparation && (this.preparation.segment !== segment || this.preparation.newTurn !== newTurn ||
        this.preparation.text !== text || this.preparation.from !== from || this.preparation.to !== to)) {
      this.preparation.controller.abort()
      this.preparation = undefined
    }
    const translator = this.deps.getTranslator()
    if ((ended ? this.preparation : this.preparedThisCue) || this.finalQueue.pending || !translator || from === to ||
        this.deps.canReuseInterimTranslation?.() === false || !ready || source.length < 6) return
    if (!['hunyuan-mt-15', 'hunyuan-mt-2', 'hunyuan-mt-3', 'plamo-3'].includes(translator.id)) return
    // On PLaMo this single call replaces ordinary speculative translation,
    // so apply the same pause policy that governed those calls.
    const preparationPaused = (): boolean => duringPause
      ? performanceState().speculativeTranslationPaused
      : performanceState().auxiliaryWorkPaused
    if (preparationPaused()) return
    // Haas may leave off punctuation. A pause permits provisional work on a
    // plausible clause, with the final transcript still required to match exactly.
    // A caption that has already ended is translated as it is.
    if (!ended && !clause && !(duringPause ? !unfinishedSentence(source) : completeSentence(source, from))) return
    this.preparedThisCue = true
    if (this.measureWork) this.workStats.sentencePreparations++
    const controller = new AbortController()
    const glossary = this.deps.getGlossary().map(entry => ({ ...entry }))
    // Project the final's history without committing the turn on a preview.
    // Publication still resets the buffer in queue order, even after a seek.
    const previousSegments = newTurn ? [] :
      this.deps.contextBuffer.forCaption(from, to, undefined, undefined, translator.id).previousSegments ?? []
    this.preparations.add(controller)
    const progress: { last?: string; publish?: (text: string) => void } = {}
    const onPartial = (value: string): void => {
      if (controller.signal.aborted) return
      progress.last = value
      progress.publish?.(value)
    }
    const completion = Promise.resolve().then(() => {
      controller.signal.throwIfAborted()
      if (preparationPaused() || (clause && performanceState().auxiliaryWorkPaused)) return ''
      return this.deps.getCachedTranslation?.(text, from, to) ?? translator.translate(text, from, to,
        { previousSegments, glossary, signal: controller.signal,
          ...this.captionSource(translator.id),
          ...(translator.id === 'plamo-3' && from === 'ja' && to === 'zh' && { spokenCaption: true as const }),
          ...(isLocalCaptionTranslator(translator.id) && { onPartial }) })
    }).then(value => value.trim() || null).catch(error => {
      // A promoted preparation has the exact final text, history and glossary.
      // Preserve an exhausted retry budget only for that match. A changed
      // sentence still starts independently and ordinary misses still fall back.
      if (error instanceof CaptionLoopError) {
        progress.last = undefined
        return error
      }
      return null
    }).finally(() => {
      this.preparations.delete(controller)
    })
    this.preparation = {
      text, from, to, translator, segment, newTurn, glossary: JSON.stringify(glossary), history: JSON.stringify(previousSegments), controller, completion, progress
    }
  }

  private canPromoteInterim(text: string, from: Language, to: Language, translator: TranslatorEngine | null): boolean {
    // An incremental SimulMT result still needs its revision even if the setting changed.
    if (!translator || this.lastInterimWasIncremental || this.lastTranslatedSource !== text ||
        !this.lastTranslatedConfirmed.trim() || this.deps.canReuseInterimTranslation?.() === false) return false
    // Ordinary drafts and clauses were translated with no previous caption pairs.
    if (translator.id !== 'plamo-3' && !canReadSourceReference(translator)) return true
    return !this.deps.contextBuffer.forCaption(from, to, undefined, undefined, translator.id).previousSegments?.length
  }

  /** Identity of the caption pairs a final translation would send right now. */
  private captionHistoryKey(from: Language, to: Language, translator?: TranslatorEngine | null): string {
    return JSON.stringify(this.deps.contextBuffer.forCaption(from, to, undefined, undefined, translator?.id).previousSegments ?? [])
  }

  private async finalizeStreamingSerial(
    audioChunk: Float32Array,
    sampleRate: number,
    evidence?: SpeechEvidence
  ): Promise<TranslationResult | null> {
    const sttEngine = this.deps.getSTTEngine()
    if (!sttEngine) return null

    const session = this.lockSession
    const contextRevision = this.recognitionContextRevision
    if (this.streamingLock) {
      await this.waitForStreamingLock()
      if (session !== this.lockSession || contextRevision !== this.recognitionContextRevision) return null
      // A timed-out waiter must not enter a non-reentrant STT engine.
      if (this.streamingLock) return null
    }
    this.deps.incrementProcessing()
    this.streamingLock = true
    const gen = this.deps.getGeneration?.()
    this.interimAbort.abort()
    this.interimAbort = new AbortController()
    const utterance = ++this.utteranceGeneration
    this.pendingTranslation = null
    if (this.translateDebounceTimer) { clearTimeout(this.translateDebounceTimer); this.translateDebounceTimer = null }

    const captureEvidence = evidence
    this.feedOverlap(audioChunk, sampleRate, captureEvidence, true)
    if (evidence?.checkpointOnly) evidence = undefined
    const tone = this.beginTone(audioChunk, sampleRate)
    let finalSpeaker = captureEvidence?.liveDialogue ? undefined : this.beginFinalSpeaker(audioChunk, sampleRate, captureEvidence)
    let localRequest: AbortController | undefined
    let resetTranslator: TranslatorEngine | undefined
    let sourceForFailure: { text: string; from: Language; to: Language } | undefined
    try {
      const finalStartedAt = performance.now()
      const recognitionKey = this.recognitionKey(sttEngine, captureEvidence?.segment)
      const checkpoint = this.finalCheckpoint(sttEngine, audioChunk, sampleRate, captureEvidence, recognitionKey)
      if (checkpoint && this.measureWork) this.workStats.reusedFinals++
      let sttResult = checkpoint ? this.recognition.confirm(checkpoint, sampleRate, evidence)
        : await this.recognition.process(sttEngine, audioChunk, sampleRate, evidence, true)
      const nonverbal = !sttResult?.text.trim()
      if (!sttResult?.text.trim()) sttResult = this.toneOnly(tone)
      if (!this.isCurrentGeneration(gen, utterance, contextRevision)) return null
      if (!sttResult || !sttResult.text.trim()) {
        this.deps.agreement.reset()
        this.resetUtterance()
        return null
      }

      const agreement = this.deps.agreement.finalize(sttResult.text)
      const targetLang = this.deps.resolveTargetLanguage(sttResult.language)
      this.updateTranslationDirection(sttResult.language, targetLang)
      const rewriteCantonese = sttResult.language === 'zh' && targetLang === 'zh' && this.deps.rewritesCantonese?.()
      const sameLanguage = sttResult.language === targetLang && !rewriteCantonese
      const recognizedText = sttResult.language === 'ja' && targetLang === 'zh'
        ? addJapaneseCaptionBoundaries(agreement.confirmedText) : agreement.confirmedText
      if (captureEvidence?.liveDialogue && !nonverbal) {
        finalSpeaker = sttResult.mixedAnnouncement || (sttResult.language === 'ja' && unreliableSpeakerCue(recognizedText))
          ? () => null : this.beginFinalSpeaker(audioChunk, sampleRate, captureEvidence)
      }
      this.overlap.remember(recognizedText, captureEvidence)
      this.recognition.boundary.remember(audioChunk, sampleRate, evidence, recognizedText, sttResult.language)
      const translator = this.deps.getTranslator()
      const speakerAtRecognition = finalSpeaker ? finalSpeaker() : this.currentSpeaker()
      if (this.beginCaptionTurn(translator?.id, speakerAtRecognition?.speakerIndex, captureEvidence, sampleRate)) {
        this.deps.contextBuffer.reset()
      }
      let sourceContext: string | undefined
      if (nonverbal) this.japaneseContext.reset()
      else {
        agreement.confirmedText = this.japaneseContext.resolve(recognizedText,
          sttResult.language, targetLang, evidence, speakerAtRecognition?.speakerIndex)
        if (agreement.confirmedText === recognizedText) sourceContext = this.japaneseContext.referenceFor(recognizedText,
          sttResult.language,targetLang,evidence,speakerAtRecognition?.speakerIndex,canReadSourceReference(translator))
        this.japaneseContext.remember(recognizedText, sttResult.language, targetLang, evidence, speakerAtRecognition?.speakerIndex)
      }
      const sourceReadyAt = performance.now()
      sourceForFailure = { text: agreement.confirmedText, from: sttResult.language, to: targetLang }
      this.deps.emitter.emit('source-result', agreement.confirmedText)
      if (!this.isCurrentGeneration(gen, utterance, contextRevision)) return null

      const glossaryEntries = this.deps.getGlossary()
      const glossary = glossaryEntries.length > 0 ? glossaryEntries : undefined

      const simulMtConfig = this.deps.getSimulMtConfig()
      const useSimulMt = simulMtConfig.enabled && translator?.translateSimulMt &&
        !prefersCompleteSentence(translator.id, sttResult.language, targetLang) &&
        // A ready adaptive router disables interim reuse and owns the final and its retry.
        (!this.deps.translateFinal || this.deps.canReuseInterimTranslation?.() !== false)

      let translatedText = ''
      let translationStage: 'simulmt-revised' | undefined

      if (!nonverbal && sameLanguage) {
        // Preserve target-language speech exactly instead of running a model.
        translatedText = agreement.confirmedText
        this.deps.contextBuffer.add(agreement.confirmedText, null)
      } else if (!nonverbal && rewriteCantonese && this.deps.translateFinal) {
        translatedText = await this.deps.translateFinal(agreement.confirmedText, sttResult.language, targetLang)
        if (!this.isCurrentGeneration(gen, utterance, contextRevision)) return null
      } else if (!nonverbal && !sourceContext && useSimulMt && translator && agreement.confirmedText.trim()) {
        // SimulMT revision: retranslate the full clause for accuracy (#550)
        let usedRevision = true
        localRequest = new AbortController()
        this.finalRequests.add(localRequest)
        const context = { ...this.deps.contextBuffer.forCaption(sttResult.language, targetLang, glossary, undefined, translator.id),
          ...this.captionSource(translator.id), signal: localRequest.signal }
        translatedText = await recoverFinalTranslation(() => translator.translateSimulMt!(
          agreement.confirmedText,
          this.simulMtPreviousOutput,
          sttResult.language,
          targetLang,
          true, // revision mode — full clause available
          context
        ), () => this.isCurrentGeneration(gen, utterance, contextRevision) && translator === this.deps.getTranslator() &&
          glossaryEntries === this.deps.getGlossary() && targetLang === this.deps.resolveTargetLanguage(sttResult.language), {
          // Bypass the rejected SimulMT session once using the complete source.
          // Do not nest translateFinal's retry and accidentally run three times.
          retry: () => { usedRevision = false; return translator.translate(agreement.confirmedText, sttResult.language, targetLang, context) }
        })
        translationStage = usedRevision ? 'simulmt-revised' : undefined
        if (!this.isCurrentGeneration(gen, utterance, contextRevision)) return null
        this.deps.contextBuffer.add(agreement.confirmedText, translatedText)

        // Reset SimulMT session for the next speech segment
        translator.resetSimulMtSession?.()
        resetTranslator = translator
      } else if (!nonverbal && translator && agreement.confirmedText.trim()) {
        const preparation = this.preparation
        const matches = !sourceContext && preparation && preparation.segment === captureEvidence?.segment && preparation.text === agreement.confirmedText &&
          preparation.from === sttResult.language && preparation.to === targetLang &&
          preparation.translator === translator && preparation.glossary === JSON.stringify(glossaryEntries) &&
          preparation.history === this.captionHistoryKey(sttResult.language, targetLang, translator) && this.deps.canReuseInterimTranslation?.() !== false
        if (!matches) { preparation?.controller.abort(); this.preparation = undefined }
        if (isLocalCaptionTranslator(translator.id) && this.deps.canReuseInterimTranslation?.() !== false) {
          localRequest = new AbortController()
          this.finalRequests.add(localRequest)
        }
        const onPartial = localRequest ? (value: string): void => {
          if (!this.isCurrentGeneration(gen, utterance, contextRevision) || localRequest?.signal.aborted || !value.trim()) return
          this.deps.emitter.emit('interim-result', {
            sourceText: agreement.confirmedText, translatedText: value, sourceLanguage: sttResult.language,
            targetLanguage: targetLang, timestamp: Date.now(), isInterim: true, finalPreview: true
          })
        } : undefined
        if (matches && onPartial) {
          preparation.progress.publish = onPartial
          if (preparation.progress.last) onPartial(preparation.progress.last)
        }
        const candidate = matches ? await preparation.completion : ''
        if (!this.isCurrentGeneration(gen, utterance, contextRevision)) return null
        if (candidate instanceof CaptionLoopError) throw candidate
        if (candidate && this.measureWork) this.workStats.usedPreparations++
        translatedText = candidate || ((!sourceContext && this.canPromoteInterim(agreement.confirmedText, sttResult.language, targetLang, translator))
          ? this.lastTranslatedConfirmed
          : this.deps.translateFinal ? await this.deps.translateFinal(agreement.confirmedText, sttResult.language, targetLang, sttResult.confidence, sourceContext, localRequest?.signal, onPartial) : await translator.translate(
          agreement.confirmedText,
          sttResult.language,
          targetLang,
          { ...this.deps.contextBuffer.forCaption(sttResult.language, targetLang, glossary, sourceContext, translator.id),
            ...this.captionSource(translator.id),
            ...(onPartial && { onPartial, signal: localRequest?.signal }) }
        ))
        if (!this.isCurrentGeneration(gen, utterance, contextRevision)) return null
        this.deps.contextBuffer.add(agreement.confirmedText, translatedText)
      }

      this.lastTranslatedSource = ''
      this.lastTranslatedConfirmed = ''
      this.simulMtPreviousOutput = ''
      this.simulMtLastBoundaryText = ''
      this.simulMtInFlight = false
      this.clauseTranslatedPrefix = ''
      this.clauseTranslation = ''
      this.clauseTranslationInFlight = false
      this.debouncedTranslationInFlight = false

      const speaker = finalSpeaker ? finalSpeaker() : this.currentSpeaker()
      const result: TranslationResult = {
        sourceText: agreement.confirmedText,
        translatedText: this.decorateTone(agreement.confirmedText, translatedText, targetLang, tone),
        spokenText: translatedText,
        sourceLanguage: sttResult.language,
        targetLanguage: targetLang,
        timestamp: this.nextFinalTimestamp(),
        isInterim: false,
        confidence: sttResult.confidence,
        ...(translationStage && { translationStage }),
        ...(speaker && {
          speakerLabel: speaker.speakerLabel,
          speakerIndex: speaker.speakerIndex
        })
      }

      if (process.env.VOCALUME_CAPTION_TIMING === '1') {
        log.info(`Caption timing: final audio to source ${Math.round(sourceReadyAt - finalStartedAt)}ms, source to translation ${Math.round(performance.now() - sourceReadyAt)}ms`)
      }
      this.deps.emitter.emit('result', result)
      if (!this.isCurrentGeneration(gen, utterance, contextRevision)) return result
      if (!speaker) finalSpeaker?.(result.timestamp)

      // Fire-and-forget GER correction on finalized result (async, non-blocking)
      const ger = nonverbal ? null : this.deps.getGER?.()
      if (ger) {
        ger.maybeCorrect(
          agreement.confirmedText,
          sttResult.confidence,
          sttResult.language,
          targetLang,
          result.timestamp,
          translatedText || undefined
        )
      }

      this.resetUtterance(resetTranslator)
      return result
    } catch (err) {
      if (this.isCurrentGeneration(gen, utterance, contextRevision)) {
        this.deps.agreement.reset()
        this.resetUtterance(resetTranslator)
        if (sourceForFailure) this.publishTranslationFailure(sourceForFailure.text, sourceForFailure.from, sourceForFailure.to, err)
        else this.deps.emitter.emit('error', err instanceof Error ? err : new Error(String(err)))
      }
      return null
    } finally {
      if (localRequest) this.finalRequests.delete(localRequest)
      this.releaseStreamingLock(session)
      this.deps.decrementProcessing()
    }
  }

  /**
   * Handle SimulMT streaming translation (#550).
   *
   * Instead of debouncing for 1s, translates at clause/phrase boundaries
   * detected by the ClauseBoundaryDetector. Uses translateSimulMt() which
   * maintains a persistent KV cache session for lower latency.
   *
   * Translation triggers:
   * 1. New clause boundary detected (particle-based for JA, whitespace for EN)
   * 2. Enough units accumulated beyond waitK threshold
   * 3. Source text changed since last boundary translation
   */
  private handleSimulMtStreaming(
    fullSourceText: string,
    sourceLang: Language,
    targetLang: Language,
    confirmedText: string,
    interimText: string,
    waitK: number,
    translationDirectionRevision: number
  ): void {
    const translator = this.deps.getTranslator()
    if (performanceState().speculativeTranslationPaused || !translator?.translateSimulMt || !fullSourceText.trim() || sourceLang === targetLang ||
        !this.isCurrentTranslationDirection(translationDirectionRevision)) return

    // Retain the newest revision while translation is busy. Dropping it here
    // leaves a long Japanese hypothesis visible with no Chinese until another
    // recognition window happens to arrive.
    if (this.simulMtInFlight) {
      this.simulMtPending = () => this.handleSimulMtStreaming(
        fullSourceText, sourceLang, targetLang, confirmedText, interimText, waitK, translationDirectionRevision
      )
      return
    }

    // Check if we have enough units to start translating (wait-k policy)
    const unitCount = countUnits(fullSourceText, sourceLang)
    if (unitCount < waitK) return

    // Detect clause boundary in the source text
    const boundary = detectClauseBoundary(fullSourceText, sourceLang)
    const textToTranslate = boundary ? boundary.stablePrefix : fullSourceText

    // Skip if we already translated this exact boundary text
    if (textToTranslate === this.simulMtLastBoundaryText) return

    this.simulMtLastBoundaryText = textToTranslate
    this.simulMtInFlight = true
    this.activeDraftSource = textToTranslate
    if (this.measureWork) this.workStats.provisionalStarted++
    const signal = this.interimAbort.signal
    this.simulMtPending = null

    const gen = this.deps.getGeneration?.()
    const contextRevision = this.recognitionContextRevision
    const utterance = this.utteranceGeneration
    const glossaryEntries = this.deps.getGlossary()
    const glossary = glossaryEntries.length > 0 ? glossaryEntries : undefined

    translator.translateSimulMt(
      textToTranslate,
      this.simulMtPreviousOutput,
      sourceLang,
      targetLang,
      false, // not a revision — incremental
      { ...this.deps.contextBuffer.getContext(glossary), ...this.captionSource(translator.id), signal }
    ).then((translated) => {
      if (signal.aborted || this.simulMtResetPending || !this.isCurrentTranslationDirection(translationDirectionRevision) ||
          !this.isCurrentGeneration(gen, utterance, contextRevision)) return

      this.simulMtPreviousOutput = translated
      this.lastTranslatedSource = textToTranslate
      this.lastTranslatedConfirmed = translated
      this.lastInterimWasIncremental = true

      const simulMtResult: TranslationResult = {
        sourceText: fullSourceText,
        confirmedText,
        interimText,
        translatedText: translated,
        sourceLanguage: sourceLang,
        targetLanguage: targetLang,
        timestamp: Date.now(),
        isInterim: true,
        translationStage: 'simulmt-partial'
      }

      if (this.measureWork) this.workStats.provisionalPublished++
      this.deps.emitter.emit('interim-result', simulMtResult)
    }).catch((err) => {
      if (!signal.aborted && this.isCurrentTranslationDirection(translationDirectionRevision)) log.warn('SimulMT translation failed:', err)
    }).finally(() => {
      if (this.isCurrentGeneration(gen, utterance, contextRevision)) {
        this.simulMtInFlight = false
        this.activeDraftSource = ''
        if (this.simulMtResetPending || signal.aborted) {
          this.simulMtResetPending = false
          this.simulMtPreviousOutput = ''
          this.simulMtLastBoundaryText = ''
          this.deps.getTranslator()?.resetSimulMtSession?.()
        }
        const pending = this.simulMtPending
        this.simulMtPending = null
        pending?.()
      }
    })
  }

  /**
   * Run draft STT (Moonshine Tiny JA) in parallel with primary STT.
   * Emits result as 'draft-stt-result' immediately for fast interim display (#536).
   * Fire-and-forget — errors are logged but do not affect primary pipeline.
   */
  private runDraftStt(draftEngine: STTEngine, audioBuffer: Float32Array, sampleRate: number, revision: number): void {
    if (this.draftSttInFlight) return
    const t0 = performance.now()
    const gen = this.deps.getGeneration?.()
    const contextRevision = this.recognitionContextRevision
    const utterance = this.utteranceGeneration
    this.draftSttInFlight = draftEngine.processAudio(audioBuffer, sampleRate)
      .then((draftResult) => {
        const draftMs = (performance.now() - t0).toFixed(0)
        if (!draftResult || !draftResult.text.trim()) {
          log.debug(`Draft STT: ${draftMs}ms → (no result)`)
          return
        }
        log.debug(`Draft STT: ${draftMs}ms → length=${draftResult.text.length} [${draftResult.language}]`)

        if (performanceState().auxiliaryWorkPaused ||
            !this.isCurrentGeneration(gen, utterance, contextRevision) || revision <= this.primaryRevision) return

        const targetLang = this.deps.resolveTargetLanguage(draftResult.language)

        const draftTranslationResult: TranslationResult = {
          sourceText: draftResult.text,
          translatedText: '', // Draft STT only provides source text — no translation yet
          sourceLanguage: draftResult.language,
          targetLanguage: targetLang,
          timestamp: Date.now(),
          isInterim: true
        }

        this.deps.emitter.emit('draft-stt-result', draftTranslationResult)
      })
      .catch((err) => {
        log.warn('Draft STT error (non-fatal):', err instanceof Error ? err.message : err)
      }).finally(() => { this.draftSttInFlight = undefined })
  }

  /**
   * Run speaker diarization in parallel with primary STT (#549).
   * Fire-and-forget — errors are logged but do not affect primary pipeline.
   * Updates lastDiarizationResult for the next emit cycle.
   */
  private runDiarization(diarizer: SpeakerDiarizer, audioBuffer: Float32Array, sampleRate: number): void {
    if (this.diarizationInFlight) return
    const t0 = performance.now()
    const gen = this.deps.getGeneration?.()
    const contextRevision = this.recognitionContextRevision
    const utterance = this.utteranceGeneration
    this.diarizationInFlight = diarizer.processAudio(audioBuffer, sampleRate)
      .then((result) => {
        if (performanceState().auxiliaryWorkPaused || !this.isCurrentGeneration(gen, utterance, contextRevision)) return
        const diarizeMs = (performance.now() - t0).toFixed(0)
        if (!result || result.confidence < 0.6) {
          this.lastDiarizationResult = null
          log.debug(`Diarization: ${diarizeMs}ms → (no speaker)`)
          return
        }
        log.debug(`Diarization: ${diarizeMs}ms → ${result.speakerLabel} (confidence: ${result.confidence.toFixed(2)})`)
        this.lastDiarizationResult = result
      }).catch((err) => {
        log.warn('Diarization error (non-fatal):', err instanceof Error ? err.message : err)
      }).finally(() => { this.diarizationInFlight = undefined })
  }

  /**
   * Run clause-level overlap translation when new confirmed text arrives (#615).
   *
   * Detects a clause boundary in the confirmed text and translates up to that
   * boundary immediately (fire-and-forget), without waiting for the debounce timer.
   * This overlaps translation with the next STT chunk, reducing end-to-end latency.
   *
   * Uses SSBD when a previous clause translation exists to avoid re-translating
   * the already-translated prefix.
   */
  private runClauseTranslation(
    confirmedText: string,
    fullSourceText: string,
    sourceLang: Language,
    targetLang: Language,
    translationDirectionRevision: number
  ): void {
    const translator = this.deps.getTranslator()
    if (performanceState().speculativeTranslationPaused || !translator || !confirmedText.trim() || sourceLang === targetLang ||
        !this.isCurrentTranslationDirection(translationDirectionRevision)) return

    // Skip if already translating a clause or nothing new to translate
    if (this.finalQueue.pending || this.clauseTranslationInFlight || this.debouncedTranslationInFlight) return
    if (confirmedText === this.clauseTranslatedPrefix) return

    // Detect clause boundary in confirmed text
    const boundary = detectTranslationBoundary(confirmedText, sourceLang)
    if (!boundary) return

    const textToTranslate = boundary.stablePrefix

    // Skip if this boundary was already translated
    if (textToTranslate === this.clauseTranslatedPrefix) return

    // Confirmation can trail a successful full-hypothesis translation. Do not
    // spend another decode replacing it with a shorter prefix. Only reuse it
    // while it still matches the current hypothesis; corrections must translate.
    if (this.lastTranslatedConfirmed &&
        this.samePrefix(textToTranslate, this.lastTranslatedSource) &&
        this.samePrefix(this.lastTranslatedSource, fullSourceText)) return

    this.clauseTranslationInFlight = true
    this.activeDraftSource = textToTranslate
    if (this.measureWork) this.workStats.provisionalStarted++

    const gen = this.deps.getGeneration?.()
    const contextRevision = this.recognitionContextRevision
    const utterance = this.utteranceGeneration
    const glossaryEntries = this.deps.getGlossary()
    const glossary = glossaryEntries.length > 0 ? glossaryEntries : undefined
    // Keep glossary hints without leaking previous sentences into a partial draft.
    const ctx = { ...this.captionSource(translator.id), glossary, previousSegments: [], signal: this.interimAbort.signal }

    const t0 = performance.now()

    // Use SSBD if we have a previous clause translation to build on (#607)
    const translatePromise = (translator.translateSSBD && this.clauseTranslation)
      ? translator.translateSSBD(
          textToTranslate,
          this.clauseTranslation,
          sourceLang,
          targetLang,
          ctx
        ).catch((ssbdErr) => {
          if (ctx.signal.aborted || performanceState().speculativeTranslationPaused ||
              /Translation (timed out|exceeded its output limit|cancelled)/.test(String(ssbdErr))) throw ssbdErr
          log.warn('SSBD clause translation failed, falling back:', ssbdErr)
          return translator.translate(textToTranslate, sourceLang, targetLang, ctx)
        })
      : translator.translate(textToTranslate, sourceLang, targetLang, ctx)

    translatePromise.then((translated) => {
      const clauseMs = (performance.now() - t0).toFixed(0)
      log.debug(`Clause translation: ${clauseMs}ms → length=${translated.length} (prefix length=${textToTranslate.length})`)

      if (ctx.signal.aborted || !this.isCurrentTranslationDirection(translationDirectionRevision) ||
          !this.isCurrentGeneration(gen, utterance, contextRevision) || !this.samePrefix(fullSourceText, this.lastSourceTextForTranslate)) return

      this.clauseTranslatedPrefix = textToTranslate
      this.clauseTranslation = translated
      this.lastTranslatedSource = textToTranslate
      this.lastTranslatedConfirmed = translated
      this.lastInterimWasIncremental = false

      const clauseResult: TranslationResult = {
        sourceText: this.lastSourceTextForTranslate,
        translatedText: translated,
        sourceLanguage: sourceLang,
        targetLanguage: targetLang,
        timestamp: Date.now(),
        isInterim: true
      }
      if (this.measureWork) this.workStats.provisionalPublished++
      this.deps.emitter.emit('interim-result', clauseResult)
    }).catch((err) => {
      if (!ctx.signal.aborted && this.isCurrentTranslationDirection(translationDirectionRevision)) {
        log.warn('Clause translation error (non-fatal):', err instanceof Error ? err.message : err)
      }
    }).finally(() => {
      if (this.isCurrentTranslationDirection(translationDirectionRevision) && this.isCurrentGeneration(gen, utterance, contextRevision)) {
        this.clauseTranslationInFlight = false
        this.activeDraftSource = ''
        this.drainPendingTranslation()
      }
    })
  }

  /**
   * Wait for the streaming lock to be released with a timeout and backpressure cap.
   * If more than MAX_STREAMING_LOCK_RESOLVERS are already waiting, the oldest
   * resolvers are auto-resolved to prevent unbounded growth (#292, #431).
   */
  private waitForStreamingLock(): Promise<void> {
    return new Promise<void>((resolve) => {
      // Evict oldest waiters when the queue is full to prevent unbounded growth (#431)
      if (this.streamingLockResolvers.length >= MAX_STREAMING_LOCK_RESOLVERS) {
        const evictCount = this.streamingLockResolvers.length - MAX_STREAMING_LOCK_RESOLVERS + 1
        log.warn(
          `streamingLock resolver queue overflow: evicting ${evictCount} oldest resolver(s) (queue size: ${this.streamingLockResolvers.length})`
        )
        for (let i = 0; i < evictCount; i++) {
          const oldest = this.streamingLockResolvers.shift()
          if (oldest) oldest()
        }
      }

      // Auto-resolve after timeout so callers never hang indefinitely
      const timer = setTimeout(() => {
        const idx = this.streamingLockResolvers.indexOf(release)
        if (idx !== -1) {
          this.streamingLockResolvers.splice(idx, 1)
          log.warn('streamingLock wait timed out')
          resolve()
        }
      }, STREAMING_LOCK_TIMEOUT_MS)

      const release = (): void => {
        clearTimeout(timer)
        resolve()
      }
      this.streamingLockResolvers.push(release)
    })
  }

  /**
   * Count words in text. For CJK text (Japanese/Chinese/Korean), count characters
   * since there are no space-delimited word boundaries.
   */
  private countWords(text: string, language: Language): number {
    if (language === 'ja' || language === 'zh') {
      return text.replace(/\s/g, '').length
    }
    if (language === 'ko') {
      return text.replace(/\s/g, '').length
    }
    return text.trim().split(/\s+/).filter(Boolean).length
  }
}
