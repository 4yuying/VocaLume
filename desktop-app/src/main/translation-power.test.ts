import { expect, it, vi } from 'vitest'
import { TranslationPower } from './translation-power'
import { CompanionScheduler } from './companion-scheduler'

it('aborts immediately, drops queued mobile, browser and audio work, and starts a fresh generation', async () => {
  const p = new TranslationPower()
  const queue = new CompanionScheduler()
  const early = p.requireEnabled()
  const releasing = Promise.withResolvers<void>()
  const blocking = queue.run(false, () => releasing.promise)
  const stale = vi.fn(async () => 'old')
  const queued = Promise.allSettled([
    queue.run(false, stale, undefined, false, early),
    queue.run(false, stale, undefined, true, early),
    queue.run(true, stale, undefined, false, early)
  ])
  p.set(false)
  expect(early.aborted).toBe(true)
  expect(() => p.requireEnabled()).toThrow('TRANSLATION_DISABLED')
  p.set(true)
  releasing.resolve()
  await blocking
  expect((await queued).every(item => item.status === 'rejected')).toBe(true)
  expect(stale).not.toHaveBeenCalled()
  expect(p.signal).not.toBe(early)
  expect(await queue.run(false, async () => 'new', undefined, false, p.requireEnabled())).toBe('new')
})

it('fails closed on a storage error and accepts an explicit retry', async () => {
  const p = new TranslationPower()
  const stop = vi.fn(async () => {})
  const failure = (): never => { throw Error('disk full') }
  await expect(p.change(false, failure, stop)).rejects.toThrow('disk full')
  expect(p.enabled).toBe(false)
  expect(stop).toHaveBeenCalledOnce()
  await expect(p.change(true, failure, stop)).rejects.toThrow('disk full')
  expect(p.enabled).toBe(false)
  const save = vi.fn()
  expect(await p.change(true, save, stop)).toBe(true)
  expect(save).toHaveBeenCalledWith(true)
  expect(p.enabled).toBe(true)
})
