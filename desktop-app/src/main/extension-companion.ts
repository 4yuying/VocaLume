import { MAX_PAGE_LANES, PagePair } from './page-pair'
import { workerPool } from './worker-pool'
import { pageSupported } from './page-metal'
import { performanceState, pressureEscalation, subscribePerformanceState } from './performance-state'
import { power, DISABLED, disabledReply } from './translation-power'
import { validExcerpt } from './page-excerpt'
import { prepareTextModel } from './prepare-text-model'
import { discardPendingOverlay } from './subtitle-delivery'
import { liveWork } from './live-work'
import { isSpeechToneMode } from '../pipeline/SpeechTone'
/** Private local adapter for the existing browser UI; uses the production pipeline. */
import { app } from 'electron'
import { createServer, type Server, type Socket } from 'net'
import { mkdirSync, chmodSync, existsSync, unlinkSync, writeFileSync, renameSync } from 'fs'
import { endianness, homedir, totalmem } from 'os'
import { join, posix } from 'path'
import { createHash } from 'crypto'
import { ALL_LANGUAGES, type Language, type TranslationResult, type TranslatorEngine } from '../engines/types'
import { finiteSamples } from '../engines/audio-samples'
import { acknowledgePreview, admitPreview, canFinishPage, type PreviewAnchor, type PreviewAudioFields } from './preview-audio'
import { changedCaptionRoute } from './caption-route'
import { store, type AppSettings } from './store'
import { requireSpeechChoice, verifySelection } from './local-models'
import { getMdmConfig } from './mdm-config'
import { macAppleTranslator } from './mac-engine-availability'
import { profileFor } from '../model-catalog'
import { haasPaths } from '../engines/stt/haas-library'
import { startPipeline, type PipelineStartConfig } from './ipc/pipeline-ipc'
import { sanitizeErrorMessage } from './error-utils'
import { buildEngineConfig, resolveEngineMode, isLocalCaptionMode, isLocalCaptionTranslator } from '../engine-selection'
import { isGGUFDownloaded, HY_MT3_VARIANTS, PLAMO_3_VARIANTS } from '../engines/model-downloader'
import type { EngineMode, SttEngineType } from '../engine-selection'
import type { AppContext } from './app-context'
import { HunyuanMT3Translator } from '../engines/translator/HunyuanMT3Translator'
import { HunyuanMT2Translator } from '../engines/translator/HunyuanMT2Translator'
import { PLaMo3Translator } from '../engines/translator/PLaMo3Translator'
import { translateWrittenDraft } from './draft-fidelity'
import { selectDraftTerminology } from './draft-glossary'
import { mergeGlossaries } from '../engines/translator/glossary-manager'
import { cleanYoutubeGlossary } from '../../../extension/youtube-glossary.mjs'
import type { GlossaryEntry } from '../engines/types'
import { CompanionScheduler, shareTranslatorSelection, shortPagePair, type PageTurn } from './companion-scheduler'
import { GuidedPageRetry } from './guided-page-retry'
import { claimLiveCapture } from './live-capture-claim'
import { resolveBridgeScript } from '../engines/SubprocessBridge'
import { speechEvidenceFor } from '../engines/stt/transcript-guard'
import { captionStream } from '../pipeline/RecognitionBoundary'
import type { SpeechEvidence } from '../engines/types'
import { getUiLanguageChoice, onUiLanguageChoiceChanged, updateUiLanguageChoice } from './interface-language'
import { createLogger } from './logger'

const log = createLogger('browser-companion')
const LITTLE_ENDIAN = endianness() === 'LE'

/** How long a new browser connection waits for the current one to close before
 * it is treated as a second client and refused. */
const OWNER_RELEASE_GRACE_MS = 2000
/** How long a text model stays loaded after its last use. The browser closes an
 * idle native port after 15 s, and on a busy Mac reloading PLaMo 3 for the next
 * message took 5-66 s, while the loaded model answered in about 0.1 s. */
const TRANSLATOR_IDLE_MS = 10 * 60_000
/** Admission key of the texts that may share the parallel decoder. */
const LANES = 'lanes'
/** Page texts one browser may leave with the App. They never use the places kept for audio, chat or a selection. */
const PAGE_BACKLOG = MAX_PAGE_LANES + 12
/** Whether starting captions only reads models from this disk. A download keeps
 * the browser waiting for its answer, with the deadline and progress it needs. */
const captionModelsInstalled = (sourceOnly: boolean): boolean => {
  const speech = store.store
  const source = speech.sourceLanguage
  const pref = profileFor(speech.speechSelections, source)
  if (source !== 'ja' || (pref && pref !== 'haas5' && pref !== 'haas8') ||
      (!pref && speech.sttEngine !== 'haas-ja-fast') || !haasPaths().ready) return false
  // The model lookup above does its own file reads. Check the current route afterwards.
  const route = store.store
  const engine = route.targetLanguage === 'yue' ? 'offline-hymt3' : route.translationEngine
  return sourceOnly || (isLocalCaptionMode(engine) &&
    isGGUFDownloaded((engine === 'offline-hymt3' ? HY_MT3_VARIANTS : PLAMO_3_VARIANTS).Q4_K_M.filename))
}
/** Finished texts being read once more. One more keeps the text it has. */
const MAX_REVIEWS = 12
/** One reading of one document: its id and how often that document was started. */
const DOCUMENT_RUN = /^[0-9a-f-]{32,36}:[0-9]{1,12}$/i

// The prefix includes both the capture identity and its seek epoch.
function followingCue(segment?: string): string | undefined {
  if (!segment) return
  const prefix = captionStream(segment), index = segment.slice(prefix.length)
  if (prefix && /^[1-9]\d{0,11}$/u.test(index)) return prefix + (Number(index) + 1)
}

// Electron Store reads the preferences file on every get(). Project only
// the four admission fields. Never reuse them for the next request or
// the post-queue engine check.
function textPreferences() {
  const { translationEngine, slmKvCacheQuant, glossaryTerms, orgGlossaryTerms } = store.store
  return { translationEngine, slmKvCacheQuant, glossaryTerms, orgGlossaryTerms }
}

/** Settings that change what a page text is translated to. */
const TEXT_SETTINGS = ['translationEngine', 'draftTranslationEngine', 'slmKvCacheQuant', 'glossaryTerms', 'orgGlossaryTerms'] as const
/** Which App, model and terms translate page texts now, without telling what they are.
 * A browser can show texts it already has for as long as this stays the same. */
const textFingerprint = (values: Pick<AppSettings, typeof TEXT_SETTINGS[number]>): string => createHash('sha256')
  .update(JSON.stringify([app?.getVersion?.(), ...TEXT_SETTINGS.map(key => values[key] ?? null)])).digest('hex').slice(0, 16)
/** Windows requires a named pipe; Unix systems use a protected domain socket. */
export function companionEndpoint(directory: string, platform = process.platform, languageOnly = false): string {
  if (platform !== 'win32') {
    // Use the target platform's separator when tests or packaging tools resolve
    // an endpoint for another operating system.
    const file = languageOnly ? 'ui.sock' : 'desktop.sock'
    return platform === process.platform ? join(directory, file) : posix.join(directory.replaceAll('\\', '/'), file)
  }
  const id = createHash('sha256').update(directory).digest('hex').slice(0, 20)
  return `\\\\.\\pipe\\japanese-live-caption-${id}${languageOnly ? '-ui-language' : ''}`
}

async function listenPrivate(server: Server, path: string): Promise<void> {
  if (process.platform !== 'win32' && existsSync(path)) unlinkSync(path)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, () => {
      if (process.platform !== 'win32') chmodSync(path, 0o600)
      resolve()
    })
  })
}

/** Separate this connection from the single inference owner. A browser can
 * watch the interface language without loading models or blocking capture. */
async function startLanguageCompanion(directory: string, inferenceServer: Server): Promise<void> {
  const sockets = new Set<Socket>()
  const server = createServer(socket => {
    if (sockets.size >= 16) { socket.destroy(); return }
    sockets.add(socket)
    socket.setEncoding('utf8')
    let buffer = ''
    let unsubscribe: (() => void) | undefined
    const send = (message: unknown): void => {
      if (!socket.destroyed && !socket.write(JSON.stringify(message) + '\n')) socket.destroy()
    }
    socket.on('data', chunk => {
      buffer += chunk.toString()
      if (buffer.length > 8192) { socket.destroy(); return }
      while (!socket.destroyed) {
        const newline = buffer.indexOf('\n')
        if (newline === -1) break
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        let message: { id?: number; op?: string; choice?: unknown } | undefined
        try { message = JSON.parse(line) } catch { /* Invalid frames are rejected below. */ }
        if (!message || !Number.isSafeInteger(message.id)) { socket.destroy(); return }
        try {
          if (message.op === 'watch-ui-language') {
            send({ id: message.id, ok: true, result: getUiLanguageChoice() })
            unsubscribe ??= onUiLanguageChoiceChanged(choice => send({ event: 'ui-language', result: choice }))
          } else if (message.op === 'set-ui-language' && unsubscribe) {
            send({ id: message.id, ok: true, result: updateUiLanguageChoice(message.choice) })
          } else {
            send({ id: message.id, ok: false, error: 'Unsupported language operation' })
          }
        } catch (error) {
          send({ id: message.id, ok: false, error: error instanceof Error ? error.message : 'Invalid interface language choice' })
        }
      }
    })
    socket.on('error', () => socket.destroy())
    socket.once('close', () => { unsubscribe?.(); sockets.delete(socket) })
  })
  await listenPrivate(server, companionEndpoint(directory, process.platform, true))
  inferenceServer.once('close', () => {
    for (const socket of sockets) socket.destroy()
    server.close()
  })
}

export async function startExtensionCompanion(
  ctx: AppContext, directory?: string, translatorIdleMs = TRANSLATOR_IDLE_MS
): Promise<Server> {
  const dir = directory || join(homedir(), 'Library/Application Support/JapaneseLiveCaption')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') chmodSync(dir, 0o700)
  // Refresh the native launch path after installation, rename or upgrade.
  if (process.platform === 'darwin' && process.execPath.includes('.app/Contents/MacOS/')) {
    writeFileSync(join(dir, 'app.json'), JSON.stringify({ executable: process.execPath }), { mode: 0o600 })
    if (existsSync(join(dir, 'native-host.cjs'))) {
      const pointer = join(dir, 'app-executable')
      const temporary = pointer + '.' + process.pid
      writeFileSync(temporary, process.execPath + '\n', { mode: 0o600 })
      renameSync(temporary, pointer)
    }
  }
  const path = companionEndpoint(dir)
  if (process.platform === 'win32' ||
      (process.platform === 'darwin' && existsSync(resolveBridgeScript('bin/capture-claim-helper')))) {
    ctx.liveCaptureClaimPath = path + '-capture'
  }
  if (process.platform !== 'win32' && existsSync(path)) unlinkSync(path)
  let owned = false
  /** The previous connection's teardown. A client reconnecting after the old
   * socket closed is accepted at once, but starts no work until the session it
   * replaces has stopped. Refusing it instead would spend the browser's only
   * recovery attempt while that teardown was still running. */
  let teardown: Promise<void> = Promise.resolve()
  /** Connections waiting for the current owner to close. */
  const waiting: Array<() => void> = []
  const server = createServer(socket => {
    if (!owned) { serve(socket); return }
    // The owner may be a connection whose close has not been processed yet, such
    // as a browser host that died and was restarted immediately. Adopt this
    // client if the owner releases within the grace period; otherwise it is a
    // genuine second client and is refused.
    const adopt = (): void => { clearTimeout(refuse); if (!socket.destroyed) serve(socket) }
    const refuse = setTimeout(() => {
      const index = waiting.indexOf(adopt)
      if (index >= 0) waiting.splice(index, 1)
      socket.end()
    }, OWNER_RELEASE_GRACE_MS)
    waiting.push(adopt)
  })
  const work = liveWork(ctx)
  // A connection hands its loaded PLaMo 3 text model to the next one, so a message
  // after the browser's idle disconnect does not reload it. HY-MT2 7B is too large
  // to keep without a connection.
  let keptText: { engine: PLaMo3Translator; timer: ReturnType<typeof setTimeout> } | undefined
  let serverClosed = false
  const releaseKeptText = async (): Promise<void> => {
    const kept = keptText
    keptText = undefined
    if (!kept) return
    clearTimeout(kept.timer)
    try { await kept.engine.dispose() } catch { /* its worker is already gone */ }
  }
  const keepText = (engine: PLaMo3Translator): void => {
    void releaseKeptText()
    if (serverClosed) { void engine.dispose().catch(() => {}); return }
    const timer = setTimeout(() => { if (keptText?.engine === engine) void releaseKeptText() }, translatorIdleMs)
    timer.unref?.()
    keptText = { engine, timer }
  }
  const adoptKeptText = (): PLaMo3Translator | undefined => {
    const kept = keptText
    keptText = undefined
    if (kept) clearTimeout(kept.timer)
    return kept?.engine
  }
  // Free text models once when the Mac enters a paused state, not on every
  // update while it stays there: a model reloaded during a long memory warning
  // would otherwise be dropped again and cost every few requests a 6 s reload.
  const keptTextEscalated = pressureEscalation()
  const unsubscribeKeptText = subscribePerformanceState(state => {
    if (keptTextEscalated(state)) void releaseKeptText()
  })
  server.once('close', () => { serverClosed = true; unsubscribeKeptText(); void releaseKeptText() })
  function serve(socket: Socket): void {
    owned = true
    const previousTeardown = teardown
    let priorReleased = false
    // An idle Stop can interrupt this connection's 7B draft. Leave ordinary
    // reads, smaller drafts, and work on other connections alone.
    let switchingDraft: AbortSignal | undefined
    let stopGeneration = 0
    let startedWork = false
    let ownsSession = false
    let ownerSubscription: string | undefined
    // A worker retry can receive failure notices without a sharing or release subscription.
    let workerFailureOwner: string | undefined
    let sharedSubscription: { id: string; source: string; target: string } | undefined
    let browserCapture: { subscription: string; release: () => void } | undefined
    const holdsCapture = (id?: string): boolean => !!id &&
      (id === ownerSubscription || id === sharedSubscription?.id || id === browserCapture?.subscription)
    // Track accepted requests by identity: two still-pending claims can name the same subscription.
    const pendingCaptures = new Set<{ subscription?: string }>()
    socket.setEncoding('utf8')
    // Page texts are counted within `pending`, but limited on their own.
    let buffer = '', pending = 0, pendingPages = 0, closed = false
    const queue = new CompanionScheduler()
    const retryWindow = new GuidedPageRetry()
    // Only one ordinary read can occupy the serial companion. Its single yield
    // covers either global admission or one interruption by a guided extra look.
    type PageWait = {
      local: AbortSignal; leave: AbortController; processed?: boolean
      current?: () => boolean; translating?: AbortSignal; supplement?: boolean; body?: PageTurn
      boundary?: { next: string; end: number; preview?: PreviewAnchor }
    }
    let waitingPage: PageWait | undefined
    // This lease is only a pointer to a job already running on this connection.
    // No text or audio is saved. A joined or promoted caller cannot borrow it.
    let activePage: { local: AbortSignal; ready: () => boolean } | undefined
    // Evidence that this page finished a short read during this gap in
    // audio. Never retain text; forget the scope on the next cue or drain.
    let lastCompletedBody: string | undefined
    // Bind a completed final to the opening it interrupted directly or via
    // the immediately preceding preview. No audio or caption text is retained.
    type OpeningEnd = { completed?: { anchor: PreviewAnchor; end: number } }
    type OpeningRead = OpeningEnd & { local: AbortSignal; signal: AbortSignal; current: () => boolean; processed?: boolean; preview?: PreviewAnchor & OpeningEnd }
    let translatingOpening: OpeningRead | undefined
    const pages = new PagePair()
    const pageHelper = pageSupported(process.platform, process.arch, totalmem(), true, process.env.VL_PAGE_PAIR) &&
      !!process.resourcesPath && existsSync(join(process.resourcesPath, 'bridge-scripts/bin/plamo-page'))
    const canShareDecoder = (engine: string, quantized: boolean): boolean =>
      pageHelper && engine === 'offline-plamo3' && quantized !== false && !ctx.pipeline?.active && !ctx.pipeline?.running &&
      !performanceState().speculativeTranslationPaused
    // A browser that knows the lanes can send a whole screen of text at once.
    const preparing = () => {
      // Both parts of this reply describe the same settings. Each individual
      // Store.get would read and decrypt the entire file again.
      const values = store.store
      const parallel = canShareDecoder(values.translationEngine, values.slmKvCacheQuant)
      return { accepted: true, lanes: parallel ? workerPool.room : 1, texts: textFingerprint(values) }
    }
    // Equivalent reads can share both a queue slot and a model result. Keep
    // written drafts separate because their fallback and repair are per request.
    type PendingRead = { ids: Array<number | undefined>; promote: AbortController; current?: () => boolean }
    const pendingReads = new Map<string, PendingRead>()
    type LocalTranslator = HunyuanMT2Translator | HunyuanMT3Translator | PLaMo3Translator
    let translator: LocalTranslator | undefined
    let translatorMode: string | undefined
    let textRequests = 0
    let textRequestEpoch = 0
    let translatorIdleTimer: ReturnType<typeof setTimeout> | undefined
    const send = (value: unknown): void => { if (!closed) socket.write(JSON.stringify(value) + '\n') }
    let reviews = 0, captions = new AbortController()
    const cancelReviews = (): void => {
      if (reviews) { captions.abort(); captions = new AbortController() }
    }
    // Recheck the translator on resume or a settings change, not for every audio packet.
    let needsTranslatorCheck = false, textGeneration = 0
    const unsubscribeSettings = TEXT_SETTINGS.map(key => store.onDidChange?.(key, () => {
      textGeneration++
      if (key === 'translationEngine' && ownsSession) needsTranslatorCheck = true
      cancelReviews()
      send({ event: 'translator-changed' })
    }))
    const textEscalated = pressureEscalation()
    const unsubscribePerformance = subscribePerformanceState(state => {
      if (ownsSession) send({ event: 'performance', result: state })
      if (state.speculativeTranslationPaused) pages.stop()
      if (textEscalated(state) && translator) scheduleTranslatorRelease(0)
    })
    type LocalMode = 'offline-hymt2' | 'offline-hymt3' | 'offline-plamo3'
    const modeOf = (value: unknown): LocalMode => value === 'offline-hymt2' || value === 'offline-hymt3' ? value : 'offline-plamo3'
    const translatorFor = shareTranslatorSelection(async (mode: LocalMode): Promise<LocalTranslator> => {
      if (!translator || translatorMode !== mode) {
        await translator?.dispose()
        // Another model replaces PLaMo 3 in the shared worker, leaving a kept copy nothing to keep.
        if (mode !== 'offline-plamo3') await releaseKeptText()
        const kvCacheQuant = store.get('slmKvCacheQuant') ?? true
        translator = mode === 'offline-hymt3' ? new HunyuanMT3Translator({ kvCacheQuant })
          : mode === 'offline-hymt2' ? new HunyuanMT2Translator({ variant: '7B-Q4_K_M' })
          : adoptKeptText() ?? new PLaMo3Translator({ kvCacheQuant })
        translatorMode = mode
      }
      return translator
    })
    /** On disconnect a loaded PLaMo 3 waits for the next connection; any other model is unloaded,
     * as is PLaMo 3 while captions keep another model in the shared worker. */
    const handOverTranslator = async (): Promise<void> => {
      const captionModel = ctx.pipeline?.active ? ctx.pipeline.currentConfig?.translatorEngineId : undefined
      if (!(translator instanceof PLaMo3Translator) || mustFreeTextModel() ||
          (captionModel !== undefined && captionModel !== 'plamo-3')) return discardTranslator()
      clearTranslatorTimer()
      const engine = translator
      translator = undefined; translatorMode = undefined
      engine.clearTextHistory?.()
      keepText(engine)
    }
    /** PLaMo 3 (0.8B) is cheaper to keep than to reload while macOS reports a
     * memory warning; release larger models sooner under pressure. */
    const mustFreeTextModel = (): boolean => {
      const state = performanceState()
      return state.previewsPaused || (state.speculativeTranslationPaused && !(translator instanceof PLaMo3Translator))
    }
    const discardTranslator = async (): Promise<void> => {
      clearTranslatorTimer()
      const stale = translator
      translator = undefined; translatorMode = undefined
      try { await stale?.dispose() } catch { /* its worker is already gone */ }
    }
    /** Captions that stop leave their loaded PLaMo 3 for the next text request,
     * which would otherwise wait several seconds to load a second copy. */
    const adoptCaptionTranslator = (engine: TranslatorEngine | null | undefined): void => {
      if (!engine) return
      // Captions replaced the large draft model in the shared worker. Keeping
      // only its idle reference would unload PLaMo 3 on the next page read.
      const replaceDraft = !closed && !textRequests && translator instanceof HunyuanMT2Translator &&
        store.get('translationEngine') === 'offline-plamo3' && !mustFreeTextModel()
      if (!(engine instanceof PLaMo3Translator) || (translator && !replaceDraft) || closed) {
        void engine.dispose().catch(() => {})
        return
      }
      if (translator) void translator.dispose().catch(() => {})
      engine.clearTextHistory?.()
      translator = engine
      translatorMode = 'offline-plamo3'
      scheduleTranslatorRelease()
    }
    const clearTranslatorTimer = (): void => {
      if (translatorIdleTimer) clearTimeout(translatorIdleTimer)
      translatorIdleTimer = undefined
    }
    const beginTextRequest = (): void => {
      clearTranslatorTimer()
      textRequests++
      textRequestEpoch++
    }
    const scheduleTranslatorRelease = (delay = translatorIdleMs): void => {
      if (closed || textRequests || !translator) return
      clearTranslatorTimer()
      // A timeout may already be queued when a handoff restarts the idle period.
      const epoch = ++textRequestEpoch
      translatorIdleTimer = setTimeout(() => {
        translatorIdleTimer = undefined
        // A later draft may have entered the queue while disposal was waiting.
        // This releases only the socket's translator reference, not the live model.
        void queue.run(false, async () => {
          if (!closed && textRequests === 0 && epoch === textRequestEpoch) await discardTranslator()
        }).catch(() => {})
      }, delay)
      translatorIdleTimer.unref?.()
    }
    const finishTextRequest = (): void => {
      textRequests--
      if (!textRequests) lastCompletedBody = undefined
      scheduleTranslatorRelease(mustFreeTextModel() ? 0 : translatorIdleMs)
    }
    const translatorForText = async (mode: LocalMode, turn: AbortSignal): Promise<TranslatorEngine> => {
      turn.throwIfAborted()
      const pipeline = ctx.pipeline
      const shared = mode !== 'offline-hymt2' ? pipeline?.getTranslatorForBackgroundText?.() : null
      if (shared) return shared
      if (pipeline?.active && isLocalCaptionTranslator(pipeline.currentConfig?.translatorEngineId) && isLocalCaptionMode(mode)) {
        throw new Error('Pause live captions to translate text while simultaneous translation is enabled.')
      }
      const engine = await translatorFor(mode)
      turn.throwIfAborted()
      await engine.initialize()
      return engine
    }
    /** Terminology is chosen from the whole comment, so a clause retranslated
     * during repair keeps the meaning the full sentence established. */
    const draftWith = (engine: TranslatorEngine, comment: string, writingStyle?: 'general' | 'viewer' | 'polite', youtubeGlossary: GlossaryEntry[] = []) => {
      const glossary = mergeGlossaries(selectDraftTerminology(comment) ?? [], youtubeGlossary)
      return (text: string, signal?: AbortSignal): Promise<string> =>
        engine.translate(text, 'zh', 'ja', { signal, previousSegments: [], glossary, writingStyle })
    }
    const writtenDraft = async (engine: TranslatorEngine, text: string,
      style: 'general' | 'viewer' | 'polite' | undefined, signal: AbortSignal, japaneseSource: boolean, youtubeGlossary: GlossaryEntry[] = []) =>
      japaneseSource
        ? { text: await engine.translate(text, 'ja', 'zh', { signal, previousSegments: [], writingStyle: style, ...(youtubeGlossary.length && { glossary: youtubeGlossary }) }) }
        : await translateWrittenDraft(text, draftWith(engine, text, style, youtubeGlossary), signal)
    /** Answer a draft request later, on the caption model, behind any audio work
     * already queued. Scheduled as its own task: awaiting it from inside the
     * current task would deadlock the serial scheduler. */
    const deferDraft = (id: number | undefined, text: string, mode: LocalMode, writingStyle?: 'general' | 'viewer' | 'polite', japaneseSource = false, youtubeGlossary: GlossaryEntry[] = []): void => {
      const turn = AbortSignal.any([power.requireEnabled(), browserTurn.signal])
      pending++
      beginTextRequest()
      void queue.run(false, async localPreempt => {
        try {
          await work.run('background', async globalPreempt => {
            if (closed) return
            const fallbackPreempt = AbortSignal.any([turn, localPreempt, globalPreempt])
            turn.throwIfAborted()
            const small = await translatorForText(mode, turn)
            turn.throwIfAborted()
            const draft = await writtenDraft(small, text, writingStyle, fallbackPreempt, japaneseSource, youtubeGlossary)
            turn.throwIfAborted()
            send({ id, ok: true, result: { ...draft, fallbackModel: true, ...(japaneseSource && { quality: 'fast' }) } })
          }, work.hasDetachedFinals ? AbortSignal.any([turn, localPreempt]) : turn)
        } catch (error) {
          send(turn.aborted ? { id, ...disabledReply } : { id, ok: false, error: error instanceof Error ? error.message : String(error) })
        } finally { pending--; finishTextRequest() }
      }, undefined, false, turn).catch(() => {
        if (!turn.aborted) { socket.destroy(); return }
        pending--; finishTextRequest(); send({ id, ...disabledReply })
      })
    }
    /** Page texts being read once more. They wait in no queue and take no place in one. */
    const lookAgain = async (id: number | undefined, signal: AbortSignal, look: () => Promise<string> | string): Promise<void> => {
      let text = ''
      if (reviews < MAX_REVIEWS) {
        reviews++
        try { text = await look() } catch { /* The reader keeps the finished translation. */ } finally { reviews-- }
      }
      // Optional reviews may finish after a caption, disconnect or off/on transition.
      send({ id, ok: true, result: { text: signal.aborted ? '' : text } })
    }
    let current: PreviewAnchor & OpeningEnd = {}
    let audioWindow = false
    const windowActive = (): boolean => audioWindow && ownsSession && !closed && power.enabled && browserTranslation &&
      !!ctx.pipeline?.running && !!ctx.pipeline.guidesCaptions && !ctx.pipeline.transcriptionOnly &&
      !recognizerFailure && !translatorFailure && !ctx.pipeline.captureTranslatorFailed
    let lastAudio: Float32Array | null = null
    /** The speech evidence that arrived with `lastAudio`. Always assigned and
     * cleared together with it, so a finalized segment is judged only by what
     * the browser measured for that segment. */
    let lastEvidence: SpeechEvidence | undefined
    const revisions = new Map<number, string>()
    /** What the browser would show for each segment, without the timestamp. The
     * pipeline can emit one result twice within milliseconds; repeating it for
     * the same segment changes nothing on screen. The same words in another
     * segment are a new caption and are always sent. */
    const lastShown = new Map<string, string>()
    const captionFor = (segment: string | undefined, r: TranslationResult): void => {
      if (!ownsSession || !segment || !browserTranslation || !power.enabled || ctx.pipeline?.transcriptionOnly) return
      // Recorded before the repeat check: a later correction may name this timestamp.
      // An interim from the next cue may share the last final's millisecond.
      if (!r.isInterim || !revisions.has(r.timestamp)) revisions.set(r.timestamp, segment)
      if (revisions.size > 100) revisions.delete(revisions.keys().next().value!)
      const result = { text: r.sourceText, translated: r.translatedText, targetLanguage: r.targetLanguage, speakerLabel: r.speakerLabel, speakerIndex: r.speakerIndex, interim: !!r.isInterim, ...(r.finalPreview && { finalPreview: true }), final: !r.isInterim }
      const shown = JSON.stringify(result)
      if (lastShown.get(segment) === shown) return
      lastShown.delete(segment)
      lastShown.set(segment, shown)
      if (lastShown.size > 100) lastShown.delete(lastShown.keys().next().value!)
      send({ event: 'caption', segment, result: { ...result, timestamp: r.timestamp } })
    }
    const caption = (r: TranslationResult): void => captionFor(current.segment, r)
    // Bound accepted translation work. Backpressure keeps audio in the browser queue.
    const finals = new Set<Promise<void>>()
    const drainFinals = async (): Promise<void> => { await Promise.all(finals) }
    const prepareFinal = async (audio: Float32Array, segment: string, evidence: SpeechEvidence | undefined): Promise<unknown> => {
      const pipeline = ctx.pipeline!
      const turn = AbortSignal.any([power.signal, browserTurn.signal])
      if (finals.size >= 4) await Promise.race(finals)
      turn.throwIfAborted()
      const prepared = await pipeline.prepareFinalStreaming(audio, 16000, evidence)
      if (!prepared) return { text: '', translated: '' }
      const sourceText = prepared.sourceText
      const completion: Promise<void> = work.trackFinal(prepared.completion).then(result => {
        if (turn.aborted) return
        if (result) captionFor(segment, result)
        else send({ event: 'caption', segment, result: { text: sourceText, translated: '', final: true, error: 'Translation did not complete' } })
      }).catch(() => {
        if (turn.aborted) return
        send({ event: 'caption', segment, result: { text: sourceText, translated: '', final: true, error: 'Translation did not complete' } })
      }).finally(() => { finals.delete(completion) })
      finals.add(completion)
      return { text: sourceText, translated: '', pending: true }
    }
    const correction = (r: TranslationResult): void => {
      if (!browserTranslation || !power.enabled || ctx.pipeline?.transcriptionOnly) return
      const segment = revisions.get(r.timestamp)
      if (segment) send({ event: 'caption', segment, result: { text: r.sourceText, translated: r.translatedText, correction: true, timestamp: r.timestamp, revision: r.captionRevision ?? 1 } })
      sharedCaption(r, true)
    }
    const browserConfig = (sourceOnly: boolean, suppliedSource?: AppSettings['sourceLanguage']): PipelineStartConfig => {
      const values = store.store
      const source = suppliedSource === undefined ? values.sourceLanguage : suppliedSource
      const sttEngineId = values.sttEngine as SttEngineType
      let config: PipelineStartConfig = { mode: 'cascade', sttEngineId, translatorEngineId: 'transcription-only' }
      if (!sourceOnly) {
        if (source === 'yue' && !isLocalCaptionMode(values.translationEngine)) {
          throw new Error('請在本機 App 選擇 PLaMo 3 或 Hy-MT3 再開始廣東話字幕。')
        }
        const keys = { apiKey: values.googleApiKey, deeplApiKey: values.deeplApiKey,
          geminiApiKey: values.geminiApiKey, microsoftApiKey: values.microsoftApiKey,
          microsoftRegion: values.microsoftRegion }
        const mode = resolveEngineMode(values.translationEngine as EngineMode, keys, null, process.platform)
        config = buildEngineConfig(mode, sttEngineId, keys) as unknown as PipelineStartConfig
      }
      return config
    }
    const startBrowserSession = async (sourceOnly: boolean, request?: AbortSignal): Promise<void> => {
      const config = browserConfig(sourceOnly)
      needsTranslatorCheck = sourceOnly
      const started = await startPipeline(ctx, config, 'extension', request)
      if ('error' in started) throw new Error(started.error)
    }
    // Like startPipeline, a Cantonese target takes its dedicated route and
    // otherwise the managed translator takes precedence over the saved mode.
    const requireCurrentTranslator = (target: string): void => {
      const pipeline = ctx.pipeline
      const activeId = pipeline?.currentConfig?.translatorEngineId
      const lock = getMdmConfig().lockedEngine
      const selected = target === 'yue' ? 'hunyuan-mt-3-cantonese' : lock || browserConfig(false, pipeline?.captionPair?.source).translatorEngineId
      const expected = !lock && selected === 'apple-translate' && process.platform === 'darwin'
        ? macAppleTranslator() : selected
      if (!activeId || activeId !== expected || (lock && lock !== expected)) {
        needsTranslatorCheck = true
        lastAudio = null; lastEvidence = undefined; current = {}
        revisions.clear(); lastShown.clear()
        pipeline?.setTranslationSuspended?.(true)
        throw new Error('Translation engine changed. Stop and restart browser captions to apply the new setting.')
      }
      needsTranslatorCheck = false
    }
    let browserTranslation = true
    // The translator may load while captions already run. When it cannot, the next
    // request fails like the start would have, so the browser retries and says why.
    let translatorFailure: string | undefined
    let recognizerFailure: string | undefined
    const recognizerFailed = (): void => {
      if (closed || !ownsSession || recognizerFailure) return
      recognizerFailure = 'The local speech recognizer stopped. Please restart captions.'
      // No stack, host path, audio or recognized text crosses the native port.
      const subscription = ownerSubscription ?? workerFailureOwner
      if (subscription) send({ event: 'recognizer-failed', subscription })
    }
    const translatorFailed = (error: unknown): void => { if (ownsSession) translatorFailure = sanitizeErrorMessage(String(error)) }
    const sharedCaption = (r: TranslationResult, revised = false): void => {
      if (!sharedSubscription || !ctx.pipeline?.active || ownsSession ||
          ctx.pipelineInputOwner !== 'app' || ctx.pipelineInputSource !== 'system' || r.isInterim || (!r.translatedText.trim() && power.enabled && browserTranslation && !ctx.pipeline.transcriptionOnly)) return
      const pair = ctx.pipeline.captionPair ?? sharedSubscription
      // SenseVoice and Whisper report zh for an explicitly Cantonese session.
      // Only adapt the subscription label, never the recognizer result.
      const sourceLanguage = pair.source === 'yue' && r.sourceLanguage === 'zh' &&
        ctx.pipeline.currentConfig?.selectedSpeech !== 'qasr' ? 'yue' : r.sourceLanguage
      if (pair.source !== sharedSubscription.source || pair.target !== sharedSubscription.target ||
          sourceLanguage !== pair.source || r.targetLanguage !== pair.target) {
        send({ event: 'shared-ended', subscription: sharedSubscription.id, reason: 'language' })
        sharedSubscription = undefined
        return
      }
      send({ event: 'shared-caption', subscription: sharedSubscription.id, result: {
        text: r.sourceText, translated: browserTranslation && power.enabled ? r.translatedText : '', sourceLanguage, targetLanguage: r.targetLanguage,
        ...(!revised && ctx.pipeline.transcriptionOnly && r.transcriptionOnly && { transcriptionOnly: true }),
        timestamp: r.timestamp, revision: r.captionRevision ?? (revised ? 1 : 0), correction: revised
      } })
    }
    const sharedFinal = (r: TranslationResult): void => sharedCaption(r)
    const sharedState = (state: string): void => {
      // A restart also ends the subscription. Recovery alone retains a session clock.
      if (state !== 'idle' || !sharedSubscription || ctx.pipeline?.sessionStartTime !== null) return
      send({ event: 'shared-ended', subscription: sharedSubscription.id })
      sharedSubscription = undefined
    }
    const stopOwnedCapture = async (): Promise<void> => {
      const pipeline = ctx.pipeline
      // A stop on an unrelated connection must not unlock the current owner's capture.
      if (!ownsSession) return
      try {
        if (pipeline && !needsTranslatorCheck && !recognizerFailure && lastAudio && browserTranslation && !pipeline.transcriptionOnly && power.enabled) {
          const turn = browserTurn.signal, enabled = power.signal
          const result = await pipeline.finalizeStreaming(lastAudio, 16000, lastEvidence)
          if (result && !turn.aborted && !enabled.aborted) caption(result)
        }
      } finally {
        lastAudio = null; lastEvidence = undefined
        await drainFinals()
        adoptCaptionTranslator(await pipeline?.stop({ retainTranslator: 'plamo-3' }))
        ownsSession = false; ownerSubscription = undefined; workerFailureOwner = undefined; ctx.extensionConnected = false
        current = {}; revisions.clear(); lastShown.clear(); translatorFailure = undefined; recognizerFailure = undefined
        const logger = ctx.logger
        ctx.logger = null
        logger?.endSession()
      }
    }
    const clearPending = (): void => {
      needsTranslatorCheck = true
      pages.stop()
      lastAudio = null; lastEvidence = undefined; current = {}
      revisions.clear(); lastShown.clear(); pendingReads.clear()
      queue.preemptActive(new Error(DISABLED))
    }
    const offPower = power.onChange(clearPending)
    // Cancelling one browser never changes the desktop preference or stops
    // standalone recording. A fresh operation cannot inherit the old signal.
    let browserTurn = new AbortController()
    const cancelBrowser = (): void => {
      browserTurn.abort(new Error(DISABLED))
      browserTurn = new AbortController()
      browserTranslation = false
      clearPending()
      if (ownsSession) ctx.pipeline?.setTranslationSuspended?.(true)
    }
    ctx.pipeline?.on('interim-result', caption)
    ctx.pipeline?.on('draft-stt-result', caption)
    ctx.pipeline?.on('ger-corrected', correction)
    ctx.pipeline?.on('result', sharedFinal)
    ctx.pipeline?.on('state-change', sharedState)
    ctx.pipeline?.on('translator-failed', translatorFailed)
    ctx.pipeline?.on('recognizer-failed', recognizerFailed)
    socket.on('data', chunk => {
      const part = chunk.toString()
      const prefixLength = buffer.length
      buffer += part
      if (buffer.length > 2_000_000) { socket.destroy(); return }
      // The previous read drained every complete line. Search large PCM
      // fragments directly to avoid flattening an incomplete line. For small
      // reads still scan the joined string to bound chains of tiny fragments.
      const largePart = part.length >= 4096
      const first = largePart ? part.indexOf('\n') : buffer.indexOf('\n', prefixLength)
      if (first < 0) return
      for (let newline = largePart ? prefixLength + first : first; newline >= 0; newline = buffer.indexOf('\n')) {
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1)
        let m: PreviewAudioFields & { finishPage?: unknown; pageLease?: unknown; pageUntil?: unknown; pagePrompt?: boolean; pageHeading?: string; pageRun?: string; pageRetryRun?: string; opening?: boolean; id?: number; op?: string; translationEnabled?: boolean; subscription?: string; audio?: string; text?: string; direction?: string; writingStyle?: 'general' | 'viewer' | 'polite'; quality?: 'fast' | 'quality'; segment?: string; final?: boolean; speechSeconds?: unknown; speechEndSample?: unknown; captureStartSample?: unknown; captureEndSample?: unknown; continuationExpected?: unknown; guided?: unknown; fragmentedOnset?: unknown; faintTail?: unknown; glance?: unknown; early?: unknown; sourceLanguage?: string; targetLanguage?: string; speechToneMode?: unknown; retrySpeechToneMode?: unknown; failureOwner?: unknown; liveCaption?: unknown; interactive?: unknown; streamOutput?: unknown; youtubeGlossary?: unknown }
        try { m = JSON.parse(line) } catch { send({ ok: false, error: 'Invalid request' }); continue }
        if (!m || typeof m !== 'object') { send({ ok: false, error: 'Invalid request' }); continue }
        // Reject a stale or changed prefix before it can displace web work.
        // An unnegotiated client never supplies a standalone suffix as audio.
        const admitted = m.op === 'decode' ? admitPreview(current, m, lastAudio, lastEvidence, windowActive()) : undefined
        if (admitted === 'stale' || admitted === 'unavailable') {
          if (admitted === 'unavailable') audioWindow = false
          send({ id: m.id, ok: true, result: { text: '', busy: true } })
          continue
        }
        if (admitted && 'miss' in admitted) {
          send({ id: m.id, ok: true, result: { audioNeedFull: admitted.miss } })
          continue
        }
        if (admitted) { m.audioTail = undefined; m.audioProof = undefined }
        if (m.op === 'init' || m.op === 'stop') { audioWindow = false; current.grant = undefined }
        // Snapshot only. Health polling must not wait behind cold model startup
        // or use up the bounded work queue after the browser stops listening.
        if (m.op === 'status') {
          if (closed) return
          const pipeline = ctx.pipeline
          if (!pipeline) send({ id: m.id, ok: false, error: 'Desktop pipeline not ready' })
          else send({ id: m.id, ok: true, result: { translationEnabled: power.enabled, supportsTranscriptionOnly: true, desktopUI: !!ctx.mainWindow, desktopOverlay: !!ctx.subtitleWindow, captureActive: pipeline.active } })
          continue
        }
        if (m.op === 'cancel-translation') {
          cancelBrowser()
          send({ id: m.id, ok: true, result: { cancelled: true } })
          continue
        }
        // A mirror sends no decode requests to reactivate translation. Never
        // acquire the device, change App power or replay a cached result here.
        if (m.op === 'resume-shared') {
          const resumed = !closed && !ownsSession && !!sharedSubscription &&
            sharedSubscription.id === m.subscription && m.translationEnabled === true
          if (resumed) browserTranslation = true
          send({ id: m.id, ok: true, result: { resumed } })
          continue
        }
        if (browserTranslation && m.translationEnabled === false && (m.op === 'decode' || m.op === 'init')) cancelBrowser()
        // A review names its text the way the translation did.
        const review = m.op === 'review'
        if (review) m.op = 'translate'
        const requiresTranslation = m.op === 'translate' || m.op === 'prepare-text'
        if (requiresTranslation && (!power.enabled || m.translationEnabled === false)) {
          send({ id: m.id, ...disabledReply }); continue
        }
        // Text work in progress already loads the model. Answer without waiting behind a whole page.
        if (m.op === 'prepare-text' && textRequests) {
          send({ id: m.id, ok: true, result: preparing() }); continue
        }
        const turn = ['translate', 'prepare-text', 'init', 'decode', 'browser-claim'].includes(m.op ?? '')
          ? AbortSignal.any([power.signal, browserTurn.signal]) : undefined
        // The browser omits the flag while enabled, including immediately after
        // resuming. It is a property of this request, never a sticky opt-out.
        const sourceOnly = !power.enabled || m.translationEnabled === false
        if (m.op === 'init' || m.op === 'decode' || m.op === 'browser-claim') {
          browserTranslation = m.translationEnabled !== false
          if (ownsSession && sourceOnly) {
            lastAudio = null; lastEvidence = undefined; revisions.clear()
            ctx.pipeline?.setTranslationSuspended?.(true)
          }
        }
        const subscription = typeof m.subscription === 'string' && /^[a-z0-9_-]{1,64}$/iu.test(m.subscription)
          ? m.subscription : undefined
        // A retired subscription must not cancel reviews or preempt a read in either scheduler.
        // An earlier init or browser-claim can still acquire it before this release runs.
        // A legacy stop has no subscription. Only init can give this connection
        // a session to stop. Keep the previous owner's teardown barrier intact.
        if ((m.op === 'stop' && priorReleased && !ownsSession && !pendingCaptures.size && !switchingDraft) ||
            (m.op === 'release-capture' && !holdsCapture(subscription) &&
             (!subscription || ![...pendingCaptures].some(request => request.subscription === subscription)))) {
          if (ctx.pipeline && m.op === 'stop') stopGeneration++
          send(ctx.pipeline ? { id: m.id, ok: true, result: { stopped: true } }
            : { id: m.id, ok: false, error: 'Desktop pipeline not ready' })
          continue
        }
        // Caption translations from the extension wait like audio, not like page text.
        const liveCaption = m.op === 'translate' && m.liveCaption === true
        const audioPriority = liveCaption || ['decode', 'init', 'stop', 'browser-claim', 'release-capture'].includes(m.op || '')
        const direction = m.direction || 'ja-zh'
        const [from, to] = typeof direction === 'string' ? direction.split('-') as [Language, Language] : []
        const writtenRequest = !liveCaption && ((from === 'zh' && to === 'ja') || (from === 'ja' && to === 'zh' && m.quality === 'quality'))
        const youtubeTerms = m.op === 'translate' ? cleanYoutubeGlossary(m.youtubeGlossary) : []
        const documentRun = m.pageRun ?? m.pageRetryRun
        // Share a snapshot only within admission. This does not put selections
        // or captions in a page batch, or skip checks after the queue.
        const reading = m.op === 'translate' && typeof m.text === 'string' && m.text.length <= 3000
          ? textPreferences() : undefined
        const preference = <K extends keyof ReturnType<typeof textPreferences>>(field: K) =>
          reading ? reading[field] : store.get(field)
        // Snapshot only terms that affect this request, before coalescing.
        const requestTerms = m.op === 'translate' && typeof m.text === 'string' && m.text.length <= 3000
          ? mergeGlossaries(mergeGlossaries(preference('glossaryTerms') || [], preference('orgGlossaryTerms') || []), youtubeTerms)
            .filter(term => term.source && m.text!.includes(term.source))
          : []
        let key = m.op === 'translate' && !writtenRequest && typeof m.text === 'string' && m.text.length <= 3000
          ? JSON.stringify([m.text, from, to, preference('translationEngine'), requestTerms])
          : undefined
        const interactive = m.op === 'translate' && m.interactive === true
        const excerpt = typeof m.pageHeading === 'string' && typeof from === 'string' &&
          !requestTerms.length && !youtubeTerms.length &&
          !preference('glossaryTerms')?.length && !preference('orgGlossaryTerms')?.length &&
          validExcerpt(m.pageHeading, from) ? m.pageHeading : undefined
        // A local single request still needs the page spelling rules. A retry
        // cannot enter a page group or provide context to another request.
        const pageRead = !!key && !writtenRequest && !liveCaption && !interactive && !requestTerms.length &&
          preference('translationEngine') === 'offline-plamo3' && typeof documentRun === 'string' &&
          DOCUMENT_RUN.test(documentRun) && to === 'zh' && (from === 'ja' || from === 'en')
        const pageNames = pageRead && from === 'ja'
        const pagePrompt = !!key && !writtenRequest && !interactive && !liveCaption &&
          (pageRead || m.pagePrompt === true) && preference('translationEngine') === 'offline-plamo3' &&
          to === 'zh' && (from === 'en' || from === 'ja')
        if (pagePrompt) key = JSON.stringify(['page-prompt', key])
        // Every written text for this model may share the decoder: sequences never see each other.
        // Captions keep the hardware to themselves, and drafts may need another model.
        const shared = m.op === 'translate' && canShareDecoder(preference('translationEngine'), preference('slmKvCacheQuant'))
        const lane = shared && !!key && !writtenRequest && !liveCaption && m.text!.length <= 1000
        // The reader is looking at this text now: a selection, or a page's title and first paragraph.
        const watched = interactive || m.opening === true
        const pageText = lane && !interactive && (m.pagePrompt === true || typeof m.pageRun === 'string')
        const webGroup = lane && pageRead && typeof m.pageRun === 'string' ? JSON.stringify([m.pageRun, direction, m.quality, m.writingStyle]) : undefined
        const pageHeading = webGroup ? excerpt : undefined
        if (webGroup) key = JSON.stringify([webGroup, pageHeading, key])
        else if (pageNames) key = JSON.stringify(['page-names', documentRun, key])
        if (review) {
          // A previous unglossed draft can outlive an edit to the desktop glossary.
          const signal = AbortSignal.any([turn!, captions.signal])
          void lookAgain(m.id, signal, () => pageText && !requestTerms.length && !youtubeTerms.length && from && to && translator instanceof PLaMo3Translator
            ? translator.review(m.text!, from, to, { pageHeading, webGroup: webGroup ?? '', signal }) : '')
          continue
        }
        // Captions need the hardware now. A review is never worth a late caption.
        if (audioPriority) cancelReviews()
        if (!lane && (audioPriority || m.op === 'translate')) pages.stop()
        // A new browser supplies the time left on its original local page request.
        // Never borrow from drafts, reviews, captions, glossary work or a different page.
        const revision = textGeneration
        // Route only. A short serial read must keep its own prompt, names and
        // cache semantics, so never substitute this document id for pageRun.
        const leaseRun = pagePrompt && !review && !lane && m.pageRetryRun === undefined &&
          (m.opening === true || m.pageRun === undefined) && typeof m.text === 'string' && m.text.length < 150 &&
          typeof m.pageLease === 'string' && DOCUMENT_RUN.test(m.pageLease) &&
          (m.pageRun === undefined ? m.pageHeading === undefined : m.pageRun === m.pageLease)
          ? m.pageLease : undefined
        const until = (leaseRun || (pageRead && !watched && m.pageRun)) && !lane && !sourceOnly && ownsSession && ctx.pipeline?.guidesCaptions &&
          m.pagePrompt === true && !m.pageRetryRun && (direction === 'en-zh' || direction === 'ja-zh') &&
          !youtubeTerms.length && !preference('glossaryTerms')?.length && !preference('orgGlossaryTerms')?.length &&
          typeof m.pageUntil === 'number' && Number.isSafeInteger(m.pageUntil) &&
          m.pageUntil > Date.now() && m.pageUntil <= Date.now() + 120_000 ? m.pageUntil : 0
        const original = until ? ctx.pipeline?.getTranslatorForBackgroundText?.() : undefined
        const leased = !!leaseRun && original?.id === 'plamo-3'
        if (original?.id === 'plamo-3') key = JSON.stringify(['caption-page', documentRun, excerpt, revision, until,
          ctx.pipeline?.audioSessionGeneration, key, ...(leased ? [leaseRun, m.opening === true, m.quality, m.writingStyle] : [])])
        // A displaced opening may still owe replies after a session change.
        // Let those waiters settle on their own without attaching fresh ids.
        const pendingRead = key === undefined ? undefined : pendingReads.get(key)
        const existing = pendingRead?.current && !pendingRead.current() ? undefined : pendingRead
        if (existing && existing.ids.length < 16) {
          existing.ids.push(m.id)
          if (liveCaption) existing.promote.abort()
          continue
        }
        // Reserve capacity for audio/control; excess page text must not disconnect capture.
        if (existing || (pageText ? pendingPages >= PAGE_BACKLOG : pending - pendingPages >= (audioPriority ? 16 : 12))) {
          send({ id: m.id, ok: false, error: 'Desktop queue is full; please retry' }); continue
        }
        // A rejected Stop must not change the model for queued drafts.
        if (ctx.pipeline && m.op === 'stop') stopGeneration++
        const beforeStop = stopGeneration
        const read: PendingRead | undefined = key === undefined ? undefined : { ids: [m.id], promote: new AbortController() }
        if (key !== undefined && read) pendingReads.set(key, read)
        const reply = (value: { ok: boolean; result?: unknown; error?: string }): void => {
          // The lead can reply while its PagePair lease still waits for other lanes.
          // A later request needs a new reply, even when it has the same key.
          if (key !== undefined && pendingReads.get(key) === read) pendingReads.delete(key)
          for (const id of read?.ids ?? [m.id]) send({ id, ...(turn?.aborted ? disabledReply : value) })
        }
        if (ownsSession && m.op === 'decode' && m.final === true) {
          const ending = typeof m.speechEndSample === 'number' && typeof m.speechSeconds === 'number'
            ? { segment: m.segment, speechEndSample: m.speechEndSample, speechSeconds: m.speechSeconds }
            : undefined
          ctx.pipeline?.interruptStreamingPreview?.(ending)
        }
        pending++
        if (pageText) pendingPages++
        if (m.op === 'init' || (subscription && m.op === 'browser-claim')) pendingCaptures.add(m)
        const settle = (): void => {
          pendingCaptures.delete(m)
          pending--
          if (pageText) pendingPages--
          if (m.op === 'translate') finishTextRequest()
        }
        if (m.op === 'translate') beginTextRequest()
        const priority = m.op === 'translate' && !liveCaption ? 'background'
          : m.op === 'decode' && !m.final && !!m.segment ? 'preview' : 'final'
        const audioAt = m.op === 'decode' ? performance.now() : undefined
        const audioGeneration = audioAt !== undefined && ownsSession ? ctx.pipeline?.audioSessionGeneration : undefined
        const packetAt = priority === 'preview' ? audioAt : undefined
        const opening = m.opening === true && m.pagePrompt === true && !youtubeTerms.length
        // A serial short opening can carry the page prompt without a group.
        // Yield only its existing retry. Keep the original spelling, context and key.
        const shortOpening = opening && pagePrompt && !lane && ownsSession && documentRun === undefined &&
          m.pageHeading === undefined && typeof m.text === 'string' && m.text.length < 150 &&
          !requestTerms.length && !preference('glossaryTerms')?.length && !preference('orgGlossaryTerms')?.length
        const owner = leased || shortOpening || (pageRead && !lane && (!watched || opening) && m.pageRun && ownsSession)
          ? ctx.pipeline : undefined
        const generation = owner?.audioSessionGeneration
        const sameSession = (): boolean => !!owner && owner === ctx.pipeline && ownsSession && owner.running &&
          generation !== undefined && owner.audioSessionGeneration === generation &&
          browserTranslation && !owner.transcriptionOnly && !recognizerFailure && !translatorFailure &&
          owner.currentConfig?.translatorEngineId === 'plamo-3' && !needsTranslatorCheck &&
          !closed && !turn?.aborted && !read?.promote.signal.aborted &&
          owner.getTranslatorForBackgroundText?.()?.id === 'plamo-3'
        const canYield = (): boolean => (leased ? !performanceState().speculativeTranslationPaused : !watched) &&
          !work.hasDetachedFinals && sameSession()
        const leaseTimeout = leased ? AbortSignal.timeout(Math.max(0, until - Date.now())) : undefined
        const samePage = (): boolean => revision === textGeneration && !leaseTimeout?.aborted && Date.now() < until &&
          sameSession() && owner?.guidesCaptions === true && owner.getTranslatorForBackgroundText?.() === original
        const currentRead = original?.id === 'plamo-3' ? () => (leased || (!watched && !work.hasDetachedFinals)) && samePage() : undefined
        if (read && currentRead) read.current = currentRead
        // Only short, ordinary reads with a live document, unexpired budget
        // and no personal or organisation terms can reclaim their place.
        const body = currentRead && !watched && m.pageRun && m.pageLease === undefined && m.pageRetryRun === undefined &&
          (!m.writingStyle || ['general', 'polite', 'viewer'].includes(m.writingStyle)) &&
          m.quality === 'fast' && typeof m.text === 'string' && m.text.length < 150 && !!m.text.trim() && !/[\r\n<>]/u.test(m.text)
          ? { scope: JSON.stringify([m.pageRun, direction, m.writingStyle, revision, generation]),
              current: currentRead, retry: false, restored: false } : undefined
        // The browser still sees one lane during capture. Only borrow a second
        // independent sequence for two already queued, unglossed packets on
        // this document. Do not merge their prompts or inherit a page heading.
        const pair = currentRead && pageHelper && pageRead && !watched && m.pageRun && generation !== undefined &&
          m.pageLease === undefined && m.pageRetryRun === undefined && m.streamOutput === undefined &&
          m.youtubeGlossary === undefined && m.quality === 'fast' && preference('slmKvCacheQuant') !== false &&
          (m.writingStyle === undefined || ['general', 'polite', 'viewer'].includes(m.writingStyle)) && shortPagePair(m.text)
          ? { scope: JSON.stringify([m.pageRun, direction, m.writingStyle, revision, generation]),
              ready: () => currentRead() && read?.ids.length === 1 && until - Date.now() >= 500 &&
                retryWindow.canPair(performance.now(), generation) && !performanceState().auxiliaryWorkPaused &&
                workerPool.canPairLivePage && original?.canRetryFromMemory?.() === true } : undefined
        let yielded: PageWait | undefined, displaced: PageWait | OpeningRead | undefined
        let interruptedBody: PageTurn | undefined
        let postponed = false, delay = 0
        let borrowed: 'lead' | 'guest' | undefined
        // A detached caption temporarily occupies the global queue. It must
        // not invalidate a serial retry left by an interrupted pair.
        const expired = (): boolean => borrowed ? !samePage() : leased || body?.restored || postponed ? !currentRead?.()
          : !!yielded?.supplement && !yielded.current?.()
        const checkRead = (): void => { if (expired()) throw (yielded?.local.reason ?? new Error('Page read expired')) }
        let firstOpening: OpeningRead | undefined, interruptedOpening: OpeningRead | undefined, handedOff = false
        const checkOpening = (): void => {
          if (firstOpening?.processed && !firstOpening.current()) throw firstOpening.local.reason
          if (yielded?.boundary && (yielded.boundary.preview !== current || !windowActive() || !canYield() || read?.ids.length !== 1))
            throw yielded.local.reason
        }
        let retried = false, serialOnly = false
        const run = async (localPreempt: AbortSignal, joined = false): Promise<boolean | 'yield' | 'handoff' | 'window' | 'resume'> => {
          startedWork = true
          // Only when this retry reaches the front. Release the local slot
          // before asking for global admission, without starting another model call.
          const handoff = retried && !handedOff && firstOpening?.processed && firstOpening.current() && !work.hasDetachedFinals
          if (handoff) {
            handedOff = true
            if (!leased || !shortOpening || m.streamOutput !== true || firstOpening?.preview !== current || !windowActive())
              return 'handoff'
          }
          // The last existing attempt may land just before a guided preview.
          // Release this socket and wait outside both queues, at most once.
          // Never change the attempt count or the original browser deadline.
          if (retried && !postponed && !joined && !localPreempt.aborted && (body || leased) &&
              generation !== undefined && read?.ids.length === 1 && m.quality === 'fast' &&
              typeof m.text === 'string' && !/[\r\n<>]/u.test(m.text) &&
              currentRead?.() && !work.hasDetachedFinals && !performanceState().speculativeTranslationPaused) {
            const budget = until - Date.now()
            delay = retryWindow.waitMs(performance.now(), generation, budget)
            // A final can follow the preview reply over the native bridge a few
            // milliseconds later. Share the one outside wait, woken by audio.
            if (handoff && !delay && budget >= 500) delay = 16
            if (delay) {
              postponed = true
              return 'window'
            }
          }
          if (handoff) return 'handoff'
          // Only the lease owner can claim its existing supplemental yield.
          // A guest interrupted by audio retains its own normal serial retry.
          let paired = joined && !!pair
          if (paired) borrowed = 'guest'
          const wait: PageWait | undefined = borrowed !== 'guest' && !yielded && canYield()
            ? { local: localPreempt, leave: new AbortController() } : undefined
          // A short lease can yield only during real translation, never
          // while waiting for admission. It shares the single yield below.
          if (wait) {
            wait.current = currentRead
            if (!leased) waitingPage = wait
          }
          // Wait before reserving the shared slot: prior teardown may still
          // need that slot to finish draining its accepted messages.
          await previousTeardown
          priorReleased = true
          let retryRead = false
          let readyBody: PageTurn | undefined
          const canRetry = (signal: AbortSignal): boolean => !!read && !retried && !closed && !turn?.aborted && signal.aborted && !expired()
          const operate = async (preempt: AbortSignal): Promise<void> => {
            let deferred = false
            /** The browser was told to go ahead while the models load. */
            let early = false
            const alreadyOwned = ownsSession
            let rollbackInit: (() => void) | undefined
            try {
              if (closed) return
              if (turn) {
                turn.throwIfAborted()
                preempt = AbortSignal.any([preempt, turn])
              }
              if (paired) preempt = AbortSignal.any([preempt, AbortSignal.timeout(Math.max(0, until - Date.now()))])
              checkRead()
              const pipeline = ctx.pipeline
              if (!pipeline) throw new Error('Desktop pipeline not ready')
              let result: unknown
              if (m.op === 'prepare-text') {
                // Do not hold the companion command queue while warming up.
                // An active capture cannot admit a speculative load. Still
                // report capacity and the current text fingerprint right away.
                if (!pipeline.running && !pipeline.active && !textRequests) {
                  void prepareTextModel(ctx, () => !turn?.aborted && !closed && !textRequests && !pipeline.running &&
                    isLocalCaptionMode(store.get('translationEngine'))).catch(() => {})
                }
                result = preparing()
              } else if (m.op === 'settings') {
                const controls = ctx.openSettings ? ctx.openSettings() : ctx.mainWindow
                if (!controls || controls.isDestroyed() || controls.webContents.isDestroyed()) {
                  throw new Error('Desktop settings unavailable')
                }
                if (!ctx.openSettings) { controls.show(); controls.focus() }
                // The popup's settings button opens only the local models page.
                // Never forward an action or a destination from the request.
                const page = controls.webContents
                const showModels = (): void => {
                  if (!page.isDestroyed()) page.send('shortcut-action', 'show-models')
                }
                if (page.isLoadingMainFrame()) page.once('did-finish-load', showModels)
                else showModels()
                result = { opened: true }
              } else if (m.op === 'stop') {
                await stopOwnedCapture()
                result = { stopped: true }
              } else if (m.op === 'release-capture') {
                if (subscription && ownerSubscription === subscription) await stopOwnedCapture()
                if (subscription && sharedSubscription?.id === subscription) sharedSubscription = undefined
                if (subscription && browserCapture?.subscription === subscription) {
                  browserCapture.release()
                  browserCapture = undefined
                }
                result = { stopped: true }
              } else if (m.op === 'browser-claim' || (m.op === 'init' && subscription &&
                (ctx.pipelineStarting || (pipeline.active && !ownsSession)))) {
                if (!subscription) throw new Error('Invalid live caption subscription')
                if (ctx.pipelineStarting) {
                  result = { role: 'starting' }
                } else if (pipeline.active && !ownsSession && ctx.pipelineInputOwner !== 'file') {
                  const sourceLanguage = pipeline.captionPair?.source ?? store.get('sourceLanguage')
                  const targetLanguage = pipeline.captionPair?.target ?? store.get('targetLanguage')
                  const audioSource = ctx.pipelineInputSource
                  const shareable = ctx.pipelineInputOwner === 'app' && audioSource === 'system'
                  if (!shareable || sourceLanguage !== m.sourceLanguage || targetLanguage !== m.targetLanguage) {
                    result = { role: 'incompatible', reason: !shareable ? 'audio-source' : 'language',
                      audioSource, sourceLanguage, targetLanguage }
                  } else {
                    sharedSubscription = { id: subscription, source: sourceLanguage, target: targetLanguage }
                    result = { role: 'shared', subscription, sourceLanguage, targetLanguage }
                  }
                } else if (m.op === 'init' || ownsSession || (browserCapture && browserCapture.subscription !== subscription)) {
                  result = { role: 'busy' }
                } else if (browserCapture || !ctx.liveCaptureClaimPath) {
                  result = { role: 'browser', coordinated: !!browserCapture }
                } else {
                  const release = await claimLiveCapture(ctx.liveCaptureClaimPath)
                  if (closed) { release?.(); return }
                  if (release) browserCapture = { subscription, release }
                  result = { role: release ? 'browser' : ctx.pipelineStarting ? 'starting' : 'busy', coordinated: !!release }
                }
              } else if (m.op === 'init') {
                if (pipeline.active && !ownsSession) throw new Error('Stop desktop audio capture before starting browser capture.')
                const supported = new Set(['ja','en','zh','ko','yue','fr','de','es','pt','ru','it','nl','pl','ar','th','vi','id'])
                // Legacy clients send init without a pair. Resolve the same defaults as the desktop
                // and do not change the profile while validating a new request.
                // Project only control fields before awaiting model verification.
                const selectionFor = (values: AppSettings, language: string) =>
                  requireSpeechChoice(values.speechSelections, language, getMdmConfig().lockedSttEngine, values.whisperVariant)
                const readInit = () => {
                  const values = store.store
                  const previous = { source: values.sourceLanguage ?? 'auto', target: values.targetLanguage ?? 'en' }
                  const explicit = m.sourceLanguage !== undefined || m.targetLanguage !== undefined
                  const source = explicit ? m.sourceLanguage : previous.source
                  const target = explicit ? m.targetLanguage : previous.target
                  if (typeof source !== 'string' || !source || (explicit && !supported.has(source))) throw new Error('Invalid source language')
                  if (typeof target !== 'string' || !target || (explicit && (!supported.has(target) || source === target))) throw new Error('Invalid language pair')
                  // The worker or a translation resume may be first after rollback.
                  // Do not overwrite live desktop edits on an already owned capture.
                  const retry = !alreadyOwned && explicit && m.early !== true
                  const retryOwner = retry && m.subscription === undefined && typeof m.failureOwner === 'string' &&
                    /^[a-z0-9_-]{1,64}$/iu.test(m.failureOwner) ? m.failureOwner : undefined
                  const tone = retry && (retryOwner || subscription) && m.speechToneMode === undefined
                    ? m.retrySpeechToneMode : m.speechToneMode
                  if (tone !== undefined && !isSpeechToneMode(tone)) throw new Error('Invalid speech tone setting')
                  return { previous, explicit, source, target, retryOwner, tone, selected: selectionFor(values, source) }
                }
                const { previous, explicit, source, target, retryOwner, tone, selected } = readInit()
                if (selected) {
                  await verifySelection(selected, turn)
                  turn?.throwIfAborted()
                  if (selectionFor(store.store, source) !== selected) throw new Error('Speech selection changed')
                }
                const restartSpeech = changedCaptionRoute(pipeline.captionPair ?? previous, { source, target }, pipeline.currentConfig?.selectedSpeech, selected)
                if (source === 'yue' && !sourceOnly && !isLocalCaptionMode(store.get('translationEngine'))) {
                  throw new Error('請在本機 App 選擇 PLaMo 3 或 Hy-MT3 再開始廣東話字幕。')
                }
                const restart = restartSpeech || !pipeline.active || recognizerFailure || (!sourceOnly &&
                  (translatorFailure || pipeline.captureTranslatorFailed || pipeline.currentConfig?.translatorEngineId === 'transcription-only'))
                if (!sourceOnly && !restart) requireCurrentTranslator(target)

                // startPipeline reads these preferences. Undo only this attempt's
                // writes on failure, leaving concurrent desktop edits alone.
                const { speechToneMode: beforeTone, sttEngine: beforeStt,
                  sourceLanguage: beforeSource, targetLanguage: beforeTarget } = store.store
                const replaceMlx = !(process.platform === 'darwin' && process.arch === 'arm64') && beforeStt === 'mlx-whisper'
                // Reusing the live pair must not undo a later desktop language edit.
                const writePair = explicit && !!restart
                rollbackInit = () => {
                  if (writePair && store.get('sourceLanguage') === source) store.set('sourceLanguage', beforeSource)
                  if (writePair && store.get('targetLanguage') === target) store.set('targetLanguage', beforeTarget)
                  if (replaceMlx && store.get('sttEngine') === 'whisper-local') store.set('sttEngine', beforeStt)
                  if (tone !== undefined && store.get('speechToneMode') === tone) {
                    store.set('speechToneMode', beforeTone)
                    pipeline.setSpeechToneMode(beforeTone)
                  }
                }
                if (tone !== undefined) {
                  store.set('speechToneMode', tone)
                  pipeline.setSpeechToneMode(tone)
                }
                if (writePair) {
                  store.set('sourceLanguage', source as Language)
                  store.set('targetLanguage', target as Language)
                }
                // MLX only exists on Apple Silicon. A copied profile or the old
                // platform-agnostic default must still start on Intel Mac,
                // Windows and Linux instead of selecting an unregistered engine.
                if (replaceMlx) store.set('sttEngine', 'whisper-local')
                ownsSession = true; ctx.extensionConnected = true
                discardPendingOverlay(ctx)
                if (subscription) ownerSubscription = subscription
                if (restart) {
                  if (restartSpeech) {
                    lastAudio = null; lastEvidence = undefined; current = {}
                    revisions.clear(); lastShown.clear()
                  }
                  translatorFailure = undefined
                  recognizerFailure = undefined
                  // Let the browser open its capture meanwhile and keep what is said. Its
                  // recognizer then asks for these models itself, behind this request.
                  if (m.early === true && !alreadyOwned && captionModelsInstalled(sourceOnly)) {
                    early = true
                    reply({ ok: true, result: { role: 'desktop', loading: true, translationEnabled: !sourceOnly, supportsTranscriptionOnly: true, performance: performanceState() } })
                  }
                  await startBrowserSession(sourceOnly, turn)
                  if (recognizerFailure) {
                    // Startup succeeded at the pipeline level. Retire this new
                    // session before the init catch releases its browser owner.
                    const reason = recognizerFailure
                    if (!alreadyOwned) await stopOwnedCapture()
                    throw new Error(reason)
                  }
                } else {
                  // Re-init may reuse a live translator suspended by the browser.
                  // Report the resumed state before the next audio packet.
                  turn?.throwIfAborted()
                  pipeline.setTranslationSuspended?.(sourceOnly)
                }
                if (!alreadyOwned) workerFailureOwner = retryOwner
                rollbackInit = undefined
                audioWindow = LITTLE_ENDIAN && m.audioWindow === 1 && source === 'ja' && !sourceOnly &&
                  !!pipeline.guidesCaptions && !pipeline.transcriptionOnly && !turn?.aborted && !early
                result = { role: 'desktop', ...(audioWindow && { audioWindow: 1 }), translationEnabled: !sourceOnly && !pipeline.transcriptionOnly, supportsTranscriptionOnly: true, model: `${pipeline.currentConfig?.sttEngineId} + ${pipeline.currentConfig?.translatorEngineId}`, dtype: 'native', ...(!sourceOnly && pipeline.guidesCaptions && { glances: true }), performance: performanceState() }
              } else if (m.op === 'decode') {
                if (admitted && (current !== admitted.anchor || !lastAudio || !windowActive())) {
                  reply({ ok: true, result: { text: '', busy: true } })
                  return
                }
                if (!ownsSession || !pipeline.running || (!admitted?.bytes && typeof m.audio !== 'string')) throw new Error('Start desktop mode first')
                if (recognizerFailure) throw new Error(recognizerFailure)
                if (translatorFailure && !sourceOnly) throw new Error(translatorFailure)
                const bytes = admitted?.bytes ?? Buffer.from(m.audio!, 'base64')
                if (admitted) admitted.bytes = undefined
                if (!bytes.length || bytes.length % 4 || bytes.length > 1280000) throw new Error('Invalid audio size')
                const sampleCount = bytes.length / Float32Array.BYTES_PER_ELEMENT
                const canView = LITTLE_ENDIAN && bytes.byteOffset % Float32Array.BYTES_PER_ELEMENT === 0
                // Preview admission has already run. Decode jobs use the PCM below
                // and never requeue this parsed request. Drop the wire copy before ASR.
                m.audio = undefined
                const audio = canView
                  ? new Float32Array(bytes.buffer, bytes.byteOffset, sampleCount)
                  : new Float32Array(sampleCount)
                if (!canView) for (let i = 0; i < sampleCount; i++) audio[i] = bytes.readFloatLE(i * 4)
                if (!finiteSamples(audio)) throw new Error('Invalid audio samples')
                if (!sourceOnly && pipeline.guidesCaptions && audioAt !== undefined && audioGeneration !== undefined &&
                    audioGeneration === pipeline.audioSessionGeneration) retryWindow.receivedAudio(audioAt, audioGeneration)
                // Optional: an older browser sends none, and invalid values count as none.
                const evidence = speechEvidenceFor(m.speechSeconds, audio.length / 16000, m)
                if (!sourceOnly && (pipeline.captureTranslatorFailed || pipeline.currentConfig?.translatorEngineId === 'transcription-only')) {
                  // A legacy client may resume with audio instead of re-initializing.
                  // startPipeline reads the desktop preferences. Audio alone cannot authorize a new pair.
                  const pair = pipeline.captionPair
                  if (pair && (pair.source !== store.get('sourceLanguage') || pair.target !== store.get('targetLanguage'))) {
                    throw new Error('啟動期間語言已變更，請重新開始。')
                  }
                  ctx.logger?.endSession()
                  ctx.logger = null
                  await startBrowserSession(false, turn)
                  turn?.throwIfAborted()
                }
                if (!sourceOnly && needsTranslatorCheck) {
                  requireCurrentTranslator(pipeline.captionPair?.target ?? store.get('targetLanguage'))
                }
                if (sourceOnly && m.glance === true) {
                  // The setting changed after the capture was told that extra looks are welcome.
                  result = { text: '', translated: '', translationEnabled: false, transcriptionOnly: true }
                } else if (sourceOnly) {
                  lastAudio = null; lastEvidence = undefined; current = {}
                  pipeline.setTranslationSuspended?.(true)
                  const heard = await pipeline.transcribe(audio, 16000, !m.final && !!m.segment, evidence, turn)
                  turn?.throwIfAborted()
                  result = { text: heard?.sourceText ?? '', translated: '', translationEnabled: false, transcriptionOnly: true }
                } else {
                  pipeline.setTranslationSuspended?.(false)
                  // A seek may be the next packet after an abandoned preview,
                  // including after the same language pair was restarted. Flush
                  // a missing final only within its original capture timeline.
                  if (lastAudio && current.segment && current.segment !== m.segment &&
                      captionStream(current.segment) === captionStream(m.segment ?? '')) {
                    if (pipeline.canOverlapFinalTranslation && typeof pipeline.prepareFinalStreaming === 'function') await prepareFinal(lastAudio, current.segment, lastEvidence)
                    else { const prior = await pipeline.finalizeStreaming(lastAudio, 16000, lastEvidence); if (prior && !turn?.aborted) caption(prior) }
                  }
                  turn?.throwIfAborted()
                  const ending = interruptedOpening ?? (m.final === true && lastAudio && current.segment === m.segment ? current : undefined)
                  current = { id: m.id, segment: m.segment }
                  lastAudio = m.final ? null : audio
                  lastEvidence = m.final ? undefined : evidence
                  let original = ''
                  const source = (text: string): void => {
                    if (turn?.aborted) return
                    original = text
                    send({ id: m.id, segment: m.segment, event: 'source', text })
                  }
                  pipeline.on('source-result', source)
                  try {
                    turn?.throwIfAborted()
                    if (m.final && m.segment && pipeline.canOverlapFinalTranslation && typeof pipeline.prepareFinalStreaming === 'function') {
                      result = await prepareFinal(audio, m.segment, evidence)
                    } else {
                    // A valid extra look can consume the decoder without producing words.
                    // Account for that work, not a lock miss or an abandoned request.
                    const extra = displaced && 'leave' in displaced && displaced.supplement && evidence?.glance
                    let decoded = false
                    const translated = extra
                      ? await pipeline.processStreaming(audio, 16000, evidence, () => { decoded = true })
                      : m.segment ? (m.final ? await pipeline.finalizeStreaming(audio, 16000, evidence) : await pipeline.processStreaming(audio, 16000, evidence)) : await pipeline.process(audio, 16000)
                    turn?.throwIfAborted()
                    // A completed, non-continuing final may leave the next
                    // gap to the read it displaced. Previews never qualify.
                    if (interruptedBody?.retry && !recognizerFailure && evidence?.guided &&
                        evidence.continuationExpected === false && translated?.isInterim === false && !translated.busy &&
                        translated.translatedText?.trim() && !performanceState().speculativeTranslationPaused)
                      readyBody = interruptedBody
                    if (ending && m.final === true && !m.glance && windowActive() && evidence?.guided &&
                        evidence.speechSeconds > 0 && evidence.captureEndSample !== undefined &&
                        translated?.isInterim === false && !translated.busy && translated.sourceText?.trim() &&
                        translated.translatedText?.trim() && !performanceState().speculativeTranslationPaused)
                      ending.completed = { anchor: current, end: evidence.captureEndSample }
                    if (displaced && 'leave' in displaced && displaced.boundary) {
                      displaced.processed = !!(windowActive() && evidence?.guided && evidence.speechSeconds > 0 &&
                        translated?.isInterim === true && !translated.busy && translated.sourceText?.trim())
                      if (displaced.processed) displaced.boundary.preview = current
                    } else if (displaced) displaced.processed = !('leave' in displaced && displaced.supplement) ||
                      (decoded && !translated?.busy)
                    if (packetAt !== undefined && evidence?.guided && pipeline.guidesCaptions &&
                        !translated?.busy && pipeline.audioSessionGeneration !== undefined) {
                      retryWindow.preview(packetAt, pipeline.audioSessionGeneration, evidence.glance === true)
                      if (displaced && !('leave' in displaced) && m.audioWindow === 1 && !evidence.glance)
                        displaced.preview = current
                    }
                    if (translated && m.final && m.segment) {
                      revisions.set(translated.timestamp, m.segment)
                      if (revisions.size > 100) revisions.delete(revisions.keys().next().value!)
                    }
                    const audioAck = m.audioWindow === 1 && !translated?.busy && !translated?.guide?.endSample && windowActive() && lastAudio === audio
                      ? acknowledgePreview(current, m, lastAudio, lastEvidence) : undefined
                    result = { ...(audioAck && { audioAck }), text: translated?.sourceText || original, translated: translated?.translatedText || '', targetLanguage: translated?.targetLanguage,
                      ...(translated?.guide && { guide: translated.guide }), ...(translated?.busy && { busy: true }) }
                    }
                  } finally { pipeline.off('source-result', source) }
                }
                if (recognizerFailure) throw new Error(recognizerFailure)
              } else if (m.op === 'translate') {
                if (typeof m.text !== 'string' || !m.text.trim() || m.text.length > 3000) throw new Error('Invalid text')
                if (!from || !to || !ALL_LANGUAGES.includes(from) || !ALL_LANGUAGES.includes(to) || from === to) throw new Error('Invalid language')
                // Drafts may use a more accurate model than the captions, but only
                // while no caption session is running. The shared worker unloads
                // one model to load another, and measuring that swap against live
                // audio put caption round trips above 20 s.
                const writingStyle = m.writingStyle === 'viewer' || m.writingStyle === 'polite' ? m.writingStyle : 'general'
                const youtubeGlossary = requestTerms
                const japaneseQualityDraft = from === 'ja' && to === 'zh' && m.quality === 'quality'
                const isDraft = (from === 'zh' && to === 'ja') || japaneseQualityDraft
                const captionMode = modeOf(store.get('translationEngine'))
                // A lane admitted under an earlier PLaMo preference must drain
                // before switching models. Keep this request and its audio retry.
                if (lane && !serialOnly && !retried && captionMode !== 'offline-plamo3') {
                  serialOnly = true
                  retryRead = true
                  pages.stop()
                  return
                }
                const captureBusy = pipeline.running || pipeline.active
                // Fast drafts reuse the caption model, avoiding a cold 7B load.
                // Clients without the new option keep their saved model preference.
                const requestedMode = isDraft && m.quality !== 'fast' && !captureBusy && captionMode !== 'offline-hymt3'
                  ? modeOf(store.get('draftTranslationEngine')) : captionMode
                // A draft on a model the captions do not use will occupy the shared
                // worker with a load that captions would otherwise have to wait for.
                const displacesCaptions = isDraft && requestedMode !== captionMode
                // Users may also have picked 7B for captions and a smaller model
                // for drafts. Never promote a queued draft to 7B on an idle Stop.
                const largeDraft = writtenRequest && displacesCaptions && requestedMode === 'offline-hymt2'
                // Stop can reach the socket before this request reaches the queue head.
                // Keep the answer without starting a large load after the acknowledgement.
                if (largeDraft && beforeStop !== stopGeneration) {
                  turn?.throwIfAborted()
                  deferDraft(m.id, m.text, captionMode, writingStyle, japaneseQualityDraft, youtubeGlossary)
                  deferred = true
                } else if (displacesCaptions && !preempt.aborted) {
                  if (largeDraft) switchingDraft = preempt
                  const large = await translatorFor(requestedMode)
                  turn?.throwIfAborted()
                  const signal = japaneseQualityDraft ? AbortSignal.any([preempt, AbortSignal.timeout(4_700)]) : preempt
                  const interrupt = (): void => { large.interrupt?.('Live captions started during a large-model draft') }
                  signal.addEventListener('abort', interrupt, { once: true })
                  try {
                    // Captions may have arrived while the previous text model was
                    // being released, before this listener existed.
                    signal.throwIfAborted()
                    await large.initialize()
                    signal.throwIfAborted()
                    const draft = await writtenDraft(large, m.text, writingStyle, signal, japaneseQualityDraft, youtubeGlossary)
                    result = { ...draft, ...(japaneseQualityDraft && { quality: 'quality' }) }
                  } catch (error) {
                    if (turn?.aborted || !preempt.aborted) throw error
                    // The large model produced nothing before captions needed the
                    // hardware. Finish this draft on the caption model after them.
                    deferDraft(m.id, m.text, captionMode, writingStyle, japaneseQualityDraft, youtubeGlossary)
                    deferred = true
                  } finally {
                    signal.removeEventListener('abort', interrupt)
                    // An interrupted engine points at a worker that no longer exists.
                    if (signal.aborted) await discardTranslator()
                  }
                } else {
                  // A preempted read can rejoin once. Do not start a cold load ahead of the waiting caption.
                  const admission = read && !liveCaption ? preempt : turn!
                  checkOpening()
                  const active = await translatorForText(displacesCaptions ? captionMode : requestedMode, admission)
                  turn?.throwIfAborted()
                  if (isDraft) {
                    const draft = await writtenDraft(active, m.text, writingStyle, preempt, japaneseQualityDraft, youtubeGlossary)
                    result = { ...draft, ...(japaneseQualityDraft && { quality: captureBusy || preempt.aborted ? 'fast' : 'quality' }) }
                  } else {
                    const onPartial = (value: string): void => {
                      if (preempt.aborted || closed || expired()) return
                      for (const id of read?.ids ?? [m.id]) send({ id, event: 'text-preview', text: value })
                    }
                    checkOpening()
                    if (handedOff) preempt.throwIfAborted()
                    if (!retried && opening && owner) {
                      firstOpening = translatingOpening = { local: localPreempt, signal: preempt,
                        current: () => sameSession() && (!shortOpening || revision === textGeneration) &&
                          owner.getTranslatorForBackgroundText?.() === active }
                      if (read && !leased) read.current = firstOpening.current
                    }
                    checkRead()
                    if ((leased || body?.restored || postponed || borrowed) && active !== original) throw new Error('Page translator changed')
                    if (wait?.current && active === original && !preempt.aborted && wait.current()) {
                      wait.translating = preempt
                      const finished = firstOpening?.completed ?? firstOpening?.preview?.completed
                      if (retried && leased && shortOpening && m.streamOutput === true && m.quality === 'fast' &&
                          read?.ids.length === 1 && until - Date.now() >= 500 && !/[\r\n<>]/u.test(m.text) &&
                          finished?.anchor === current && !lastAudio && windowActive() && canYield()) {
                        const next = followingCue(current.segment)
                        if (next) wait.boundary = { next, end: finished.end }
                      }
                      if (!retried && body) wait.body = body
                      waitingPage = wait
                    }
                    if (currentRead && read && !interactive && !paired && !borrowed && !lane &&
                        active === original && m.pagePrompt === true && m.quality === 'fast' && !m.streamOutput &&
                        (body || leased || (m.pageRun && shortPagePair(m.text)))) {
                      const began = performance.now()
                      activePage = { local: localPreempt, ready: () =>
                        !preempt.aborted && read.ids.length === 1 && !work.hasDetachedFinals &&
                        performance.now() - began >= 32 && until - Date.now() > 64 && currentRead() }
                    }
                    const text = await active.translate(m.text, from, to, {
                      signal: preempt, previousSegments: [], ...(pageNames && { pageNames }), ...(pagePrompt && { pagePrompt }), ...(webGroup && { webGroup, pageHeading }), ...(youtubeGlossary.length && { glossary: youtubeGlossary }),
                      ...(lane && !serialOnly && !retried && { rank: watched ? 1 : 0 }),
                      ...(paired && { rank: 0, livePagePair: true as const }),
                      ...(m.streamOutput === true && { onPartial })
                    })
                    if (borrowed) preempt.throwIfAborted()
                    result = { text, lanes: shared && !serialOnly ? workerPool.room : 1 }
                    checkRead()
                    if (body && !preempt.aborted && text?.trim() && body.current()) lastCompletedBody = body.scope
                  }
                }
              } else throw new Error('Unsupported operation')
              if (!deferred && !early) reply({ ok: true, result: m.op === 'decode' ? { ...(result as object), performance: performanceState() } : result })
            } catch (error) {
              readyBody = undefined
              if (rollbackInit) {
                needsTranslatorCheck = true
                try { rollbackInit() } catch { log.warn('Could not restore browser caption settings after a failed start') }
              }
              if (m.op === 'init' && !alreadyOwned && ownsSession) { ownsSession = false; ownerSubscription = undefined; workerFailureOwner = undefined; ctx.extensionConnected = false }
              // Charge the yield only for this packet's synchronous cancellation,
              // never for a model error, a promotion or an independent global abort.
              if (wait?.supplement && wait.translating?.aborted && wait.local.reason === error &&
                  preempt.reason === error && wait.current?.()) {
                yielded = wait
                retryRead = true
              } else retryRead = (!leased || preempt.reason === error) && canRetry(preempt)
              if (retryRead && !yielded && wait?.body && wait.translating?.aborted &&
                  wait.local.reason === error && preempt.reason === error) wait.body.retry = true
              if (!retryRead && !early) reply({ ok: false, error: error instanceof Error ? error.message : String(error) })
            }
            finally {
              if (switchingDraft === preempt) switchingDraft = undefined
              if (activePage?.local === localPreempt) activePage = undefined
              if (translatingOpening?.local === localPreempt) translatingOpening = undefined
              // A read that will retry keeps its slot and its text-request count.
              if (!retryRead) settle()
            }
          }
          // A preceding claim may have failed or been withdrawn while this release waited.
          const retired = (m.op === 'release-capture' && !holdsCapture(subscription)) || (m.op === 'stop' && !ownsSession)
          if (joined || retired || m.op === 'settings' || !['translate', 'decode', 'init', 'stop', 'release-capture'].includes(m.op || '')) {
            await operate(localPreempt)
          } else {
            try {
              checkOpening()
              // Invalid audio or a changed owner cannot grant an extra retry.
              if (yielded && (!yielded.processed || !canYield())) {
                if (retried) throw yielded.local.reason
                retried = true
              }
              checkRead()
              const deadline = leaseTimeout ?? (body?.restored || postponed || borrowed || yielded?.supplement ? AbortSignal.timeout(Math.max(0, until - Date.now())) : undefined)
              wait?.leave.signal.throwIfAborted()
              await work.run(priority, globalPreempt => {
                if (wait) waitingPage = undefined
                const signal = AbortSignal.any(deadline ? [localPreempt, globalPreempt, deadline] : [localPreempt, globalPreempt])
                if (pair && !retried && !yielded && !borrowed) {
                  const peer = queue.joinLivePage(signal)
                  if (peer) {
                    borrowed = 'lead'
                    paired = true
                    // Each caller replies when its own validated output is ready.
                    // Audio aborts both; never release the lease while one drains.
                    return operate(signal).finally(() => peer)
                  }
                }
                return lane && !serialOnly && !retried && !signal.aborted ? pages.own(LANES, signal, operate,
                  () => workerPool.room, full => queue.takePage(LANES, full)) : operate(signal)
              },
                deadline && (leased || body?.restored || postponed || borrowed) ? AbortSignal.any([deadline, localPreempt, turn!])
                  : deadline ? AbortSignal.any([deadline, turn!])
                  : wait ? AbortSignal.any([wait.leave.signal, turn!])
                  : priority === 'background' && work.hasDetachedFinals && turn ? AbortSignal.any([localPreempt, turn]) : turn, read?.promote.signal)
            } catch (error) {
              if (wait?.leave.signal.aborted && canYield()) {
                yielded = wait
                return 'yield'
              }
              retryRead = (!leased || localPreempt.reason === error) && canRetry(localPreempt)
              if (!retryRead) {
                settle()
                reply({ ok: false, error: error instanceof Error ? error.message : String(error) })
              }
            } finally {
              if (wait) waitingPage = undefined
            }
          }
          // The caption reply and global slot are already released. Only
          // change the local order, never reserve a slot ahead of new audio.
          if (readyBody && !turn?.aborted && !closed) queue.restorePage(readyBody)
          // This guest had no serial turn before the interruption. Restore
          // that turn once, spending its optional yield instead of the one
          // ordinary retry. Never rejoin, refill or claim a second yield.
          if (paired && borrowed === 'guest' && retryRead) return 'resume'
          return wait && yielded === wait ? 'yield' : retryRead
        }
        const schedule = (): void => {
          const admission = lane && !serialOnly && !retried ? LANES : undefined
          // Only this accepted preview may claim the synchronous preemption it caused.
          const interim = priority === 'preview' && !sourceOnly &&
            (!!admitted?.bytes || (typeof m.audio === 'string' && !!m.audio)) && typeof m.segment === 'string'
          const preview = interim && !m.glance
          const supplement = interim && m.glance === true && m.guided === true &&
            (!lastAudio || current.segment === m.segment)
          // Only the first ordinary whole preview after this exact final can
          // spend the same unused yield as a glance. Never wait for audio.
          const boundary = preview && m.final === false && m.audioWindow === 1 && m.guided === true &&
            !admitted && !lastAudio && !!waitingPage?.boundary && !!waitingPage.translating &&
            waitingPage.boundary.next === m.segment && Number.isSafeInteger(m.id) &&
            typeof m.captureStartSample === 'number' && m.captureStartSample >= waitingPage.boundary.end &&
            windowActive() && !work.hasDetachedFinals && !performanceState().speculativeTranslationPaused
          const candidate = waitingPage && !waitingPage.local.aborted && (
            (preview && !waitingPage.translating) ||
            ((supplement || boundary) && !waitingPage.translating?.aborted && waitingPage.current?.())
          ) ? waitingPage : undefined
          // Changing segments may implicitly finalize the previous one.
          const final = m.op === 'decode' && m.final === true && !sourceOnly && m.guided === true && !m.glance &&
            typeof m.segment === 'string' && !!m.segment && (!lastAudio || current.segment === m.segment)
          const lead = ((preview && (!lastAudio || current.segment === m.segment)) || final) && !work.hasDetachedFinals &&
            translatingOpening && !translatingOpening.signal.aborted && translatingOpening.current() ? translatingOpening : undefined
          const prose = final && waitingPage?.body && waitingPage.body.scope === lastCompletedBody &&
            !waitingPage.local.aborted && waitingPage.translating && !waitingPage.translating.aborted ? waitingPage : undefined
          if (audioPriority) lastCompletedBody = undefined
          // An unseen regular preview may let the current short page request
          // finish. Never hold a final, control, opening handoff, optional
          // glance or implicit finalization on a segment change.
          const finishPage = preview && activePage && !candidate && !lead && m.finishPage === true &&
            (!lastAudio || current.segment === m.segment) && windowActive() &&
            !performanceState().speculativeTranslationPaused && activePage.ready() &&
            canFinishPage(m, admitted?.bytes) ? activePage.local : undefined
          const queued = queue.run(audioPriority, run, read?.promote.signal, interactive, turn, admission,
            body && ((!retried && !yielded) || body.retry) ? body : !retried && !yielded && !borrowed ? pair : undefined, finishPage)
          // Enqueue the audio first. Waking never takes priority over it.
          if (audioPriority) retryWindow.arrive(!interim)
          if (prose?.local.aborted) interruptedBody = prose.body
          if (lead?.local.aborted) {
            if (final) interruptedOpening = lead
            else displaced = lead
          }
          if (candidate?.local.aborted) {
            displaced = candidate
            if (!boundary) candidate.boundary = undefined
            candidate.supplement = supplement || boundary
            candidate.leave.abort(candidate.local.reason)
          }
          if (admission) pages.pull(admission)
          void queued.then(retryRead => {
            if (retryRead === 'window') {
              retryWindow.outsideQueue(delay, turn!, () => {
                if (turn?.aborted || !currentRead?.()) {
                  settle()
                  reply(turn?.aborted ? disabledReply : { ok: false, error: 'Page read expired' })
                  return
                }
                schedule()
              })
              return
            }
            if (retryRead === 'handoff') {
              // One event-loop opportunity outside both queues, even if the
              // browser never sends another packet. Keep the original turn.
              const cancel = (): void => {
                clearImmediate(ticket)
                settle()
                reply(disabledReply)
              }
              const ticket = setImmediate(() => {
                turn!.removeEventListener('abort', cancel)
                if (!firstOpening?.current()) {
                  settle()
                  reply({ ok: false, error: firstOpening?.local.reason?.message ?? 'cancelled' })
                  return
                }
                schedule()
              })
              if (turn!.aborted) cancel()
              else turn!.addEventListener('abort', cancel, { once: true })
              return
            }
            // A caption may interrupt an unrelated read. Give its waiters one
            // chance to finish after the caption, without reserving a second slot.
            if (retryRead) {
              if (retryRead !== 'yield' && retryRead !== 'resume' && !(admission && serialOnly)) retried = true
              schedule()
            }
          }, () => {
            if (!turn?.aborted) { socket.destroy(); return }
            settle()
            reply(disabledReply)
          })
        }
        schedule()
      }
    })
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      closed = true
      // Release this connection's retained audio and any partial frame
      // before waiting for in-flight work. The replacement has its own state.
      audioWindow = false; buffer = ''; lastAudio = null; lastEvidence = undefined; current = {}
      offPower()
      browserTurn.abort(new Error(DISABLED))
      // Translated audio owns pipeline signals. Cancel them before waiting
      // for queue.idle(), otherwise the next browser waits for a dead client.
      if (ownsSession && ctx.pipelineInputOwner === 'extension') ctx.pipeline?.setTranslationSuspended?.(true)
      clearTranslatorTimer()
      browserCapture?.release()
      browserCapture = undefined
      sharedSubscription = undefined
      for (const unsubscribe of unsubscribeSettings) unsubscribe?.()
      unsubscribePerformance()
      // Nobody is waiting for the active page-text work, and a reconnecting
      // client's captions wait for this queue to drain.
      queue.preemptActive(new Error('Browser disconnected'))
      ctx.pipeline?.off('draft-stt-result', caption)
      ctx.pipeline?.off('interim-result', caption); ctx.pipeline?.off('ger-corrected', correction)
      ctx.pipeline?.off('result', sharedFinal)
      ctx.pipeline?.off('state-change', sharedState)
      ctx.pipeline?.off('translator-failed', translatorFailed)
      ctx.pipeline?.off('recognizer-failed', recognizerFailed)
      // The socket is gone, so another client may connect now; its work waits for this.
      owned = false
      // A started run waits for previousTeardown before this queue can go idle.
      // Empty and status-only connections must leave that same promise in place.
      if (startedWork) {
        teardown = queue.idle().then(async () => {
          try {
            if (ownsSession) {
              adoptCaptionTranslator(await ctx.pipeline?.stop({ retainTranslator: 'plamo-3' }))
              ctx.logger?.endSession()
              ctx.logger = null
            }
            await drainFinals()
            await handOverTranslator()
          } finally { ctx.extensionConnected = false }
        }).catch(() => {})
      }
      waiting.shift()?.()
    })
  }
  await listenPrivate(server, path)
  try { await startLanguageCompanion(dir, server) }
  catch (error) { log.warn('Browser language connection unavailable:', error) }
  return server
}
