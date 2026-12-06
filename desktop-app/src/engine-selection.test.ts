import { describe, expect, it } from 'vitest'
import { normalizeMacSttEngine, resolveMacSpeechEngine, resolveSpeechEngine, type MacEngineAvailability } from './engine-selection'

const cleanAppleSilicon: MacEngineAvailability = {
  appleSilicon: true,
  haasJa: false,
  qwenAsr: false,
  appleSpeech: false,
  appleTranslate: false,
  speakerIdentification: true
}

describe('Mac speech engine availability', () => {
  it.each(['haas-ja-fast', 'haas-ja-recommended', 'qwen3-asr', 'apple-speech-transcriber'] as const)(
    'normalizes a missing %s helper without removing the existing Japanese fallback', engine => {
      expect(normalizeMacSttEngine(engine, cleanAppleSilicon)).toBe('mlx-whisper')
      expect(resolveMacSpeechEngine('ja', engine, cleanAppleSilicon)).toBe('kotoba-whisper')
    }
  )

  it('normalizes the Windows/Linux-only Korean engine on Mac', () => {
    expect(normalizeMacSttEngine('korean-zipformer', cleanAppleSilicon)).toBe('mlx-whisper')
    expect(resolveMacSpeechEngine('auto', 'korean-zipformer', cleanAppleSilicon)).toBe('mlx-whisper')
  })

  it('retains Haas phrase settings on a provisioned Mac', () => {
    const provisioned = { ...cleanAppleSilicon, haasJa: true }
    expect(resolveMacSpeechEngine('ja', 'haas-ja-recommended', provisioned)).toBe('haas-ja-recommended')
    expect(resolveMacSpeechEngine('ja', 'haas-ja-fast', provisioned)).toBe('haas-ja-fast')
    expect(resolveMacSpeechEngine('ja', 'mlx-whisper', provisioned)).toBe('haas-ja-fast')
    expect(resolveMacSpeechEngine('en', 'haas-ja-fast', provisioned)).toBe('sensevoice-sherpa')
  })

  it('keeps compatible download-on-demand recognition engines', () => {
    expect(resolveMacSpeechEngine('auto', 'kotoba-whisper', cleanAppleSilicon)).toBe('kotoba-whisper')
    expect(resolveMacSpeechEngine('fr', 'whisper-local', cleanAppleSilicon)).toBe('whisper-local')
  })

  it('uses Apple Speech for explicit Korean only on supported Apple Silicon Macs', () => {
    const supported = { ...cleanAppleSilicon, appleSpeech: true }
    expect(resolveMacSpeechEngine('ko', 'mlx-whisper', supported)).toBe('apple-speech-transcriber')
    expect(resolveMacSpeechEngine('ko-KR', 'sensevoice-sherpa', supported)).toBe('apple-speech-transcriber')
    expect(resolveMacSpeechEngine('ko', 'mlx-whisper', cleanAppleSilicon)).toBe('sensevoice-sherpa')
    expect(resolveMacSpeechEngine('ko', 'whisper-local', { ...supported, appleSilicon: false })).toBe('sensevoice-sherpa')
    expect(resolveMacSpeechEngine('en', 'mlx-whisper', supported)).toBe('sensevoice-sherpa')
    expect(resolveMacSpeechEngine('auto', 'mlx-whisper', supported)).toBe('mlx-whisper')
  })

  it('avoids Apple Silicon engines on Intel and retains supported languages', () => {
    const intel = { ...cleanAppleSilicon, appleSilicon: false, speakerIdentification: false }
    expect(resolveMacSpeechEngine('ja', 'haas-ja-fast', intel)).toBe('whisper-local')
    expect(resolveMacSpeechEngine('auto', 'mlx-whisper', intel)).toBe('whisper-local')
    expect(resolveMacSpeechEngine('ko', 'mlx-whisper', intel)).toBe('sensevoice-sherpa')
  })
})

describe('cross-platform Korean speech routing', () => {
  it('uses Zipformer only when the caller declares the Windows/Linux default', () => {
    expect(resolveSpeechEngine('ko', 'whisper-local', false, 'whisper-local', 'korean-zipformer')).toBe('korean-zipformer')
    expect(resolveSpeechEngine('ko-KR', 'sensevoice-sherpa', true, 'whisper-local', 'korean-zipformer')).toBe('korean-zipformer')
    expect(resolveSpeechEngine('ko', 'whisper-local', false)).toBe('sensevoice-sherpa')
    expect(resolveSpeechEngine('en', 'whisper-local', false, 'whisper-local', 'korean-zipformer')).toBe('sensevoice-sherpa')
    expect(resolveSpeechEngine('fr', 'korean-zipformer', false, 'whisper-local', 'korean-zipformer')).toBe('whisper-local')
  })
})
