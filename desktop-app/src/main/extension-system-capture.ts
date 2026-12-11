import type { WebContents } from 'electron'
import type { AppContext } from './app-context'
import { syncFloatingWindow } from './floating-window'

/** How long the App's renderer gets to begin capture after the extension asks. */
export const SYSTEM_CAPTURE_START_TIMEOUT_MS = 20_000
/** How long a stop request waits for the App's capture to end. */
export const SYSTEM_CAPTURE_STOP_TIMEOUT_MS = 10_000
/** How long a newly created renderer gets to finish loading. */
export const SYSTEM_CAPTURE_LOAD_TIMEOUT_MS = 15_000
const POLL_MS = 100
/** The renderer ignores an action that arrives before its settings load, so repeat it. */
const RESEND_MS = 2_000

type Wait = (ms: number) => Promise<void>
const sleep: Wait = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Starts and stops the App's own system-audio capture on behalf of the browser
 * extension, so the extension can show captions without chrome.tabCapture.
 *
 * It drives the same renderer action as the App's global toggle-capture
 * shortcut, keeps the App's floating caption window hidden while the extension
 * shows the captions, and only stops a capture it started unless asked to stop
 * the App's capture outright (translation turned off).
 */
export class ExtensionSystemCapture {
  private owned: { seenRunning: boolean } | undefined

  constructor(private readonly ctx: AppContext, private readonly wait: Wait = sleep, private readonly now: () => number = Date.now) {}

  /** True while a capture started by this instance has not ended. */
  get active(): boolean { return !!this.owned }

  private running(): boolean { return !!this.ctx.pipelineStarting || !!this.ctx.pipeline?.active }

  /** Begin the App's system-audio capture. The caller has checked the audio source and languages. */
  async start(): Promise<void> {
    if (this.owned) return
    const window = this.ctx.openDesktopRenderer?.() ?? this.ctx.mainWindow
    if (!window || window.isDestroyed()) throw new Error('Desktop window unavailable')
    const contents = window.webContents
    if (contents.isLoading()) await this.loaded(contents)
    // A hidden renderer is throttled; capture timers must keep running.
    contents.setBackgroundThrottling(false)
    this.ctx.extensionSystemCapture = true
    this.owned = { seenRunning: false }
    syncFloatingWindow(this.ctx)
    const started = this.now()
    let sent = -Infinity
    while (!this.running()) {
      if (this.now() - started >= SYSTEM_CAPTURE_START_TIMEOUT_MS || contents.isDestroyed()) {
        this.release()
        throw new Error('Desktop audio capture did not start. Open VocaLume and check that System audio is selected.')
      }
      if (this.now() - sent >= RESEND_MS) {
        contents.send('shortcut-action', 'toggle-capture-start')
        sent = this.now()
      }
      await this.wait(POLL_MS)
    }
    this.owned.seenRunning = true
  }

  /** Stop the capture this instance started. A capture started any other way is left alone. */
  async stop(): Promise<{ stopped: boolean }> {
    if (!this.owned) return { stopped: false }
    return this.stopApp()
  }

  /** Stop the App's capture however it started: translation was turned off. */
  async stopApp(): Promise<{ stopped: boolean }> {
    const contents = this.ctx.mainWindow?.webContents
    const started = this.now()
    let sent = -Infinity
    while (this.running() && contents && !contents.isDestroyed() &&
      this.now() - started < SYSTEM_CAPTURE_STOP_TIMEOUT_MS) {
      if (this.now() - sent >= RESEND_MS) {
        contents.send('shortcut-action', 'toggle-capture-stop')
        sent = this.now()
      }
      await this.wait(POLL_MS)
    }
    const stopped = !this.running()
    this.release()
    syncFloatingWindow(this.ctx)
    return { stopped }
  }

  /**
   * The capture keeps running as the App's own session (translation on), so
   * the extension can no longer stop it; the floating window shows it unless a
   * browser displays the captions. Returns false when this did not start it.
   */
  handBack(): boolean {
    const owned = this.owned
    if (!owned || !this.running()) return false
    this.owned = undefined
    this.ctx.extensionSystemCapture = false
    // The main window may stay hidden, so capture timers keep running unthrottled.
    syncFloatingWindow(this.ctx)
    return true
  }

  /** Pipeline state changes: a capture stopped from the App itself ends ownership. */
  onState(state: string): void {
    if (state === 'idle' && this.owned?.seenRunning && !this.running()) this.release()
  }

  private release(): void {
    const owned = this.owned
    if (!owned) return
    this.owned = undefined
    this.ctx.extensionSystemCapture = false
    const contents = this.ctx.mainWindow?.webContents
    if (contents && !contents.isDestroyed()) contents.setBackgroundThrottling(true)
    syncFloatingWindow(this.ctx)
  }

  private loaded(contents: WebContents): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Desktop window did not load')), SYSTEM_CAPTURE_LOAD_TIMEOUT_MS)
      contents.once('did-finish-load', () => { clearTimeout(timer); resolve() })
    })
  }
}

