import { performanceState, pressureEscalation, subscribePerformanceState } from './performance-state'
import { liveWork } from './live-work'
import { isSpeechToneMode } from '../pipeline/SpeechTone'
/** Private local adapter for the existing browser UI; uses the production pipeline. */
import { createServer, type Server, type Socket } from 'net'
import { mkdirSync, chmodSync, existsSync, unlinkSync, writeFileSync, renameSync } from 'fs'
import { endianness, homedir } from 'os'
import { join, posix } from 'path'
import { createHash } from 'crypto'
import { ALL_LANGUAGES, type Language, type TranslationResult, type TranslatorEngine } from '../engines/types'
import { store } from './store'
import { startPipeline, type PipelineStartConfig } from './ipc/pipeline-ipc'
import { buildEngineConfig, resolveEngineMode } from '../engine-selection'
import type { EngineMode, SttEngineType } from '../engine-selection'
import type { AppContext } from './app-context'
import { HunyuanMT2Translator } from '../engines/translator/HunyuanMT2Translator'
import { PLaMo3Translator } from '../engines/translator/PLaMo3Translator'
import { translateWrittenDraft } from './draft-fidelity'
import { selectDraftTerminology } from './draft-glossary'
import { mergeGlossaries } from '../engines/translator/glossary-manager'
import { cleanYoutubeGlossary } from '../../../extension/youtube-glossary.mjs'
import type { GlossaryEntry } from '../engines/types'
import { CompanionScheduler } from './companion-scheduler'
import { claimLiveCapture } from './live-capture-claim'
import { ExtensionSystemCapture } from './extension-system-capture'
import { appCapturing, syncFloatingWindow } from './floating-window'
import { forwardPlayerAudio, playerAudioBytes, syncCaptureInput } from './capture-input'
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
/** How long the App keeps listening after the browser that turned translation on
 * disconnects, so a restarting browser host can reconnect first. */
const BROWSER_GONE_GRACE_MS = 10_000
/** How long the floating window stays hidden for a browser that said it will
 * show the captions (YouTube CC on a video) before it claims them. */
const BROWSER_CLAIM_WAIT_MS = 3000
/** How long a text model stays loaded after its last use. The browser closes an
 * idle native port after 15 s, and on a busy Mac reloading PLaMo 3 for the next
 * message took 5-66 s, while the loaded model answered in about 0.1 s. */
const TRANSLATOR_IDLE_MS = 10 * 60_000
// Live (interim) captions shared with a browser: at most one per this interval,
// always the newest, so the browser follows speech without a message flood.
const SHARED_INTERIM_MS = 150
// Characters two texts must share at the start to be the same utterance.
const SAME_UTTERANCE_PREFIX = 4
const comparable = (text: string): string => text.replace(/[\p{P}\s]/gu, '')
/** Whether a live caption and a final one are the same utterance. */
export function sameUtterance(live: string, final: string): boolean {
  const a = comparable(live), b = comparable(final)
  if (!a || !b) return false
  const length = Math.min(SAME_UTTERANCE_PREFIX, a.length, b.length)
  return a.slice(0, length) === b.slice(0, length) || b.includes(a)
}
// Names a browser may send for one live session (stream title and channel).
const MAX_STREAM_TERMS = 15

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
  ctx: AppContext, directory?: string, translatorIdleMs = TRANSLATOR_IDLE_MS,
  browserGoneGraceMs = BROWSER_GONE_GRACE_MS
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
  /** The browser turned translation on with its switch. If it then goes away
   * (VocaLume switched off or disabled, or Chrome quit) and does not come back,
   * the App stops listening instead of captioning for nobody. */
  let browserTurnedOn = false
  let browserGoneTimer: ReturnType<typeof setTimeout> | undefined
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
  server.once('close', () => { serverClosed = true; clearTimeout(browserGoneTimer); unsubscribeKeptText(); void releaseKeptText() })
  function serve(socket: Socket): void {
    owned = true
    clearTimeout(browserGoneTimer)
    browserGoneTimer = undefined
    const previousTeardown = teardown
    let ownsSession = false
    let ownerSubscription: string | undefined
    let sharedSubscription: string | undefined
    // Stream names this browser applied to the pipeline for its live session.
    // They are never saved and leave with the session or the connection.
    let streamTermsApplied = false
    const clearStreamTerms = (): void => {
      if (!streamTermsApplied) return
      streamTermsApplied = false
      ctx.pipeline?.setSessionGlossary?.([])
    }
    let browserCapture: { subscription: string; release: () => void } | undefined
    /** App system-audio capture this connection started; stopped with it, never otherwise. */
    const systemCapture = new ExtensionSystemCapture(ctx)
    socket.setEncoding('utf8')
    let buffer = '', pending = 0, closed = false
    const queue = new CompanionScheduler()
    // Equivalent reads can share both a queue slot and a model result. Keep
    // written drafts separate because their fallback and repair are per request.
    const pendingReads = new Map<string, { ids: Array<number | undefined>; promote: AbortController }>()
    let translator: HunyuanMT2Translator | PLaMo3Translator | undefined
    let translatorMode: string | undefined
    let textRequests = 0
    let textRequestEpoch = 0
    let translatorIdleTimer: ReturnType<typeof setTimeout> | undefined
    const send = (value: unknown): void => { if (!closed) socket.write(JSON.stringify(value) + '\n') }
    const textEscalated = pressureEscalation()
    const unsubscribePerformance = subscribePerformanceState(state => {
      if (ownsSession) send({ event: 'performance', result: state })
      if (textEscalated(state) && translator) scheduleTranslatorRelease(0)
    })
    type LocalMode = 'offline-hymt2' | 'offline-plamo3'
    const modeOf = (value: unknown): LocalMode => value === 'offline-hymt2' ? 'offline-hymt2' : 'offline-plamo3'
    const translatorFor = async (mode: LocalMode): Promise<HunyuanMT2Translator | PLaMo3Translator> => {
      if (!translator || translatorMode !== mode) {
        await translator?.dispose()
        // Another model replaces PLaMo 3 in the shared worker, leaving a kept copy nothing to keep.
        if (mode !== 'offline-plamo3') await releaseKeptText()
        translator = (mode === 'offline-plamo3' ? adoptKeptText() : undefined)
          ?? (mode === 'offline-hymt2' ? new HunyuanMT2Translator({ variant: '7B-Q4_K_M' }) : new PLaMo3Translator())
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
     * memory warning; only the 7B model, or critical pressure or heat, frees it at once. */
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
    const translatorForText = async (mode: LocalMode): Promise<TranslatorEngine> => {
      const pipeline = ctx.pipeline
      const shared = mode !== 'offline-hymt2' ? pipeline?.getTranslatorForBackgroundText?.() : null
      if (shared) return shared
      if (pipeline?.active && pipeline.currentConfig?.translatorEngineId === 'plamo-3' && mode === 'offline-plamo3') {
        throw new Error('Pause live captions to translate text while simultaneous translation is enabled.')
      }
      const engine = await translatorFor(mode)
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
      pending++
      beginTextRequest()
      void queue.run(false, async localPreempt => {
        try {
          await work.run('background', async globalPreempt => {
            if (closed) return
            const fallbackPreempt = AbortSignal.any([localPreempt, globalPreempt])
            const small = await translatorForText(mode)
            const draft = await writtenDraft(small, text, writingStyle, fallbackPreempt, japaneseSource, youtubeGlossary)
            send({ id, ok: true, result: { ...draft, fallbackModel: true, ...(japaneseSource && { quality: 'fast' }) } })
          }, work.hasDetachedFinals ? localPreempt : undefined)
        } catch (error) {
          send({ id, ok: false, error: error instanceof Error ? error.message : String(error) })
        } finally { pending--; finishTextRequest() }
      }).catch(() => { socket.destroy() })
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
      if (!segment) return
      // Recorded before the repeat check: a later correction may name this timestamp.
      revisions.set(r.timestamp, segment)
      if (revisions.size > 100) revisions.delete(revisions.keys().next().value!)
      const result = { text: r.sourceText, translated: r.translatedText, targetLanguage: r.targetLanguage, speakerLabel: r.speakerLabel, speakerIndex: r.speakerIndex, interim: !!r.isInterim, final: !r.isInterim }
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
      if (finals.size >= 4) await Promise.race(finals)
      const prepared = await pipeline.prepareFinalStreaming(audio, 16000, evidence)
      if (!prepared) return { text: '', translated: '' }
      const sourceText = prepared.sourceText
      const completion: Promise<void> = work.trackFinal(prepared.completion).then(result => {
        if (result) captionFor(segment, result)
        else send({ event: 'caption', segment, result: { text: sourceText, translated: '', final: true, error: 'Translation did not complete' } })
      }).catch(error => {
        send({ event: 'caption', segment, result: { text: sourceText, translated: '', final: true, error: String(error) } })
      }).finally(() => { finals.delete(completion) })
      finals.add(completion)
      return { text: sourceText, translated: '', pending: true }
    }
    const correction = (r: TranslationResult): void => {
      const segment = revisions.get(r.timestamp)
      if (segment) send({ event: 'caption', segment, result: { text: r.sourceText, translated: r.translatedText, correction: true, timestamp: r.timestamp, revision: r.captionRevision ?? 1 } })
      sharedCaption(r, true)
    }
    const sharedCaption = (r: TranslationResult, revised = false): void => {
      if (!sharedSubscription || !ctx.pipeline?.active || ownsSession ||
          ctx.pipelineInputOwner === 'file' || r.isInterim || !r.translatedText.trim()) return
      send({ event: 'shared-caption', subscription: sharedSubscription, result: {
        text: r.sourceText, translated: r.translatedText, sourceLanguage: r.sourceLanguage, targetLanguage: r.targetLanguage,
        timestamp: r.timestamp, revision: r.captionRevision ?? (revised ? 1 : 0), correction: revised
      } })
    }
    const sharedFinal = (r: TranslationResult): void => {
      // A live caption still waiting to be sent belongs to this sentence: it is finished.
      if (pendingInterim && sameUtterance(pendingInterim.sourceText, r.sourceText)) pendingInterim = undefined
      sharedCaption(r)
    }
    // Live captions while the streamer speaks (App system audio shared with a
    // browser), newest first. The browser replaces its live line with each.
    let pendingInterim: TranslationResult | undefined
    let interimTimer: ReturnType<typeof setTimeout> | undefined
    const flushInterim = (): void => {
      interimTimer = undefined
      const r = pendingInterim
      pendingInterim = undefined
      if (!r || !sharedSubscription || !ctx.pipeline?.active || ownsSession || ctx.pipelineInputOwner === 'file') return
      send({ event: 'shared-caption', subscription: sharedSubscription, result: {
        text: r.sourceText, translated: r.translatedText || '', sourceLanguage: r.sourceLanguage, targetLanguage: r.targetLanguage,
        timestamp: r.timestamp, interim: true
      } })
    }
    const sharedInterim = (r: TranslationResult): void => {
      if (!sharedSubscription || ownsSession || !r.sourceText?.trim()) return
      pendingInterim = r
      interimTimer ??= setTimeout(flushInterim, SHARED_INTERIM_MS)
    }
    // The language pair a shared browser joined with (the App's own settings).
    let sharedLanguages: { sourceLanguage: Language; targetLanguage: Language } | undefined
    // A sentence's recognized source, before its translation. Every translator
    // passes through this step, so the browser shows what was heard (and, in
    // its Original preset, "listening/translating") even when a slower local
    // model leaves no room for live previews, as PLaMo 3 and HY-MT do.
    const sharedSource = (sourceText: string): void => {
      if (!sharedLanguages || typeof sourceText !== 'string') return
      sharedInterim({ sourceText, translatedText: '', ...sharedLanguages, timestamp: Date.now(), isInterim: true })
    }
    // Captions show in one place at a time: while a browser displays them, the
    // App's floating window is hidden; when it stops, the window takes over if
    // the App is still capturing.
    // Translation turned on from a YouTube video with CC on: Chrome claims the
    // captions right after, so the floating window does not flash up meanwhile.
    let claimTimer: ReturnType<typeof setTimeout> | undefined
    const clearClaimWait = (): void => { clearTimeout(claimTimer); claimTimer = undefined }
    const awaitBrowserClaim = (): void => {
      clearClaimWait()
      claimTimer = setTimeout(() => {
        claimTimer = undefined
        if (sharedSubscription) return
        ctx.browserShowsCaptions = false
        ctx.browserPlayerAudio = false
        syncFloatingWindow(ctx)
        syncCaptureInput(ctx)
      }, BROWSER_CLAIM_WAIT_MS)
      claimTimer.unref?.()
    }
    // While a browser's video player shows the captions and sends that
    // player's sound, the App listens to only that player.
    const beginShare = (subscription: string, playerAudio = false): void => {
      clearClaimWait()
      sharedSubscription = subscription
      ctx.browserShowsCaptions = true
      ctx.browserPlayerAudio = playerAudio
      syncFloatingWindow(ctx)
      syncCaptureInput(ctx)
    }
    const endShare = (): void => {
      clearClaimWait()
      sharedSubscription = undefined
      ctx.browserShowsCaptions = false
      ctx.browserPlayerAudio = false
      syncFloatingWindow(ctx)
      syncCaptureInput(ctx)
    }
    // Switching to the App's floating window: the browser stops showing the
    // captions (and following YouTube tabs with them), and a system-audio
    // capture the browser started becomes the App's own.
    const showDesktopCaptions = (): boolean => {
      const handedBack = systemCapture.handBack()
      if (!handedBack && !sharedSubscription) return false
      clearStreamTerms()
      if (sharedSubscription) send({ event: 'shared-ended', subscription: sharedSubscription, reason: 'desktop-window' })
      endShare()
      pendingInterim = undefined
      return true
    }
    ctx.showDesktopCaptions = showDesktopCaptions
    // The browser's master switch follows the App: its own Start/Stop and the
    // floating window's close button turn translation on and off too.
    let translationOn = appCapturing(ctx)
    const sharedState = (state: string): void => {
      systemCapture.onState(state)
      if (appCapturing(ctx) !== translationOn) {
        translationOn = !translationOn
        if (!translationOn) browserTurnedOn = false
        send({ event: 'translation-state', on: translationOn })
      }
      if (state !== 'idle' || !sharedSubscription || ctx.pipelineStarting || ctx.pipeline?.sessionStartTime !== null) return
      send({ event: 'shared-ended', subscription: sharedSubscription })
      endShare()
    }
    const stopOwnedCapture = async (): Promise<void> => {
      const pipeline = ctx.pipeline
      if (ownsSession && pipeline && lastAudio) {
        const result = await pipeline.finalizeStreaming(lastAudio, 16000, lastEvidence)
        if (result) caption(result)
      }
      lastAudio = null; lastEvidence = undefined
      if (ownsSession) { await drainFinals(); adoptCaptionTranslator(await pipeline?.stop({ retainTranslator: 'plamo-3' })); ctx.logger?.endSession(); ctx.logger = null }
      ownsSession = false; ownerSubscription = undefined; ctx.extensionConnected = false
      current = {}; revisions.clear(); lastShown.clear()
    }
    ctx.pipeline?.on('interim-result', caption)
    ctx.pipeline?.on('draft-stt-result', caption)
    ctx.pipeline?.on('ger-corrected', correction)
    ctx.pipeline?.on('result', sharedFinal)
    ctx.pipeline?.on('interim-result', sharedInterim)
    ctx.pipeline?.on('draft-stt-result', sharedInterim)
    ctx.pipeline?.on('source-result', sharedSource)
    ctx.pipeline?.on('state-change', sharedState)
    socket.on('data', chunk => {
      buffer += chunk.toString()
      if (buffer.length > 2_000_000) { socket.destroy(); return }
      for (;;) {
        const newline = buffer.indexOf('\n'); if (newline < 0) break
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1)
        let m: { id?: number; op?: string; subscription?: string; audio?: string; text?: string; direction?: string; writingStyle?: 'general' | 'viewer' | 'polite'; quality?: 'fast' | 'quality'; segment?: string; final?: boolean; speechSeconds?: unknown; speechEndSample?: unknown; captureStartSample?: unknown; captureEndSample?: unknown; continuationExpected?: unknown; guided?: unknown; sourceLanguage?: string; targetLanguage?: string; speechToneMode?: unknown; liveCaption?: unknown; youtubeGlossary?: unknown; terms?: unknown; action?: unknown; browser?: unknown; playerAudio?: unknown; unavailable?: unknown }
        try { m = JSON.parse(line) } catch { send({ ok: false, error: 'Invalid request' }); continue }
        if (!m || typeof m !== 'object') { send({ ok: false, error: 'Invalid request' }); continue }
        // Caption translations from the extension wait like audio, not like page text.
        const liveCaption = m.op === 'translate' && m.liveCaption === true
        const audioPriority = liveCaption || ['decode', 'init', 'stop', 'browser-claim', 'release-capture', 'system-capture', 'stream-terms', 'player-audio'].includes(m.op || '')
        const direction = m.direction || 'ja-zh'
        const [from, to] = typeof direction === 'string' ? direction.split('-') as [Language, Language] : []
        const writtenRequest = !liveCaption && ((from === 'zh' && to === 'ja') || (from === 'ja' && to === 'zh' && m.quality === 'quality'))
        const youtubeTerms = m.op === 'translate' ? cleanYoutubeGlossary(m.youtubeGlossary) : []
        const key = m.op === 'translate' && !writtenRequest && typeof m.text === 'string' && m.text.length <= 3000
          ? JSON.stringify([m.text, from, to, store.get('translationEngine'), youtubeTerms])
          : undefined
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
          for (const id of read?.ids ?? [m.id]) send({ id, ...value })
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
        const run = async (localPreempt: AbortSignal): Promise<boolean> => {
          // Wait before reserving the shared slot: prior teardown may still
          // need that slot to finish draining its accepted messages.
          await previousTeardown
          let retryRead = false
          const canRetry = (signal: AbortSignal): boolean => !!read && !retried && !closed && signal.aborted
          const operate = async (preempt: AbortSignal): Promise<void> => {
            let deferred = false
            const alreadyOwned = ownsSession
            try {
              if (closed) return
              const pipeline = ctx.pipeline
              if (!pipeline) throw new Error('Desktop pipeline not ready')
              const subscription = typeof m.subscription === 'string' && /^[a-z0-9_-]{1,64}$/iu.test(m.subscription)
                ? m.subscription : undefined
              let result: unknown
              if (m.op === 'status') {
                // Read-only health information: do not create a renderer just to
                // inspect whether background translation owns desktop windows.
                result = { desktopUI: !!ctx.mainWindow, desktopOverlay: !!ctx.subtitleWindow, captureActive: pipeline.active }
              } else if (m.op === 'settings') {
                if (ctx.openSettings) ctx.openSettings()
                else { ctx.mainWindow?.show(); ctx.mainWindow?.focus() }
                result = { opened: true }
              } else if (m.op === 'stop') {
                clearStreamTerms()
                await stopOwnedCapture()
                result = { stopped: true }
              } else if (m.op === 'stream-terms') {
                // Names from the captioned stream, for recognition hints and the
                // translation glossary of the live session this browser owns or shares.
                const live = !!subscription && (subscription === ownerSubscription || subscription === sharedSubscription)
                const terms = live ? cleanYoutubeGlossary(m.terms).slice(0, MAX_STREAM_TERMS) : []
                if (live) {
                  pipeline.setSessionGlossary?.(terms)
                  streamTermsApplied = terms.length > 0
                }
                result = { applied: terms.length }
              } else if (m.op === 'release-capture') {
                if (subscription && (ownerSubscription === subscription || sharedSubscription === subscription)) clearStreamTerms()
                if (subscription && ownerSubscription === subscription) await stopOwnedCapture()
                if (subscription && sharedSubscription === subscription) endShare()
                if (subscription && browserCapture?.subscription === subscription) {
                  browserCapture.release()
                  browserCapture = undefined
                }
                result = { stopped: true }
              } else if (m.op === 'translation') {
                // The master switch: on runs the App's own system-audio capture,
                // off stops it. Browsers only choose where captions show.
                if (m.action === 'status') result = { on: appCapturing(ctx) }
                else if (m.action !== 'on' && m.action !== 'off') throw new Error('Invalid translation action')
                else if (ownsSession || ctx.pipelineInputOwner === 'file') result = { on: appCapturing(ctx), busy: true }
                else if (!ctx.setTranslation) throw new Error('Translation switch unavailable')
                else {
                  const showInBrowser = m.action === 'on' && m.browser === true && !sharedSubscription
                  if (showInBrowser) {
                    // Listen to the player from the first moment, so no other sound slips in.
                    ctx.browserShowsCaptions = true
                    ctx.browserPlayerAudio = m.playerAudio === true
                    syncCaptureInput(ctx)
                  }
                  const on = await ctx.setTranslation(m.action === 'on')
                  browserTurnedOn = m.action === 'on' && on
                  if (showInBrowser) awaitBrowserClaim()
                  result = { on }
                }
              } else if (m.op === 'player-audio') {
                // The sound of the video player showing the shared captions.
                if (!subscription || subscription !== sharedSubscription) throw new Error('Invalid live caption subscription')
                if (m.unavailable === true) {
                  // The page could not reach its player's sound: listen to the whole Mac instead.
                  ctx.browserPlayerAudio = false
                  syncCaptureInput(ctx)
                  result = { used: false }
                } else {
                  const bytes = playerAudioBytes(m.audio)
                  if (!bytes) throw new Error('Invalid audio samples')
                  result = { used: forwardPlayerAudio(ctx, bytes) }
                }
              } else if (m.op === 'system-capture') {
                // Start or stop the App's own system-audio capture for the extension, which
                // then shares its captions through browser-claim. No browser tab capture.
                if (!subscription) throw new Error('Invalid live caption subscription')
                if (m.action === 'stop') {
                  clearStreamTerms()
                  result = await systemCapture.stop()
                } else if (m.action !== 'start') {
                  throw new Error('Invalid system capture action')
                } else if (ownsSession || ctx.pipelineInputOwner === 'file') {
                  result = { role: 'busy' }
                } else {
                  const sourceLanguage = store.get('sourceLanguage'), targetLanguage = store.get('targetLanguage')
                  const audioSource = store.get('audioSource')
                  if (audioSource !== 'system' || sourceLanguage !== m.sourceLanguage || targetLanguage !== m.targetLanguage) {
                    result = { role: 'incompatible', reason: audioSource !== 'system' ? 'audio-source' : 'language',
                      audioSource, sourceLanguage, targetLanguage }
                  } else if (ctx.pipelineStarting || pipeline.active) {
                    // Already capturing: share it. Only a capture started here is ever stopped here.
                    result = { role: 'system', started: systemCapture.active }
                  } else {
                    await systemCapture.start()
                    result = { role: 'system', started: true }
                  }
                }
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
                    beginShare(subscription, m.op === 'browser-claim' && m.playerAudio === true)
                    sharedLanguages = { sourceLanguage: sourceLanguage as Language, targetLanguage: targetLanguage as Language }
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
                if (subscription) ownerSubscription = subscription
                if (!pipeline.active) {
                  const keys = { apiKey: store.get('googleApiKey'), deeplApiKey: store.get('deeplApiKey'),
                    geminiApiKey: store.get('geminiApiKey'), microsoftApiKey: store.get('microsoftApiKey'),
                    microsoftRegion: store.get('microsoftRegion') }
                  const mode = resolveEngineMode(store.get('translationEngine') as EngineMode, keys, null, process.platform)
                  const selectedStt = store.get('sttEngine') as SttEngineType
                  const config = buildEngineConfig(mode, selectedStt, keys) as unknown as PipelineStartConfig
                  const started = await startPipeline(ctx, config, 'extension')
                  if ('error' in started) throw new Error(started.error)
                }
                result = { role: 'desktop', model: `${pipeline.currentConfig?.sttEngineId} + ${pipeline.currentConfig?.translatorEngineId}`, dtype: 'native', performance: performanceState() }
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
                  if (m.final && m.segment && pipeline.canOverlapFinalTranslation && typeof pipeline.prepareFinalStreaming === 'function') {
                    result = await prepareFinal(audio, m.segment, evidence)
                  } else {
                  const translated = m.segment ? (m.final ? await pipeline.finalizeStreaming(audio, 16000, evidence) : await pipeline.processStreaming(audio, 16000, evidence)) : await pipeline.process(audio, 16000)
                  if (translated && m.final && m.segment) revisions.set(translated.timestamp, m.segment)
                  result = { text: translated?.sourceText || original, translated: translated?.translatedText || '', targetLanguage: translated?.targetLanguage,
                    ...(translated?.guide && { guide: translated.guide }) }
                  }
                } finally { pipeline.off('source-result', source) }
              } else if (m.op === 'translate') {
                if (typeof m.text !== 'string' || !m.text.trim() || m.text.length > 3000) throw new Error('Invalid text')
                if (!from || !to || !ALL_LANGUAGES.includes(from) || !ALL_LANGUAGES.includes(to) || from === to) throw new Error('Invalid language')
                // Drafts may use a more accurate model than the captions, but only
                // while no caption session is running. The shared worker unloads
                // one model to load another, and measuring that swap against live
                // audio put caption round trips above 20 s.
                const writingStyle = m.writingStyle === 'viewer' || m.writingStyle === 'polite' ? m.writingStyle : 'general'
                const youtubeGlossary = youtubeTerms.length > 0 ? mergeGlossaries(
                  mergeGlossaries(store.get('glossaryTerms') || [], store.get('orgGlossaryTerms') || []),
                  youtubeTerms
                ) : []
                const japaneseQualityDraft = from === 'ja' && to === 'zh' && m.quality === 'quality'
                const isDraft = (from === 'zh' && to === 'ja') || japaneseQualityDraft
                const captionMode = modeOf(store.get('translationEngine'))
                const captureBusy = pipeline.running || pipeline.active
                // Fast drafts reuse the caption model, avoiding a cold 7B load.
                // Clients without the new option keep their saved model preference.
                const requestedMode = isDraft && m.quality !== 'fast' && !captureBusy ? modeOf(store.get('draftTranslationEngine')) : captionMode
                // A draft on a model the captions do not use will occupy the shared
                // worker with a load that captions would otherwise have to wait for.
                const displacesCaptions = isDraft && requestedMode !== captionMode
                if (displacesCaptions && !preempt.aborted) {
                  const large = await translatorFor(requestedMode)
                  const signal = japaneseQualityDraft ? AbortSignal.any([preempt, AbortSignal.timeout(4_700)]) : preempt
                  const interrupt = (): void => { large.interrupt?.('Live captions started during a large-model draft') }
                  signal.addEventListener('abort', interrupt, { once: true })
                  try {
                    // Captions may have arrived while the previous text model was
                    // being released, before this listener existed.
                    if (signal.aborted) interrupt()
                    await large.initialize()
                    signal.throwIfAborted()
                    const draft = await writtenDraft(large, m.text, writingStyle, signal, japaneseQualityDraft, youtubeGlossary)
                    result = { ...draft, ...(japaneseQualityDraft && { quality: 'quality' }) }
                  } catch (error) {
                    if (!preempt.aborted) throw error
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
                  const active = await translatorForText(displacesCaptions ? captionMode : requestedMode)
                  if (isDraft) {
                    const draft = await writtenDraft(active, m.text, writingStyle, preempt, japaneseQualityDraft, youtubeGlossary)
                    result = { ...draft, ...(japaneseQualityDraft && { quality: captureBusy || preempt.aborted ? 'fast' : 'quality' }) }
                  } else result = { text: await active.translate(m.text, from, to, { signal: preempt, previousSegments: [], ...(youtubeGlossary.length && { glossary: youtubeGlossary }) }) }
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
          if (m.op === 'status' || m.op === 'settings' || !['translate', 'decode', 'init', 'stop', 'release-capture'].includes(m.op || '')) {
            await operate(localPreempt)
          } else {
            try {
              await work.run(priority, globalPreempt => operate(AbortSignal.any([localPreempt, globalPreempt])),
                priority === 'background' && work.hasDetachedFinals ? localPreempt : undefined, read?.promote.signal)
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
          void queue.run(audioPriority, run, read?.promote.signal).then(retryRead => {
            // A caption may interrupt an unrelated read. Give its waiters one
            // chance to finish after the caption, without reserving a second slot.
            if (retryRead) {
              retried = true
              schedule()
            } else if (key !== undefined) {
              pendingReads.delete(key)
            }
          }, () => { socket.destroy() })
        }
        schedule()
      }
    })
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      closed = true
      if (ctx.showDesktopCaptions === showDesktopCaptions) ctx.showDesktopCaptions = undefined
      // Chrome is gone: its stream's names must not reach the next session.
      clearStreamTerms()
      clearTranslatorTimer()
      browserCapture?.release()
      browserCapture = undefined
      if (sharedSubscription) endShare()
      else if (claimTimer) {
        clearClaimWait()
        ctx.browserShowsCaptions = false
        ctx.browserPlayerAudio = false
        syncFloatingWindow(ctx)
        syncCaptureInput(ctx)
      }
      // The browser that asked for system audio is gone: end that capture.
      if (systemCapture.active) void systemCapture.stop().catch(error => log.warn('System capture stop failed:', error))
      unsubscribePerformance()
      // Nobody is waiting for the active page-text work, and a reconnecting
      // client's captions wait for this queue to drain.
      queue.preemptActive(new Error('Browser disconnected'))
      ctx.pipeline?.off('draft-stt-result', caption)
      ctx.pipeline?.off('interim-result', caption); ctx.pipeline?.off('ger-corrected', correction)
      ctx.pipeline?.off('result', sharedFinal)
      ctx.pipeline?.off('interim-result', sharedInterim)
      ctx.pipeline?.off('draft-stt-result', sharedInterim)
      ctx.pipeline?.off('source-result', sharedSource)
      if (interimTimer) clearTimeout(interimTimer)
      pendingInterim = undefined
      ctx.pipeline?.off('state-change', sharedState)
      // The socket is gone, so another client may connect now; its work waits for this.
      owned = false
      if (browserTurnedOn) {
        clearTimeout(browserGoneTimer)
        browserGoneTimer = setTimeout(() => {
          browserGoneTimer = undefined
          if (owned || !browserTurnedOn) return
          browserTurnedOn = false
          log.info('Browser that turned translation on is gone: stopping capture')
          void ctx.setTranslation?.(false).catch(error => log.warn('Turning translation off failed', error))
        }, browserGoneGraceMs)
        browserGoneTimer.unref?.()
      }
      teardown = queue.idle().then(async () => { try { if (ownsSession) { adoptCaptionTranslator(await ctx.pipeline?.stop({ retainTranslator: 'plamo-3' })); ctx.logger?.endSession(); ctx.logger = null }; await drainFinals(); await handOverTranslator() } finally { ctx.extensionConnected = false } }).catch(() => {})
      waiting.shift()?.()
    })
  }
  await listenPrivate(server, path)
  try { await startLanguageCompanion(dir, server) }
  catch (error) { log.warn('Browser language connection unavailable:', error) }
  return server
}
