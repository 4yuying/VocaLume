import { afterEach, expect, it, vi } from 'vitest'
import { dialogueInput } from './liveDialogueInput'

const detector = () => ({
  reset_state: vi.fn(), release: vi.fn(async () => {}),
  process: vi.fn(async (_: Float32Array) => ({ isSpeech: .9, notSpeech: .1 }))
})
afterEach(() => { vi.useRealTimers() })

it('processes a live batch once in order, including a packet split inside a frame', async () => {
  vi.useFakeTimers()
  const frames: number[] = []
  const model = detector()
  const input = dialogueInput(48000, model, (f,p) => {
    expect(f.length).toBe(512)
    expect(p).toBe(.9)
    frames.push(f[0])
  }, vi.fn(), () => frames.length >= 5)
  const data = Float32Array.from({length: 1536 * 60}, (_,i) => Math.floor(i / 1536))
  input.push(data.subarray(0, 1964))
  input.push(data.subarray(1964))
  expect(model.process).not.toHaveBeenCalled()
  input.start()
  await vi.advanceTimersByTimeAsync(1000)
  expect(frames).toEqual(Array.from({length:60}, (_,i) => i))
  input.close()
  input.close()
  expect(model.release).toHaveBeenCalledTimes(1)
})

it('cancels in-flight frames without delivering stale results or releasing twice', async () => {
  const model = detector(), receive = vi.fn(), end = vi.fn()
  const input = dialogueInput(16000, model, receive, end, () => false)
  input.start()
  input.push(new Float32Array(1024))
  input.close()
  await Promise.resolve()
  await Promise.resolve()
  expect(receive).not.toHaveBeenCalled()
  expect(end).not.toHaveBeenCalled()
  expect(model.release).toHaveBeenCalledTimes(1)
})

it('flushes pending speech once on EOF and bounds the unstarted queue', async () => {
  vi.useFakeTimers()
  const end = vi.fn(), receive = vi.fn()
  const input = dialogueInput(16000, detector(), receive, end, () => false)
  input.push(new Float32Array([.75]))
  input.finish('eof')
  input.start()
  input.finish('duplicate')
  await vi.runAllTimersAsync()
  expect(receive.mock.calls[0][0][0]).toBe(.75)
  expect(end).toHaveBeenCalledExactlyOnceWith('eof')
  input.close()
  const limited = dialogueInput(16000, detector(), receive, end, () => false)
  limited.push(new Float32Array(65 * 16000))
  expect(end).toHaveBeenLastCalledWith('Live audio queue exceeded its limit.')
})

it('clears intro state only across a real silent break before the first caption', async () => {
  vi.useFakeTimers()
  const model = detector()
  model.process.mockImplementation(async () => ({isSpeech: .01, notSpeech: .99}))
  let started = false
  const receive = vi.fn()
  const input = dialogueInput(48000, model, receive, vi.fn(), () => started)
  const send = async (frames: number, level: number) => {
    input.push(new Float32Array(1536 * frames).fill(level))
    await vi.advanceTimersByTimeAsync(4000)
  }
  input.start()
  await send(150, .07)
  await send(3, 0)
  await send(3, .03)
  expect(model.reset_state).not.toHaveBeenCalled()
  await send(12, 0)
  await send(10, .01)
  expect(model.reset_state).toHaveBeenCalledTimes(1)
  expect(receive).toHaveBeenCalledTimes(178)
  expect(receive.mock.calls.at(-1)?.[0][0]).toBeCloseTo(.01)
  started = true
  await send(150, .12)
  await send(15, 0)
  await send(5, .07)
  input.close()
  expect(model.reset_state).toHaveBeenCalledTimes(1)
})
