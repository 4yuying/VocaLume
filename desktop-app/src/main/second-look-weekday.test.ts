import { expect, it, vi } from 'vitest'
import { secondLook, versions, type LookSource } from './second-look'

const edit = (draft: string, next: string) =>
  ({ from: 0, to: Buffer.byteLength(draft), bytes: Buffer.from(next), ratio: 0.55, gain: 0.7 })

function eligible(source: string, draft: string, text: string, from: LookSource = 'en'): boolean {
  return versions(source, from, draft, [edit(draft, text)]).length > 0
}

it('does not spend a read-back on a weekly quantity replacing a verified day', async () => {
  const source = 'The course meets on Monday.', draft = '週一上課。'
  const score = vi.fn(async () => ({ sum: -30, tokens: 5 }))
  const changes = ['每週一次。', '每週一千。', '每個星期 一次。', '每週一千元。'].map(s => edit(draft, s))
  expect(await secondLook(source, 'en', draft, changes, score)).toBeUndefined()
  expect(score).not.toHaveBeenCalled()
  expect(eligible('水曜日に納品します。', '週三交貨。', '每周三百件。', 'ja')).toBe(false)
  for (const next of ['每週一上課。', '週一上午上課。', '每週一十時上課。', '每週一千萬不要遲到。']) {
    expect(eligible(source, draft, next)).toBe(true)
  }
})

it('distinguishes an unchanged rate from the independent weekday in the same sentence', () => {
  const source = 'We meet on Tuesday and we train once a week.', draft = '週二集合，訓練每週一次。'
  expect(eligible(source, draft, '週三集合，訓練每週一次。')).toBe(false)
  expect(eligible(source, draft, '星期二集合，訓練每週一次。')).toBe(true)
  expect(eligible(source, draft, '禮拜貳集合，訓練每週一次。')).toBe(true)
  expect(eligible('稽古は週に一度、木曜日です。', '練習每週一次，星期四舉行。', '練習每週一次，星期日舉行。', 'ja')).toBe(false)
})

it('retains abbreviated lists, corrections of wrong drafts and the original protections', () => {
  expect(eligible('Service on Monday and Wednesday, one report each week.', '週一與週三營運，報告每週一次。', '週一、三營運，報告每週一次。')).toBe(true)
  expect(eligible('We meet on Monday.', '週二上課。', '週一上課。')).toBe(true)
  expect(eligible('We meet on Monday.', '每週一次。', '週二上課。')).toBe(false)
  expect(eligible('We meet on Monday.', '週一上課。', '週日上課。')).toBe(false)
  expect(eligible('We meet on Monday.', '週一上課。', '上課。')).toBe(false)
})

it('does not use a weekly count and an unrelated week marker as a verified day', () => {
  const source = 'We file the plan on Friday.', draft = '週五送件。'
  for (const text of ['每週五天。', '週末休息，每週五次。', '本週，改為每星期五次。', '每週五次的送件。']) {
    expect(eligible(source, draft, text)).toBe(false)
  }
  expect(eligible('月曜日に点検します。', '週一檢查。', '每週一次的檢查。', 'ja')).toBe(false)
  expect(eligible('The weather is fine on Friday.', '週五晴朗。', '每週五天氣晴朗。')).toBe(true)
  expect(eligible('The deputy chairs on Mondays.', '次長週一主持。', '每週一次長主持。')).toBe(true)
  expect(eligible('We file on Monday.', '週一送件。', '禮拜壹送件，每週一次。')).toBe(true)
})
