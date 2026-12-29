import { expect, it, vi } from 'vitest'
import { ContinuousRecognition } from './ContinuousRecognition'
import type { STTEngine } from '../engines/types'

const rate = 16000
const phrase = '今日は買い物に行きました'
const samples = (start: number, end: number) =>
  Float32Array.from({ length: end - start }, (_, i) => (start + i) / 524288)

it.each([
  { duration: 2, correctsNames: false, gap: 0 },
  { duration: 3, correctsNames: false, gap: 0 },
  { duration: 6, correctsNames: false, gap: 0 },
  { duration: 6, correctsNames: true, gap: 0 },
  { duration: 3, correctsNames: false, gap: 1 }
])('retains the exact independent history across repeated utterances %j', async ({ duration, correctsNames, gap }) => {
  const live = new ContinuousRecognition()
  const recognizeWords = vi.fn(async (audio: Float32Array) => {
    const seconds = audio.length / rate
    return [{ text: phrase, start: seconds - .8, end: seconds - .1 }]
  })
  const processAudio = vi.fn(async (_audio: Float32Array) => null)
  const engine = { recognizeWords, correctsNames, processAudio } as unknown as STTEngine
  const ends = [2 * rate, (2 + duration) * rate, (3 + duration) * rate + gap]
  let start = 0
  for (const [index, end] of ends.entries()) {
    if (index === 2) start += gap
    const input = samples(start, end)
    const result = await live.final(engine, input, rate, {
      guided: true, segment: 'test:' + index, captureStartSample: start, captureEndSample: end,
      speechSeconds: input.length / rate, speechEndSample: input.length
    })
    expect(result?.text).toBe(phrase)
    const from = index === 2 && gap ? start : Math.max(0, start - 4 * rate)
    const expected = Buffer.from(samples(from, end).buffer)
    const sameBytes = (pcm: Float32Array) =>
      Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).equals(expected)
    expect(sameBytes(recognizeWords.mock.calls[index]![0])).toBe(true)
    if (correctsNames) expect(sameBytes(processAudio.mock.calls[index]![0])).toBe(true)
    // Neither a caller-owned buffer nor an engine-owned join may back history.
    input.fill(-1)
    recognizeWords.mock.calls[index]![0].fill(-1)
    if (correctsNames) processAudio.mock.calls[index]![0].fill(-1)
    start = end
  }
  expect(recognizeWords).toHaveBeenCalledTimes(3)
  expect(processAudio).toHaveBeenCalledTimes(correctsNames ? 3 : 0)
})
