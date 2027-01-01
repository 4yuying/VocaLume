import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { PageMetal } from './page-metal'
import { StandardContextRequired } from './plamo-metal'
import { TranslationCancelledError } from './bounded-translation'

const allocations = vi.hoisted(() => vi.fn())
vi.mock('./plamo-metal', async importOriginal => {
  const original = await importOriginal<typeof import('./plamo-metal')>()
  return { ...original, StandardContextRequired: class extends original.StandardContextRequired {
    constructor() { super(); allocations() }
  } }
})

it('allocates a fallback error only for an unreadable review reply', async () => {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn()
  })
  const decoder = Reflect.construct(PageMetal, [child]) as PageMetal
  decoder.lanes = 4
  const signal = new AbortController().signal
  const reply = (body: string) => {
    const { id } = JSON.parse(child.stdin.read().toString())
    child.stdout.write(id + ' ' + body + '\n')
  }
  try {
    const trace = decoder.trace(['input'], 'draft', 4, signal)
    reply('a' + Buffer.from('[]').toString('base64'))
    await expect(trace).resolves.toEqual([])
    const score = decoder.score(['prompt', 'source'], 1, signal)
    reply('s-9 3')
    await expect(score).resolves.toEqual({ sum: -9, tokens: 3 })
    expect(allocations).not.toHaveBeenCalled()

    const invalid = decoder.score(['prompt', 'source'], 1, signal)
    reply('invalid')
    await expect(invalid).rejects.toBeInstanceOf(StandardContextRequired)
    const controller = new AbortController()
    const pending = decoder.score(['prompt', 'source'], 1, controller.signal)
    controller.abort()
    await expect(pending).rejects.toBeInstanceOf(TranslationCancelledError)
    expect(allocations).toHaveBeenCalledTimes(1)
  } finally {
    child.emit('close')
    child.stdout.end()
    child.stderr.end()
    child.stdin.end()
  }
})
