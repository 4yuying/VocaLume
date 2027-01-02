import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { TranslatorSettings } from './TranslatorSettings'
import { liveAudioNotice } from './ConfigSummary'
import { SpeakerSettings } from './SpeakerSettings'
import { LanguageSettings } from './LanguageSettings'

vi.mock('../../ui-language', () => ({ t: (message: string) => message, uiLocale: () => 'en' }))

type Props = Parameters<typeof TranslatorSettings>[0]
function render(overrides: Partial<Props>) {
  const props = {
    engineMode: 'auto',
    installedModels: ['plamo', 'hymt'],
    adaptiveRoutingEnabled: true,
    adaptiveRoutingShortThreshold: 10,
    adaptiveRoutingLongThreshold: 40,
    adaptiveRoutingQualityEngine: 'hunyuan-mt',
    disabled: false,
    ...overrides
  } as Props
  return renderToStaticMarkup(createElement(TranslatorSettings, props))
}

it('warns about the actual live audio override without suggesting fallback to a second provider', () => {
  const cloud = { cloudRealtimeEnabled: true, hasOpenaiKey: true, geminiLiveEnabled: true, hasGeminiLiveKey: true }
  expect(liveAudioNotice(true, 'en', cloud)).toContain('send audio to OpenAI')
  expect(liveAudioNotice(true, 'en', { ...cloud, hasOpenaiKey: false })).toBe('')
  expect(liveAudioNotice(true, 'ja', { ...cloud, cloudRealtimeEnabled: false })).toContain('send audio to Gemini Live')
  expect(liveAudioNotice(true, 'yue', cloud)).toBe('')
  expect(liveAudioNotice(false, 'en', cloud)).toBe('')
})

it('keeps routing accessible in Auto and when a saved preference is inactive', () => {
  expect(render({ adaptiveRoutingEnabled: false })).toContain('Adaptive quality routing')
  expect(render({})).toContain('aria-label="Quality engine"')
  expect(render({ routingPaused: true })).toContain('Routing is inactive')
  expect(render({ engineMode: 'offline-hunyuan-mt' })).toContain('Routing is inactive')
  expect(render({ engineMode: 'online-public' })).toContain('Adaptive quality routing')
  expect(render({ adaptiveRoutingShortThreshold: 40 })).toContain('Thresholds overlap')
})

it('shows the selected installed engine without a first-use download prompt', () => {
  for (const engineMode of ['offline-plamo3', 'offline-hymt3'] as const) {
    const html = render({ engineMode })
    expect(html).toMatch(/type="radio"[^>]*checked=""/)
    expect(html).not.toContain('Downloads on first use')
  }
  expect(render({ installedModels: [] })).toContain('Downloads on first use (~573 MB)')
})

it('keeps both shared engines visible for Cantonese without reporting installed or pending models as missing', () => {
  const prefs = { showSharedModels: true, routingPaused: true, adaptiveRoutingQualityEngine: 'hunyuan-mt-3' }
  for (const html of [render(prefs), render({ ...prefs, installedModels: undefined })]) {
    expect(html).toContain('Hy-MT3 1.8B (Offline)')
    expect(html).toContain('PLaMo 3 Translate 0.8B (Offline)')
    expect(html).toContain('value="hunyuan-mt-3"')
    expect(html).not.toContain('Downloads on first use')
    expect(html).not.toContain('Saved choice · model missing')
  }
  const partial = render({ ...prefs, installedModels: ['plamo'] })
  expect(partial).toContain('Saved choice · model missing')
  expect(partial).toContain('Downloads on first use (~1.35 GB)')
  expect(partial).not.toContain('Downloads on first use (~573 MB)')
})

it('matches the visible language labels and supports swapping both Cantonese directions', () => {
  const picker = (sourceLanguage: 'auto' | 'yue' | 'en', transcriptionOnly = false, disabled = false) =>
    renderToStaticMarkup(createElement(LanguageSettings, {
      sourceLanguage, targetLanguage: sourceLanguage === 'yue' ? 'en' : 'yue',
      onSourceLanguageChange: vi.fn(), onTargetLanguageChange: vi.fn(), transcriptionOnly, disabled
    }))
  for (const html of [picker('yue'), picker('en')]) {
    expect(html).toContain('aria-label="Spoken language"')
    expect(html).toContain('aria-label="Translate into"')
    expect(html).toMatch(/<button[^>]*aria-label="Swap translation languages"/)
    expect(html).not.toMatch(/<button[^>]*disabled=/)
  }
  for (const html of [picker('auto'), picker('yue', true), picker('yue', false, true)]) {
    expect(html).toMatch(/<button[^>]*disabled=/)
  }
})

it('keeps the local speaker control available only on supported systems', () => {
  const speaker = (available: boolean) => renderToStaticMarkup(createElement(SpeakerSettings, {
    available, platform: 'win32', speakerDiarizationEnabled: true,
    onSpeakerDiarizationEnabledChange: vi.fn(), disabled: false
  }))
  expect(speaker(true)).toContain('Enable speaker identification')
  expect(speaker(false)).toBe('')
})

it('hides Hy-MT2 from the picker even when restoring old settings', () => {
  for (const engineMode of ['auto', 'offline-hymt2'] as const) {
    const html = render({ engineMode, installedModels: [] })
    expect(html).not.toContain('Hy-MT2')
    expect(html).toContain('Hy-MT3')
    expect(html).toContain('PLaMo')
  }
})
