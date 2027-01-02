import { expect, it, vi } from 'vitest'
import { CompanionScheduler } from './companion-scheduler'
import { PagePair } from './page-pair'
import { PageMetal, pageSupported } from './page-metal'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'

it('limits the automatic helper to supported Macs with enough memory and quantized KV', () => {
  const m = 1024 ** 3
  expect(pageSupported('darwin', 'arm64', 16 * m, true)).toBe(true)
  expect(pageSupported('darwin', 'arm64', 16 * m, true, '0')).toBe(false)
  expect(pageSupported('darwin', 'arm64', 8 * m, true)).toBe(false)
  expect(pageSupported('darwin', 'arm64', 16 * m, false)).toBe(false)
  expect(pageSupported('darwin', 'x64', 16 * m, true)).toBe(false)
  expect(pageSupported('linux', 'arm64', 16 * m, true, '1')).toBe(false)
  expect(pageSupported('win32', 'x64', 32 * m, true, '1')).toBe(false)
})

function gate() {
  let release!: () => void
  const work = new Promise<void>(resolve => { release = resolve })
  return { work, release }
}

it('starts immediately and holds at most two jobs until the last one settles', async () => {
  const q = new PagePair(), first = gate(), second = gate()
  expect(q.join('A', () => first.work)).toBeUndefined()
  const work = vi.fn(() => first.work)
  const a = q.own('A', new AbortController().signal, work)
  await Promise.resolve()
  expect(work).toHaveBeenCalledTimes(1)
  const b = q.join('A', () => second.work)
  expect(b).toBeDefined()
  expect(q.join('A', () => first.work)).toBeUndefined()
  const finished = vi.fn()
  void a.then(finished)
  first.release()
  await new Promise(resolve => setImmediate(resolve))
  expect(finished).not.toHaveBeenCalled()
  second.release()
  await Promise.all([a, b])
  expect(finished).toHaveBeenCalledOnce()
})

it.each(['other-page', 'other-direction', 'other-style', undefined])('closes admission for %s and respects priority', async other => {
  const q = new PagePair(), a = gate()
  const job = q.own('A', new AbortController().signal, () => a.work)
  expect(q.join(other, () => a.work)).toBeUndefined()
  expect(q.join('A', () => a.work)).toBeUndefined()
  a.release()
  await job
})

it('does not reuse rejected jobs, admit work after cancellation or break the next group', async () => {
  const q = new PagePair(), a = gate(), signal = new AbortController()
  const lead = q.own('A', signal.signal, () => a.work)
  const second = q.join('A', async () => { throw Error('failed') })
  await expect(second).rejects.toThrow('failed')
  signal.abort()
  expect(q.join('A', () => a.work)).toBeUndefined()
  a.release()
  await lead
  await expect(q.own('B', new AbortController().signal, async () => 'new')).resolves.toBe('new')
})

function testPipe() {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    kill: vi.fn(() => { queueMicrotask(() => child.emit('close')); return true }) })
  const decoder = Reflect.construct(PageMetal, [child]) as PageMetal
  const emit = (id: number, text: string) => child.stdout.write(id + ' t' + Buffer.from(text).toString('base64') + '\n')
  return { child, decoder, emit }
}

it('keeps partials, late chunks, cancellation, full results and next request isolated', async () => {
  const { child, decoder, emit } = testPipe()
  const first = new AbortController(), progress = vi.fn()
  const a = decoder.exchange(['A'], 64, first.signal, progress)
  const b = decoder.exchange(['B'], 64)
  emit(2, '乙')
  emit(1, '甲')
  first.abort()
  emit(1, '晚')
  child.stdout.write('1 cancelled\n')
  await expect(a).rejects.toThrow()
  expect(progress.mock.calls).toEqual([['甲']])
  const c = decoder.exchange(['C'], 64)
  emit(1, '遲到')
  emit(3, '丙')
  emit(2, '完成')
  child.stdout.write('3 done\n2 done\n')
  await expect(Promise.all([b,c])).resolves.toEqual(['乙完成', '丙'])
  child.emit('close')
})

it('retires a hung helper and rejects every outstanding request without accepting partials', async () => {
  vi.useFakeTimers()
  try {
    const { decoder, child, emit } = testPipe()
    const results = Promise.allSettled([decoder.exchange(['A'], 64), decoder.exchange(['B'], 64)])
    emit(1,'未完')
    await vi.advanceTimersByTimeAsync(15001)
    expect((await results).map(r => r.status)).toEqual(['rejected','rejected'])
    expect(decoder.unavailable).toBe(true)
    expect(child.kill).toHaveBeenCalledOnce()
    await decoder.close()
  } finally { vi.useRealTimers() }
})

it('does not start a helper for a missing model or executable', async () => {
  vi.stubEnv('VL_PAGE_PAIR', '1')
  try {
    expect(await PageMetal.open('/does-not-exist/plamo-3-translate-0.8b-Q4_K_M.gguf', true, '/nonexistent')).toBeNull()
    expect(await PageMetal.open('/other.gguf', true)).toBeNull()
  } finally { vi.unstubAllEnvs() }
})

function burstQueue() {
  const queue = new CompanionScheduler()
  const page = new PagePair()
  const starts: string[] = []
  const signals: AbortSignal[] = []
  const submit = (key: string, id: string, action: () => Promise<void>, turn?: AbortSignal, promote?: AbortSignal) => {
    const run = async (signal: AbortSignal, joined = false) => {
      const translate = async (active: AbortSignal) => {
        starts.push(id)
        signals.push(active)
        await action()
        return id
      }
      if (joined) return translate(signal)
      await Promise.resolve() // lease acquired after a burst of native messages
      return page.own(key, signal, translate, 2, full => queue.takePage(key, full))
    }
    const result = queue.run(false, run, promote, false, turn, key)
    page.pull(key)
    return result
  }
  return { queue, page, starts, signals, submit }
}
const cycle = () => new Promise<void>(resolve => setImmediate(resolve))

it.each([0, 1, 4])('starts with a fresh selection burst after idle (room %i, zero for serial)', async room => {
  const queue = new CompanionScheduler(), page = new PagePair()
  const key = room ? 'lanes' : undefined
  const first = gate()
  const lead = queue.run(false, signal => key
    ? page.own(key, signal, () => first.work, room, full => queue.takePage(key, full))
    : first.work, undefined, false, undefined, key)
  const burst = Array.from({ length: 3 }, () => queue.run(false, async (_signal, joined) => {
    expect(!!joined).toBe(!!room)
  }, undefined, true, undefined, key))
  if (key) page.pull(key)
  first.release()
  await Promise.all([lead, ...burst, queue.idle()])

  const live = gate(), order: string[] = []
  const audio = queue.run(true, () => live.work)
  const paragraph = queue.run(false, async () => order.push('page'))
  const selection = queue.run(false, async () => order.push('selection'), undefined, true)
  live.release()
  await Promise.all([audio, paragraph, selection])
  expect(order).toEqual(['selection', 'page'])
})

it('admits the oldest pending page operation before later arrivals and holds the lease', async () => {
  const { submit, queue, starts } = burstQueue()
  const gates = [gate(), gate(), gate(), gate()]
  const all = gates.map((g, i) => submit('page', String(i), () => g.work))
  const idle = vi.fn()
  void queue.idle().then(idle)
  await cycle()
  expect(starts).toEqual(['0', '1'])
  gates[1].release()
  await cycle()
  expect(starts).toEqual(['0', '1', '2'])
  gates[0].release()
  await cycle()
  expect(starts).toEqual(['0', '1', '2', '3'])
  expect(idle).not.toHaveBeenCalled()
  gates[3].release()
  gates[2].release()
  expect(await Promise.all(all)).toEqual(['0', '1', '2', '3'])
  await queue.idle()
  expect(idle).toHaveBeenCalledOnce()
})

it('leaves a different document or an ordinary command at the front of the queue', async () => {
  const { submit, queue, starts, signals } = burstQueue()
  const hold = gate()
  const first = submit('A', 'first', () => hold.work)
  const other = submit('B', 'other', async () => {})
  const command = queue.run(false, async () => { starts.push('command') })
  const tail = submit('A', 'last', async () => {})
  await cycle()
  expect(starts).toEqual(['first'])
  hold.release()
  await Promise.all([first, other, command, tail])
  expect(starts).toEqual(['first', 'other', 'command', 'last'])
  expect(new Set(signals).size).toBe(3)
})

it('honors a cancelled waiter, a failed sibling, and a waiting interactive request', async () => {
  const { submit, queue, starts } = burstQueue()
  const cancelled = new AbortController()
  const a = gate(), b = gate()
  const first = submit('A', 'lead', () => a.work)
  const gone = submit('A', 'gone', async () => {}, cancelled.signal)
  const failure = submit('A', 'failure', async () => { await b.work; throw Error('failed') })
  const later = submit('A', 'tail', async () => {})
  cancelled.abort(new Error('disabled'))
  await expect(gone).rejects.toThrow('disabled')
  await cycle()
  expect(starts).toEqual(['lead', 'failure'])
  const urgent = queue.run(false, async () => { starts.push('selection') }, undefined, true)
  b.release()
  await expect(failure).rejects.toThrow('failed')
  await cycle()
  expect(starts).toEqual(['lead', 'failure'])
  a.release()
  await Promise.all([first, urgent, later])
  expect(starts).toEqual(['lead', 'failure', 'selection', 'tail'])
})

it('starts a selection ahead of waiting page text, even while every lane is taken', async () => {
  const queue = new CompanionScheduler(), page = new PagePair()
  const starts: string[] = []
  const gates = new Map<string, ReturnType<typeof gate>>()
  const submit = (id: string, interactive = false): Promise<string> => {
    gates.set(id, gate())
    const result = queue.run(false, async (signal, joined = false) => {
      const work = async (): Promise<string> => { starts.push(id); await gates.get(id)!.work; return id }
      return joined ? work() : page.own('lanes', signal, work, 2, full => queue.takePage('lanes', full))
    }, undefined, interactive, undefined, 'lanes')
    page.pull('lanes')
    return result
  }
  const texts = ['a', 'b', 'c', 'd'].map(id => submit(id))
  await cycle()
  expect(starts).toEqual(['a', 'b'])
  const selection = submit('selection', true)
  await cycle()
  expect(starts).toEqual(['a', 'b', 'selection'])
  gates.get('a')!.release()
  await cycle()
  // Three were running for two lanes. One finishing leaves no vacancy yet.
  expect(starts).toEqual(['a', 'b', 'selection'])
  gates.get('selection')!.release()
  await expect(selection).resolves.toBe('selection')
  await cycle()
  expect(starts).toEqual(['a', 'b', 'selection', 'c'])
  for (const id of ['b', 'c', 'd']) gates.get(id)!.release()
  expect(await Promise.all(texts)).toEqual(['a', 'b', 'c', 'd'])
})

it.each([4, 8])('gives page text a turn after three borrowed selections across %i lanes', async room => {
  const queue = new CompanionScheduler(), page = new PagePair()
  const starts: string[] = []
  const texts = gate(), selections = gate()
  const submit = (id: string, interactive = false) => {
    const work = async () => { starts.push(id); await (interactive ? selections : texts).work }
    const result = queue.run(false, (signal, joined) => {
      return joined ? work() : page.own('lanes', signal, work, room, full => queue.takePage('lanes', full))
    }, undefined, interactive, undefined, 'lanes')
    page.pull('lanes')
    return result
  }
  const active = Array.from({ length: room }, (_, i) => 'p' + i)
  const jobs = [...active, 'tail'].map(id => submit(id))
  await cycle()
  for (const id of ['s1', 's2', 's3', 's4']) jobs.push(submit(id, true))
  await cycle()
  const burst = starts.slice()
  texts.release()
  await cycle()
  const refill = starts.slice()
  selections.release()
  await Promise.all(jobs)
  expect(burst).toEqual([...active, 's1', 's2', 's3'])
  expect(refill).toEqual([...burst, 'tail', 's4'])
})

it('stops borrowing on live preemption and resumes with a new signal', async () => {
  const { submit, queue, page, starts, signals } = burstQueue()
  const hold = gate()
  const first = submit('A', 'lead', () => hold.work)
  const joined = submit('A', 'sibling', () => hold.work)
  const tail = submit('A', 'tail', async () => {})
  await cycle()
  expect(starts).toEqual(['lead', 'sibling'])
  page.stop()
  const audio = queue.run(true, async () => { starts.push('audio') })
  expect(signals[0]).toBe(signals[1])
  expect(signals[0].aborted).toBe(true)
  hold.release()
  await Promise.all([first, joined, audio, tail])
  expect(starts).toEqual(['lead', 'sibling', 'audio', 'tail'])
  expect(signals[2].aborted).toBe(false)
})

it('does not pull promoted work into a page that it just interrupted', async () => {
  const { submit, starts, signals } = burstQueue()
  const p = new AbortController(), hold = gate()
  const first = submit('A', 'lead', () => hold.work)
  const next = submit('A', 'promoted', async () => {}, undefined, p.signal)
  // Promotion occurs before the lease is acquired. No obsolete model call
  // should start, and the promoted job must get a fresh, usable signal.
  p.abort()
  await expect(first).rejects.toThrow('Translation cancelled')
  await expect(next).resolves.toBe('promoted')
  await cycle()
  expect(starts).toEqual(['promoted'])
  hold.release()
  expect(signals[0].aborted).toBe(false)
})
