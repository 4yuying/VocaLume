// The default Vitest include pattern collects .test.ts only.
import './quality-500-reading.test.mjs'
import { expect, it } from 'vitest'
import { versions, type LookSource } from './second-look'

function candidates(from: LookSource, source: string, written: string, ...choices: string[]) {
  return versions(source, from, written, choices.map(text => ({
    from: 0, to: Buffer.byteLength(written), bytes: Buffer.from(text), gain: 0, ratio: 0.6
  }))).map(version => version.text)
}

it('allows typography changes around Japanese names but rejects additional kana', () => {
  expect(candidates('ja', '東京・大阪間', '東京和大阪之間', '東京・大阪之間', '東京と大阪之間',
    '東京ﾄ大阪之間')).toEqual(['東京・大阪之間'])
})

it('keeps mixed identifiers across width changes and protects adjacent numerals', () => {
  expect(candidates('en', 'Use B7 twice.', '用Ｂ７兩次。', '使用B7兩次。', '使用B8兩次。',
    '使用7兩次。')).toEqual(['使用B7兩次。'])
})

it('recognizes spaced signs and percentages without accepting reversals', () => {
  expect(candidates('ja', '変化率は−５％。', '變化率為− 5 %。', '變動率為-5%。',
    '變動率為5%。', '變動率為+5%。', '變動率為-5。')).toEqual(['變動率為-5%。'])
})

it('allows recovery of a single source-qualified amount but no invented unit or new value', () => {
  expect(candidates('en', 'Down 6%.', '下降6。', '下降6%。', '下降6‰。', '下降8%。')).toEqual(['下降6%。'])
  expect(candidates('ja', '気温は−２度。', '氣溫為2度。', '氣溫為-2度。', '氣溫為+2度。')).toEqual(['氣溫為-2度。'])
  expect(candidates('en', 'From 2 to 6%.', '從2到6。', '從2到6%。')).toEqual([])
})

it('allows short negative paraphrases and a joined echo, but no pure deletion', () => {
  expect(candidates('ja', '立入禁止', '禁止進入', '不得進入', '可以進入')).toEqual(['不得進入'])
  expect(candidates('en', 'Tap! Tap!', '嗒！嗒！', '嗒、嗒！', '嗒！')).toEqual(['嗒、嗒！'])
})

it('does not infer a negative amount from a hyphenated product code', () => {
  expect(candidates('en', 'Use B-7.', '使用7號。', '使用-7號。')).toEqual([])
})
