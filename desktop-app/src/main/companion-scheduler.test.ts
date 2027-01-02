import { afterEach, expect, it, vi } from 'vitest'
import { CompanionScheduler, shortPagePair } from './companion-scheduler'

it('accepts exactly two complete short lines without changing their spelling', () => {
  expect(shortPagePair('One short line.\nAnd another.')).toBe(true)
  expect(shortPagePair('行'.repeat(149) + '\n' + '文'.repeat(149))).toBe(true)
  for (const text of [null, 'one', 'one\n', 'one\ntwo\nthree', 'a\r\nb', ' a\nb', 'a\n b', 'a\nb ',
    'a\n<b>', 'a\nb\t.', 'a\n.\u2028b', 'a\n' + 'x'.repeat(150)]) expect(shortPagePair(text)).toBe(false)
})

it.each(['match', 'other page', 'stale lead', 'stale peer', 'retiring', 'audio', 'selection', 'cancel', 'unmarked', 'older', 'global'])(
  'admits at most the next live packet without delaying an unrelated turn (%s)', async mode => {
    const queue = new CompanionScheduler()
    const order: string[] = []
    const gate = Promise.withResolvers<void>()
    const turn = { scope: 'one', ready: () => mode !== 'stale lead' }
    const controller = new AbortController()
    const leader = queue.run(false, async signal => {
      await gate.promise
      const preempt = AbortSignal.any([signal, controller.signal])
      const peer = queue.joinLivePage(preempt)
      expect(queue.joinLivePage(preempt)).toBeUndefined()
      order.push('lead')
      await peer
    }, undefined, false, undefined, undefined, turn)
    const jobs = [leader]
    if (mode === 'older') jobs.push(queue.run(false, async () => { order.push('older') }))
    const cancel = new AbortController()
    const request = queue.run(false, async (_signal, joined) => {
      order.push(joined ? 'joined' : 'serial')
    }, undefined, false, cancel.signal, undefined, mode === 'unmarked' ? undefined : {
      scope: mode === 'other page' ? 'two' : 'one',
      ready: () => { if (mode === 'retiring') throw new Error('retiring'); return mode !== 'stale peer' }
    })
    if (mode === 'cancel') {
      cancel.abort()
      await expect(request).rejects.toBe(cancel.signal.reason)
    } else jobs.push(request)
    if (mode === 'match') jobs.push(queue.run(false, async (_signal, joined) => {
      order.push(joined ? 'extra' : 'last')
    }, undefined, false, undefined, undefined, turn))
    if (mode === 'global') controller.abort()
    if (mode === 'audio' || mode === 'selection') jobs.push(queue.run(mode === 'audio', async () => { order.push(mode) }, undefined, mode === 'selection'))
    gate.resolve()
    await Promise.all([...jobs, queue.idle()])
    const ahead = ['audio', 'selection', 'older'].includes(mode) ? [mode] : []
    expect(order).toEqual(mode === 'match' ? ['joined', 'lead', 'last'] :
      mode === 'cancel' ? ['lead'] : ['lead', ...ahead, 'serial'])
  }
)

it('preempts two live packets before audio and drains both even if one fails', async () => {
  const queue = new CompanionScheduler()
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const turn = { scope: 'one', ready: () => true }
  const order: string[] = []
  const lead = queue.run(false, async signal => {
    await Promise.resolve()
    signal.addEventListener('abort', () => order.push('lead'))
    const peer = queue.joinLivePage(signal)
    started.resolve()
    await peer
    return 'done'
  }, undefined, false, undefined, undefined, turn)
  const other = queue.run(false, async signal => {
    signal.addEventListener('abort', () => order.push('peer'))
    await release.promise
    signal.throwIfAborted()
  }, undefined, false, undefined, undefined, turn).catch(error => error.message)
  await started.promise
  const audio = queue.run(true, async () => { order.push('audio') })
  expect(order).toEqual(['lead', 'peer'])
  release.resolve()
  await expect(lead).resolves.toBe('done')
  await expect(other).resolves.toBe('Preempted by live audio')
  await Promise.all([audio, queue.idle()])
  expect(order).toEqual(['lead', 'peer', 'audio'])
})

it('keeps inference serial while queued audio passes page text in FIFO order', async () => {
  const queue = new CompanionScheduler()
  const order: string[] = []
  let release!: () => void
  const active = queue.run(false, () => new Promise<void>(resolve => { release = resolve }))
  const text = queue.run(false, async () => { order.push('text') })
  const audio1 = queue.run(true, async () => { order.push('audio1') })
  const audio2 = queue.run(true, async () => { order.push('audio2') })
  expect(order).toEqual([])
  release()
  await Promise.all([active, text, audio1, audio2])
  expect(order).toEqual(['audio1', 'audio2', 'text'])
})

it.each([true, false])('rejects cancelled work without preempting the active page (audio %s)', async audio => {
  const queue = new CompanionScheduler()
  const order: string[] = []
  let release!: () => void
  const active = queue.run(false, async signal => {
    await new Promise<void>(resolve => { release = resolve })
    return signal.aborted
  })
  const page = queue.run(false, async () => order.push('page'))
  const selection = queue.run(false, async () => order.push('selection'), undefined, true)
  const cancelled = new AbortController(), promoted = new AbortController()
  cancelled.abort(new Error('disabled'))
  if (!audio) promoted.abort()
  const skipped = queue.run(audio, async () => order.push('skipped'), promoted.signal, false, cancelled.signal)
  await expect(skipped).rejects.toBe(cancelled.signal.reason)
  release()
  await expect(active).resolves.toBe(false)
  await Promise.all([page, selection, queue.idle()])
  expect(order).toEqual(['selection', 'page'])
})

it('does not starve text under sustained audio, and recovers from failed work', async () => {
  const queue = new CompanionScheduler()
  const order: string[] = []
  let release!: () => void
  const active = queue.run(false, () => new Promise<void>(resolve => { release = resolve }))
  const tasks = Array.from({length: 16}, (_, n) => queue.run(true, async () => { order.push('audio' + n) }))
  tasks.push(queue.run(false, async () => { order.push('text') }))
  const failure = queue.run(false, async () => { throw new Error('expected') }).catch(error => error.message)
  let idle = false
  const drained = queue.idle().then(() => { idle = true })
  expect(idle).toBe(false)
  release()
  await Promise.all([active, ...tasks, drained])
  expect(order.indexOf('text')).toBe(12)
  expect(await failure).toBe('expected')
  await queue.run(true, async () => { order.push('recovered') })
  expect(order.at(-1)).toBe('recovered')
  expect(idle).toBe(true)
})

it('reserves audio, promotes selected text, and gives documents a turn after three interactions', async () => {
  const queue = new CompanionScheduler()
  const order: string[] = []
  let release!: () => void
  const active = queue.run(false, () => new Promise<void>(resolve => { release = resolve }))
  const batch = queue.run(false, async () => order.push('page'))
  const selections = [1,2,3,4].map(i => queue.run(false, async () => order.push('selection' + i), undefined, true))
  const audio = queue.run(true, async () => order.push('audio'))
  release()
  await Promise.all([active, batch, audio, ...selections, queue.idle()])
  expect(order).toEqual(['audio', 'selection1', 'selection2', 'selection3', 'page', 'selection4'])
})

it.each(['same page', 'other page', 'older retry', 'first stale', 'retry stale', 'retired', 'more ahead', 'unmarked', 'selection', 'audio', 'cancel'])(
  'restores a short read only across its fresh neighbour after a final (%s)', async mode => {
    const queue = new CompanionScheduler()
    const order: string[] = []
    const gate = Promise.withResolvers<void>()
    const fresh = { scope: 'page', retry: mode === 'older retry', restored: false, current: () => {
      if (mode === 'retired') throw new Error('retired')
      return mode !== 'first stale'
    } }
    const retry = { scope: mode === 'other page' ? 'other' : 'page', retry: true, restored: false, current: () => mode !== 'retry stale' }
    const complete = queue.run(true, async () => {
      await gate.promise
      order.push('final')
      queue.restorePage(retry)
      queue.restorePage(retry)
    })
    const jobs = [complete]
    const append = (label: string) => async (): Promise<void> => { order.push(label) }
    if (mode === 'more ahead') jobs.push(queue.run(false, append('extra'), undefined, false, undefined, undefined, fresh))
    jobs.push(queue.run(false, append('fresh'), undefined, false, undefined, undefined, mode === 'unmarked' ? undefined : fresh))
    const cancel = new AbortController()
    const resumed = queue.run(false, append('retry'), undefined, false, cancel.signal, undefined, retry)
    if (mode === 'cancel') {
      cancel.abort(new Error('cancel'))
      await expect(resumed).rejects.toBe(cancel.signal.reason)
    } else jobs.push(resumed)
    if (mode === 'selection' || mode === 'audio') jobs.push(queue.run(mode === 'audio', append(mode), undefined, mode === 'selection'))
    gate.resolve()
    await Promise.all([...jobs, queue.idle()])
    const first = mode === 'selection' || mode === 'audio' ? [mode] : mode === 'more ahead' ? ['extra'] : []
    const rest = mode === 'same page' ? ['retry', 'fresh'] : mode === 'cancel' ? ['fresh'] : ['fresh', 'retry']
    expect(order).toEqual(['final', ...first, ...rest])
    expect(retry.restored).toBe(mode === 'same page')
  }
)

afterEach(() => { vi.useRealTimers() })

function finishingPage() {
  vi.useFakeTimers()
  const queue = new CompanionScheduler(), release = Promise.withResolvers<void>()
  const promote = new AbortController()
  const order: string[] = []
  let active!: AbortSignal
  const page = queue.run(false, async signal => {
    active = signal
    signal.addEventListener('abort', () => order.push('cut'))
    await release.promise
    order.push('done')
  }, promote.signal)
  const offer = (signal: AbortSignal, cancel?: AbortSignal) => queue.run(true,
    async () => { order.push('audio') }, undefined, false, cancel, undefined, undefined, signal)
  return { queue, release, promote, page, active, offer, order }
}

it.each([0, 17, 63])('starts audio as soon as the page finishes after %i ms', async ms => {
  const { queue, release, page, active, offer, order } = finishingPage()
  const next = queue.run(false, async signal => {
    order.push('next')
    vi.advanceTimersByTime(64)
    expect(signal.aborted).toBe(false)
  })
  const audio = offer(active)
  const start = Date.now()
  vi.advanceTimersByTime(ms)
  release.resolve()
  await Promise.all([page, audio, next, queue.idle()])
  expect(order).toEqual(['done', 'audio', 'next'])
  expect(Date.now() - start).toBe(ms + 64)
  expect(vi.getTimerCount()).toBe(0)
})

it('preempts at 64 ms and still drains the active task before audio', async () => {
  const { queue, release, page, active, offer, order } = finishingPage()
  const audio = offer(active)
  vi.advanceTimersByTime(63)
  expect(active.aborted).toBe(false)
  vi.advanceTimersByTime(1)
  expect(active.reason.message).toBe('Preempted by live audio')
  expect(order).toEqual(['cut'])
  release.resolve()
  await Promise.all([page, audio, queue.idle()])
  expect(order).toEqual(['cut', 'done', 'audio'])
})

it.each(['other', 'derived', 'already aborted', 'initial promotion'])(
  'requires the exact live preemption signal on a direct high request (%s)', async mode => {
    const { queue, release, page, active, offer, order } = finishingPage()
    const stopped = new Error('stopped')
    if (mode === 'already aborted') queue.preemptActive(stopped)
    const audio = mode === 'initial promotion'
      ? queue.run(false, async () => { order.push('audio') }, AbortSignal.abort(), false, undefined, undefined, undefined, active)
      : offer(mode === 'derived' ? AbortSignal.any([active]) : mode === 'other' ? new AbortController().signal : active)
    expect(active.aborted).toBe(true)
    if (mode === 'already aborted') expect(active.reason).toBe(stopped)
    expect(vi.getTimerCount()).toBe(0)
    release.resolve()
    await Promise.all([page, audio, queue.idle()])
    expect(order).toEqual(['cut', 'done', 'audio'])
  }
)

it.each(['later high', 'later offer', 'promotion', 'control'])(
  'immediately cuts short an offered finish on %s', async mode => {
    const { queue, release, page, active, offer, order } = finishingPage()
    const audio = offer(active)
    vi.advanceTimersByTime(19)
    const control = new Error('stop')
    const promote = new AbortController()
    const second = mode === 'later offer' ? offer(active) : mode === 'control' ? queue.preemptActive(control) :
      queue.run(mode === 'later high', async () => { order.push('second') }, promote.signal)
    if (mode === 'promotion') promote.abort()
    expect(active.aborted).toBe(true)
    if (mode === 'control') expect(active.reason).toBe(control)
    expect(vi.getTimerCount()).toBe(0)
    release.resolve()
    await Promise.all([page, audio, second, queue.idle()])
    expect(order).toEqual(['cut', 'done', 'audio', ...(mode === 'control' ? [] : [mode === 'later offer' ? 'audio' : 'second'])])
  }
)

it('withdraws cancelled audio without cutting the page or renewing its offer', async () => {
  const { queue, release, page, active, offer, order } = finishingPage()
  const cancel = new AbortController()
  const first = offer(active, cancel.signal)
  vi.advanceTimersByTime(15)
  cancel.abort()
  await expect(first).rejects.toBe(cancel.signal.reason)
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(64)
  expect(active.aborted).toBe(false)
  const audio = offer(active)
  expect(active.aborted).toBe(true)
  release.resolve()
  await Promise.all([page, audio, queue.idle()])
  expect(order).toEqual(['cut', 'done', 'audio'])
})

it('ignores pre-cancelled offers before and during a page finish', async () => {
  const { queue, release, page, active, offer, order } = finishingPage()
  const stopped = AbortSignal.abort(new Error('cancelled'))
  await expect(offer(active, stopped)).rejects.toBe(stopped.reason)
  expect(vi.getTimerCount()).toBe(0)
  const audio = offer(active)
  vi.advanceTimersByTime(42)
  await expect(offer(active, stopped)).rejects.toBe(stopped.reason)
  expect(active.aborted).toBe(false)
  vi.advanceTimersByTime(22)
  expect(active.aborted).toBe(true)
  release.resolve()
  await Promise.all([page, audio, queue.idle()])
  expect(order).toEqual(['cut', 'done', 'audio'])
})

it('never inherits a finish signal when ordinary work is later promoted', async () => {
  const { queue, release, page, active, order } = finishingPage()
  const promote = new AbortController()
  const queued = queue.run(false, async () => { order.push('promoted') }, promote.signal,
    false, undefined, undefined, undefined, active)
  expect(vi.getTimerCount()).toBe(0)
  promote.abort()
  expect(active.aborted).toBe(true)
  release.resolve()
  await Promise.all([page, queued, queue.idle()])
  expect(order).toEqual(['cut', 'done', 'promoted'])
})

it('never interrupts a page after promotion or carries its offer past idle', async () => {
  const { queue, release, page, active, offer, promote, order } = finishingPage()
  const audio = offer(active)
  promote.abort()
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(100)
  expect(active.aborted).toBe(false)
  release.resolve()
  await Promise.all([page, audio, queue.idle()])
  const gate = Promise.withResolvers<void>()
  const next = queue.run(false, async signal => { await gate.promise; return signal.aborted })
  const stale = offer(active)
  expect(vi.getTimerCount()).toBe(0)
  gate.resolve()
  await expect(next).resolves.toBe(true)
  await Promise.all([stale, queue.idle()])
  expect(order).toEqual(['done', 'audio', 'audio'])
})

it('clears a failed page offer and grants a new page its own timer', async () => {
  const { queue, release, page, active, offer } = finishingPage()
  const audio = offer(active)
  const failure = new Error('failed')
  release.reject(failure)
  await expect(page).rejects.toBe(failure)
  await Promise.all([audio, queue.idle()])
  expect(vi.getTimerCount()).toBe(0)
  const gate = Promise.withResolvers<void>()
  let current!: AbortSignal
  const next = queue.run(false, async signal => { current = signal; await gate.promise })
  const follow = offer(current)
  vi.advanceTimersByTime(63)
  expect(current.aborted).toBe(false)
  gate.resolve()
  await Promise.all([next, follow, queue.idle()])
  expect(vi.getTimerCount()).toBe(0)
})
