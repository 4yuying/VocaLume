import { afterEach, describe, expect, it, vi } from 'vitest'
import { exportMediaSubtitles, mergeMediaCue, type MediaFileCue, type MediaTranscriptRow } from '../../media-transcript'
import { receiveMediaCues } from './media-file-delivery'

const first: MediaFileCue = {
  jobId: 'current', cueId: 1, revision: 0, sourceText: '一', translatedText: 'one',
  startSeconds: 0, endSeconds: 3, status: 'translated'
}
const final = { ...first, cueId: 2, sourceText: '二', translatedText: 'two', startSeconds: 3, endSeconds: 6 }
const complete = { processedSeconds: 6, cancelled: false, cueMessages: 2 }

function channel() {
  let listener: ((cue: MediaFileCue) => void) | undefined
  const unsubscribe = vi.fn(() => { listener = undefined })
  const subscribe = (callback: (cue: MediaFileCue) => void) => { listener = callback; return unsubscribe }
  return { push: (cue: MediaFileCue) => listener?.(cue), unsubscribe, subscribe }
}

describe('file subtitle delivery', () => {
  afterEach(() => vi.useRealTimers())

  it('keeps the final subtitle when the import reply arrives first', async () => {
    const { push, unsubscribe, subscribe } = channel()
    let rows: MediaTranscriptRow[] = []
    const done = receiveMediaCues('current', subscribe, async () => {
      push(first)
      return complete
    }, cue => { rows = mergeMediaCue(rows, 'current', cue) })
    await Promise.resolve()
    push({ ...final, jobId: 'previous' })
    expect(unsubscribe).not.toHaveBeenCalled()
    push(final)
    expect(await done).toEqual(complete)
    expect(rows).toEqual([first, final])
    for (const mode of ['source', 'translation', 'bilingual'] as const) {
      expect(exportMediaSubtitles(rows, mode)).toContain('00:00:03,000 --> 00:00:06,000')
    }
    expect(unsubscribe).toHaveBeenCalledOnce()
  })

  it('counts review revisions and preserves edits when cancelled', async () => {
    const { push, unsubscribe, subscribe } = channel()
    let rows: MediaTranscriptRow[] = [{ ...first, editedText: 'mine' }]
    const done = receiveMediaCues('current', subscribe, async () => {
      push(first)
      return { ...complete, cancelled: true }
    }, cue => { rows = mergeMediaCue(rows, 'current', cue) })
    await Promise.resolve()
    push({ ...first, revision: 1, translatedText: 'revised' })
    expect((await done).cancelled).toBe(true)
    expect(rows).toMatchObject([{ revision: 1, editedText: 'mine', translatedText: 'revised' }])
    expect(unsubscribe).toHaveBeenCalledOnce()
  })

  it('finishes empty and fully delivered imports without a timer', async () => {
    vi.useFakeTimers()
    const { push, unsubscribe, subscribe } = channel()
    await receiveMediaCues('current', subscribe, async () => ({ ...complete, cueMessages: 0 }), vi.fn())
    await receiveMediaCues('current', subscribe, async () => { push(first); push(final); return complete }, vi.fn())
    expect(vi.getTimerCount()).toBe(0)
    expect(unsubscribe).toHaveBeenCalledTimes(2)
  })

  it('reports a missing cue instead of silently claiming success, then releases the listener', async () => {
    vi.useFakeTimers()
    const { subscribe, unsubscribe } = channel()
    const failed = expect(receiveMediaCues('current', subscribe, async () => complete, vi.fn())).rejects.toThrow('subtitles')
    await vi.advanceTimersByTimeAsync(10_000)
    await failed
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('releases the listener when decoding fails', async () => {
    const { subscribe, unsubscribe } = channel()
    await expect(receiveMediaCues('current', subscribe, async () => { throw Error('decode') }, vi.fn()))
      .rejects.toThrow('decode')
    expect(unsubscribe).toHaveBeenCalledOnce()
  })
})
