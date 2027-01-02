import { describe, expect, it } from 'vitest'
import { finiteSamples } from './audio-samples'

describe('finiteSamples', () => {
  it('only examines the supplied view and leaves every PCM bit untouched', () => {
    const source = Float32Array.of(NaN, -0, 0, 2 ** -149, -.75, 2 ** 127, Infinity)
    const snapshot = new Uint32Array(source.buffer).slice()
    expect(finiteSamples(source.subarray(1, -1))).toBe(true)
    expect(finiteSamples(source.subarray(1, 1))).toBe(true)
    expect(finiteSamples(source)).toBe(false)
    expect(new Uint32Array(source.buffer)).toEqual(snapshot)
  })

  it.each([NaN, Infinity, -Infinity])('rejects %s anywhere in a full capture buffer', bad => {
    const samples = new Float32Array(320000).fill(.125)
    for (const at of [0, 511, 512, 16000, 319999]) {
      samples[at] = bad
      expect(finiteSamples(samples)).toBe(false)
      samples[at] = .125
    }
    expect(finiteSamples(samples)).toBe(true)
  })
})
