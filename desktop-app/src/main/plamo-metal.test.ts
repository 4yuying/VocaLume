import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { TranslationCancelledError } from './bounded-translation'
import { GenerationLimitReached, PlamoMetal, StandardContextRequired } from './plamo-metal'

function pipe() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(() => true)
  })
  const decoder = Reflect.construct(PlamoMetal, [child]) as PlamoMetal
  const say = (line: string) => child.stdout.write(line + '\n')
  const emit = (bytes: Buffer) => say('t' + bytes.toString('base64'))
  return { child, decoder, say, emit }
}

it('replays a cancellation that preceded the native flag reset and drains the old reply', async () => {
  const { child, decoder, say, emit } = pipe()
  const stop = new AbortController(), progress = vi.fn()
  const pending = decoder.exchange(['A'], 64, stop.signal, progress)
  expect(JSON.parse(child.stdin.read().toString())).toMatchObject({ ack: true, limit: 64 })
  stop.abort()
  expect(child.kill.mock.calls).toEqual([['SIGUSR1']])
  say('started')
  await new Promise(resolve => setImmediate(resolve))
  expect(child.kill.mock.calls).toEqual([['SIGUSR1'], ['SIGUSR1']])
  emit(Buffer.from('late'))
  await expect(decoder.exchange(['B'], 64)).rejects.toThrow(/unavailable/)
  say('cancelled')
  await expect(pending).rejects.toBeInstanceOf(TranslationCancelledError)
  expect(progress).not.toHaveBeenCalled()

  const next = decoder.exchange(['B'], 64, new AbortController().signal, progress)
  say('started')
  const bytes = Buffer.from('乙')
  emit(bytes.subarray(0, 1))
  emit(bytes.subarray(1))
  say('done')
  await expect(next).resolves.toBe('乙')
  expect(progress.mock.calls).toEqual([['乙']])
  expect(child.kill).toHaveBeenCalledTimes(2)
  child.emit('close')
})

it('interrupts once after start, and accepts legacy replies without an acknowledgement', async () => {
  const { child, decoder, say, emit } = pipe()
  const stop = new AbortController()
  const pending = decoder.exchange(['A'], 64, stop.signal)
  say('started')
  await new Promise(resolve => setImmediate(resolve))
  stop.abort()
  say('done')
  await expect(pending).rejects.toBeInstanceOf(TranslationCancelledError)
  expect(child.kill.mock.calls).toEqual([['SIGUSR1']])

  const old = new AbortController()
  const limited = decoder.exchange(['B'], 1, old.signal)
  emit(Buffer.from('x'))
  say('limit')
  await expect(limited).rejects.toBeInstanceOf(GenerationLimitReached)
  old.abort()
  expect(child.kill).toHaveBeenCalledTimes(1)
  child.emit('close')
})

it('rejects a pre-cancelled job or an oversized UTF-8 request before writing', async () => {
  const { child, decoder } = pipe()
  const stop = new AbortController()
  stop.abort()
  await expect(decoder.exchange(['A'], 64, stop.signal)).rejects.toBeInstanceOf(TranslationCancelledError)
  await expect(decoder.exchange(['字'.repeat(22000)], 64)).rejects.toBeInstanceOf(StandardContextRequired)
  expect(child.stdin.read()).toBeNull()
  expect(child.kill).not.toHaveBeenCalled()
  child.emit('close')
})
