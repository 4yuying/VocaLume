import { expect, it, vi } from 'vitest'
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
  await expect(decoder.exchange(['C'], 64)).rejects.toThrow('unavailable')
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
