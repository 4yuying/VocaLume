import { expect, it, vi } from 'vitest'
import { TranslationRequestCache } from './translation-request-cache'

function deferred() {
  let finish!: (value: string) => void
  const pending = new Promise<string>(resolve => { finish = resolve })
  return { pending, finish }
}

it('shares a single failure, accepts a fresh retry and keeps a different reference separate', async () => {
  const cache = new TranslationRequestCache()
  const signal = new AbortController().signal
  const bad = vi.fn(async () => { throw new Error('rejected output') })
  const first = cache.run('ref-A', bad, signal)
  const second = cache.run('ref-A', bad, signal)
  expect((await Promise.allSettled([first, second])).map(r => r.status)).toEqual(['rejected','rejected'])
  expect(bad).toHaveBeenCalledTimes(1)
  const good = vi.fn(async () => '新結果')
  expect(await cache.run('ref-A', good, signal)).toBe('新結果')
  expect(await cache.run('ref-A', good, signal)).toBe('新結果')
  expect(good).toHaveBeenCalledTimes(1)
  expect(await cache.run('ref-B', async () => '另一處', signal)).toBe('另一處')
})

it('keeps shared inference alive until the last caller cancels', async () => {
  const cache = new TranslationRequestCache()
  const first = new AbortController(), second = new AbortController()
  const old = deferred()
  let shared!: AbortSignal
  const task = vi.fn((signal: AbortSignal) => { shared = signal; return old.pending })
  const a = cache.run('p', task, first.signal)
  const b = cache.run('p', task, second.signal)
  first.abort(new Error('first left'))
  await expect(a).rejects.toThrow('first left')
  expect(shared.aborted).toBe(false)
  second.abort(new Error('second left'))
  expect(shared.aborted).toBe(true)
  const signal = new AbortController().signal
  const fresh = cache.run('p', async () => '新譯', signal)
  await expect(b).rejects.toThrow('second left')
  expect(await fresh).toBe('新譯')
  old.finish('過期')
  await old.pending
  expect(await cache.run('p', task, signal)).toBe('新譯')
  expect(task).toHaveBeenCalledTimes(1)
})
