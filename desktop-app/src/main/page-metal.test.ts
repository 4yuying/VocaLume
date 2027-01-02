import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { beforeEach, expect, it, vi } from 'vitest'

const spawn = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', async original => ({ ...await original<object>(), spawn }))
vi.mock('node:fs', async original => ({ ...await original<object>(), existsSync: () => true }))
vi.mock('node:os', async original => ({ ...await original<object>(), totalmem: () => 16 * 1024 ** 3 }))
import { PageMetal } from './page-metal'

type Sent = { id: number; cancel?: boolean; parts?: unknown[]; written?: string; score?: number; options?: number }
let child: EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: ReturnType<typeof vi.fn> }, sent: Sent[]
const say = async (line: string): Promise<void> => { child.stdout.write(line + '\n'); await new Promise(resolve => setImmediate(resolve)) }
const open = async (lanes = 8): Promise<PageMetal> => {
  const opening = PageMetal.open('/m/plamo-3-translate-0.8b-Q4_K_M.gguf', true, '/r')
  await say(lanes > 2 ? `ready ready 0 0 ${lanes}` : 'ready')
  return (await opening)!
}
const live = new AbortController().signal

beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
  Object.defineProperty(process, 'arch', { value: 'arm64', configurable: true })
  sent = []
  child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() })
  child.stdin.on('data', data => { for (const line of String(data).split('\n').filter(Boolean)) sent.push(JSON.parse(line)) })
  spawn.mockReset().mockReturnValue(child)
})

it('asks where the decoder hesitated and how well a text reads back', async () => {
  const engine = await open()
  const tracing = engine.trace(['原文'], '譯文', 4, live), scoring = engine.score([{ special: '<x>' }, '譯文', 'source'], 1, live)
  expect(sent.slice(-2)).toMatchObject([{ parts: [['原文', false]], written: '譯文', options: 4 }, { parts: [['<x>', true], ['譯文', false], ['source', false]], score: 1 }])
  const [trace, score] = sent.slice(-2).map(m => m.id)
  await say(`${score} s-12.5 7`)
  expect(await scoring).toEqual({ sum: -12.5, tokens: 7 })
  await say(`${trace} a${Buffer.from(JSON.stringify([[3, 6, -0.4, 0.5, Buffer.from('句').toString('base64')]])).toString('base64')}`)
  expect(await tracing).toEqual([{ from: 3, to: 6, gain: -0.4, ratio: 0.5, bytes: Buffer.from('句') }])
})

it('leaves every page place free and survives unusable answers', async () => {
  const engine = await open(3)
  const reviews = Array.from({ length: 20 }, () => engine.score(['a', 'b'], 1, live).catch(error => error.constructor.name))
  const pages = Array.from({ length: 7 }, () => engine.exchange(['p'], 10))
  await expect(engine.exchange(['p'], 10)).rejects.toThrow('Page decoder unavailable')
  for (const { id } of sent.filter(m => m.score)) await say(`${id} standard 0 0 -1 0 0`)
  expect(new Set(await Promise.all(reviews))).toEqual(new Set(['StandardContextRequired']))
  for (const { id } of sent.filter(m => m.parts && !m.score)) { await say(`${id} t${Buffer.from('好').toString('base64')}`); await say(`${id} done 9 1 0 0 0`) }
  expect(await Promise.all(pages)).toEqual(Array(7).fill('好'))
  expect(engine.unavailable).toBe(false)
})

it.each(['error', 'end', 'close'])('retires all jobs on stdout %s before child close', async fault => {
  const engine = await open(4)
  const jobs = Promise.allSettled([engine.exchange(['page'], 64), engine.score(['a', 'b'], 1, live)])
  try {
    if (fault === 'end') child.stdout.end('1 done') // A truncated frame must not complete the job.
    else if (fault === 'error') child.stdout.emit('error', new Error('pipe lost'))
    else child.stdout.emit('close')
    await new Promise(resolve => setImmediate(resolve))
    expect(engine.unavailable).toBe(true)
    expect(child.kill).toHaveBeenCalledOnce()
    await expect(engine.exchange(['next'], 64)).rejects.toThrow('Page decoder unavailable')
    expect((await jobs).map(job => job.status)).toEqual(['rejected', 'rejected'])
  } finally { child.emit('close') }
  await engine.close()
  expect(child.kill).toHaveBeenCalledOnce()
})

it('keeps a working reply channel when only diagnostics fail', async () => {
  const engine = await open(4)
  const page = engine.exchange(['page'], 64)
  child.stderr.emit('error', new Error('diagnostics lost'))
  await say('1 tYQ==')
  await say('1 done')
  await expect(page).resolves.toBe('a')
  expect(child.kill).not.toHaveBeenCalled()
  child.emit('close')
})

it('rejects later jobs and ignores buffered replies as soon as one page times out', async () => {
  const engine = await open(4), progress = vi.fn()
  vi.useFakeTimers()
  try {
    const first = engine.exchange(['first'], 64)
    vi.advanceTimersByTime(10000)
    const jobs = Promise.allSettled([first, engine.exchange(['next'], 64, live, progress),
      engine.score(['a', 'b'], 1, live)])
    vi.advanceTimersByTime(5000)
    child.stdout.write('2 tYQ==\n2 done\n3 s-1 1\n')
    vi.advanceTimersByTime(10000)
    expect(progress).not.toHaveBeenCalled()
    expect((await jobs).map(job => job.status)).toEqual(['rejected', 'rejected', 'rejected'])
    expect(child.kill).toHaveBeenCalledOnce()
  } finally { child.emit('close'); vi.useRealTimers() }
})

it('ignores a late score after cancellation while the page is full', async () => {
  const engine = await open(3), leaving = new AbortController()
  const score = engine.score(['a', 'b'], 1, leaving.signal)
  const reviewId = sent.at(-1)!.id
  const pages = Array.from({ length: 7 }, () => engine.exchange(['p'], 10))
  const ids = sent.filter(job => job.parts && !job.score).map(job => job.id)
  leaving.abort()
  await expect(score).rejects.toThrow()
  await say(`${ids[0]} done 21 5 0 0 0`)
  await say(`${reviewId} s-12.5 7`)
  const timing = [engine.steps, engine.paired]
  for (const id of ids.slice(1)) await say(`${id} done 22 6 1 0 0`)
  await expect(Promise.all(pages)).resolves.toHaveLength(7)
  expect(timing).toEqual([21, 5])
  expect(engine.unavailable).toBe(false)
})

it('cancels a review without waiting for the helper, and never asks an original two-lane helper', async () => {
  const engine = await open(), leaving = new AbortController()
  const review = engine.trace(['a'], 'b', 4, leaving.signal)
  leaving.abort()
  await expect(review).rejects.toThrow()
  expect(sent.at(-1)).toMatchObject({ cancel: true })
  await say(`${sent.at(-1)!.id} cancelled 0 0 -1 0 0`)
  await expect(engine.score(['a', 'b'], 1, leaving.signal)).rejects.toThrow()
  const pending = engine.score(['a', 'b'], 1, live)
  child.emit('close')
  await expect(pending).rejects.toThrow('Page decoder unavailable')

  child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() })
  spawn.mockReturnValue(child)
  const original = await open(2)
  await expect(original.score(['a', 'b'], 1, live)).rejects.toThrow('Page decoder unavailable')
})
