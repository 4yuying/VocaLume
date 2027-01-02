import { afterEach, expect, it, vi } from 'vitest'
import { watchSessionDuration } from './session-duration'

afterEach(() => { vi.useRealTimers() })

it('pauses the duration label while hidden and resumes at the original second boundary', () => {
  vi.useFakeTimers()
  const doc = Object.assign(new EventTarget(), { hidden: false })
  const publish = vi.fn()
  const stop = watchSessionDuration(doc, Date.now(), publish)
  vi.advanceTimersByTime(999)
  expect(publish).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(publish).toHaveBeenLastCalledWith('0:01')
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(3598750)
  expect(publish).toHaveBeenCalledOnce()
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  expect(publish).toHaveBeenLastCalledWith('59:59')
  vi.advanceTimersByTime(250)
  expect(publish).toHaveBeenLastCalledWith('1:00:00')
  stop()
  doc.dispatchEvent(new Event('visibilitychange'))
  expect(vi.getTimerCount()).toBe(0)
  expect(publish).toHaveBeenCalledTimes(3)
})

it('starts with no timer for a hidden document and releases the clock on unmount', () => {
  vi.useFakeTimers()
  const doc = Object.assign(new EventTarget(), { hidden: true })
  const publish = vi.fn()
  const stop = watchSessionDuration(doc, Date.now() - 65000, publish)
  expect(vi.getTimerCount()).toBe(0)
  expect(publish).not.toHaveBeenCalled()
  stop()
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  expect(publish).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('clears the old label when a clock adjustment returns to the first second', () => {
  vi.useFakeTimers()
  const doc = Object.assign(new EventTarget(), { hidden: false })
  const startedAt = Date.now()
  const publish = vi.fn()
  const stop = watchSessionDuration(doc, startedAt, publish)
  vi.advanceTimersByTime(1000)
  expect(publish).toHaveBeenLastCalledWith('0:01')
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  vi.setSystemTime(startedAt + 500)
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  expect(publish).toHaveBeenLastCalledWith('')
  vi.advanceTimersByTime(500)
  expect(publish).toHaveBeenLastCalledWith('0:01')
  stop()
})
