import type { BrowserWindow } from 'electron'
import type { TranslationResult } from '../engines/types'
import type { AppContext } from './app-context'

type Channel = 'translation-result' | 'interim-result' | 'draft-result'
type Caption = TranslationResult & { translationFailed?: boolean }
type Queued = { channel: Channel; result: Caption; at: number }
const startup = new WeakMap<BrowserWindow, { finals: Queued[]; preview?: Queued }>()
const staleMs = 3800
const deliveries = new WeakMap<BrowserWindow, { key: string; activity: number; timer?: ReturnType<typeof setTimeout> }>()

// A BrowserWindow exists before the subtitle renderer subscribes to IPC.
// Buffer only what that window can display. Never re-publish to OBS, TTS or logs.
export function beginOverlayStartup(window: BrowserWindow): void {
  clearTimeout(deliveries.get(window)?.timer)
  deliveries.delete(window)
  startup.set(window, { finals: [] })
}

export function discardPendingOverlay(ctx: AppContext): void {
  const window = ctx.subtitleWindow
  if (window && startup.has(window)) startup.set(window, { finals: [] })
}

export function overlayReady(ctx: AppContext, event: Electron.IpcMainEvent, recordMode: boolean): void {
  const window = ctx.subtitleWindow
  if (!window || window.isDestroyed() || event.sender !== window.webContents ||
      !event.senderFrame || event.senderFrame !== window.webContents.mainFrame) return
  const pending = startup.get(window)
  if (!pending) return
  startup.delete(window)
  if (ctx.extensionConnected) return
  const now = Date.now()
  const cues = recordMode ? pending.finals : pending.finals.slice(-1)
  if (pending.preview) cues.push(pending.preview)
  for (const { channel, result, at } of cues) {
    if (now - at < staleMs) sendOverlayCaption(ctx, channel, result)
  }
}

export function clearOverlayOnIdle(ctx: AppContext): void {
  // Recovery briefly enters idle without ending the current session.
  if (ctx.pipeline?.sessionStartTime === null) clearOverlayCaptions(ctx)
}

export function clearOverlayCaptions(ctx: AppContext): void {
  const window = ctx.subtitleWindow
  if (!window || window.isDestroyed()) return
  clearTimeout(deliveries.get(window)?.timer)
  deliveries.delete(window)
  discardPendingOverlay(ctx)
  window.webContents.send('subtitle-clear')
}

export function sendOverlayCaption(ctx: AppContext, channel: Channel, result: Caption): void {
  const window = ctx.subtitleWindow
  if (!window || window.isDestroyed() || ctx.extensionConnected || !result.sourceText?.trim()) return
  const pending = startup.get(window)
  if (pending) {
    const cue = { channel, result, at: Date.now() }
    if (channel !== 'translation-result' || result.isInterim) {
      pending.preview = cue
    } else if (result.captionRevision) {
      // A correction updates a queued final in place. The renderer has not
      // seen the original, so deliver the corrected text as its first version.
      const prior = pending.finals.find(item => item.result.timestamp === result.timestamp)
      if (prior) prior.result = { ...prior.result, ...result, captionRevision: undefined }
    } else {
      pending.preview = undefined
      pending.finals = [...pending.finals.filter(item => item.result.timestamp !== result.timestamp).slice(-3), cue]
    }
    return
  }
  // A repeated phrase is a new group when it has its own completed cue.
  const distinguishCompletedCues = (process.platform === 'win32' || process.platform === 'darwin') && channel === 'translation-result'
  const key = JSON.stringify([
    channel, distinguishCompletedCues ? result.timestamp : null,
    result.confirmedText ?? result.sourceText, result.interimText ?? '',
    result.translatedText, result.translationFailed, result.confidence,
    result.tokenConfidences, result.speakerLabel, result.speakerIndex
  ])
  const activity = Date.now()
  const last = deliveries.get(window)
  if (last?.key === key && activity - last.activity < staleMs) {
    last.activity = activity
    last.timer ??= setTimeout(() => {
      last.timer = undefined
      if (ctx.subtitleWindow === window && !window.isDestroyed() && !ctx.extensionConnected) {
        window.webContents.send('subtitle-activity', last.activity)
      }
    }, 100)
    return
  }
  clearTimeout(last?.timer)
  deliveries.set(window, { key, activity })
  window.webContents.send(channel, distinguishCompletedCues && ctx.pipeline?.liveDialogueActive
    ? { ...result, liveDialogue: true } : result)
}
