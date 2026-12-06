import { describe, expect, it } from 'vitest'
import { trimSilence } from './trimCaptureSilence'

const tone = (level: number, seconds = 1): Float32Array =>
  Float32Array.from({ length: 16000 * seconds }, (_, i) => level * Math.sin(i / 4))

describe('trimSilence', () => {
  it('keeps speech far quieter than the usual silence level', () => {
    expect(trimSilence(tone(0.004))).toHaveLength(16000)
  })

  it('trims the silence around quiet speech', () => {
    const audio = new Float32Array(48000)
    audio.set(tone(0.004), 16000)
    expect(trimSilence(audio)!.length).toBeLessThan(17000)
  })

  it('still discards digital silence and near silence', () => {
    expect(trimSilence(new Float32Array(16000))).toBeNull()
    expect(trimSilence(tone(0.0003))).toBeNull()
  })
})
