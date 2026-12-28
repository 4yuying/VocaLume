import { expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { PageMetal, pageCacheFormat } from './page-metal'
import { PagePair } from './page-pair'

function pipe() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn()
  })
  const decoder = Reflect.construct(PageMetal, [child]) as PageMetal
  const emit = (id: number, text: string) => child.stdout.write(id + ' t' + Buffer.from(text).toString('base64') + '\n')
  return { child, decoder, emit }
}

for (const banner of ['ready', 'ready ready 0 0 1', 'ready ready 0 0 64', 'ready ready 0 0 3', 'ready ready 0 0 4', 'ready ready 0 0 5', 'ready ready 0 0 6']) {
  it('admits exactly the negotiated number of jobs for ' + banner, async () => {
    const { child, decoder, emit } = pipe()
    const ack = decoder.exchange(null)
    child.stdout.write(banner + '\n')
    await ack
    const width = banner.endsWith(' 3') ? 3 : banner.endsWith(' 4') ? 4 : banner.endsWith(' 5') ? 5 : 2
    expect(decoder.capacity).toBe(width)
    child.stdout.write('ready ready 0 0 4\n')
    expect(decoder.capacity).toBe(width)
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
})
