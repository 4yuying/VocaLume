import { expect, it, vi } from 'vitest'
import { canSubmitText, guessTextLanguage, runTextRequest, textDestination } from './TextTranslation'

vi.mock('../../ui-language', () => ({ t: (key: string) => key }))

it('keeps unsure guesses and pasted links out of automatic translation', () => {
  expect(guessTextLanguage('駅の出口はあちらです。')).toBe('ja')
  expect(guessTextLanguage('첫 번째 정류장입니다.')).toBe('ko')
  expect(guessTextLanguage('請把這裡的燈關掉。')).toBe('zh')
  expect(guessTextLanguage('Where is the nearest station?')).toBe('en')
  for (const sample of ['南山', 'Paris', 'https://the.void.test/hello', '안녕かな', '312.5']) expect(guessTextLanguage(sample)).toBeUndefined()
})
it('uses a temporary target only for unpinned same-language input', () => {
  expect(textDestination('ja', 'ja', true)).toBe('zh')
  expect(textDestination('zh', 'zh', true)).toBe('ja')
  expect(textDestination('zh', 'zh', false)).toBe('zh')
  expect(textDestination('ja', 'en', true)).toBe('en')
})

it('waits for cancellation cleanup and sends only the latest draft', async () => {
  const slot = { current: undefined as Promise<string> | undefined }
  let release!: () => void
  const previous = runTextRequest(slot, () => true, () => new Promise<string>((_, reject) => {
    release = () => reject(new Error('cancelled'))
  }))
  const obsolete = vi.fn(async () => 'stale')
  const latest = vi.fn(async () => 'ready')
  let changed = false
  const second = runTextRequest(slot, () => !changed, obsolete)
  changed = true
  const third = runTextRequest(slot, () => true, latest)
  expect(latest).not.toHaveBeenCalled()
  release()
  await expect(previous).rejects.toThrow('cancelled')
  await expect(second).resolves.toBeUndefined()
  await expect(third).resolves.toBe('ready')
  expect(obsolete).not.toHaveBeenCalled()
  expect(latest).toHaveBeenCalledTimes(1)
  expect(slot.current).toBeUndefined()
})

const ready = {
  message: 'こんにちは', source: 'ja', target: 'zh',
  active: true, enabled: true, busy: false, composing: false
} as const

it('keeps non-empty IME drafts local until composition ends', () => {
  for (const message of ['にほん', '注音', '한글', '中文', 'line one\nline two']) {
    expect(canSubmitText({ ...ready, message, composing: true })).toBe(false)
    expect(canSubmitText({ ...ready, message })).toBe(true)
  }
})

it('still requires a visible, enabled, idle form and a valid language pair', () => {
  expect(canSubmitText({ ...ready, active: false })).toBe(false)
  expect(canSubmitText({ ...ready, enabled: false })).toBe(false)
  expect(canSubmitText({ ...ready, busy: true })).toBe(false)
  expect(canSubmitText({ ...ready, target: 'ja' })).toBe(false)
  expect(canSubmitText({ ...ready, message: '   ' })).toBe(false)
  expect(canSubmitText({ ...ready, message: 'あ'.repeat(3000) })).toBe(true)
  expect(canSubmitText({ ...ready, message: 'あ'.repeat(3001) })).toBe(false)
})
