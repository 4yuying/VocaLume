import { PagePair } from './page-pair'
import { pageSupported } from './page-metal'
import { performanceState, pressureEscalation, subscribePerformanceState } from './performance-state'
import { power, DISABLED, disabledReply } from './translation-power'
import { validExcerpt } from './page-excerpt'
import { prepareTextModel } from './prepare-text-model'
import { discardPendingOverlay } from './subtitle-delivery'
import { liveWork } from './live-work'
import { isSpeechToneMode } from '../pipeline/SpeechTone'
/** Private local adapter for the existing browser UI; uses the production pipeline. */
import { createServer, type Server, type Socket } from 'net'
import { mkdirSync, chmodSync, existsSync, unlinkSync, writeFileSync, renameSync } from 'fs'
import { endianness, homedir, totalmem } from 'os'
import { join, posix } from 'path'
import { createHash } from 'crypto'
import { ALL_LANGUAGES, type Language, type TranslationResult, type TranslatorEngine } from '../engines/types'
import { store } from './store'
import { startPipeline, type PipelineStartConfig } from './ipc/pipeline-ipc'
import { buildEngineConfig, resolveEngineMode, isLocalCaptionMode, isLocalCaptionTranslator } from '../engine-selection'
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
import { CompanionScheduler } from './companion-scheduler'
import { claimLiveCapture } from './live-capture-claim'
import { resolveBridgeScript } from '../engines/SubprocessBridge'
import { speechEvidenceFor } from '../engines/stt/transcript-guard'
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

// Electron Store reads the preferences file on every get(). Read it once
// while admitting a page or selection. Never retain the full settings object
// or reuse this projection on another request, even in the same page.
function pagePreferences() {
  const { translationEngine, slmKvCacheQuant, glossaryTerms, orgGlossaryTerms } = store.store
  return { translationEngine, slmKvCacheQuant, glossaryTerms, orgGlossaryTerms }
}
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
    let ownsSession = false
    let ownerSubscription: string | undefined
    let sharedSubscription: string | undefined
    let browserCapture: { subscription: string; release: () => void } | undefined
    socket.setEncoding('utf8')
    let buffer = '', pending = 0, closed = false
    const queue = new CompanionScheduler()
    const pages = new PagePair()
    const pageHelper = pageSupported(process.platform, process.arch, totalmem(), true, process.env.VL_PAGE_PAIR) &&
      !!process.resourcesPath && existsSync(join(process.resourcesPath, 'bridge-scripts/bin/plamo-page'))
    // Equivalent reads can share both a queue slot and a model result. Keep
    // written drafts separate because their fallback and repair are per request.
    const pendingReads = new Map<string, { ids: Array<number | undefined>; promote: AbortController }>()
    type LocalTranslator = HunyuanMT2Translator | HunyuanMT3Translator | PLaMo3Translator
    let translator: LocalTranslator | undefined
    let translatorMode: string | undefined
    let textRequests = 0
    let textRequestEpoch = 0
    let translatorIdleTimer: ReturnType<typeof setTimeout> | undefined
    const send = (value: unknown): void => { if (!closed) socket.write(JSON.stringify(value) + '\n') }
    // Only invalidate browser caches. Do not send settings or model details.
    const unsubscribeEngine = store.onDidChange?.('translationEngine', () => send({ event: 'translator-changed' }))
    const textEscalated = pressureEscalation()
    const unsubscribePerformance = subscribePerformanceState(state => {
      if (ownsSession) send({ event: 'performance', result: state })
      if (state.speculativeTranslationPaused) pages.stop()
      if (textEscalated(state) && translator) scheduleTranslatorRelease(0)
    })
    type LocalMode = 'offline-hymt2' | 'offline-hymt3' | 'offline-plamo3'
    const modeOf = (value: unknown): LocalMode => value === 'offline-hymt2' || value === 'offline-hymt3' ? value : 'offline-plamo3'
    const translatorFor = async (mode: LocalMode): Promise<LocalTranslator> => {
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
    }
    /** On disconnect a loaded PLaMo 3 waits for the next connection; any other model is unloaded,
     * as is PLaMo 3 while captions keep another model in the shared worker. */
    const handOverTranslator = async (): Promise<void> => {
      const captionModel = ctx.pipeline?.active ? ctx.pipeline.currentConfig?.translatorEngineId : undefined
      if (!(translator instanceof PLaMo3Translator) || mustFreeTextModel() ||
          (captionModel !== undefined && captionModel !== 'plamo-3')) return discardTranslator()
      clearTranslatorTimer()
      const engine = translator
      translator = undefined; translatorMode = undefined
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
      if (!(engine instanceof PLaMo3Translator) || translator || closed) {
        void engine.dispose().catch(() => {})
        return
      }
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
      const epoch = textRequestEpoch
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
    let current: { segment?: string; id?: number } = {}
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
      if (!segment || !browserTranslation || !power.enabled || ctx.pipeline?.transcriptionOnly) return
      // Recorded before the repeat check: a later correction may name this timestamp.
      revisions.set(r.timestamp, segment)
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
      }).catch(error => {
        if (turn.aborted) return
        send({ event: 'caption', segment, result: { text: sourceText, translated: '', final: true, error: String(error) } })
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
    const startBrowserSession = async (sourceOnly: boolean, request?: AbortSignal): Promise<void> => {
      const sttEngineId = store.get('sttEngine') as SttEngineType
      let config: PipelineStartConfig = { mode: 'cascade', sttEngineId, translatorEngineId: 'transcription-only' }
      if (!sourceOnly) {
        const keys = { apiKey: store.get('googleApiKey'), deeplApiKey: store.get('deeplApiKey'),
          geminiApiKey: store.get('geminiApiKey'), microsoftApiKey: store.get('microsoftApiKey'),
          microsoftRegion: store.get('microsoftRegion') }
        const mode = resolveEngineMode(store.get('translationEngine') as EngineMode, keys, null, process.platform)
        config = buildEngineConfig(mode, sttEngineId, keys) as unknown as PipelineStartConfig
      }
      const started = await startPipeline(ctx, config, 'extension', request)
      if ('error' in started) throw new Error(started.error)
    }
    let browserTranslation = true
    const sharedCaption = (r: TranslationResult, revised = false): void => {
      if (!sharedSubscription || !ctx.pipeline?.active || ownsSession ||
          ctx.pipelineInputOwner === 'file' || r.isInterim || (!r.translatedText.trim() && power.enabled && browserTranslation && !ctx.pipeline.transcriptionOnly)) return
      send({ event: 'shared-caption', subscription: sharedSubscription, result: {
        text: r.sourceText, translated: browserTranslation && power.enabled ? r.translatedText : '', sourceLanguage: r.sourceLanguage, targetLanguage: r.targetLanguage,
        timestamp: r.timestamp, revision: r.captionRevision ?? (revised ? 1 : 0), correction: revised
      } })
    }
    const sharedFinal = (r: TranslationResult): void => sharedCaption(r)
    const sharedState = (state: string): void => {
      if (state !== 'idle' || !sharedSubscription || ctx.pipelineStarting || ctx.pipeline?.sessionStartTime !== null) return
      send({ event: 'shared-ended', subscription: sharedSubscription })
      sharedSubscription = undefined
    }
    const stopOwnedCapture = async (): Promise<void> => {
      const pipeline = ctx.pipeline
      if (ownsSession && pipeline && lastAudio && browserTranslation && !pipeline.transcriptionOnly && power.enabled) {
        const result = await pipeline.finalizeStreaming(lastAudio, 16000, lastEvidence)
        if (result) caption(result)
      }
      lastAudio = null; lastEvidence = undefined
      if (ownsSession) { await drainFinals(); adoptCaptionTranslator(await pipeline?.stop({ retainTranslator: 'plamo-3' })); ctx.logger?.endSession(); ctx.logger = null }
      ownsSession = false; ownerSubscription = undefined; ctx.extensionConnected = false
      current = {}; revisions.clear(); lastShown.clear()
    }
    const clearPending = (): void => {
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
    socket.on('data', chunk => {
      buffer += chunk.toString()
      if (buffer.length > 2_000_000) { socket.destroy(); return }
      for (;;) {
        const newline = buffer.indexOf('\n'); if (newline < 0) break
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1)
        let m: { pagePrompt?: boolean; pageHeading?: string; pageRun?: string; pageRetryRun?: string; id?: number; op?: string; translationEnabled?: boolean; subscription?: string; audio?: string; text?: string; direction?: string; writingStyle?: 'general' | 'viewer' | 'polite'; quality?: 'fast' | 'quality'; segment?: string; final?: boolean; speechSeconds?: unknown; speechEndSample?: unknown; captureStartSample?: unknown; captureEndSample?: unknown; continuationExpected?: unknown; guided?: unknown; fragmentedOnset?: unknown; faintTail?: unknown; sourceLanguage?: string; targetLanguage?: string; speechToneMode?: unknown; liveCaption?: unknown; interactive?: unknown; streamOutput?: unknown; youtubeGlossary?: unknown }
        try { m = JSON.parse(line) } catch { send({ ok: false, error: 'Invalid request' }); continue }
        if (!m || typeof m !== 'object') { send({ ok: false, error: 'Invalid request' }); continue }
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
        if (browserTranslation && m.translationEnabled === false && (m.op === 'decode' || m.op === 'init')) cancelBrowser()
        const requiresTranslation = m.op === 'translate' || m.op === 'prepare-text'
        if (requiresTranslation && (!power.enabled || m.translationEnabled === false)) {
          send({ id: m.id, ...disabledReply }); continue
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
        // Caption translations from the extension wait like audio, not like page text.
        const liveCaption = m.op === 'translate' && m.liveCaption === true
        const audioPriority = liveCaption || ['decode', 'init', 'stop', 'browser-claim', 'release-capture'].includes(m.op || '')
        const direction = m.direction || 'ja-zh'
        const [from, to] = typeof direction === 'string' ? direction.split('-') as [Language, Language] : []
        const writtenRequest = !liveCaption && ((from === 'zh' && to === 'ja') || (from === 'ja' && to === 'zh' && m.quality === 'quality'))
        const youtubeTerms = m.op === 'translate' ? cleanYoutubeGlossary(m.youtubeGlossary) : []
        const documentRun = m.pageRun ?? m.pageRetryRun
        // A selection gets a fresh snapshot too. It never joins the page
        // batch and still rechecks the active engine after leaving the queue.
        const reading = m.op === 'translate' && !liveCaption && !writtenRequest &&
          (m.interactive === true || typeof documentRun === 'string') && typeof m.text === 'string' && m.text.length <= 3000
          ? pagePreferences() : undefined
        const preference = <K extends keyof ReturnType<typeof pagePreferences>>(field: K) =>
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
          /^[0-9a-f-]{32,36}:[0-9]{1,12}$/i.test(documentRun) && to === 'zh' && (from === 'ja' || from === 'en')
        const pageNames = pageRead && from === 'ja'
        const pagePrompt = !!key && !writtenRequest && !interactive && !liveCaption &&
          (pageRead || m.pagePrompt === true) && preference('translationEngine') === 'offline-plamo3' &&
          to === 'zh' && (from === 'en' || from === 'ja')
        if (pagePrompt) key = JSON.stringify(['page-prompt', key])
        const webGroup = pageRead && m.pageRetryRun === undefined && pageHelper && preference('slmKvCacheQuant') !== false &&
          !ctx.pipeline?.active && !ctx.pipeline?.running && !performanceState().speculativeTranslationPaused &&
          typeof m.text === 'string' && m.text.length >= 10 && m.text.length <= (m.text.includes('\n') ? 1000 : 420) ? JSON.stringify([m.pageRun, direction, m.quality, m.writingStyle]) : undefined
        const pageHeading = webGroup ? excerpt : undefined
        if (webGroup) key = JSON.stringify([webGroup, pageHeading, key])
        else if (pageNames) key = JSON.stringify(['page-names', documentRun, key])
        if (!webGroup && (audioPriority || interactive || m.op === 'translate')) pages.stop()
        const existing = key === undefined ? undefined : pendingReads.get(key)
        if (existing && existing.ids.length < 16) {
          existing.ids.push(m.id)
          if (liveCaption) existing.promote.abort()
          continue
        }
        // Reserve capacity for audio/control; excess page text must not disconnect capture.
        if (existing || pending >= (audioPriority ? 16 : 12)) {
          send({ id: m.id, ok: false, error: 'Desktop queue is full; please retry' }); continue
        }
        const read = key === undefined ? undefined : { ids: [m.id], promote: new AbortController() }
        if (key !== undefined && read) pendingReads.set(key, read)
        const reply = (value: { ok: boolean; result?: unknown; error?: string }): void => {
          for (const id of read?.ids ?? [m.id]) send({ id, ...(turn?.aborted ? disabledReply : value) })
        }
        if (ownsSession && m.op === 'decode' && m.final === true) {
          const ending = typeof m.speechEndSample === 'number' && typeof m.speechSeconds === 'number'
            ? { segment: m.segment, speechEndSample: m.speechEndSample, speechSeconds: m.speechSeconds }
            : undefined
          ctx.pipeline?.interruptStreamingPreview?.(ending)
        }
        pending++
        if (m.op === 'translate') beginTextRequest()
        const priority = m.op === 'translate' && !liveCaption ? 'background'
          : m.op === 'decode' && !m.final && !!m.segment ? 'preview' : 'final'
        let retried = false
        const run = async (localPreempt: AbortSignal, joined = false): Promise<boolean> => {
          // Wait before reserving the shared slot: prior teardown may still
          // need that slot to finish draining its accepted messages.
          await previousTeardown
          let retryRead = false
          const canRetry = (signal: AbortSignal): boolean => !!read && !retried && !closed && !turn?.aborted && signal.aborted
          const operate = async (preempt: AbortSignal): Promise<void> => {
            let deferred = false
            const alreadyOwned = ownsSession
            try {
              if (closed) return
              if (turn) {
                turn.throwIfAborted()
                preempt = AbortSignal.any([preempt, turn])
              }
              const pipeline = ctx.pipeline
              if (!pipeline) throw new Error('Desktop pipeline not ready')
              const subscription = typeof m.subscription === 'string' && /^[a-z0-9_-]{1,64}$/iu.test(m.subscription)
                ? m.subscription : undefined
              let result: unknown
              if (m.op === 'prepare-text') {
                // Do not hold the companion command queue while warming up.
                void prepareTextModel(ctx, () => !turn?.aborted && !closed && !textRequests && !pipeline.running &&
                  isLocalCaptionMode(store.get('translationEngine'))).catch(() => {})
                result = { accepted: true }
              } else if (m.op === 'settings') {
                if (ctx.openSettings) ctx.openSettings()
                else { ctx.mainWindow?.show(); ctx.mainWindow?.focus() }
                result = { opened: true }
              } else if (m.op === 'stop') {
                await stopOwnedCapture()
                result = { stopped: true }
              } else if (m.op === 'release-capture') {
                if (subscription && ownerSubscription === subscription) await stopOwnedCapture()
                if (subscription && sharedSubscription === subscription) sharedSubscription = undefined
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
                  const sourceLanguage = store.get('sourceLanguage'), targetLanguage = store.get('targetLanguage')
                  const audioSource = store.get('audioSource')
                  if (audioSource !== 'system' || sourceLanguage !== m.sourceLanguage || targetLanguage !== m.targetLanguage) {
                    result = { role: 'incompatible', reason: audioSource !== 'system' ? 'audio-source' : 'language',
                      audioSource, sourceLanguage, targetLanguage }
                  } else {
                    sharedSubscription = subscription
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
                if (m.speechToneMode !== undefined) {
                  if (!isSpeechToneMode(m.speechToneMode)) throw new Error('Invalid speech tone setting')
                  store.set('speechToneMode', m.speechToneMode)
                  pipeline.setSpeechToneMode(m.speechToneMode)
                }
                const supported = new Set(['ja','en','zh','ko','fr','de','es','pt','ru','it','nl','pl','ar','th','vi','id'])
                if (m.sourceLanguage && m.targetLanguage) {
                  if (!supported.has(m.sourceLanguage) || !supported.has(m.targetLanguage) || m.sourceLanguage === m.targetLanguage) throw new Error('Invalid language pair')
                  store.set('sourceLanguage', m.sourceLanguage as Language)
                  store.set('targetLanguage', m.targetLanguage as Language)
                }
                // MLX only exists on Apple Silicon. A copied profile or the old
                // platform-agnostic default must still start on Intel Mac,
                // Windows and Linux instead of selecting an unregistered engine.
                if (!(process.platform === 'darwin' && process.arch === 'arm64') && store.get('sttEngine') === 'mlx-whisper') {
                  store.set('sttEngine', 'whisper-local')
                }
                ownsSession = true; ctx.extensionConnected = true
                discardPendingOverlay(ctx)
                if (subscription) ownerSubscription = subscription
                if (!pipeline.active || (!sourceOnly && pipeline.currentConfig?.translatorEngineId === 'transcription-only')) {
                  await startBrowserSession(sourceOnly, turn)
                } else {
                  // Re-init may reuse a live translator suspended by the browser.
                  // Report the resumed state before the next audio packet.
                  turn?.throwIfAborted()
                  pipeline.setTranslationSuspended?.(sourceOnly)
                }
                result = { role: 'desktop', translationEnabled: !sourceOnly && !pipeline.transcriptionOnly, supportsTranscriptionOnly: true, model: `${pipeline.currentConfig?.sttEngineId} + ${pipeline.currentConfig?.translatorEngineId}`, dtype: 'native', performance: performanceState() }
              } else if (m.op === 'decode') {
                if (!ownsSession || !pipeline.running || typeof m.audio !== 'string') throw new Error('Start desktop mode first')
                const bytes = Buffer.from(m.audio, 'base64')
                if (!bytes.length || bytes.length % 4 || bytes.length > 1280000) throw new Error('Invalid audio size')
                const sampleCount = bytes.length / Float32Array.BYTES_PER_ELEMENT
                const canView = LITTLE_ENDIAN && bytes.byteOffset % Float32Array.BYTES_PER_ELEMENT === 0
                const audio = canView
                  ? new Float32Array(bytes.buffer, bytes.byteOffset, sampleCount)
                  : new Float32Array(sampleCount)
                if (!canView) for (let i = 0; i < sampleCount; i++) audio[i] = bytes.readFloatLE(i * 4)
                if (!audio.every(Number.isFinite)) throw new Error('Invalid audio samples')
                // Optional: an older browser sends none, and invalid values count as none.
                const evidence = speechEvidenceFor(m.speechSeconds, audio.length / 16000, m)
                if (!sourceOnly && pipeline.currentConfig?.translatorEngineId === 'transcription-only') {
                  // Only a new decode may resume a recognizer-only browser session.
                  ctx.logger?.endSession()
                  ctx.logger = null
                  await startBrowserSession(false, turn)
                  turn?.throwIfAborted()
                }
                if (sourceOnly) {
                  lastAudio = null; lastEvidence = undefined; current = {}
                  pipeline.setTranslationSuspended?.(true)
                  const heard = await pipeline.transcribe(audio, 16000, !m.final && !!m.segment)
                  turn?.throwIfAborted()
                  result = { text: heard?.sourceText ?? '', translated: '', translationEnabled: false, transcriptionOnly: true }
                } else {
                  pipeline.setTranslationSuspended?.(false)
                  if (lastAudio && current.segment && current.segment !== m.segment) {
                    if (pipeline.canOverlapFinalTranslation && typeof pipeline.prepareFinalStreaming === 'function') await prepareFinal(lastAudio, current.segment, lastEvidence)
                    else { const prior = await pipeline.finalizeStreaming(lastAudio, 16000, lastEvidence); if (prior) caption(prior) }
                  }
                  current = { id: m.id, segment: m.segment }
                  lastAudio = m.final ? null : audio
                  lastEvidence = m.final ? undefined : evidence
                  let original = ''
                  const source = (text: string): void => { original = text; send({ id: m.id, segment: m.segment, event: 'source', text }) }
                  pipeline.on('source-result', source)
                  try {
                    turn?.throwIfAborted()
                    if (m.final && m.segment && pipeline.canOverlapFinalTranslation && typeof pipeline.prepareFinalStreaming === 'function') {
                      result = await prepareFinal(audio, m.segment, evidence)
                    } else {
                    const translated = m.segment ? (m.final ? await pipeline.finalizeStreaming(audio, 16000, evidence) : await pipeline.processStreaming(audio, 16000, evidence)) : await pipeline.process(audio, 16000)
                    if (translated && m.final && m.segment) revisions.set(translated.timestamp, m.segment)
                    result = { text: translated?.sourceText || original, translated: translated?.translatedText || '', targetLanguage: translated?.targetLanguage,
                      ...(translated?.guide && { guide: translated.guide }) }
                    }
                  } finally { pipeline.off('source-result', source) }
                }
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
                const captureBusy = pipeline.running || pipeline.active
                // Fast drafts reuse the caption model, avoiding a cold 7B load.
                // Clients without the new option keep their saved model preference.
                const requestedMode = isDraft && m.quality !== 'fast' && !captureBusy && captionMode !== 'offline-hymt3'
                  ? modeOf(store.get('draftTranslationEngine')) : captionMode
                // A draft on a model the captions do not use will occupy the shared
                // worker with a load that captions would otherwise have to wait for.
                const displacesCaptions = isDraft && requestedMode !== captionMode
                if (displacesCaptions && !preempt.aborted) {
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
                  const active = await translatorForText(displacesCaptions ? captionMode : requestedMode, turn!)
                  turn?.throwIfAborted()
                  if (isDraft) {
                    const draft = await writtenDraft(active, m.text, writingStyle, preempt, japaneseQualityDraft, youtubeGlossary)
                    result = { ...draft, ...(japaneseQualityDraft && { quality: captureBusy || preempt.aborted ? 'fast' : 'quality' }) }
                  } else {
                    const onPartial = (value: string): void => {
                      if (preempt.aborted || closed) return
                      for (const id of read?.ids ?? [m.id]) send({ id, event: 'text-preview', text: value })
                    }
                    result = { text: await active.translate(m.text, from, to, {
                      signal: preempt, previousSegments: [], ...(pageNames && { pageNames }), ...(pagePrompt && { pagePrompt }), ...(webGroup && { webGroup, pageHeading }), ...(youtubeGlossary.length && { glossary: youtubeGlossary }),
                      ...(m.streamOutput === true && { onPartial })
                    }) }
                  }
                }
              } else throw new Error('Unsupported operation')
              if (!deferred) reply({ ok: true, result: m.op === 'decode' ? { ...(result as object), performance: performanceState() } : result })
            } catch (error) {
              if (m.op === 'init' && !alreadyOwned && ownsSession) { ownsSession = false; ownerSubscription = undefined; ctx.extensionConnected = false }
              retryRead = canRetry(preempt)
              if (!retryRead) reply({ ok: false, error: error instanceof Error ? error.message : String(error) })
            }
            finally {
              // A read that will retry keeps its slot and its text-request count.
              if (!retryRead) {
                pending--
                if (m.op === 'translate') finishTextRequest()
              }
            }
          }
          if (joined || m.op === 'settings' || !['translate', 'decode', 'init', 'stop', 'release-capture'].includes(m.op || '')) {
            await operate(localPreempt)
          } else {
            try {
              await work.run(priority, globalPreempt => {
                const signal = AbortSignal.any([localPreempt, globalPreempt])
                return webGroup && !signal.aborted ? pages.own(webGroup, signal, operate,
                  totalmem() >= 16 * 1024 ** 3 ? 5 : 2, () => queue.takePage(webGroup)) : operate(signal)
              },
                priority === 'background' && work.hasDetachedFinals && turn ? AbortSignal.any([localPreempt, turn]) : turn, read?.promote.signal)
            } catch (error) {
              retryRead = canRetry(localPreempt)
              if (!retryRead) {
                pending--
                if (m.op === 'translate') finishTextRequest()
                reply({ ok: false, error: error instanceof Error ? error.message : String(error) })
              }
            }
          }
          return retryRead
        }
        const schedule = (): void => {
          const admission = webGroup && !retried ? webGroup : undefined
          const queued = queue.run(audioPriority, run, read?.promote.signal, interactive, turn, admission)
          if (admission) pages.pull(admission)
          void queued.then(retryRead => {
            // A caption may interrupt an unrelated read. Give its waiters one
            // chance to finish after the caption, without reserving a second slot.
            if (retryRead) {
              retried = true
              schedule()
            } else if (key !== undefined && pendingReads.get(key) === read) {
              pendingReads.delete(key)
            }
          }, () => {
            if (!turn?.aborted) { socket.destroy(); return }
            pending--
            if (m.op === 'translate') finishTextRequest()
            reply(disabledReply)
          })
        }
        schedule()
      }
    })
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      closed = true
      offPower()
      browserTurn.abort(new Error(DISABLED))
      clearTranslatorTimer()
      browserCapture?.release()
      browserCapture = undefined
      sharedSubscription = undefined
      unsubscribeEngine?.()
      unsubscribePerformance()
      // Nobody is waiting for the active page-text work, and a reconnecting
      // client's captions wait for this queue to drain.
      queue.preemptActive(new Error('Browser disconnected'))
      ctx.pipeline?.off('draft-stt-result', caption)
      ctx.pipeline?.off('interim-result', caption); ctx.pipeline?.off('ger-corrected', correction)
      ctx.pipeline?.off('result', sharedFinal)
      ctx.pipeline?.off('state-change', sharedState)
      // The socket is gone, so another client may connect now; its work waits for this.
      owned = false
      teardown = queue.idle().then(async () => { try { if (ownsSession) { adoptCaptionTranslator(await ctx.pipeline?.stop({ retainTranslator: 'plamo-3' })); ctx.logger?.endSession(); ctx.logger = null }; await drainFinals(); await handOverTranslator() } finally { ctx.extensionConnected = false } }).catch(() => {})
      waiting.shift()?.()
    })
  }
  await listenPrivate(server, path)
  try { await startLanguageCompanion(dir, server) }
  catch (error) { log.warn('Browser language connection unavailable:', error) }
  return server
}
