import { expect, it } from 'vitest'
import { CompanionScheduler } from './companion-scheduler'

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
