import { canOverlapTabStartup } from '../tab-start'
import { cancelStandby } from '../stream-recognizer'
import { performanceState } from '../performance-state'
import { haasPaths } from '../../engines/stt/haas-library'
import { isGGUFDownloaded, PLAMO_3_VARIANTS } from '../../engines/model-downloader'
import { liveDialoguePage } from '../../engines/live-dialogue'
import { channelTerms } from '../../engines/japanese-game-context'
import { isTwitchChannel } from '../../live-channel'
import { DISABLED, power } from '../translation-power'
import { availableParallelism, totalmem } from 'node:os'
import { isLocalCaptionTranslator, resolveMacSpeechEngine, resolveSpeechEngine, resolveWindowsJapaneseFallback } from '../../engine-selection'
import { isHaasAvailable } from '../../engines/stt/HaasJaEngine'
import { isSenseVoiceModelInstalled } from '../../engines/stt/SenseVoiceSherpaEngine'
import type { SttEngineType } from '../../engine-selection'
import { ipcMain } from 'electron'
import { GoogleTranslator } from '../../engines/translator/GoogleTranslator'
import { DeepLTranslator } from '../../engines/translator/DeepLTranslator'
import { GeminiTranslator } from '../../engines/translator/GeminiTranslator'
import { MicrosoftTranslator } from '../../engines/translator/MicrosoftTranslator'
import { ApiRotationController } from '../../engines/translator/ApiRotationController'
import type { ProviderConfig, QuotaStore } from '../../engines/translator/ApiRotationController'
import { PLaMo3Translator } from '../../engines/translator/PLaMo3Translator'
import { CloudRealtimeE2E } from '../../engines/e2e/CloudRealtimeE2E'
import { GeminiLiveE2E } from '../../engines/e2e/GeminiLiveE2E'
import { TranscriptLogger } from '../../logger/TranscriptLogger'
import { store } from '../store'
import type { AppContext } from '../app-context'
import { claimLiveCapture } from '../live-capture-claim'
import type { EngineConfig } from '../../engines/types'
import { sanitizeErrorMessage } from '../error-utils'
import { createLogger } from '../logger'
import { engineOf, profileFor } from '../../model-catalog'
import { captionSessionLabel, isPrivateSpeechId, missingCantoneseRewrite, type CaptionPair } from '../caption-route'
import { qasrOptions } from '../../engines/stt/qwen-speech-library'
import { requireSpeechChoice, verifySelection } from '../local-models'
import { getMdmConfig } from '../mdm-config'
import { liveWork } from '../live-work'
import { resetRealtimeAudioDispatcher } from '../realtime-audio'
import { getMacEngineAvailability, macAppleTranslator } from '../mac-engine-availability'
import { recordSessionEnd } from '../../logger/UsageAnalytics'
import type { LiveSessionMetrics } from '../../logger/UsageAnalytics'

const log = createLogger('ipc:pipeline')

/** Live session metrics for usage analytics — tracks character count in real-time */
let liveMetrics: LiveSessionMetrics | null = null

/** Increment character count for the current live session (#519) */
export function trackTranslatedCharacters(charCount: number): void {
  if (liveMetrics && charCount > 0) {
    liveMetrics.characterCount += charCount
  }
}

/** Monthly character limits for API rotation providers */
const QUOTA_LIMITS = {
  microsoft: 2_000_000,
  google: 480_000,
  deepl: 500_000,
  gemini: 1_000_000
} as const

/** Pipeline start config with API keys */
export interface PipelineStartConfig extends EngineConfig {
  apiKey?: string
  deeplApiKey?: string
  geminiApiKey?: string
  microsoftApiKey?: string
  microsoftRegion?: string
  /** File imports own a separate session; they cannot inject audio into live captions. */
  mediaFileSession?: boolean
  /** OpenAI API key for cloud realtime e2e translation (BYOK, #722) */
  openaiApiKey?: string
  /** Gemini Live API key for the second cloud realtime e2e path (BYOK, #723) */
  geminiLiveApiKey?: string
}

const captureClaims = new WeakMap<AppContext, () => void>()
const observedPipelines = new WeakSet<NonNullable<AppContext['pipeline']>>()

function releaseCaptureClaim(ctx: AppContext): void {
  const release = captureClaims.get(ctx)
  captureClaims.delete(ctx)
  release?.()
}

// Read each pair atomically. Never share a snapshot across an await: a
// language or model edit during setup still has to cancel a stale start.
function configuredPair(): CaptionPair {
  const { sourceLanguage: source, targetLanguage: target } = store.store
  return { source, target }
}

/** Claim the source before a model can start loading in either client. */
export async function startPipeline(ctx: AppContext, config: PipelineStartConfig, owner: NonNullable<AppContext['pipelineInputOwner']> = 'app', request?: AbortSignal) {
  const turn = request ? AbortSignal.any([power.signal, request]) : power.signal
  if (turn.aborted) return { error: DISABLED }
  const pipeline = ctx.pipeline
  if (!power.enabled && owner === 'file') return { error: DISABLED }
  if (!power.enabled) config = { mode: 'cascade', sttEngineId: config.sttEngineId ?? store.get('sttEngine'), translatorEngineId: 'transcription-only' }
  if (!pipeline) return { error: 'Pipeline not initialized' }
  if (ctx.pipelineStarting) return { error: 'A caption session is already starting.' }
  ctx.pipelineStarting = true
  try {
    const inputSource = owner === 'app' ? store.get('audioSource') : undefined
    // The tab's pair is fixed before admission. A desktop edit can arrive
    // while claiming capture or stopping the previous recognizer.
    const tabPair = owner === 'extension' ? configuredPair() : undefined
    if (owner !== 'file' && ctx.liveCaptureClaimPath && !captureClaims.has(ctx)) {
      const release = await claimLiveCapture(ctx.liveCaptureClaimPath)
      if (!release) return { error: 'Chrome already owns live audio. Stop its browser capture before starting desktop capture.' }
      captureClaims.set(ctx, release)
    }
    if (!observedPipelines.has(pipeline)) {
      observedPipelines.add(pipeline)
      pipeline.on('state-change', state => {
        // Recovery briefly enters idle while retaining the current session.
        if (state === 'idle' && !ctx.pipelineStarting && pipeline.sessionStartTime === null) {
          ctx.pipelineInputOwner = undefined
          ctx.pipelineInputSource = undefined
          releaseCaptureClaim(ctx)
        }
      })
    }
    turn.throwIfAborted()
    const result = await configurePipeline(ctx, config, owner, turn, tabPair)
    if (turn.aborted) {
      await pipeline.stop()
      return { error: DISABLED }
    }
    if (result.success) {
      ctx.pipelineInputOwner = owner
      ctx.pipelineInputSource = inputSource
      if (owner === 'file') releaseCaptureClaim(ctx)
    }
    return result
  } catch (error) {
    return { error: sanitizeErrorMessage(String(error)) }
  } finally {
    ctx.pipelineStarting = false
    if (!pipeline.active) {
      ctx.pipelineInputOwner = undefined
      ctx.pipelineInputSource = undefined
      releaseCaptureClaim(ctx)
    }
  }
}

async function configurePipeline(ctx: AppContext, config: PipelineStartConfig, owner: NonNullable<AppContext['pipelineInputOwner']>,
  turn: AbortSignal, tabPair?: CaptionPair) {
    const only = config.translatorEngineId === 'transcription-only'
    if (!ctx.pipeline) return { error: 'Pipeline not initialized' }
    const startingPipeline = ctx.pipeline
    if (ctx.pipeline.active) {
      await ctx.pipeline.stop() // Auto-stop before restart
    }
    // #721: new session generation — invalidate any realtime chunks queued from a prior run
    resetRealtimeAudioDispatcher()

    try {
      // #519: Apply MDM admin locks — override user-selected engine if locked
      const mdm = getMdmConfig()
      const { sourceLanguage: source, targetLanguage: target, speechSelections, sttEngine } = store.store
      if (tabPair && (tabPair.source !== source || tabPair.target !== target)) {
        return { error: '啟動期間語言已變更，請重新開始。' }
      }
      const qasr = !mdm.lockedSttEngine && profileFor(speechSelections, source) === 'qasr'
      if ((!qasr && isPrivateSpeechId(config.sttEngineId)) ||
          isPrivateSpeechId(mdm.lockedSttEngine) || isPrivateSpeechId(sttEngine)) {
        return { error: '請從模型庫按語言選擇 Qwen 語音模型。' }
      }
      const macEngines = await getMacEngineAvailability(qasr)
      const cantoneseTarget = target === 'yue'
      if (only) {
        config = { mode: 'cascade', sttEngineId: config.sttEngineId ?? store.get('sttEngine'), translatorEngineId: 'transcription-only' }
      } else if (cantoneseTarget) {
        if (mdm.lockedEngine && mdm.lockedEngine !== 'hunyuan-mt-3-cantonese') {
          return { error: 'Your managed translation engine does not support Cantonese captions.' }
        }
        config = {
          ...config,
          mode: 'cascade',
          e2eEngineId: undefined,
          sttEngineId: config.sttEngineId ?? 'whisper-local',
          translatorEngineId: 'hunyuan-mt-3-cantonese'
        }
      } else if (mdm.lockedEngine && config.translatorEngineId) {
        log.info(`MDM: Overriding translator engine from ${config.translatorEngineId} to ${mdm.lockedEngine}`)
        config.translatorEngineId = mdm.lockedEngine
      } else if (macEngines && config.translatorEngineId === 'apple-translate') {
        config.translatorEngineId = macAppleTranslator(macEngines.appleTranslate)
      }
      // Never trust a selection supplied by the renderer.
      config.selectedSpeech = config.mode === 'cascade'
        ? requireSpeechChoice(store.get('speechSelections'), source, mdm.lockedSttEngine, store.get('whisperVariant'))
        : undefined
      if (qasr !== (config.selectedSpeech === 'qasr')) {
        return { error: '所選語音模型或字幕模式已變更。使用 Qwen 語音時，請選擇純轉錄或關閉端對端翻譯後重試。' }
      }
      if (missingCantoneseRewrite(source, target, config)) {
        return { error: mdm.lockedEngine ? '管理設定指定的翻譯器無法將廣東話改寫為書面中文，請聯絡管理員。'
          : '請選擇支援廣東話轉書面中文的本機翻譯器，或關閉翻譯以保留原文。' }
      }
      if (config.selectedSpeech) {
        await verifySelection(config.selectedSpeech, turn)
        turn.throwIfAborted()
        const { speechSelections: currentProfiles, whisperVariant, sttEngine: currentEngine } = store.store
        if (requireSpeechChoice(currentProfiles, source, getMdmConfig().lockedSttEngine, whisperVariant) !== config.selectedSpeech) {
          return { error: '語音模型選擇已變更，請重新開始。' }
        }
        config.sttEngineId = engineOf(config.selectedSpeech, String(currentEngine))
        if (config.selectedSpeech.startsWith('haas') && !(await isHaasAvailable())) {
          return { error: '所選 Haas-ja 無法讀取。請在 App 模型庫重新安裝或重選語音模型。' }
        }
      } else if (config.sttEngineId && !mdm.lockedSttEngine) {
        const appleSilicon = process.platform === 'darwin' && process.arch === 'arm64'
        const supportsHaas = appleSilicon || (process.platform === 'win32' && process.arch === 'x64')
        config.sttEngineId = macEngines ? resolveMacSpeechEngine(store.get('sourceLanguage'), config.sttEngineId as SttEngineType, macEngines) : resolveSpeechEngine(
          store.get('sourceLanguage'), config.sttEngineId as SttEngineType, supportsHaas,
          appleSilicon ? 'mlx-whisper' : 'whisper-local',
          process.platform === 'win32' || process.platform === 'linux' ? 'korean-zipformer' : 'sensevoice-sherpa'
        )
        if (config.sttEngineId.startsWith('haas-ja-') && !(await isHaasAvailable())) {
          config.sttEngineId = process.platform === 'win32' ? resolveWindowsJapaneseFallback({
            logicalCpus: availableParallelism(),
            totalMemoryBytes: totalmem(),
            senseVoiceInstalled: isSenseVoiceModelInstalled()
          }) : appleSilicon ? 'kotoba-whisper' : 'whisper-local'
          const fallback = config.sttEngineId === 'sensevoice-sherpa' ? 'SenseVoice' : 'Whisper'
          log.info(`Haas-ja unavailable. Using ${fallback} for this session.`)
          ctx.mainWindow?.webContents.send('status-update', `Haas-ja is not installed. Using ${fallback}.`)
        }
      }
      if (mdm.lockedSttEngine && config.sttEngineId) {
        log.info(`MDM: Overriding STT engine from ${config.sttEngineId} to ${mdm.lockedSttEngine}`)
        config.sttEngineId = mdm.lockedSttEngine
      }
      turn.throwIfAborted()
      // #519: Use managed API keys if provided by MDM
      if (!only && mdm.managedApiKey && !config.apiKey) {
        config.apiKey = mdm.managedApiKey
      }
      if (!only && mdm.managedDeeplApiKey && !config.deeplApiKey) {
        config.deeplApiKey = mdm.managedDeeplApiKey
      }
      if (!only && mdm.managedGeminiApiKey && !config.geminiApiKey) {
        config.geminiApiKey = mdm.managedGeminiApiKey
      }
      // #704: inject managed Microsoft (Azure) Translator key+region when present
      if (!only && mdm.managedMicrosoftApiKey && !config.microsoftApiKey) {
        config.microsoftApiKey = mdm.managedMicrosoftApiKey
      }
      if (!only && mdm.managedMicrosoftRegion && !config.microsoftRegion) {
        config.microsoftRegion = mdm.managedMicrosoftRegion
      }
      // #722: inject managed OpenAI key for cloud realtime translation
      if (!only && mdm.managedOpenaiApiKey && !config.openaiApiKey) {
        config.openaiApiKey = mdm.managedOpenaiApiKey
      }
      // #723: inject managed Gemini Live key for the second cloud realtime path
      if (!only && mdm.managedGeminiLiveApiKey && !config.geminiLiveApiKey) {
        config.geminiLiveApiKey = mdm.managedGeminiLiveApiKey
      }

      // #722: register the cloud realtime e2e engine when selected (BYOK)
      if (config.mode === 'e2e' && config.e2eEngineId === 'cloud-realtime-e2e') {
        if (!config.openaiApiKey) {
          return { error: 'Cloud realtime translation requires an OpenAI API key' }
        }
        const openaiKey = config.openaiApiKey
        ctx.pipeline.registerE2E('cloud-realtime-e2e', () =>
          new CloudRealtimeE2E({
            apiKey: openaiKey,
            sourceLanguage: store.get('sourceLanguage'),
            targetLanguage: store.get('targetLanguage'),
            // Scrub any BYOK key that might surface in a status/error string before it reaches the renderer
            onStatus: (msg) => ctx.mainWindow?.webContents.send('status-update', sanitizeErrorMessage(msg))
          })
        )
      }

      // #723: register the Gemini Live e2e engine when selected (BYOK). Second cloud
      // path; the renderer only selects it when the OpenAI path is not also enabled.
      if (config.mode === 'e2e' && config.e2eEngineId === 'gemini-live-e2e') {
        if (!config.geminiLiveApiKey) {
          return { error: 'Gemini Live translation requires a Gemini Live API key' }
        }
        const geminiLiveKey = config.geminiLiveApiKey
        ctx.pipeline.registerE2E('gemini-live-e2e', () =>
          new GeminiLiveE2E({
            apiKey: geminiLiveKey,
            sourceLanguage: store.get('sourceLanguage'),
            targetLanguage: store.get('targetLanguage'),
            // Scrub any BYOK key that might surface in a status/error string before it reaches the renderer
            onStatus: (msg) => ctx.mainWindow?.webContents.send('status-update', sanitizeErrorMessage(msg))
          })
        )
      }

      // Register online translators with provided API keys
      if (config.apiKey) {
        ctx.pipeline.registerTranslator('google-translate', () => new GoogleTranslator(config.apiKey!))
      }
      if (config.deeplApiKey) {
        ctx.pipeline.registerTranslator('deepl-translate', () => new DeepLTranslator(config.deeplApiKey!))
      }
      if (config.geminiApiKey) {
        ctx.pipeline.registerTranslator('gemini-translate', () => new GeminiTranslator(config.geminiApiKey!))
      }
      if (config.microsoftApiKey && config.microsoftRegion) {
        ctx.pipeline.registerTranslator('microsoft-translate', () =>
          new MicrosoftTranslator(config.microsoftApiKey!, config.microsoftRegion!)
        )
      }

      // Build rotation controller when rotation mode is selected
      let rotationProviders: ProviderConfig[] | null = null
      if (config.translatorEngineId === 'rotation-controller') {
        rotationProviders = []
        const statusFn = (msg: string): void => {
          ctx.mainWindow?.webContents.send('status-update', msg)
        }

        // Order: Azure (2M) → Google (480K safe cap) → DeepL (500K)
        if (config.microsoftApiKey && config.microsoftRegion) {
          rotationProviders.push({
            engine: new MicrosoftTranslator(config.microsoftApiKey, config.microsoftRegion),
            monthlyCharLimit: QUOTA_LIMITS.microsoft
          })
        }
        if (config.apiKey) {
          rotationProviders.push({
            engine: new GoogleTranslator(config.apiKey),
            monthlyCharLimit: QUOTA_LIMITS.google
          })
        }
        if (config.deeplApiKey) {
          rotationProviders.push({
            engine: new DeepLTranslator(config.deeplApiKey),
            monthlyCharLimit: QUOTA_LIMITS.deepl
          })
        }
        if (config.geminiApiKey) {
          rotationProviders.push({
            engine: new GeminiTranslator(config.geminiApiKey),
            monthlyCharLimit: QUOTA_LIMITS.gemini
          })
        }

        if (rotationProviders.length === 0) {
          return { error: 'Rotation mode requires at least one API key' }
        }

        const persistence = {
          load: (): QuotaStore => store.get('quotaTracking') as QuotaStore,
          save: (quota: QuotaStore): void => { store.set('quotaTracking', quota) }
        }

        ctx.pipeline.registerTranslator('rotation-controller', () =>
          new ApiRotationController(rotationProviders!, persistence, statusFn, {
            // #703: local fallback so exhausted cloud quotas never silently
            // stop the subtitle stream. PLaMo is lazy-initialized inside
            // the controller (only loaded on first exhaustion).
            fallbackEngine: new PLaMo3Translator({
              onProgress: (msg) =>
                ctx.mainWindow?.webContents.send('status-update', msg)
            })
          })
        )
      }

      // Load merged glossary (personal + org) from store (#517)
      const { glossaryTerms: personal, orgGlossaryTerms: org } = store.store
      const { mergeGlossaries } = await import('../../engines/translator/glossary-manager')
      const glossary = mergeGlossaries(personal || [], org || [])
      // Match switchEngine: selecting the primary twice never starts a second translator.
      const { adaptiveRoutingQualityEngine: qualityEngine, adaptiveRoutingEnabled } = store.store
      const routeQuality = !only && !cantoneseTarget && adaptiveRoutingEnabled &&
        !!qualityEngine && qualityEngine !== config.translatorEngineId
      if (owner === 'app' && !config.mediaFileSession && store.get('audioSource') === 'stream' &&
          isLocalCaptionTranslator(config.translatorEngineId) && config.sttEngineId === 'haas-ja-fast' &&
          store.get('sourceLanguage') === 'ja' && store.get('targetLanguage') === 'zh' &&
          !routeQuality) {
        glossary.push(...channelTerms(store.get('liveStreamUrl') || '', glossary))
      }
      if (qasr && ctx.pipeline !== startingPipeline) return { error: '字幕工作階段已變更，請重新開始。' }
      ctx.pipeline!.setGlossary(glossary)

      // Each Store.get decrypts the same file. Take only the values used
      // to configure this pipeline, after the asynchronous setup above.
      const {
        sourceLanguage, targetLanguage, speechToneMode, gerEnabled, simulMtEnabled, simulMtWaitK,
        adaptiveRoutingShortThreshold, adaptiveRoutingLongThreshold, draftSttEnabled, speakerDiarizationEnabled
      } = store.store
      if (sourceLanguage !== source || targetLanguage !== target) {
        return { error: '啟動期間語言已變更，請重新開始。' }
      }
      ctx.pipeline!.setLanguageConfig(source, target)
      ctx.pipeline!.setSpeechToneMode(speechToneMode)

      ctx.pipeline!.setGEREnabled(!only && !cantoneseTarget && !!gerEnabled)

      // Configure SimulMT (#239)
      ctx.pipeline!.setSimulMt(!only && !cantoneseTarget && simulMtEnabled, simulMtWaitK)

      // Configure adaptive quality routing (#547)
      ctx.pipeline!.setAdaptiveRouting(
        {
          enabled: routeQuality,
          shortThreshold: adaptiveRoutingShortThreshold,
          longThreshold: adaptiveRoutingLongThreshold
        },
        qualityEngine
      )

      // Configure draft STT (#536)
      ctx.pipeline!.setDraftSttEnabled(draftSttEnabled)

      // Configure speaker diarization (#549)
      ctx.pipeline!.setDiarizationEnabled((macEngines?.speakerIdentification ?? true) && speakerDiarizationEnabled)


      try {
        turn.throwIfAborted()
        ctx.pipeline.setTranslationSuspended?.(only)
        // A saved stream URL belongs to the desktop player, never the tab being captured.
        const tab = owner === 'extension'
        const stream = !tab && store.get('audioSource') === 'stream'
        if (tab) cancelStandby()
        // A browser capture shows what it hears while the translator loads, like a live stream.
        const overlapLocalStream = !only && !config.mediaFileSession && (stream || owner === 'extension') &&
          isLocalCaptionTranslator(config.translatorEngineId) && !cantoneseTarget && !routeQuality
        const separateLiveVoices = stream && overlapLocalStream && liveDialoguePage(store.get('liveStreamUrl') || '')
        const parallelHaasStartup = process.platform === 'darwin' && stream && overlapLocalStream &&
          config.translatorEngineId === 'plamo-3' && isTwitchChannel(store.get('liveStreamUrl'))
        const browserHaasStartup = tab && overlapLocalStream && config.sttEngineId === 'haas-ja-fast' &&
          canOverlapTabStartup({
            platform: process.platform, arch: process.arch, owner, config, overlap: overlapLocalStream,
            source: store.get('sourceLanguage'),
            restricted: performanceState().auxiliaryWorkPaused,
            speechReady: haasPaths().ready,
            textReady: isGGUFDownloaded(PLAMO_3_VARIANTS.Q4_K_M.filename)
          })
        await ctx.pipeline.switchEngine({
          ...config, overlapLocalStream, separateLiveVoices, parallelHaasStartup, browserHaasStartup,
          tabCapture: tab && !config.mediaFileSession
        }, turn)
      } catch (err) {
        // Dispose leaked rotation provider instances on switchEngine failure
        if (rotationProviders) {
          for (const p of rotationProviders) {
            p.engine.dispose().catch((e) => log.warn('Failed to dispose rotation provider:', e))
          }
        }

        // Cloud and rotation routes are selected before startup. A managed
        // key alone cannot authorize switching a failed local route to Google.
        throw err
      }

      turn.throwIfAborted()
      if (qasr) {
        try {
          if (ctx.pipeline !== startingPipeline || store.get('sourceLanguage') !== source || store.get('targetLanguage') !== target ||
              startingPipeline.captionPair.target !== target || startingPipeline.currentConfig?.selectedSpeech !== 'qasr') {
            throw new Error('Caption route changed')
          }
          qasrOptions(config.selectedSpeech, source, startingPipeline.captionPair.source,
            store.get('speechSelections'), getMdmConfig().lockedSttEngine)
        } catch {
          await startingPipeline.stop()
          return { error: '啟動期間語音模型或語言已變更，請重新開始。' }
        }
      }
      // Start logger
      ctx.logger = new TranscriptLogger((msg) => ctx.mainWindow?.webContents.send('status-update', msg))
      ctx.logger.startSession(captionSessionLabel(config))

      // #62: persist session BEFORE start to avoid crash window
      store.set('activeSession', config.mediaFileSession ? null : { config, startedAt: Date.now() })

      ctx.pipeline.start()

      // #519: Initialize live session metrics for usage analytics
      const startedPair = configuredPair()
      liveMetrics = {
        sessionId: String(Date.now()),
        startedAt: Date.now(),
        characterCount: 0,
        engineMode: String(config.translatorEngineId || config.e2eEngineId || 'unknown'),
        sourceLanguage: String(startedPair.source || 'auto'),
        targetLanguage: String(startedPair.target || 'en')
      }

      return {
        success: true,
        guidedCaptions: ctx.pipeline.guidesCaptions,
        prepareTranslation: config.mode !== 'e2e' && isLocalCaptionTranslator(config.translatorEngineId) &&
          startedPair.source === 'ja' && startedPair.target === 'zh'
      }
    } catch (err) {
      return { error: sanitizeErrorMessage(String(err)) }
    }
}

/** Register pipeline control IPC handlers */
export function registerPipelineIpc(ctx: AppContext): void {
  const work = liveWork(ctx)
  power.set(store.get('translationEnabled') !== false)
  ipcMain.handle('get-translation-enabled', () => power.enabled)
  ipcMain.handle('pipeline-start', async (_event, config: PipelineStartConfig, captureAudio = true) => {
    const turn = power.signal
    return work.run('final', async () => {
    if (turn.aborted) return { error: DISABLED }
    if (ctx.extensionConnected) return { error: 'Caption session is controlled by the browser extension.' }
    const isFile = captureAudio === false || config.mediaFileSession === true
    if (isFile && ctx.pipeline?.active) return { error: 'Stop the current translation session before importing a media file.' }
    if (!isFile && work.mediaSession) return { error: 'Stop the media translation before starting live captions.' }
    const started = await startPipeline(ctx, config, isFile ? 'file' : 'app')
    if ('success' in started && isFile) work.beginMediaSession()
    return started
    })
  })

  const stop = async () => {
    if (ctx.extensionConnected) return { error: 'Stop the browser caption session from the extension.' }
    work.endMediaSession()
    // #116: log session usage
    const activeSession = store.get('activeSession')
    if (activeSession) {
      const now = Date.now()
      const logs = store.get('sessionLogs') || []
      logs.push({
        startedAt: activeSession.startedAt,
        endedAt: now,
        engineMode: String(activeSession.config?.translatorEngineId || activeSession.config?.e2eEngineId || 'unknown'),
        durationMs: now - activeSession.startedAt,
        errorCount: 0
      })
      // Keep last 100 session logs
      store.set('sessionLogs', logs.slice(-100))
    }

    // #519: Record usage analytics before stopping
    if (liveMetrics) {
      try {
        recordSessionEnd(liveMetrics)
      } catch (err) {
        log.warn('Failed to record usage analytics:', err)
      }
      liveMetrics = null
    }

    await ctx.pipeline?.stop()
    // #721: drop any realtime chunks still queued for the stopped session
    resetRealtimeAudioDispatcher()
    ctx.logger?.endSession()
    const logPath = ctx.logger?.getLogPath()
    ctx.logger = null
    // #54: clear session on clean stop
    store.set('activeSession', null)
    return { logPath }
  }
  ipcMain.handle('pipeline-stop', async () => work.run('final', stop))

  let changing = false
  ipcMain.handle('set-translation-enabled', async (_event, value: unknown) => {
    if (typeof value !== 'boolean' || changing) throw new Error('Invalid or pending translation setting')
    changing = true
    try {
      return await power.change(value, enabled => store.set('translationEnabled', enabled), async () => {
        ctx.ttsManager?.stopPlayback()
        ctx.subtitleWindow?.webContents.send('subtitle-clear')
        resetRealtimeAudioDispatcher()
        if (ctx.extensionConnected) {
          // The browser can keep requesting source-only decodes.
          ctx.pipeline?.setTranslationSuspended(!value)
        } else if (!ctx.pipelineStarting && ctx.pipeline?.active) {
          ctx.pipeline.setTranslationSuspended(true)
          await stop()
        }
      })
    } finally { changing = false }
  })

  ipcMain.handle('get-session-start-time', () => {
    return ctx.pipeline?.sessionStartTime ?? null
  })
}
