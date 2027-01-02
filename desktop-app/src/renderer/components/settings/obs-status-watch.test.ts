import { afterEach, expect, it, vi } from 'vitest'
import { retainObsStatus, watchObsStatus } from './obs-status-watch'

type Status = Awaited<ReturnType<Window['api']['obsCaptionStatus']>>
const sample: Status = {
  mode: 'source', transport: 'push', source: 'test', pushAvailable: true,
  path: '', error: '', browserUrl: '', timeoutSeconds: 0, hideDesktopOverlay: false
}

afterEach(() => { vi.useRealTimers() })

it('keeps the same snapshot only when all displayed fields are unchanged', () => {
  expect(retainObsStatus(sample, { ...sample })).toBe(sample)
  for (const change of [{ error: 'offline' }, { timeoutSeconds: 5 }, { hideDesktopOverlay: true }]) {
    const next = { ...sample, ...change }
    expect(retainObsStatus(sample, next)).toBe(next)
  }
})

it('refreshes immediately on reveal, then every 1500 ms only while visible', async () => {
  vi.useFakeTimers()
  const doc = Object.assign(new EventTarget(), { hidden: false })
  const panel = Object.assign(new EventTarget(), { ownerDocument: doc, open: false })
  const read = vi.fn(async () => sample)
  const stop = watchObsStatus(panel, read, vi.fn())
  await vi.advanceTimersByTimeAsync(6000)
  expect(read).not.toHaveBeenCalled()
  panel.open = true
  panel.dispatchEvent(new Event('toggle'))
  panel.dispatchEvent(new Event('toggle'))
  await vi.advanceTimersByTimeAsync(1499)
  expect(read).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(read).toHaveBeenCalledTimes(2)
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(6000)
  expect(read).toHaveBeenCalledTimes(2)
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  expect(read).toHaveBeenCalledTimes(3)
  panel.open = false
  panel.dispatchEvent(new Event('toggle'))
  expect(vi.getTimerCount()).toBe(0)
  stop()
  panel.open = true
  panel.dispatchEvent(new Event('toggle'))
  doc.dispatchEvent(new Event('visibilitychange'))
  expect(read).toHaveBeenCalledTimes(3)
})

it('drops stale responses across a newer result, a close and an unmount', async () => {
  vi.useFakeTimers()
  const doc = Object.assign(new EventTarget(), { hidden: false })
  const panel = Object.assign(new EventTarget(), { ownerDocument: doc, open: true })
  const replies: Array<(value: Status) => void> = []
  const publish = vi.fn()
  const stop = watchObsStatus(panel, () => new Promise<Status>(resolve => replies.push(resolve)), publish)
  await vi.advanceTimersByTimeAsync(1500)
  replies[1]!(sample)
  await Promise.resolve()
  replies[0]!({ ...sample, error: 'old' })
  await vi.advanceTimersByTimeAsync(1500)
  panel.open = false
  panel.dispatchEvent(new Event('toggle'))
  panel.open = true
  panel.dispatchEvent(new Event('toggle'))
  replies[2]!(sample)
  await Promise.resolve()
  stop()
  replies[3]!(sample)
  await Promise.resolve()
  expect(publish).toHaveBeenCalledTimes(1)
  expect(publish).toHaveBeenCalledWith(sample)
  expect(vi.getTimerCount()).toBe(0)
})
