import Store from 'electron-store'
import type { GlossaryEntry, Language, SourceLanguage } from '../engines/types'
import { DEFAULT_WS_PORT } from './constants'
import type { SpeechToneMode } from '../pipeline/SpeechTone'
import type { UiLanguageChoice } from './interface-language'
import type { ObsCaptionMode } from '../preload/obs-captions'

// Only seed missing preferences. A background launch cannot complete Quick Start.
const companionLaunch = process.argv.includes('--jtl-companion')

export interface QuotaRecord {
  monthKey: string
  charCount: number
}

/** Persisted session state for crash recovery (#54) */
export interface ActiveSession {
  config: Record<string, unknown>
  startedAt: number
}

export interface AccessibilitySettings {
  highContrast: boolean
  dyslexiaFont: boolean
  reducedMotion: boolean
  letterSpacing: number
  wordSpacing: number
}

export interface SubtitleSettings {
  fontSize: number
  sourceFont?: string
  translatedFont?: string
  sourceTextColor: string
  translatedTextColor: string
  backgroundOpacity: number
  /** Caption box color as #rrggbb; backgroundOpacity sets its alpha. */
  backgroundColor?: string
  /** Opacity of the whole caption box, 0–100. */
  captionOpacity?: number
  showOutline?: boolean
  outlineColor?: string
  /** Outline thickness in px, 0–4. */
  outlineWidth?: number
  position: 'top' | 'bottom'
  lowPowerRendering?: boolean
  hideOnHover?: boolean
  captionMode?: 'realtime' | 'record'
  accessibility: AccessibilitySettings
}

export interface SessionLog {
  startedAt: number
  endedAt: number
  engineMode: string
  durationMs: number
  errorCount: number
}

/** A user correction of a mistranslation, stored as glossary + audit trail */
export interface CorrectionEntry {
  /** Original source text that was translated */
  sourceText: string
  /** The incorrect translation produced by the engine */
  originalTranslation: string
  /** The corrected translation provided by the user */
  correctedTranslation: string
  /** Unix timestamp in ms when the correction was made */
  timestamp: number
}

export interface AppSettings {
  translationEnabled: boolean
  obsCaptionMode: ObsCaptionMode
  obsCaptionTimeout: number
  obsCaptionTransport: 'file' | 'push'
  obsCaptionSource: string
  uiLanguageChoice?: UiLanguageChoice
  speechToneMode: SpeechToneMode
  translationEngine: string
  googleApiKey: string
  microsoftApiKey: string
  microsoftRegion: string
  deeplApiKey: string
  geminiApiKey: string
  /** OpenAI API key for cloud realtime speech translation (BYOK, #722) */
  openaiApiKey: string
  /**
   * Google AI key for the Gemini Live API (BYOK, #723). Separate from geminiApiKey:
   * the Live API is separately billed and gated, so a key that works for the
   * cascade Gemini translator can still 403 on Live.
   */
  geminiLiveApiKey: string
  /** Opt-in cloud realtime interpretation via gpt-realtime-translate (#722). Off = local-first default. */
  cloudRealtimeEnabled: boolean
  /**
   * Opt-in Gemini Live realtime interpretation (#723). Preview model — never a
   * default, and yields to cloudRealtimeEnabled when both are on.
   */
  geminiLiveEnabled: boolean
  selectedMicrophone: string
  sttEngine: string
  speechSelections: import('../model-catalog').SpeechSelections
  selectedDisplay: number
  subtitlePositions: Record<string, { x: number; y: number; width?: number; height?: number; recordHeight?: number }>
  quotaTracking: Record<string, QuotaRecord>
  activeSession: ActiveSession | null
  subtitleSettings: SubtitleSettings
  obsHideDesktopOverlay: boolean
  sessionLogs: SessionLog[]
  /** Enable KV cache quantization (Q8_0) for TranslateGemma to reduce VRAM usage ~50% */
  slmKvCacheQuant: boolean
  /** TranslateGemma model size: 4B (lighter) or 12B (higher quality) */
  slmModelSize: '4b' | '12b'
  /** User-defined glossary for fixed translation of specific terms */
  glossaryTerms: GlossaryEntry[]
  /** Organization-wide glossary imported from JSON/CSV (#517) */
  orgGlossaryTerms: GlossaryEntry[]
  /** Enable speculative decoding: 4B draft model + 12B verifier for 2-3x throughput */
  slmSpeculativeDecoding: boolean
  /** Enable simultaneous translation (SimulMT) with Wait-k policy for lower latency */
  simulMtEnabled: boolean
  /** Wait-k value: start translating after k confirmed words (default 2) */
  simulMtWaitK: number
  /** Legacy preference for quality drafts. An explicitly selected Hy-MT3
   * model and an active caption session take precedence to avoid swapping
   * the shared worker during live translation. */
  draftTranslationEngine: string
  /** Whisper model variant for local STT: kotoba-v2.0 (Japanese-optimized) or large-v3-turbo (multilingual) */
  whisperVariant: string
  /** Moonshine model variant for local STT: tiny (fastest) or base (recommended) */
  moonshineVariant: string
  /** Sherpa-ONNX model key: whisper-tiny, whisper-base, sensevoice-small, paraformer-zh */
  sherpaOnnxModel: string
  /** Source language: 'auto' for auto-detection or a specific language code */
  sourceLanguage: SourceLanguage
  /** Target language for translation output */
  targetLanguage: Language
  /** WebSocket port for Chrome extension audio server (default 9876) */
  wsAudioPort: number
  /** Enable DeepFilterNet3 noise suppression for cleaner STT input (#313) */
  noiseSuppressionEnabled: boolean
  /** Streaming chunk interval in ms (default 1000, range 500-3000) */
  streamingIntervalMs: number
  /** Show confidence-based styling on subtitle text (opacity/italic for low-confidence) */
  showConfidenceIndicator: boolean
  /** Audio source: microphone only, system audio (loopback), both mixed, or a livestream link */
  audioSource: 'microphone' | 'system' | 'both' | 'stream'
  /** Last livestream link. A channel's link stays valid for its next broadcast. */
  liveStreamUrl: string
  /** Opt-in Windows playback input. Empty uses display loopback. */
  systemLoopbackDeviceId: string
  /** Whether the user has completed the Quick Start onboarding (#510) */
  hasCompletedSetup: boolean
  /** Enable text-to-speech for translated output (#508) */
  ttsEnabled: boolean
  /** TTS voice ID (e.g. 'af_heart', 'jf_alpha') */
  ttsVoice: string
  /** TTS output device ID (empty = default output) */
  ttsOutputDevice: string
  /** TTS playback volume (0.0-1.0) */
  ttsVolume: number
  /** Enable virtual mic output for meeting translation sharing (#515) */
  virtualMicEnabled: boolean
  /** PortAudio device ID for virtual mic output (#515) */
  virtualMicDeviceId: number
  /** Enable draft STT (Moonshine Tiny JA) for fast interim results (#536) */
  draftSttEnabled: boolean
  /** Opt-in anonymous telemetry consent (#519) */
  telemetryConsent: boolean
  /** Whether the telemetry consent dialog has been shown */
  telemetryConsentShown: boolean
  /** Enable speaker diarization via FluidAudio for multi-speaker identification (#549) */
  speakerDiarizationEnabled: boolean
  /** Enable adaptive quality routing between fast and quality translation engines (#547) */
  gerEnabled: boolean
  adaptiveRoutingEnabled: boolean
  /** Adaptive routing: token count below this → fast engine only (default 10) */
  adaptiveRoutingShortThreshold: number
  /** Adaptive routing: token count above this → quality engine (default 50) */
  adaptiveRoutingLongThreshold: number
  /** Adaptive routing: quality engine ID (default 'hunyuan-mt') */
  adaptiveRoutingQualityEngine: string
  /** History of user corrections for mistranslations (#590) */
  correctionHistory: CorrectionEntry[]
  /** Whether this is a fresh install (never completed first pipeline start) (#575) */
  isFirstRun: boolean
  /** Background model download status for onboarding (#575) */
  onboardingModelStatus: 'idle' | 'downloading' | 'completed' | 'failed'
  /** Download progress percentage (0-100) for onboarding model (#575) */
  onboardingDownloadProgress: number
  /** Preferred local translation engine to switch to after download (#575) */
  preferredLocalEngine: string
  /** Current model quality tier in use: 1=basic (fast-start), 2=full-quality (#694) */
  activeModelTier: 1 | 2 | null
  /** Update feed to follow. Beta includes prereleases; stable ignores them. */
  updateChannel: 'stable' | 'beta'
}

export const store = new Store<AppSettings>({
  encryptionKey: 'live-translate-v1',
  defaults: {
    translationEnabled: true,
    obsCaptionMode: 'off',
    obsCaptionTimeout: 0,
    obsCaptionTransport: 'file',
    obsCaptionSource: '',
    speechToneMode: 'off',
    hasCompletedSetup: false,
    translationEngine: companionLaunch ? 'offline-plamo3' : 'auto',
    googleApiKey: '',
    microsoftApiKey: '',
    microsoftRegion: '',
    deeplApiKey: '',
    geminiApiKey: '',
    openaiApiKey: '',
    geminiLiveApiKey: '',
    cloudRealtimeEnabled: false,
    geminiLiveEnabled: false,
    speechSelections: {},
    sttEngine: process.platform === 'darwin' && process.arch === 'arm64' ? 'mlx-whisper' : 'whisper-local',
    selectedMicrophone: '',
    selectedDisplay: 0,
    subtitlePositions: {},
    quotaTracking: {},
    activeSession: null,
    obsHideDesktopOverlay: false,
    subtitleSettings: {
      // The same look as the browser extension's captions.
      fontSize: 22,
      sourceFont: 'auto',
      translatedFont: 'auto',
      sourceTextColor: '#ffffff',
      translatedTextColor: '#ffffff',
      backgroundOpacity: 60,
      backgroundColor: '#000000',
      captionOpacity: 100,
      showOutline: true,
      outlineColor: '#000000',
      outlineWidth: 1,
      position: 'bottom',
      lowPowerRendering: process.platform === 'win32',
      hideOnHover: false,
      accessibility: {
        highContrast: false,
        dyslexiaFont: false,
        reducedMotion: false,
        letterSpacing: 0,
        wordSpacing: 0
      }
    },
    sessionLogs: [],
    slmKvCacheQuant: true,
    slmModelSize: '4b',
    glossaryTerms: [],
    orgGlossaryTerms: [],
    slmSpeculativeDecoding: false,
    simulMtEnabled: true,
    simulMtWaitK: 2,
    draftTranslationEngine: 'offline-plamo3',
    whisperVariant: 'kotoba-v2.0',
    moonshineVariant: 'base',
    sherpaOnnxModel: 'whisper-base',
    sourceLanguage: companionLaunch ? 'ja' : 'auto',
    targetLanguage: companionLaunch ? 'zh' : 'en',
    wsAudioPort: DEFAULT_WS_PORT,
    noiseSuppressionEnabled: false,
    streamingIntervalMs: 800,
    showConfidenceIndicator: true,
    audioSource: 'microphone',
    liveStreamUrl: '',
    systemLoopbackDeviceId: '',
    ttsEnabled: false,
    ttsVoice: 'auto',
    ttsOutputDevice: '',
    ttsVolume: 0.8,
    virtualMicEnabled: false,
    virtualMicDeviceId: -1,
    draftSttEnabled: false,
    telemetryConsent: false,
    telemetryConsentShown: false,
    speakerDiarizationEnabled: false,
    gerEnabled: false,
    adaptiveRoutingEnabled: false,
    adaptiveRoutingShortThreshold: 10,
    adaptiveRoutingLongThreshold: 50,
    adaptiveRoutingQualityEngine: 'hunyuan-mt',
    correctionHistory: [],
    isFirstRun: true,
    onboardingModelStatus: 'idle',
    onboardingDownloadProgress: 0,
    preferredLocalEngine: 'offline-plamo3',
    activeModelTier: null,
    updateChannel: 'beta'
  }
})
