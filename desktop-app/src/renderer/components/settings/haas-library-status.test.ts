import { expect, it } from 'vitest'
import { resolveMacSpeechEngine, type MacEngineAvailability } from '../../../engine-selection'
import { macSpeechAvailability } from './haas-hints'

const mac: MacEngineAvailability = {
  appleSilicon: true, haasJa: false, qwenAsr: true, appleSpeech: true, appleTranslate: true, speakerIdentification: true
}

it.each(['haas5', 'haas8'] as const)('updates Japanese Auto after installing or losing %s in the same window', id => {
  const ready = macSpeechAvailability(mac, { supported: [id], installed: [id] })!
  expect(resolveMacSpeechEngine('ja', 'mlx-whisper', mac)).toBe('kotoba-whisper')
  expect(resolveMacSpeechEngine('ja', 'mlx-whisper', ready)).toBe('haas-ja-fast')
  expect(resolveMacSpeechEngine('ja', 'sensevoice-sherpa', ready)).toBe('sensevoice-sherpa')
  expect(macSpeechAvailability(ready, { supported: [id], installed: [] })).toEqual(mac)
  expect(macSpeechAvailability(ready, { supported: [], installed: [id] })).toEqual(mac)
})

it('keeps the initial snapshot until status arrives and never enables Haas on Intel or non-Mac hosts', () => {
  const intel = { ...mac, appleSilicon: false }
  const status = { supported: ['haas8' as const], installed: ['haas8' as const] }
  expect(macSpeechAvailability(mac)).toBe(mac)
  expect(macSpeechAvailability(intel, status)).toBe(intel)
  expect(macSpeechAvailability(null, status)).toBeNull()
})
