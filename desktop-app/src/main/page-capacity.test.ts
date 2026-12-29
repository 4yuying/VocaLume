import { expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { PageMetal, pageCacheFormat, requestedPageLanes } from './page-metal'
import { MAX_PAGE_LANES, PAGE_GUESTS, PagePair } from './page-pair'

function pipe() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn()
  })
  const decoder = Reflect.construct(PageMetal, [child]) as PageMetal
  const emit = (id: number, text: string) => child.stdout.write(id + ' t' + Buffer.from(text).toString('base64') + '\n')
  return { child, decoder, emit }
}

for (const banner of ['ready', 'ready ready 0 0 1', 'ready ready 0 0 64', 'ready ready 0 0 3', 'ready ready 0 0 5', 'ready ready 0 0 8', 'ready ready 0 0 9']) {
  it('admits exactly the negotiated number of jobs for ' + banner, async () => {
    const { child, decoder, emit } = pipe()
    const ack = decoder.exchange(null)
    child.stdout.write(banner + '\n')
    await ack
    const reported = Number(banner.split(' ').at(-1))
    const lanes = reported >= 3 && reported <= MAX_PAGE_LANES ? reported : 2
    expect(decoder.lanes).toBe(lanes)
    child.stdout.write('ready ready 0 0 4\n')
    expect(decoder.lanes).toBe(lanes)
    // A few more may wait inside the helper for the next vacant lane.
    const width = lanes + PAGE_GUESTS
    const stop = new AbortController()
    const jobs = Array.from({ length: width }, (_, i) =>
      decoder.exchange([String(i)], 64, i === 1 ? stop.signal : undefined))
    const result = Promise.allSettled(jobs)
    await expect(decoder.exchange(['overflow'], 64)).rejects.toThrow(/unavailable/)
    stop.abort()
    for (let i = width; i > 0; --i) {
      emit(i, '譯文' + i)
      child.stdout.write(i + (i === 2 ? ' cancelled\n' : ' done\n'))
    }
    const states = await result
    expect(states[1].status).toBe('rejected')
    for (let i = 0; i < width; ++i) {
      if (i !== 1) expect(states[i]).toEqual({ status: 'fulfilled', value: '譯文' + (i + 1) })
    }
    child.emit('close')
  })
}

it('closes a full English window across pages and restores the default on the next lease', async () => {
  const pair = new PagePair()
  const ctrl = new AbortController()
  let resolve!: () => void
  const wait = new Promise<void>(r => { resolve = r })
  const first = pair.own('document-A', ctrl.signal, () => wait, 3)
  const second = pair.join('document-A', () => wait)
  const third = pair.join('document-A', () => wait)
  expect(second).toBeDefined()
  expect(third).toBeDefined()
  expect(pair.join('document-A', () => wait)).toBeUndefined()
  expect(pair.join('document-B', () => wait)).toBeUndefined()
  resolve()
  await Promise.all([first, second, third])
  const next = pair.own('document-B', ctrl.signal, async () => 1)
  const sibling = pair.join('document-B', async () => 2)
  expect(pair.join('document-B', async () => 3)).toBeUndefined()
  expect(await Promise.all([next, sibling])).toEqual([1, 2])
})

it('uses the larger cache only for four-lane hardware', () => {
  expect(pageCacheFormat(12 * 1024 ** 3)).toBe('q8')
  expect(pageCacheFormat(16 * 1024 ** 3)).toBe('f16')
  expect(requestedPageLanes(12 * 1024 ** 3)).toBe(2)
  expect(requestedPageLanes(16 * 1024 ** 3)).toBe(MAX_PAGE_LANES)
})

it('sends a start rank only for text someone is waiting for', async () => {
  const { child, decoder, emit } = pipe()
  const sent: string[] = []
  child.stdin.on('data', chunk => sent.push(...String(chunk).trim().split('\n')))
  const page = decoder.exchange(['page'], 64)
  const selection = decoder.exchange(['selection'], 64, undefined, undefined, 1)
  await new Promise(resolve => setImmediate(resolve))
  expect(sent.map(line => JSON.parse(line).rank)).toEqual([undefined, 1])
  emit(1, '頁'); emit(2, '選'); child.stdout.write('1 done\n2 done\n')
  await expect(Promise.all([page, selection])).resolves.toEqual(['頁', '選'])
  child.emit('close')
})
