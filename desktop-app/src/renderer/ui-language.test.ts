import { expect, it } from 'vitest'
import { translateUiText } from '../../../extension/ui-language.mjs'
import { sessionStatus } from './ui-language'

it('translates nested startup errors once using the current interface language', () => {
  const detail = '管理設定指定的語音模型缺檔或本機不支援，請聯絡管理員。'
  for (const locale of ['zh-TW', 'zh-CN', 'en', 'ja', 'ko'] as const) {
    const status = sessionStatus('Error: Error: ' + detail, locale)
    expect(translateUiText(status, locale)).toBe(translateUiText('Error: {0}', locale, [translateUiText(detail, locale)]))
  }
  expect(sessionStatus('Error: Error: 沒有聽到說話聲。', 'en')).toBe('Error: No speech was heard.')
  expect(sessionStatus('Error: Error: Unmapped detail', 'en')).toBe('Error: Unmapped detail')
  expect(sessionStatus('Error: Translation failed: detail', 'ja')).toBe('Error: Translation failed: detail')
  expect(sessionStatus('Listening...', 'ko')).toBe('Listening...')
})
