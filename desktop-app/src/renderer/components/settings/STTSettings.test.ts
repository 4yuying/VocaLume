import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { STTSettings } from './STTSettings'

vi.mock('../../ui-language', () => ({ t: (message: string) => message }))

type Settings = Parameters<typeof STTSettings>[0]

const availableMacEngines = {
  appleSilicon: true,
  haasJa: false,
  qwenAsr: false,
  appleSpeech: true,
  appleTranslate: false,
  speakerIdentification: true
}

function renderSettings(overrides: Partial<Settings>): string {
  return renderToStaticMarkup(createElement(STTSettings, {
    sttEngine: 'whisper-local',
    onSttEngineChange: vi.fn(),
    whisperVariant: 'base',
    onWhisperVariantChange: vi.fn(),
    platform: '',
    macEngines: null,
    disabled: false,
    sourceLanguage: 'auto',
    draftSttEnabled: false,
    onDraftSttEnabledChange: vi.fn(),
    ...overrides
  }))
}

it.each(['win32', 'linux'])('only offers compatible recognition routes on %s', platform => {
  const auto = renderSettings({ platform, sourceLanguage: 'auto' })
  expect(auto).not.toContain('value="korean-zipformer"')
  expect(auto).toContain('value="whisper-local"')
  const ja = renderSettings({ platform, sourceLanguage: 'ja', windowsJapanese: platform === 'win32' ? 'haas-ja-fast' : undefined })
  expect(ja).not.toContain('value="korean-zipformer"')
  expect(ja.includes('value="whisper-local"')).toBe(platform === 'linux')
  expect(ja).toContain('value="sensevoice-sherpa"')
  expect(renderSettings({ platform, sourceLanguage: 'ko' })).toContain('value="korean-zipformer" selected=""')
  expect(renderSettings({ platform, sourceLanguage: 'en' })).toContain('value="sensevoice-sherpa" selected=""')
})

it.each(['', 'win32'])('hides Apple-only options and stale engine instructions on %j', (platform) => {
  for (const sttEngine of ['apple-speech-transcriber', 'mlx-whisper', 'kotoba-whisper', 'qwen3-asr'] as const) {
    const html = renderSettings({ platform, sttEngine })
    expect(html).not.toMatch(/Apple Speech|mlx-whisper|Kotoba-Whisper|Qwen3-ASR|speech-swift|apple-stt/)
    expect(html).toContain('Whisper (whisper.cpp)')
    expect(html).toContain('Fast interim results (Moonshine Tiny JA)')
  }
})

it('retains macOS speech settings and the Windows Japanese recognition options', () => {
  const mac = renderSettings({ platform: 'darwin', sttEngine: 'apple-speech-transcriber', macEngines: availableMacEngines })
  expect(mac).toContain('Apple Speech (Zero Setup, macOS 26+)')
  expect(mac).toContain('Apple SpeechTranscriber: zero model management')
  const windows = renderSettings({ platform: 'win32', sourceLanguage: 'ja', windowsJapanese: 'haas-ja-fast' })
  expect(windows).toContain('Haas-ja · Recommended')
  expect(windows).toContain('Haas-ja · Fastest recognition')
  expect(windows).toContain('SenseVoice Small (Offline)')
})

it.each(['whisper-local', 'sensevoice-sherpa'] as const)('shows the Windows Japanese fallback %s without unusable Haas options', windowsJapanese => {
  const html = renderSettings({ platform: 'win32', sourceLanguage: 'ja', sttEngine: 'haas-ja-recommended', windowsJapanese })
  expect(html).not.toContain('Haas-ja')
  expect(html).not.toContain('Use limited phrase hints')
  expect(html).toContain(`value="${windowsJapanese}" selected=""`)
})

it('shows the automatic Korean engine for the current platform', () => {
  const mac = renderSettings({ platform: 'darwin', sourceLanguage: 'ko', macEngines: availableMacEngines })
  const windows = renderSettings({ platform: 'win32', sourceLanguage: 'ko' })
  expect(mac).toContain('value="apple-speech-transcriber" selected=""')
  expect(windows).toContain('value="korean-zipformer" selected=""')
  expect(windows).toContain('Korean Zipformer 174M (Offline)')
})

it('keeps the draft switch independent of the assigned speech model', () => {
  const html = renderSettings({ modelAssigned: true, sourceLanguage: 'ja' })
  expect(html).toContain('Fast interim results')
  expect(html).not.toContain('aria-label="STT engine"')
  expect(renderSettings({ modelAssigned: true, sourceLanguage: 'en', draftSttEnabled: true }))
    .toContain('Warning: draft STT outputs Japanese only')
  expect(renderSettings({ modelAssigned: true, sourceLanguage: 'en', draftSttEnabled: false }))
    .not.toContain('Fast interim results')
})

it('keeps older desktop Whisper variants visible only for saved selections', () => {
  const defaults = renderSettings({})
  for (const variant of ['small', 'distil-large-v3'] as const) {
    expect(defaults).not.toContain(`value="${variant}"`)
    expect(renderSettings({ whisperVariant: variant })).toContain(`value="${variant}" selected`)
  }
  expect(defaults).toContain('value="large-v3-turbo"')
  expect(defaults).toContain('value="base"')
})
