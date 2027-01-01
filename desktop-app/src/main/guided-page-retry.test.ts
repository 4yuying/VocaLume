import { afterEach, expect, it, vi } from 'vitest'
import { GuidedPageRetry } from './guided-page-retry'

afterEach(() => { vi.useRealTimers() })

it.each([
  [0, false, true, 0], [179, false, true, 0], [180, true, false, 62],
  [250, false, false, 0], [250, true, true, 62], [256, false, true, 62],
  [340, true, false, 62], [341, false, true, 0]
] as const)('infers only a short guided pair %i %s %s', (interval, first, second, delay) => {
  const reader = new GuidedPageRetry()
  reader.preview(100, 1, first)
  expect(reader.waitMs(150, 1, 500)).toBe(0)
  reader.preview(100 + interval, 1, second)
  expect(reader.waitMs(50 + 2 * interval, 1, 500)).toBe(delay)
})

it('cannot borrow time from another session or extend an expiring request', () => {
  const reader = new GuidedPageRetry()
  reader.preview(0, 2, false)
  reader.preview(256, 2, true)
  expect(reader.waitMs(255, 2, 600)).toBe(0)
  expect(reader.waitMs(401, 2, 600)).toBe(0)
  expect(reader.waitMs(402, 2, 500)).toBe(122)
  expect(reader.waitMs(402, 2, 499)).toBe(0)
  expect(reader.waitMs(402, 3, 500)).toBe(0)
  expect(reader.waitMs(512, 2, 500)).toBe(12)
  expect(reader.waitMs(513, 2, 500)).toBe(0)
  reader.preview(512, 3, false)
  expect(reader.waitMs(750, 3, 500)).toBe(0)
  reader.preview(762, 3, true)
  reader.arrive(true)
  expect(reader.waitMs(1000, 3, 500)).toBe(0)
})

it.each(['timeout', 'audio', 'abort', 'control'])('resumes once on %s with no leaked timer', reason => {
  vi.useFakeTimers()
  const reader = new GuidedPageRetry()
  reader.preview(0, 1, true)
  reader.preview(220, 1, false)
  const resume = vi.fn(), other = vi.fn()
  const gate = new AbortController()
  reader.outsideQueue(122, gate.signal, resume)
  expect(reader.waitMs(400, 1, 500)).toBe(0)
  reader.outsideQueue(80, gate.signal, other)
  expect(other).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(121)
  expect(resume).not.toHaveBeenCalled()
  if (reason === 'timeout') vi.advanceTimersByTime(1)
  else if (reason === 'abort') gate.abort()
  else reader.arrive(reason === 'control')
  expect(resume).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
  expect(reader.waitMs(400, 1, 500)).toBe(reason === 'control' ? 0 : 52)
  gate.abort()
  reader.arrive(true)
  vi.advanceTimersByTime(500)
  expect(resume).toHaveBeenCalledOnce()
  expect(other).toHaveBeenCalledOnce()
})

it('never waits after cancellation or with an out-of-range delay', () => {
  vi.useFakeTimers()
  const reader = new GuidedPageRetry()
  const resume = vi.fn(), gate = new AbortController()
  reader.outsideQueue(123, gate.signal, resume)
  reader.outsideQueue(0, gate.signal, resume)
  gate.abort()
  reader.outsideQueue(10, gate.signal, resume)
  expect(resume).toHaveBeenCalledTimes(3)
  expect(vi.getTimerCount()).toBe(0)
})
