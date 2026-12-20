import { expect, it, vi } from 'vitest'
import type { TranslationResult } from '../engines/types'
import type { AppContext } from './app-context'
import { beginOverlayStartup, clearOverlayCaptions, discardPendingOverlay, overlayReady, sendOverlayCaption } from './subtitle-delivery'

const caption: TranslationResult = {
  sourceText: 'こんにちは', translatedText: '你好', timestamp: 1,
  sourceLanguage: 'ja', targetLanguage: 'zh'
}

it('coalesces duplicate drawing but preserves the last activity time and changed text', () => {
  vi.useFakeTimers()
  try {
    const send = vi.fn()
    const ctx = { subtitleWindow: { isDestroyed: () => false, webContents: { send } } } as unknown as AppContext
    sendOverlayCaption(ctx, 'interim-result', caption)
    vi.advanceTimersByTime(20)
    sendOverlayCaption(ctx, 'interim-result', { ...caption, timestamp: 2 })
    vi.advanceTimersByTime(30)
    sendOverlayCaption(ctx, 'interim-result', { ...caption, timestamp: 3 })
    const lastActivity = Date.now()
    vi.advanceTimersByTime(100)
    expect(send.mock.calls).toEqual([['interim-result', caption], ['subtitle-activity', lastActivity]])
    const revised = { ...caption, translatedText: '您好' }
    sendOverlayCaption(ctx, 'interim-result', revised)
    expect(send).toHaveBeenLastCalledWith('interim-result', revised)
    vi.advanceTimersByTime(4100)
    sendOverlayCaption(ctx, 'interim-result', revised)
    expect(send).toHaveBeenCalledTimes(4)
  } finally {
    vi.useRealTimers()
  }
})

it('does not deliver to the old desktop overlay during browser capture or after replacement', () => {
  vi.useFakeTimers()
  try {
    const send = vi.fn()
    const ctx = { subtitleWindow: { isDestroyed: () => false, webContents: { send } }, extensionConnected: true } as unknown as AppContext
    sendOverlayCaption(ctx, 'translation-result', caption)
    expect(send).not.toHaveBeenCalled()
    ctx.extensionConnected = false
    sendOverlayCaption(ctx, 'translation-result', caption)
    sendOverlayCaption(ctx, 'translation-result', caption)
    ctx.subtitleWindow = null
    vi.advanceTimersByTime(100)
    expect(send).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it.skipIf(process.platform !== 'win32' && process.platform !== 'darwin')('delivers repeated words as separate completed cues', () => {
  const send = vi.fn()
  const ctx = { subtitleWindow: { isDestroyed: () => false, webContents: { send } } } as unknown as AppContext
  const repeated = { ...caption, timestamp: 2 }
  sendOverlayCaption(ctx, 'translation-result', caption)
  sendOverlayCaption(ctx, 'translation-result', repeated)
  expect(send.mock.calls).toEqual([['translation-result', caption], ['translation-result', repeated]])
})

function startingOverlay() {
  const send = vi.fn()
  const webContents = { send, mainFrame: {} }
  const ctx = { subtitleWindow: { isDestroyed: () => false, webContents } } as unknown as AppContext
  const event = { sender: webContents, senderFrame: webContents.mainFrame } as unknown as Electron.IpcMainEvent
  beginOverlayStartup(ctx.subtitleWindow!)
  return { send, ctx, event }
}

it('waits for the current subtitle main frame and sends its first final exactly once', () => {
  const { send, ctx, event } = startingOverlay()
  sendOverlayCaption(ctx, 'interim-result', { ...caption, isInterim: true })
  sendOverlayCaption(ctx, 'translation-result', caption)
  sendOverlayCaption(ctx, 'translation-result', { ...caption, timestamp: 2 })
  overlayReady(ctx, startingOverlay().event, false)
  overlayReady(ctx, { ...event, senderFrame: null } as Electron.IpcMainEvent, false)
  expect(send).not.toHaveBeenCalled()
  overlayReady(ctx, event, false)
  overlayReady(ctx, event, false)
  expect(send.mock.calls).toEqual([['translation-result', { ...caption, timestamp: 2 }]])
  sendOverlayCaption(ctx, 'translation-result', { ...caption, translatedText: '更新' })
  expect(send).toHaveBeenCalledTimes(2)
})

it('keeps four final cues in order with corrections and only the most recent preview', () => {
  const { send, ctx, event } = startingOverlay()
  for (let timestamp = 1; timestamp <= 6; timestamp++) {
    sendOverlayCaption(ctx, 'translation-result', { ...caption, sourceText: '字幕 ' + timestamp, timestamp })
  }
  sendOverlayCaption(ctx, 'translation-result', { ...caption, timestamp: 4, captionRevision: 1, translatedText: '修訂' })
  sendOverlayCaption(ctx, 'translation-result', { ...caption, timestamp: 1, captionRevision: 1 })
  for (let timestamp = 7; timestamp <= 30; timestamp++) {
    sendOverlayCaption(ctx, 'interim-result', { ...caption, timestamp, isInterim: true })
  }
  overlayReady(ctx, event, true)
  expect(send.mock.calls.map(([channel, cue]) => [channel, cue.timestamp])).toEqual([
    ['translation-result', 3], ['translation-result', 4], ['translation-result', 5], ['translation-result', 6],
    ['interim-result', 30]
  ])
  expect(send.mock.calls[1][1].translatedText).toBe('修訂')
  expect(send.mock.calls[1][1].captionRevision).toBeUndefined()
})

it('does not replay expired, stopped, cleared or browser-owned speech after startup', () => {
  vi.useFakeTimers()
  try {
    for (const reason of ['expired', 'stopped', 'cleared', 'browser', 'replaced', 'destroyed']) {
      const { send, ctx, event } = startingOverlay()
      sendOverlayCaption(ctx, 'translation-result', caption)
      if (reason === 'expired') vi.advanceTimersByTime(4000)
      if (reason === 'stopped') discardPendingOverlay(ctx)
      if (reason === 'cleared') clearOverlayCaptions(ctx)
      if (reason === 'browser') ctx.extensionConnected = true
      if (reason === 'replaced') ctx.subtitleWindow = startingOverlay().ctx.subtitleWindow
      if (reason === 'destroyed') ctx.subtitleWindow!.isDestroyed = () => true
      overlayReady(ctx, event, true)
      expect(send.mock.calls).toEqual(reason === 'cleared' ? [['subtitle-clear']] : [])
    }
  } finally {
    vi.useRealTimers()
  }
})

it.skipIf(process.platform !== 'linux')('coalesces repeated Linux finals into activity after the overlay opens', () => {
  vi.useFakeTimers()
  try {
    const { send, ctx, event } = startingOverlay()
    sendOverlayCaption(ctx, 'translation-result', caption)
    overlayReady(ctx, event, false)
    vi.advanceTimersByTime(50)
    const at = Date.now()
    sendOverlayCaption(ctx, 'translation-result', { ...caption, timestamp: 2 })
    vi.advanceTimersByTime(100)
    expect(send.mock.calls).toEqual([['translation-result', caption], ['subtitle-activity', at]])
  } finally {
    vi.useRealTimers()
  }
})
