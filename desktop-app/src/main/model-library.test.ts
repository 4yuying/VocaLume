import { describe, expect, it } from 'vitest'
import { engineOf, modelLanguage, profileFor, speechOptions, textOptions, modelLanguages, type SpeechSelections } from '../model-catalog'

describe('offline model library', () => {
  it('recognizes locale aliases without guessing a model for automatic or unknown languages', () => {
    expect(['zh-TW','zh-Hans','en-GB','ja','yue-HK','ko-KR','fr','auto'].map(modelLanguage))
      .toEqual(['zh','zh','en','ja','yue','ko',undefined,undefined])
  })
  it('never sends spoken Cantonese to a recognizer which uses Mandarin for that code', () => {
    const saved: SpeechSelections = { yue: 'base', zh: 'base', en: 'turbo', ko: 'zipko', ja: 'haas5' }
    expect(profileFor(saved,'yue')).toBeUndefined()
    expect(profileFor(saved,'zh-TW')).toBe('base')
    expect(profileFor(saved,'ja')).toBe('haas5')
    expect(profileFor(saved,'ko')).toBe('zipko')
    expect(profileFor(saved,'en')).toBe('turbo')
    expect(profileFor(saved,'auto')).toBeUndefined()
    expect(speechOptions('yue',true,true)).toEqual(['sense','turbo','qasr'])
    expect(profileFor({yue:'turbo'},'yue-HK')).toBe('turbo')
    expect(textOptions('en','yue')).toEqual(['hymt'])
    expect(textOptions('ja','yue-HK')).toEqual(['hymt'])
  })
  it('only exposes native engines where the runtime is available', () => {
    for (const lang of modelLanguages) {
      expect(speechOptions(lang,false,false)).not.toContain('zipko')
      expect(speechOptions(lang,false,false)).not.toContain('haas8')
      expect(speechOptions(lang,false,false)).not.toContain('haas5')
      expect(speechOptions(lang,false,false)).toContain('sense')
    }
    expect(speechOptions('ko',true,true)).toContain('zipko')
    expect(speechOptions('ja',true,true)).toContain('haas8')
    expect(speechOptions('ja',true,true)).toContain('haas5')
  })
  it('keeps an explicit phrase mode, avoids silent translation changes and rejects invalid mappings', () => {
    expect(engineOf('haas5','haas-ja-recommended')).toBe('haas-ja-recommended')
    expect(engineOf('haas8','whisper-local')).toBe('haas-ja-fast')
    expect(engineOf('turbo','haas-ja-fast')).toBe('whisper-local')
    expect(engineOf('sense','haas-ja-fast')).toBe('sensevoice-sherpa')
    expect(profileFor({en:'haas5',ko:'base'},'en')).toBeUndefined()
    expect(profileFor({en:'haas5',ko:'base'},'ko')).toBeUndefined()
    expect(textOptions('ja','zh')).toEqual(['plamo','hymt'])
  })
})
