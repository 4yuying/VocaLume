import { describe, it, expect } from 'vitest'
import { captionForDisplay, captionSessionLabel, changedCaptionRoute, managedSpeech, missingCantoneseRewrite, writesSpeechSelections } from './caption-route'
import { profileFor, speechOptions, engineOf, whisperChoices } from '../model-catalog'
import { resolveSpeechEngine } from '../engine-selection'

it('labels the resolved caption engines, including Gemini Live and local recognition', () => {
  expect(captionSessionLabel({ mode: 'e2e', e2eEngineId: 'gemini-live-e2e' })).toBe('Cloud Realtime (Gemini Live)')
  const local = { mode: 'cascade', sttEngineId: 'sensevoice-sherpa', translatorEngineId: 'plamo-3' } as const
  expect(captionSessionLabel(local)).toBe('Cascade (sensevoice-sherpa + plamo-3)')
  expect(captionSessionLabel({ ...local, selectedSpeech: 'sense' })).toContain('SenseVoice Small')
})

describe('explicit Cantonese caption routing', () => {
  it('preserves the spoken locale on output without relabelling automatic or Mandarin speech', () => {
    const raw = { sourceLanguage: 'zh', targetLanguage: 'zh', sourceText: '聽日見。', translatedText: '明天見。', timestamp: 1 } as const
    for (const selected of [undefined, 'sense', 'turbo'] as const) {
      expect(captionForDisplay(raw, 'yue', selected)).toEqual({ ...raw, sourceLanguage: 'yue' })
    }
    expect(captionForDisplay(raw, 'auto')).toBe(raw)
    expect(captionForDisplay(raw, 'zh')).toBe(raw)
    expect(captionForDisplay(raw, 'yue', 'qasr')).toBe(raw)
    expect(raw.sourceLanguage).toBe('zh')
  })

  it('rejects copied Cantonese as written Chinese only on routes that normalize speech to zh', () => {
    const auto = { mode: 'cascade', translatorEngineId: 'rotation-controller' } as const
    for (const selectedSpeech of [undefined, 'sense', 'turbo'] as const) {
      const route = { ...auto, selectedSpeech }
      expect(missingCantoneseRewrite('yue', 'zh', route)).toBe(true)
      for (const id of ['plamo-3', 'hunyuan-mt-3', 'hunyuan-mt-2', 'hunyuan-mt', 'transcription-only']) {
        expect(missingCantoneseRewrite('yue', 'zh', { ...route, translatorEngineId: id })).toBe(false)
      }
    }
    const local = { ...auto, translatorEngineId: 'hunyuan-mt-2' }
    expect(missingCantoneseRewrite('yue', 'zh', local, 'google-translate')).toBe(true)
    expect(missingCantoneseRewrite('yue', 'zh', { ...auto, selectedSpeech: 'qasr' })).toBe(false)
    expect(missingCantoneseRewrite('yue', 'zh', { mode: 'e2e' })).toBe(false)
    expect(missingCantoneseRewrite('yue', 'en', auto)).toBe(false)
    expect(missingCantoneseRewrite('zh', 'yue', auto)).toBe(false)
  })

  const yue = { source: 'yue', target: 'en' }
  const zh = { source: 'zh', target: 'en' }

  it('separates Cantonese, Mandarin and auto even with the same speech backend', () => {
    expect(changedCaptionRoute(zh, yue)).toBe(true)
    expect(changedCaptionRoute(yue, zh, 'turbo', 'turbo')).toBe(true)
    expect(changedCaptionRoute(yue, { ...yue, target: 'zh' }, 'sense', 'sense')).toBe(true)
    expect(changedCaptionRoute(yue, yue, 'sense', 'turbo')).toBe(true)
    expect(changedCaptionRoute(yue, yue, 'turbo', undefined)).toBe(true)
    expect(changedCaptionRoute(yue, yue, 'turbo', 'turbo')).toBe(false)
    expect(changedCaptionRoute(yue, yue)).toBe(false)
  })

  it('restores only the chosen language and excludes old Whisper variants', () => {
    const saved = Object.freeze({ zh: 'base', yue: 'turbo' } as const)
    expect(profileFor(saved, 'zh')).toBe('base')
    expect(profileFor(saved, 'yue')).toBe('turbo')
    expect(profileFor(saved, 'auto')).toBeUndefined()
    expect(profileFor({yue:'base'}, 'yue')).toBeUndefined()
    expect(speechOptions('yue', true, true)).toEqual(['sense','turbo','qasr'])
    expect(engineOf('turbo','sensevoice-sherpa')).toBe('whisper-local')
    expect(whisperChoices.turbo).toBe('large-v3-turbo')
    expect(resolveSpeechEngine('yue', 'whisper-local', true)).toBe('sensevoice-sherpa')
  })

  it('permits only known Cantonese decoders under a speech lock', () => {
    expect(managedSpeech('yue','whisper-local','large-v3-turbo')).toBe('turbo')
    expect(managedSpeech('yue','sensevoice-sherpa','base')).toBeUndefined()
    for (const variant of ['base','kotoba-v2.0','unknown',undefined]) {
      expect(() => managedSpeech('yue','whisper-local',variant)).toThrow(/廣東話/)
    }
    expect(() => managedSpeech('yue','unregistered','large-v3-turbo')).toThrow(/廣東話/)
    expect(managedSpeech('zh','whisper-local','base')).toBeUndefined()
  })

  it('reserves the speech selection map for library IPC', () => {
    expect(writesSpeechSelections({ speechSelections: { yue:'base' } })).toBe(true)
    expect(writesSpeechSelections({ 'speechSelections.yue': 'turbo' })).toBe(true)
    expect(writesSpeechSelections({ sourceLanguage:'yue', targetLanguage:'zh' })).toBe(false)
  })
})
