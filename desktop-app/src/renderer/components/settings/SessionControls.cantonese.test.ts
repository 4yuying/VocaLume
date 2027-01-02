import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { SessionControls } from './SessionControls'

const locale = vi.hoisted(() => ({ value: 'en' }))
vi.mock('../../ui-language', () => ({ t: (key: string) => key, uiLocale: () => locale.value }))

type Props = Parameters<typeof SessionControls>[0]
function render(overrides: Partial<Props>): string {
  return renderToStaticMarkup(createElement(SessionControls, {
    view: 'controls', enabled: true, isRunning: false, isStarting: false,
    engineMode: 'online', apiKey: '', deeplApiKey: '', geminiApiKey: '',
    microsoftApiKey: '', microsoftRegion: '', status: 'Ready', sessionDuration: '',
    onStart: vi.fn(), onStop: vi.fn(), lastTranscriptPath: null, summaryText: null,
    isSummarizing: false, onGenerateSummary: vi.fn(), onSetStatus: vi.fn(), sessions: [],
    ...overrides
  }))
}

const disabled = (props: Partial<Props>): boolean => /<button\b[^>]*\sdisabled=/.test(render(props))

it('requires the configured provider only when it is used by the target', () => {
  for (const engineMode of ['online', 'online-deepl', 'online-gemini', 'online-microsoft', 'rotation'] as const) {
    expect(disabled({ engineMode, targetLanguage: 'yue' })).toBe(false)
    expect(disabled({ engineMode, targetLanguage: 'zh' })).toBe(true)
    expect(disabled({ engineMode })).toBe(true)
    expect(disabled({ engineMode, targetLanguage: 'yue', isStarting: true })).toBe(true)
    expect(disabled({ engineMode, targetLanguage: 'zh', isRunning: true })).toBe(false)
    expect(disabled({ engineMode, targetLanguage: 'zh', enabled: false })).toBe(false)
  }
  expect(disabled({ engineMode: 'online-public', targetLanguage: 'zh' })).toBe(false)
  expect(disabled({ engineMode: 'offline-hymt3', targetLanguage: 'zh' })).toBe(false)
})

it('keeps model errors intact and explains a managed refusal in each locale', () => {
  const status = 'Error: Your managed translation engine does not support Cantonese captions.'
  for (const [language, term] of Object.entries({
    en: 'administrator', 'zh-TW': '管理員', 'zh-CN': '管理员', ja: '管理者', ko: '관리자'
  })) {
    locale.value = language
    expect(render({ targetLanguage: 'yue', status })).toContain(term)
    expect(render({ targetLanguage: 'yue', status: 'Error: Model missing' })).toContain('Error: Model missing')
  }
  locale.value = 'en'
})
