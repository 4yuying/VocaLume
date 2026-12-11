import { expect, it } from 'vitest'
import { selectApplicableGlossary, formatGlossaryPrompt, formatStreamTermsPrompt } from './glossary-utils'

const glossary = [
  { source: 'アーカイブ', target: '直播存檔' },
  { source: 'リスポーン', target: '重生' }
]

it('passes only glossary terms the sentence actually contains', () => {
  expect(selectApplicableGlossary('アーカイブで見てください。', glossary))
    .toEqual([{ source: 'アーカイブ', target: '直播存檔' }])
  // An unused term must not reach the prompt, where the model may insert it.
  expect(selectApplicableGlossary('今日は雨ですね。', glossary)).toBeUndefined()
  expect(selectApplicableGlossary('リスポーンしてアーカイブを見る', glossary)).toHaveLength(2)
  expect(selectApplicableGlossary('any text', undefined)).toBeUndefined()
  expect(selectApplicableGlossary('any text', [])).toEqual([])
})

it('produces no terminology section when nothing applies', () => {
  expect(formatGlossaryPrompt(selectApplicableGlossary('今日は雨ですね。', glossary))).toBe('')
  expect(formatGlossaryPrompt(selectApplicableGlossary('アーカイブを見る', glossary)))
    .toContain('直播存檔')
})

it('asks the translator to repair misheard stream names only for sentences that may name someone', () => {
  const terms = ['千石ユノ', 'ネオポルテ', 'モンスターハンターワイルズ']
  // Arrange + Act: a misheard name with an honorific
  const prompt = formatStreamTermsPrompt('戦国イノさんと遊びます', terms, 'zh')
  // Assert
  expect(prompt).toContain('千石ユノ、ネオポルテ、モンスターハンターワイルズ')
  expect(prompt).toContain('讀音相近')
  expect(prompt).toContain('不要加入任何名稱')
  expect(formatStreamTermsPrompt('今日は雨です', terms, 'zh')).toBe('')
  expect(formatStreamTermsPrompt('千石ユノです', terms, 'zh')).not.toBe('')
  expect(formatStreamTermsPrompt('ゲームしよう', terms, 'en')).toContain('sounds like one of them')
  expect(formatStreamTermsPrompt('ゲームしよう', [], 'zh')).toBe('')
  expect(formatStreamTermsPrompt('ゲームしよう', Array.from({ length: 30 }, (_, i) => `名${i}`), 'zh').match(/名\d+/g)).toHaveLength(15)
})
