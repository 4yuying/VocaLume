import type { BrowserWindow } from 'electron'
import type { TranslationPipeline } from '../pipeline/TranslationPipeline'
import type { TranscriptLogger } from '../logger/TranscriptLogger'
import type { WsAudioServer } from './ws-audio-server'
import type { TTSManager } from './tts-manager'
import type { VirtualMicManager } from './virtual-mic-manager'

/**
 * Shared application state accessed by all main-process modules.
 *
 * Properties are implemented as getters/setters backed by a private store
 * so that closures always read the current instance — never a stale
 * reference captured at registration time.
 */
export interface AppContext {
  /** Create the desktop UI only when explicitly requested by a background client. */
  openSettings?: () => BrowserWindow | null
  /** Prevent the desktop capture controls from interrupting an extension session. */
  extensionConnected?: boolean
  /** Create the desktop renderer without showing it, for capture started by the extension. */
  openDesktopRenderer?: () => BrowserWindow | null
  /** System-audio capture started by the extension: keep the floating caption window hidden. */
  extensionSystemCapture?: boolean
  /** Moves a browser-started system-audio capture to the App's floating window. True when it did. */
  showDesktopCaptions?: () => boolean
  /** A browser is displaying the live captions; the floating window stays hidden. */
  browserShowsCaptions?: boolean
  /** The browser showing the captions sends its video player's own sound, so the App listens to only that. */
  browserPlayerAudio?: boolean
  /** The viewer hid the floating window (toggle-overlay shortcut) for this session. */
  floatingWindowHiddenByUser?: boolean
  /** The floating window is being moved or edited (drag or edit mode), so it stays shown. */
  floatingWindowPositioning?: boolean
  /** The master subtitle-translation switch; resolves to whether the App is capturing. */
  setTranslation?: (on: boolean) => Promise<boolean>
  /** Creates the floating caption window when it does not exist yet. */
  openDesktopSubtitleWindow?: () => void
  /** Shared with the Windows native host to prevent a second live decoder. */
  liveCaptureClaimPath?: string
  pipelineStarting?: boolean
  pipelineInputOwner?: 'app' | 'extension' | 'file'
  mainWindow: BrowserWindow | null
  subtitleWindow: BrowserWindow | null
  pipeline: TranslationPipeline | null
  logger: TranscriptLogger | null
  wsAudioServer: WsAudioServer | null
  ttsManager: TTSManager | null
  virtualMicManager: VirtualMicManager | null
}

/** Backing store for AppContext getter/setter properties */
interface AppContextStore {
  mainWindow: BrowserWindow | null
  subtitleWindow: BrowserWindow | null
  pipeline: TranslationPipeline | null
  logger: TranscriptLogger | null
  wsAudioServer: WsAudioServer | null
  ttsManager: TTSManager | null
  virtualMicManager: VirtualMicManager | null
}

/**
 * Create an AppContext whose properties are getter/setter pairs.
 * This prevents stale references: even if a consumer destructures or
 * caches `ctx`, property access always reads from the backing store.
 */
export function createAppContext(): AppContext {
  const store: AppContextStore = {
    mainWindow: null,
    subtitleWindow: null,
    pipeline: null,
    logger: null,
    wsAudioServer: null,
    ttsManager: null,
    virtualMicManager: null
  }

  return Object.defineProperties({} as AppContext, {
    mainWindow: {
      get: () => store.mainWindow,
      set: (v: BrowserWindow | null) => { store.mainWindow = v },
      enumerable: true,
      configurable: false
    },
    subtitleWindow: {
      get: () => store.subtitleWindow,
      set: (v: BrowserWindow | null) => { store.subtitleWindow = v },
      enumerable: true,
      configurable: false
    },
    pipeline: {
      get: () => store.pipeline,
      set: (v: TranslationPipeline | null) => { store.pipeline = v },
      enumerable: true,
      configurable: false
    },
    logger: {
      get: () => store.logger,
      set: (v: TranscriptLogger | null) => { store.logger = v },
      enumerable: true,
      configurable: false
    },
    wsAudioServer: {
      get: () => store.wsAudioServer,
      set: (v: WsAudioServer | null) => { store.wsAudioServer = v },
      enumerable: true,
      configurable: false
    },
    ttsManager: {
      get: () => store.ttsManager,
      set: (v: TTSManager | null) => { store.ttsManager = v },
      enumerable: true,
      configurable: false
    },
    virtualMicManager: {
      get: () => store.virtualMicManager,
      set: (v: VirtualMicManager | null) => { store.virtualMicManager = v },
      enumerable: true,
      configurable: false
    }
  })
}
