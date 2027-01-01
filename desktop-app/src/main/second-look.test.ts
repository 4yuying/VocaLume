import { expect, it, vi } from 'vitest'
import { alternativesFor, readBackParts, secondLook, sentences, versions, type Alternative } from './second-look'
import type { PlamoPart } from './plamo-3-prompt'

/** Replace `before` in the written text, the way the helper reports it: by byte offsets. */
const swap = (written: string, before: string, after: string, gain = 0): Alternative => {
  const from = Buffer.byteLength(written.slice(0, written.indexOf(before)))
  return { from, to: from + Buffer.byteLength(before), gain, ratio: 0.6, bytes: Buffer.from(after) }
}
it.each([
  ['Doors open on Monday.', '週一開門。', '週四開門。'],
  ['Ship on Thursdays and Sundays.', '每星期四和週日出貨。', '每週日和禮拜四出貨。'],
  ['火曜日に会いましょう。', '星期二見。', '到時見。'],
  ['Start at three in the afternoon.', '下午三點開始。', '上午三點開始。'],
  ['Gates open at nine this evening.', '晚上九時開門。', '晚上十時開門。'],
  ['午前九時に集合です。', '上午九點集合。', '集合。'],
  ['It ends at five this afternoon.', '下午五點結束。', '下午五點半結束。']
])('does not score a fork that changes an explicit day or hour: %s', async (src, first, next) => {
  const score = vi.fn(async () => ({ sum: -40, tokens: 10 }))
  const from = /[ぁ-ん]/u.test(src) ? 'ja' : 'en'
  expect(await secondLook(src, from, first, [swap(first, first, next)], score)).toBeUndefined()
  expect(score).not.toHaveBeenCalled()
})

it.each([
  ['Saturday and Sunday', '週六和週日', '星期六和禮拜天'],
  ['水曜の午後二時', '週三下午兩點', '星期三下午二時整'],
  ['金曜日に届けます。', '周五送到。', '星期五送達。'],
  ['Tuesday.', '週三。', '週二。'],
  ['I sat here.', '在這裡坐了。', '我坐在這。'],
  ['Look at the highlights.', '以下三點。', '以下幾項。'],
  ['A little snack.', '一點點心。', '一點零食。'],
  ['The total this week.', '本週一共。', '本週總計。']
])('lets equivalent readings, possible repairs and ordinary prose through: %s', (src, first, next) => {
  const from = /[ぁ-ん]/u.test(src) ? 'ja' : 'en'
  expect(versions(src, from, first, [swap(first, first, next)])).toHaveLength(1)
})

/** Read back with a fixed sum for each Chinese text, ten source tokens long. */
const reader = (sums: Record<string, number>) => vi.fn(async (parts: PlamoPart[]) => {
  const text = parts[2] as string
  if (!(text in sums)) throw new Error(`unexpected ${text}`)
  return { sum: sums[text], tokens: 10 }
})
const source = 'No stalls were damaged. We closed early.', written = '沒有任何車輛受損。我們提前收工。'

it('shares identical pending scores only within one review and keeps each edit’s own gain', async () => {
  const sentence = 'Check the doors and windows before leaving.', repeated = sentence + ' ' + sentence
  const line = '先確認門窗都關好了。', improved = '請確認門窗都關好了。'
  const first = swap(line, '先確認門窗', '請確認門窗'), offset = Buffer.byteLength(line)
  const edits = [first, { ...first, from: offset + first.from, to: offset + first.to, gain: -3 }]
  const sums = { [line]: -32, [improved]: -18 }
  const score = reader(sums)
  const cancelled = vi.fn(async () => { throw new Error('cancelled') })
  const aborted = secondLook(repeated, 'en', line + line, edits, cancelled)
  const other = secondLook(repeated, 'en', line + line, edits, score)
  await expect(aborted).rejects.toThrow('cancelled')
  expect(cancelled).toHaveBeenCalledTimes(1)
  expect(await other).toBe(improved + line)
  expect(score).toHaveBeenCalledTimes(2)

  // Equal Chinese alone cannot share a score, even with another repeated source in the paragraph.
  const distinct = reader(sums)
  const asked = sentence + ' Check the doors and windows before bed. ' + sentence
  expect(await secondLook(asked, 'en', line.repeat(3), edits, distinct)).toBe(improved + line + line)
  expect(distinct).toHaveBeenCalledTimes(4)
})

it('replaces a sentence whose source reads back clearly better, and reads back only that sentence', async () => {
  const score = reader({ '沒有任何車輛受損。': -40, '沒有任何攤位受損。': -12 })
  expect(await secondLook(source, 'en', written, [swap(written, '車輛', '攤位')], score)).toBe('沒有任何攤位受損。我們提前收工。')
  expect(score.mock.calls.map(([parts]) => parts.at(-1))).toEqual(['No stalls were damaged.', 'No stalls were damaged.'])
  expect(score.mock.calls[0][0]).toEqual(readBackParts('沒有任何車輛受損。', 'No stalls were damaged.', 'en'))
})

it('keeps the text without a clear reason to change it', async () => {
  const options = [swap(written, '車輛', '攤位', 5)]
  // A little better, or only likelier.
  expect(await secondLook(source, 'en', written, options, reader({ '沒有任何車輛受損。': -40, '沒有任何攤位受損。': -39 }))).toBeUndefined()
  // Skipping words makes a text likelier too, but then its source reads back worse.
  expect(await secondLook(source, 'en', written, [swap(written, '任何車輛', '', 9)], reader({ '沒有任何車輛受損。': -40, '沒有受損。': -41 }))).toBeUndefined()
  // The sentence already reads back well: its versions are not worth asking about.
  const sound = reader({ '沒有任何車輛受損。': -15 })
  expect(await secondLook(source, 'en', written, options, sound)).toBeUndefined()
  expect(sound).toHaveBeenCalledTimes(1)
  expect(await secondLook(source, 'en', written, [], reader({}))).toBeUndefined()
})

it('takes the best version of each sentence, never two for one', async () => {
  const score = reader({ '沒有任何車輛受損。': -40, '沒有任何攤位受損。': -12, '沒有任何商品受損。': -30, '我們提前收工。': -30, '我們提早打烊。': -10 })
  const all = [swap(written, '車輛', '商品'), swap(written, '車輛', '攤位'), swap(written, '提前收工', '提早打烊')]
  expect(await secondLook(source, 'en', written, all, score)).toBe('沒有任何攤位受損。我們提早打烊。')
})

it('keeps the scored sentence boundaries when a suffix fork meets an append at EOS', async () => {
  const asked = 'Is there just one left? Only one?!', said = '只剩一個!1?'
  const end = Buffer.byteLength(said)
  const append = { from: end, to: end, bytes: Buffer.from('!'), ratio: 0.6, gain: -0.6 }
  const score = reader({ '只剩一個!': -32, '只剩一個?': -20, '1?': -32, '1?!': -20 })
  // Both forks can end before a three-token match. Only the combined text has a third sentence.
  const edits = [swap(said, '!1?', '?1?\n', -0.6), append]
  expect(versions(asked, 'en', said, edits).map(v => v.sentence)).toEqual([0, 1])
  expect(await secondLook(asked, 'en', said, edits, score)).toBeUndefined()
  expect(score).toHaveBeenCalledTimes(4)
  expect(await secondLook(asked, 'en', said, [swap(said, '!1?', '?1?', -0.6), append], score)).toBe('只剩一個?1?!')
})

it('reads the whole text back when a version changes how the sentences are cut', async () => {
  const joined = '沒有任何攤位受損，我們提前收工。'
  const score = reader({ [written]: -60, [joined]: -20 })
  expect(await secondLook(source, 'en', written, [swap(written, '車輛受損。', '攤位受損，')], score)).toBe(joined)
  // A very long text is not read back as a whole.
  const long = `${source} ${'It rained on every one of those days. '.repeat(12)}`.trim()
  expect(await secondLook(long, 'en', written, [swap(written, '車輛受損。', '攤位受損，')], reader({}))).toBeUndefined()
})

it('never offers a version that loses a number or a name, or that copies the source', () => {
  const asked = 'Mina sold 12 jackets at 7:30.', said = 'Mina 在 7:30 賣出 12 件外套。'
  const texts = (...list: Alternative[]) => versions(asked, 'en', said, list).map(v => v.text)
  expect(texts(swap(said, '12', '十幾'), swap(said, 'Mina', '她'), swap(said, '外套', 'jackets'), swap(said, '外套', 'ジャケット'))).toEqual([])
  expect(texts(swap(said, '外套', '夾克'), swap(said, '外套', '夾克'), swap(said, '外套', '外套'))).toEqual(['Mina 在 7:30 賣出 12 件夾克。'])
  // Half of a character is not a text.
  const cut = swap(said, '外套', '夾克')
  expect(versions(asked, 'en', said, [{ ...cut, bytes: cut.bytes.subarray(0, 4) }])).toEqual([])
})

it('cuts both languages into the same sentences', () => {
  expect(sentences('We met at 5.30 p.m. Then it rained. "Really?" she said.', 'en')).toEqual(['We met at 5.30 p.m.', 'Then it rained.', '"Really?"', 'she said.'])
  expect(sentences('雨だった。「本当？」と聞いた。帰ろう！', 'ja')).toEqual(['雨だった。', '「本当？」', 'と聞いた。', '帰ろう！'])
  expect(sentences('沒有句號', 'zh')).toEqual(['沒有句號'])
  expect([alternativesFor('a'.repeat(200), 'en'), alternativesFor('a'.repeat(201), 'en'), alternativesFor('あ'.repeat(91), 'ja')]).toEqual([4, 6, 6])
})

it.each([
  ['商店八時十五分開門。', '商店八時十五時開門。'],
  ['下午兩點半出發。', '上午兩點半出發。'],
  ['週五下午兩點半報到。', '週五上午兩點半報到。'],
  ['星期二八時十分確認。', '星期二九時十分確認。'],
  ['九時十五分之後集合。', '九時十五時之後集合。'],
  ['八點半點名。', '九點半點名。'],
  ['晚间八点半开门。', '八点半开门。'],
  ['五點三刻進場，七點半散場。', '七點半進場，五點三刻散場。'],
  ['北門九點半開，南門九點半開。', '北門九點半開，南門照常開。'],
  ['九时零五分抵达。', '九时零五分之一抵达。'],
  ['８時２５分截止。', '8點25點截止。'],
  ['晚上十一點四十分有一班。', '晚上十一點十四分有一班。'],
  ['八時五分送達。', '八時五十分送達。']
])('keeps the time in a finished translation before scoring %s', async (a, b) => {
  const score = vi.fn(async () => ({ sum: -40, tokens: 10 }))
  expect(await secondLook('Check the schedule.', 'en', a, [swap(a, a, b)], score)).toBeUndefined()
  expect(score).not.toHaveBeenCalled()
})

it.each([
  ['下午兩點半開館。', '下午二時三十分開館。'],
  ['七点一刻起飛。', '七時十五分起飛。'],
  ['晚上九時〇五分集合。', '晚上九點零五分集合。'],
  ['２時３０分下課。', '2點30分放學。'],
  ['差一點就碰到了。', '險些撞上。'],
  ['等兩小時十五分鐘。', '等候兩個小時又一刻鐘。'],
  ['得三點五分。', '拿到三分半。'],
  ['這題得八點五零分。', '此題得八點五分。'],
  ['晚間八點半入場。', '晚间八点半入场。'],
  ['週三上午九點半辦理。', '週三 上午九時三十分辦理。'],
  ['占比為七點十五分之二。', '只占很小比例。'],
  ['每份為八點五分之一。', '每份都是總量的一部分。']
])('allows equivalent clock phrases and does not treat ambiguous points as clocks: %s', (a, b) => {
  expect(versions('時刻を確認します。', 'ja', a, [swap(a, a, b)])).toHaveLength(1)
})

it('still checks other numbers even if the time is equivalent', () => {
  const a = '兩人共 90 元，下午三點半出車。'
  const b = '兩人共 95 元，下午三時三十分出車。'
  expect(versions('The fare is 90.', 'en', a, [swap(a, a, b)])).toHaveLength(0)
})
