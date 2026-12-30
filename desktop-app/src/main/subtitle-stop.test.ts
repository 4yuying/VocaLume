import { expect, it, vi } from 'vitest'
import type { AppContext } from './app-context'
import { clearOverlayOnIdle, sendOverlayCaption } from './subtitle-delivery'

it('keeps the overlay through recovery but clears the old session and its pending activity on stop', () => {
  vi.useFakeTimers()
  try {
    const events: string[] = []
    const pipeline: { sessionStartTime: number | null } = { sessionStartTime: 100 }
    const webContents = { send: (channel: string) => events.push(channel) }
    const ctx = { pipeline, subtitleWindow: { isDestroyed: () => false, webContents } } as unknown as AppContext
    const cue = {
      sourceText: '朝です', translatedText: '早上了', sourceLanguage: 'ja', targetLanguage: 'zh', timestamp: 101
    } as const
    const publish = () => sendOverlayCaption(ctx, 'translation-result', cue)
    publish()
    clearOverlayOnIdle(ctx)
    expect(events).toEqual(['translation-result'])

    publish() // Duplicate activity is waiting for its short coalescing timer.
    pipeline.sessionStartTime = null
    clearOverlayOnIdle(ctx)
    vi.advanceTimersByTime(150)
    expect(events).toEqual(['translation-result', 'subtitle-clear'])

    publish()
    expect(events).toEqual(['translation-result', 'subtitle-clear', 'translation-result'])
  } finally {
    vi.useRealTimers()
  }
})
