import { prepareRecognizer, takeRecognizer, cancelStandby } from './stream-recognizer'
import { prepareStreamModel } from './prepare-text-model'
import { HaasJaEngine } from '../engines/stt/HaasJaEngine'
import { clearObsCaption, publishObsCaption, shutdownObsCaptions } from './obs-captions'
import { LiveCaptionRevisions } from './live-caption-revisions'
import { captionForDisplay } from './caption-route'
import { publishMobileCaption, setMobileCaptioning, stopMobileCompanion } from './mobile-companion'
import { updatePerformanceState } from './performance-state'
import { startMacLowPowerMonitor } from './mac-low-power'
import { bindMemoryPressure } from './memory-pressure'
import { power } from './translation-power'
import { isUiTest } from './ui-test-mode'
import { initAutoUpdater } from './auto-updater'
import type { Language } from '../engines/types'
import { app, protocol, net, powerSaveBlocker, powerMonitor } from 'electron'
import { MEDIA_PLAYBACK_SCHEME } from '../media-playback'
import { serveMediaPlayback } from './media-playback'
import { bindPipelineActivity } from './pipeline-activity'
import { initMain as initAudioLoopback } from 'electron-audio-loopback'
import { PipelineState, TranslationPipeline } from '../pipeline/TranslationPipeline'
import { startExtensionCompanion } from './extension-companion'
import { WhisperLocalEngine } from '../engines/stt/WhisperLocalEngine'
import { MlxWhisperEngine } from '../engines/stt/MlxWhisperEngine'
import { KotobaWhisperEngine } from '../engines/stt/KotobaWhisperEngine'
import { SenseVoiceEngine } from '../engines/stt/SenseVoiceEngine'
import { SherpaOnnxEngine } from '../engines/stt/SherpaOnnxEngine'
import { SenseVoiceSherpaEngine } from '../engines/stt/SenseVoiceSherpaEngine'
import { KoreanZipformerEngine } from '../engines/stt/KoreanZipformerEngine'
import { SpeechSwiftEngine } from '../engines/stt/SpeechSwiftEngine'
import { AppleSpeechTranscriberEngine } from '../engines/stt/AppleSpeechTranscriberEngine'
import { QwenSpeechEngine } from '../engines/stt/QwenSpeechEngine'
import { bindQasr, qasrOptions } from '../engines/stt/qwen-speech-library'
import { Qwen3ASREngine } from '../engines/stt/Qwen3ASREngine'
import { MoonshineTinyJaEngine } from '../engines/stt/MoonshineTinyJaEngine'
import { QwenAsrNativeEngine } from '../engines/stt/QwenAsrNativeEngine'
import { CarelessWhisperEngine } from '../engines/stt/CarelessWhisperEngine'
import { OpusMTTranslator } from '../engines/translator/OpusMTTranslator'
import { GooglePublicTranslator } from '../engines/translator/GooglePublicTranslator'
import { SLMTranslator } from '../engines/translator/SLMTranslator'
import { HunyuanMTTranslator } from '../engines/translator/HunyuanMTTranslator'
import { CantoneseCaptionTranslator } from '../engines/translator/CantoneseCaptionTranslator'
import { localHyQuality } from '../engines/translator/local-hy-quality'
import { HunyuanMT3Translator } from '../engines/translator/HunyuanMT3Translator'
import { HunyuanMT2Translator } from '../engines/translator/HunyuanMT2Translator'
import { LFM2Translator } from '../engines/translator/LFM2Translator'
import { PLaMoTranslator } from '../engines/translator/PLaMoTranslator'
import { PLaMo3Translator } from '../engines/translator/PLaMo3Translator'
import { ANETranslator } from '../engines/translator/ANETranslator'
import { AppleTranslator } from '../engines/translator/AppleTranslator'
import { OnnxWebTranslator } from '../engines/translator/OnnxWebTranslator'
import { HybridTranslator } from '../engines/translator/HybridTranslator'
import { FluidAudioDiarizer } from '../engines/diarization/FluidAudioDiarizer'
import { discoverPlugins, loadPluginEngine } from '../engines/plugin-loader'
import { store } from './store'
import {
  migrateLegacyAdaptiveRoutingQualityEngine,
  migrateDraftTranslationEngine,
  migrateLegacyTranslationEngine,
  migrateUnsupportedStt,
  migrateUnsupportedTranslator,
  type MigratableKey
} from './store-migrations'
import { sanitizeErrorMessage, getErrorHint } from './error-utils'
import { ensureDesktopWindows, registerDisplayHandlers } from './window-manager'
import { clearOverlayCaptions, discardPendingOverlay, sendOverlayCaption } from './subtitle-delivery'
import { registerAudioHandlers } from './audio-handlers'
import { registerIpcHandlers } from './ipc-handlers'
import { createLogger } from './logger'
import { registerUpdateHandlers, disposeAutoUpdater } from './auto-updater'
import { createAppContext } from './app-context'
import { isMacSpeakerIdentificationAvailable } from './mac-engine-availability'
import { registerGlobalShortcuts, setLastSubtitleText } from './shortcut-manager'
import { TTSManager } from './tts-manager'
import { SherpaDiarizer } from '../engines/diarization/windows-audio-analysis'
import { VirtualMicManager } from './virtual-mic-manager'
import { getMdmConfig, loadMdmConfig } from './mdm-config'
import { trackTranslatedCharacters } from './ipc/pipeline-ipc'
import type { STTEngine, TranslatorEngine, E2ETranslationEngine, TranslationResult } from '../engines/types'
import { getModelsDir, type WhisperVariant } from '../engines/model-downloader'
import { join as modelJoin } from 'node:path'
import Store from 'electron-store'
import { configureSpeechReceipts } from '../engines/speech-files'
import { configureHaas } from '../engines/stt/haas-library'
import { profileFor, whisperChoices } from '../model-catalog'

// Caption placement needs global coordinates, available through XWayland.
if (process.platform === 'linux' && process.env.WAYLAND_DISPLAY && process.env.DISPLAY &&
    !app.commandLine.hasSwitch('ozone-platform')) {
  app.commandLine.appendSwitch('ozone-platform', 'x11')
}

// Keep existing settings/models while using the public name in native menus.
const legacyUserData = app.getPath('userData')
app.setName('VocaLume')
app.setPath('userData', legacyUserData)
// A native-messaging launch is a background service. On macOS a regular app
// can receive an initial activation event that would otherwise open its UI.
let backgroundCompanion = process.argv.includes('--jtl-companion')
if (backgroundCompanion && process.platform === 'darwin') app.setActivationPolicy('accessory')

const log = createLogger('main')

// Shared state — getter/setter backed so closures never hold stale references (#429)
const ctx = createAppContext()
let releasePipelineActivity: (() => void) | undefined
let releaseMemoryPressure: (() => void) | undefined

async function initPipeline(): Promise<void> {
  releasePipelineActivity?.()
  releaseMemoryPressure?.()
  // Remove all event listeners and dispose previous pipeline to prevent
  // listener accumulation on reinitialization (#383, #428)
  if (ctx.pipeline) {
    ctx.pipeline.removeAllListeners()
    await ctx.pipeline.dispose()
    ctx.pipeline = null
  }

  ctx.pipeline = new TranslationPipeline()
  releasePipelineActivity = bindPipelineActivity(ctx.pipeline, powerSaveBlocker)
  releaseMemoryPressure = bindMemoryPressure(ctx.pipeline, memoryPressure => updatePerformanceState({ memoryPressure }))

  // Register STT engines
  ctx.pipeline.registerSTT('whisper-local', (selected) => new WhisperLocalEngine({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg),
    installedOnly: !!selected,
    modelVariant: (() => {
      const id = selected ?? (getMdmConfig().lockedSttEngine ? undefined
        : profileFor(store.get('speechSelections'),store.get('sourceLanguage')))
      return id && Object.hasOwn(whisperChoices,id) ? whisperChoices[id as keyof typeof whisperChoices]
        : (store.get('whisperVariant') as WhisperVariant) || undefined
    })()
  }))
  if ((process.platform === 'darwin' && process.arch === 'arm64') ||
      (process.platform === 'win32' && process.arch === 'x64')) {
    ctx.pipeline.registerSTT('haas-ja-recommended', () => new HaasJaEngine(true))
    ctx.pipeline.registerSTT('haas-ja-fast', takeRecognizer)
  }
  // mlx-whisper is Apple Silicon only — skip registration on other platforms
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    const owner = ctx.pipeline
    owner.registerSTT('speech-qwen3', selected => new QwenSpeechEngine(bindQasr(() => {
      if (ctx.pipeline !== owner || owner.currentConfig?.selectedSpeech !== selected) {
        throw new Error('Speech session changed')
      }
      return qasrOptions(selected, store.get('sourceLanguage'), owner.captionPair.source,
        store.get('speechSelections'), getMdmConfig().lockedSttEngine)
    })))
    ctx.pipeline.registerSTT('mlx-whisper', () => new MlxWhisperEngine({
      language: store.get('sourceLanguage') === 'auto' ? undefined : store.get('sourceLanguage') as Language,
      onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
    }))
    // Kotoba-Whisper v2.0: JA-optimized MLX Whisper variant (JA CER 5.6%, JA-only output)
    ctx.pipeline.registerSTT('kotoba-whisper', () => new KotobaWhisperEngine({
      onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
    }))
  }
  // Experimental: requires Python funasr — not shown in default UI
  ctx.pipeline.registerSTT('sensevoice', () => new SenseVoiceEngine({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
  }))
  // Experimental: requires native addon — not shown in default UI
  ctx.pipeline.registerSTT('sherpa-onnx', () => new SherpaOnnxEngine({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg),
    modelKey: (store.get('sherpaOnnxModel') as string) || undefined
  }))
  // SenseVoice Small via sherpa-onnx — ultra-fast CJK STT, no Python (#554, #692)
  // Primary candidate: ~70ms for 10s audio, 229MB int8 model, pending benchmark validation
  ctx.pipeline.registerSTT('sensevoice-sherpa', (selected) => new SenseVoiceSherpaEngine({
    installedOnly: !!selected,
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
  }))
  if (process.platform === 'win32' || process.platform === 'linux') {
    ctx.pipeline.registerSTT('korean-zipformer', (selected) => new KoreanZipformerEngine({
      installedOnly: !!selected,
      onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg),
      fallback: new SenseVoiceSherpaEngine({
        sourceLanguage: 'ko',
        onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
      })
    }))
  }
  // Qwen3-ASR 0.6B via speech-swift — Apple Silicon only, primary engine
  if (process.platform === 'darwin') {
    ctx.pipeline.registerSTT('qwen3-asr', () => new Qwen3ASREngine({
      onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
    }))
  }
  // Experimental: requires speech-swift binary (Homebrew) — Apple Silicon only, not shown in UI
  if (process.platform === 'darwin') {
    ctx.pipeline.registerSTT('speech-swift', () => new SpeechSwiftEngine({
      onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
    }))
  }
  // Apple SpeechTranscriber (macOS 26+) — primary on Tahoe, zero model management, ANE-native (#548)
  if (process.platform === 'darwin') {
    ctx.pipeline.registerSTT('apple-speech-transcriber', () => new AppleSpeechTranscriberEngine({
      onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg),
      ...(store.get('sourceLanguage') === 'ko' && {
        fallback: new SenseVoiceSherpaEngine({
          onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
        })
      })
    }))
  }
  // Moonshine Tiny JA: ultra-fast draft STT for Japanese interim results (#536)
  // Not a primary engine — used as draft STT alongside the primary STT
  ctx.pipeline.registerSTT('moonshine-tiny-ja', () => new MoonshineTinyJaEngine({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
  }))
  // Experimental: Qwen3-ASR via antirez/qwen-asr pure C — cross-platform, no Python/Swift (#545)
  ctx.pipeline.registerSTT('qwen-asr-native', () => new QwenAsrNativeEngine({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
  }))
  // Experimental: CarelessWhisper — causal streaming Whisper via LoRA, <300ms chunks (#555)
  ctx.pipeline.registerSTT('careless-whisper', () => new CarelessWhisperEngine({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg),
    modelSize: (store.get('carelessWhisperModel') as string) || undefined,
    chunkSizeMs: (store.get('carelessWhisperChunkMs') as number) || undefined
  }))
  // Register translator engines
  ctx.pipeline.registerTranslator('google-public-translate', () => new GooglePublicTranslator())
  // ONNX-based OPUS-MT — legacy fallback for low-memory systems and while downloading LLM models
  ctx.pipeline.registerTranslator('opus-mt', () => new OpusMTTranslator({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
  }))
  // Experimental: TranslateGemma ~8s/sentence — too slow for real-time, kept for hybrid mode
  ctx.pipeline.registerTranslator('slm-translate', () => new SLMTranslator({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg),
    kvCacheQuant: store.get('slmKvCacheQuant'),
    modelSize: store.get('slmModelSize'),
    speculativeDecoding: store.get('slmSpeculativeDecoding')
  }))
  ctx.pipeline.registerTranslator('hunyuan-mt', () => new HunyuanMTTranslator({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg),
    kvCacheQuant: store.get('slmKvCacheQuant'),
    speculativeDecoding: store.get('slmSpeculativeDecoding')
  }))
  // LFM2-350M ultra-fast JA↔EN translator — 350M params, ~230MB
  ctx.pipeline.registerTranslator('lfm2', () => new LFM2Translator({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg),
    kvCacheQuant: store.get('slmKvCacheQuant')
  }))
  // PLaMo-2-Translate 10B quality translator — Japan Gov "Gennai" adopted, ~5.5GB
  ctx.pipeline.registerTranslator('plamo', () => new PLaMoTranslator({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg),
    kvCacheQuant: store.get('slmKvCacheQuant')
  }))
  ctx.pipeline.registerTranslator('plamo-3', () => new PLaMo3Translator({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg),
    kvCacheQuant: store.get('slmKvCacheQuant')
  }))
  ctx.pipeline.registerTranslator('hunyuan-mt-3', () => new HunyuanMT3Translator({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg),
    kvCacheQuant: store.get('slmKvCacheQuant')
  }), () => localHyQuality(store.get('slmKvCacheQuant'), msg => ctx.mainWindow?.webContents.send('status-update', msg)))
  ctx.pipeline.registerTranslator('hunyuan-mt-3-cantonese', () => new CantoneseCaptionTranslator({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
  }))
  ctx.pipeline.registerTranslator('hunyuan-mt-2', () => new HunyuanMT2Translator({
    variant: '7B-Q4_K_M',
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg),
    kvCacheQuant: store.get('slmKvCacheQuant')
  }))
  // ANEMLL Apple Neural Engine translator — macOS Apple Silicon only (#241) — experimental
  if (process.platform === 'darwin') {
    ctx.pipeline.registerTranslator('ane-translate', () => new ANETranslator({
      onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
    }))
  }
  // Apple Translation framework — macOS 15+ (Sequoia), zero-config, on-device (#557)
  if (process.platform === 'darwin') {
    ctx.pipeline.registerTranslator('apple-translate', () => new AppleTranslator({
      onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
    }))
  }
  // Experimental: NLLB-200 600M via ONNX Runtime Web — WebGPU/WASM fallback translator (#556)
  ctx.pipeline.registerTranslator('onnx-web', () => new OnnxWebTranslator({
    onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
  }))
  // Hybrid translator: OPUS-MT instant draft + TranslateGemma refinement (#235)
  ctx.pipeline.registerTranslator('hybrid', () => new HybridTranslator(
    new OpusMTTranslator({
      onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
    }),
    new SLMTranslator({
      onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg),
      kvCacheQuant: store.get('slmKvCacheQuant'),
      modelSize: store.get('slmModelSize'),
      speculativeDecoding: store.get('slmSpeculativeDecoding')
    }),
    () => {
      const from = store.get('sourceLanguage')
      return from === 'auto' ? undefined : [from === 'yue' ? 'zh' : from, store.get('targetLanguage')]
    }
  ))
  // Speaker identification requires the bundled Apple Silicon FluidAudio helper.
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    ctx.pipeline.registerDiarizer('fluid-audio', () => new FluidAudioDiarizer({
      onProgress: (msg) => ctx.mainWindow?.webContents.send('status-update', msg)
    }))
  } else if (process.platform === 'win32') {
    ctx.pipeline.registerDiarizer('sherpa-speaker', () => new SherpaDiarizer(
      msg => ctx.mainWindow?.webContents.send('status-update', msg)
    ))
  }

  // Apply diarization setting from store
  ctx.pipeline.setDiarizationEnabled((process.platform === 'win32' || isMacSpeakerIdentificationAvailable()) && !!store.get('speakerDiarizationEnabled'))

  // Auto-register discovered plugins (#145)
  for (const plugin of discoverPlugins()) {
    const { manifest } = plugin
    const factory = () => loadPluginEngine(plugin)
    // Plugin factory returns Promise<STTEngine | TranslatorEngine | E2ETranslationEngine>;
    // Pipeline wraps factory() in Promise.resolve(), so async factories are supported.
    // Cast through unknown because the factory return type is a union Promise.
    if (manifest.engineType === 'stt') {
      ctx.pipeline.registerSTT(manifest.engineId, factory as unknown as () => STTEngine)
    } else if (manifest.engineType === 'translator') {
      ctx.pipeline.registerTranslator(manifest.engineId, factory as unknown as () => TranslatorEngine)
    } else if (manifest.engineType === 'e2e') {
      ctx.pipeline.registerE2E(manifest.engineId, factory as unknown as () => E2ETranslationEngine)
    }
    log.info(`Registered ${manifest.engineType} plugin: ${manifest.name} (${manifest.engineId})`)
  }

  const liveRevisions = new LiveCaptionRevisions()
  power.onChange(() => {
    liveRevisions.clear()
    void clearObsCaption()
    ctx.mainWindow?.webContents.send('subtitle-clear')
  })
  ctx.pipeline.on('state-change', state => {
    if (state === PipelineState.RUNNING) setMobileCaptioning(true)
    if (state !== PipelineState.RUNNING) {
      liveRevisions.clear()
      if (ctx.ttsManager?.isEnabled()) ctx.ttsManager.stopPlayback()
    }
    if (state === PipelineState.IDLE) {
      void clearObsCaption()
      setMobileCaptioning(false)
      // Recovery briefly enters idle without ending the current session.
      if (ctx.pipeline?.sessionStartTime === null) {
        if (process.platform === 'darwin') clearOverlayCaptions(ctx)
        else discardPendingOverlay(ctx)
      }
    }
  })

  // Late speaker metadata never replaces a translation, appends history or triggers speech.
  ctx.pipeline.on('overlap-caption', data => {
    if (!power.enabled || ctx.pipeline?.transcriptionOnly) return
    const window = ctx.subtitleWindow
    if (window && !window.isDestroyed()) window.webContents.send('overlap-caption', data)
  })
  ctx.pipeline.on('caption-speaker', data => {
    const window = ctx.subtitleWindow
    if (window && !window.isDestroyed()) window.webContents.send('caption-speaker', data)
  })

  // Forward results to subtitle window and logger
  const displayCaption = (raw: TranslationResult) =>
    captionForDisplay(raw, ctx.pipeline?.captionPair.source, ctx.pipeline?.currentConfig?.selectedSpeech)
  ctx.pipeline.on('result', (raw: TranslationResult) => {
    if ((!power.enabled || ctx.pipeline?.transcriptionOnly) && raw.translatedText) return
    liveRevisions.record(raw)
    const result = displayCaption(raw)
    publishObsCaption(result)
    if (!result.isInterim && result.translatedText.trim()) {
      publishMobileCaption(result)
    }
    sendOverlayCaption(ctx, 'translation-result', result)
    ctx.mainWindow?.webContents.send('translation-result', result)
    ctx.logger?.log(result)
    // Track last subtitle for clipboard copy shortcut (#551)
    const subtitleParts = [result.sourceText, result.translatedText].filter(Boolean)
    if (subtitleParts.length > 0) setLastSubtitleText(subtitleParts.join('\n'))
    // #519: Track translated character count for usage analytics
    if (result.translatedText) {
      trackTranslatedCharacters(result.translatedText.length)
    }
    // TTS: synthesize translated text and send audio to renderer (#508)
    if (ctx.pipelineInputOwner !== 'file') ctx.ttsManager?.handleTranslationResult(result, ctx.mainWindow).catch((err) => {
      log.error('TTS error:', err)
    })
  })

  // Forward interim (streaming) results to subtitle window
  const sendOverlayPreview = (channel: 'interim-result' | 'draft-result', result: TranslationResult & { translationFailed?: boolean }): void => {
    if ((!power.enabled || ctx.pipeline?.transcriptionOnly) && result.translatedText) return
    const overlay = ctx.subtitleWindow
    if (overlay?.isVisible() && !overlay.isMinimized()) sendOverlayCaption(ctx, channel, displayCaption(result))
  }
  ctx.pipeline.on('interim-result', (result: TranslationResult) => {
    liveRevisions.provisional(result)
    sendOverlayPreview('interim-result', result)
  })

  // Keep the recognized source visible when both final translation attempts fail.
  // Only original-only OBS accepts a final with no translation. Keep the
  // source out of translated outputs, speech and the completed transcript.
  ctx.pipeline.on('translation-failed', (result: TranslationResult) => {
    liveRevisions.provisional(result)
    if (ctx.pipelineInputOwner !== 'file') publishObsCaption({ ...displayCaption(result), translatedText: '' })
    sendOverlayPreview('interim-result', { ...result, translationFailed: true })
  })

  // Forward draft results from hybrid translation (#235)
  ctx.pipeline.on('draft-result', (result: TranslationResult) => {
    liveRevisions.provisional(result)
    sendOverlayPreview('draft-result', result)
  })

  // Forward draft STT interim results (#536)
  ctx.pipeline.on('draft-stt-result', (result: TranslationResult) => {
    liveRevisions.provisional(result)
    sendOverlayPreview('interim-result', result)
  })

  ctx.pipeline.on('ger-corrected', (revision: TranslationResult) => {
    if (!power.enabled || ctx.pipeline?.transcriptionOnly) return
    const accepted = liveRevisions.correct(revision)
    if (!accepted) return
    // Keep the version in history without counting or speaking it again.
    const result = displayCaption(accepted.result)
    ctx.logger?.log(result)
    publishMobileCaption(result)
    // OBS applies revisions by timestamp, without resetting the silence deadline.
    publishObsCaption(result)
    // Both layouts retain four completed cues for a later mode change.
    // Only the Mac and Windows overlays can revise those cues by timestamp.
    if (!accepted.visible && process.platform !== 'darwin' && process.platform !== 'win32') return
    sendOverlayCaption(ctx, 'translation-result', result)
    if (!accepted.visible) return
    ctx.mainWindow?.webContents.send('translation-result', result)
    setLastSubtitleText([result.sourceText, result.translatedText].join('\n'))
  })

  ctx.pipeline.on('error', (err: Error) => {
    const msg = sanitizeErrorMessage(err.message)
    const hint = getErrorHint(msg)
    ctx.mainWindow?.webContents.send('status-update', `Error: ${msg}${hint}`)
  })

  ctx.pipeline.on('engine-loading', (msg: string) => {
    ctx.mainWindow?.webContents.send('status-update', msg)
  })

  ctx.pipeline.on('engine-ready', () => {
    ctx.mainWindow?.webContents.send('status-update', 'Engine ready')
  })
}

// --- Register all IPC handlers ---
registerAudioHandlers(ctx)
registerIpcHandlers(ctx)
registerUpdateHandlers(ctx)

// --- Register custom protocols for VAD assets and original media playback ---
// Must be called before app.whenReady()
protocol.registerSchemesAsPrivileged([
  { scheme: 'vad-asset', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: MEDIA_PLAYBACK_SCHEME, privileges: { standard: true, secure: true, stream: true } }
])

// --- Initialize electron-audio-loopback before app is ready ---
// Must be called before app.whenReady() per package documentation
initAudioLoopback(process.platform === 'win32' ? {
  // The fallback needs a source ID, but never renders a source preview.
  sourcesOptions: { types: ['screen'], thumbnailSize: { width: 0, height: 0 } }
} : undefined)

// --- App Lifecycle ---

if (!app.requestSingleInstanceLock()) app.quit()
app.whenReady().then(async () => {
  try {
    const cache = new Store<Record<string, { stamp: string; valid: boolean }>>({ name: 'speech-file-checks' })
    configureSpeechReceipts({ read: key => cache.get(key), write: (key, value) => cache.set(key, value) })
  } catch { /* An unavailable cache must not prevent startup. */ }
  configureHaas(modelJoin(getModelsDir(),'haas-ja'),()=>profileFor(store.get('speechSelections'),'ja'))
  if (process.platform === 'darwin') updatePerformanceState({ thermalState: powerMonitor.getCurrentThermalState() })
  app.once('will-quit', startMacLowPowerMonitor())
  powerMonitor.on('thermal-state-change', details => updatePerformanceState({ thermalState: details.state }))
  powerMonitor.on('speed-limit-change', (details: { limit: number }) => updatePerformanceState({ speedLimit: details.limit }))
  // Serve VAD assets (ONNX, WASM, worklet) from filesystem.
  // In packaged app, these are in app.asar.unpacked; dynamic import() can't read from asar.
  protocol.handle('vad-asset', async (request) => {
    const filename = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '')
    const { join } = require('path')
    const vadDir = app.isPackaged
      ? join(process.resourcesPath, 'app.asar.unpacked', 'out', 'renderer', 'vad')
      : join(__dirname, '../renderer/vad')
    const isDeepFilterAsset = filename === 'deepfilter/v2/pkg/df_bg.wasm' ||
      filename === 'deepfilter/v2/models/DeepFilterNet3_onnx.tar.gz'
    if (!isDeepFilterAsset && !/^[\w.-]+\.(?:onnx|wasm|m?js)$/.test(filename)) {
      return new Response(null, { status: 404 })
    }
    const asset = await net.fetch(require('node:url').pathToFileURL(join(vadDir, filename)).href)
    const headers = new Headers(asset.headers)
    headers.set('Access-Control-Allow-Origin', '*')
    return new Response(asset.body, { status: asset.status, headers })
  })
  protocol.handle(MEDIA_PLAYBACK_SCHEME, serveMediaPlayback)

  // #519: Load MDM managed preferences early (before pipeline init)
  loadMdmConfig()

  // #575: Migration for existing users — if setup was already completed,
  // mark as not first run to avoid showing onboarding download banner
  if (store.get('hasCompletedSetup') && store.get('isFirstRun')) {
    store.set('isFirstRun', false)
    // Existing users keep their current engine (don't override to 'online')
    log.info('Existing user detected — skipping cloud-first onboarding')
  }

  // #702 / #705: Migrate legacy persisted engine IDs trimmed from the UI.
  const migratableStore = {
    get: (key: MigratableKey) => store.get(key),
    set: (key: MigratableKey, value: string) => store.set(key, value)
  }
  if (store.get('translationEngine') === 'offline-hymt15') store.set('translationEngine', 'offline-plamo3')
  migrateLegacyTranslationEngine(migratableStore, log)
  migrateDraftTranslationEngine(migratableStore, log)
  migrateUnsupportedStt(migratableStore, process.platform, process.arch)
  migrateUnsupportedTranslator(migratableStore, process.platform)
  migrateLegacyAdaptiveRoutingQualityEngine(migratableStore, log)

  // #730: dev-only shadow measurement run. Builds its own engines, opens no
  // windows, and quits when the report is written — the production pipeline and
  // UI are never involved.
  if (process.env.LT_SHADOW_JA_EN === '1') {
    const { runShadowJaEnHarness } = await import('./dev/shadow-harness')
    try {
      await runShadowJaEnHarness({
        includeCloud: process.env.LT_SHADOW_CLOUD === '1',
        includeGeminiLive: process.env.LT_SHADOW_GEMINI_LIVE === '1',
        limit: process.env.LT_SHADOW_LIMIT ? Number(process.env.LT_SHADOW_LIMIT) : undefined,
        outPath: process.env.LT_SHADOW_OUT
      })
    } catch (err) {
      log.error('Shadow harness failed:', err)
      process.exitCode = 1
    }
    app.quit()
    return
  }

  await initPipeline()
  // A settings request may arrive as soon as the companion socket starts listening.
  ctx.openSettings = () => {
    if (backgroundCompanion && process.platform === 'darwin') app.setActivationPolicy('regular')
    backgroundCompanion = false
    return ensureDesktopWindows(ctx)
  }
  if (!isUiTest) {
    // A busy pipe must not prevent the standalone desktop UI from opening.
    try { await startExtensionCompanion(ctx) }
    catch (err) { log.error('Browser companion unavailable:', err) }
  }
  else if (process.env.JTL_UI_TEST_COMPANION === '1') await startExtensionCompanion(ctx, app.getPath('userData'))

  // Initialize TTS manager (#508)
  ctx.ttsManager = new TTSManager()
  const ttsEnabled = store.get('ttsEnabled')
  if (ttsEnabled) {
    ctx.ttsManager.setEnabled(true).catch((err) => {
      log.error('TTS auto-init failed:', err)
    })
  }
  const ttsVoice = store.get('ttsVoice')
  if (ttsVoice) ctx.ttsManager.setVoice(ttsVoice)
  ctx.ttsManager.setVolume(store.get('ttsVolume') ?? 0.8)

  // Initialize virtual mic manager (#515)
  ctx.virtualMicManager = new VirtualMicManager()
  await ctx.virtualMicManager.initialize(app.isPackaged && process.platform === 'darwin' ? app.getAppPath() : undefined)
  // Connect TTS → virtual mic routing
  ctx.ttsManager.setVirtualMicManager(ctx.virtualMicManager)
  // Restore virtual mic state from persisted settings
  const vmEnabled = store.get('virtualMicEnabled')
  const vmDeviceId = store.get('virtualMicDeviceId')
  if (vmEnabled && vmDeviceId >= 0 && ctx.virtualMicManager.isAvailable()) {
    ctx.virtualMicManager.enable(vmDeviceId, { restore: true }).catch((err) => {
      log.error('Virtual mic auto-restore failed:', err)
    })
  }

  const companion = process.argv.includes('--jtl-companion')
  // TTS playback needs a renderer; browser-only text/audio translation does not.
  if (!companion || ttsEnabled || vmEnabled) ensureDesktopWindows(ctx, !companion)

  cleanupDisplayHandlers = registerDisplayHandlers(ctx)
  if (!isUiTest) cleanupShortcuts = registerGlobalShortcuts(ctx)
  // This local fork must never replace itself with an upstream release.
  if (!isUiTest) initAutoUpdater(ctx)
  if (companion || isUiTest) return

  // Start after rendering the control window. A hidden browser companion
  // must not load a model simply because the last desktop session used it.
  const controls = ctx.mainWindow
  controls?.webContents.once('did-finish-load', () => {
    const visible = () => !controls.isDestroyed() && controls.isVisible()
    prepareRecognizer(ctx, visible)
    prepareStreamModel(ctx, visible)
  })

  // Installing the shell does not imply permission to fetch any language pack.
  // Model downloads are initiated by an explicit install or engine use.
})

let cleanupDisplayHandlers: (() => void) | null = null
let cleanupShortcuts: (() => void) | null = null
let isQuitting = false
app.on('before-quit', (event) => {
  if (isQuitting) return
  isQuitting = true
  cancelStandby()
  event.preventDefault()

  // Async cleanup before quit — timeout after 5s to prevent hanging (#222)
  ;(async () => {
    try {
      releasePipelineActivity?.()
      releaseMemoryPressure?.()
      cleanupDisplayHandlers?.()
      cleanupDisplayHandlers = null
      cleanupShortcuts?.()
      cleanupShortcuts = null
      disposeAutoUpdater()
      stopMobileCompanion()
      ctx.logger?.endSession()
      ctx.logger = null
      store.set('activeSession', null)
      await Promise.race([
        Promise.all([
          ctx.pipeline?.dispose() ?? Promise.resolve(),
          shutdownObsCaptions(),
          ctx.wsAudioServer?.stop() ?? Promise.resolve(),
          ctx.ttsManager?.dispose() ?? Promise.resolve(),
          ctx.virtualMicManager?.dispose() ?? Promise.resolve()
        ]),
        new Promise((_resolve, reject) =>
          setTimeout(() => reject(new Error('Cleanup timed out')), 5000)
        )
      ])
    } catch (err) {
      log.error('Cleanup error:', err)
    } finally {
      app.quit()
    }
  })()
})

app.on('window-all-closed', () => {
  app.quit()
})

app.on('activate', () => ctx.openSettings?.())
app.on('second-instance', (_event, argv) => {
  if (!argv.includes('--jtl-companion')) ctx.openSettings?.()
})
