import { expect, it, vi } from 'vitest'
import type { STTEngine, STTResult } from '../engines/types'
import * as boundary from './CaptionBoundary'
import { ContinuousRecognition } from './ContinuousRecognition'
import { RecognitionCheckpoint } from './RecognitionCheckpoint'

const rate = 16000
const evidence = { segment: 'capture:1', speechSeconds: 1, speechEndSample: rate }
const result: STTResult = { text: '今日は行きません。', language: 'ja', isFinal: false, timestamp: 1 }

it.each([3071, 3072, 3073])('scans for stability only below the quiet threshold (%i samples)', tail => {
  const checkpoint = new RecognitionCheckpoint()
  const audio = new Float32Array(rate + tail)
  audio.fill(.1, 0, rate)
  checkpoint.remember(audio.slice(0, rate), rate, evidence, result)
  // Count only JS sample reads. The independent PCM slice must still be made.
  let reads = 0
  const counted = new Proxy(audio, {
    get(target, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
  checkpoint.remember(counted, rate, evidence, result)
  expect(reads).toBe(tail < 3072 ? audio.length : 0)
  const final = new Float32Array(rate * 2)
  final.set(audio)
  audio.fill(0)
  expect(checkpoint.reuse(final, rate, evidence)).toEqual(result)
  expect(checkpoint.reuse(final, rate, { ...evidence, segment: 'capture:2' })).toBeNull()
  final[0] = .2
  expect(checkpoint.reuse(final, rate, evidence)).toBeNull()
  final[0] = Math.fround(.1)
  final[final.length - 1] = .2
  expect(checkpoint.reuse(final, rate, evidence)).toBeNull()
})

it('does not promote an edited short snapshot even one sample below the threshold', () => {
  const checkpoint = new RecognitionCheckpoint()
  const audio = new Float32Array(rate * 2)
  audio.fill(.1, 0, rate)
  checkpoint.remember(audio.slice(0, rate), rate, evidence, result)
  audio[100] = .3
  checkpoint.remember(audio.slice(0, rate + 3071), rate, evidence, result)
  expect(checkpoint.reuse(audio, rate, evidence)).toBeNull()
})

it('evaluates one clear boundary per explicit glance and keeps the final cut', async () => {
  const recognizeWords = vi.fn(async () => [
    { text:'今日は', start:.2, end:.7 }, { text:'買い物に', start:.7, end:1.3 },
    { text:'行きました', start:1.3, end:2 }, { text:'それから', start:2.5, end:3 },
    { text:'映画も', start:3, end:3.5 }, { text:'見ました', start:3.5, end:4.1 }
  ])
  const engine = { recognizeWords } as unknown as STTEngine
  const audio = new Float32Array(67200)
  const window = { ...evidence, guided:true as const, captureStartSample:0,
    captureEndSample:audio.length, speechEndSample:audio.length, speechSeconds:4.2 }
  const flow = new ContinuousRecognition()
  const find = vi.spyOn(boundary, 'findCaptionEnd')
  try {
    const preview = await flow.glance(engine, audio, rate, { ...window, glance:true })
    expect(find).toHaveBeenCalledOnce()
    expect(find.mock.calls[0]?.[4]).toBe(true)
    const end = preview!.guide!.endSample!
    expect(end).toBeGreaterThan(2 * rate)
    expect(end).toBeLessThan(2.5 * rate)
    const final = await flow.final(engine, audio.slice(0, end), rate, {
      ...window, captureEndSample:end, speechEndSample:end, speechSeconds:end / rate
    })
    expect(final?.text).toBe('今日は買い物に行きました')
    expect(recognizeWords).toHaveBeenCalledOnce()
  } finally { find.mockRestore() }
})
