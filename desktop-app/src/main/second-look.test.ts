import { expect, it, vi } from 'vitest'
import { alternativesFor, readBackParts, secondLook, sentences, versions, type Alternative } from './second-look'
import type { PlamoPart } from './plamo-3-prompt'

/** Replace `before` in the written text, the way the helper reports it: by byte offsets. */
const swap = (written: string, before: string, after: string, gain = 0): Alternative => {
  const from = Buffer.byteLength(written.slice(0, written.indexOf(before)))
  return { from, to: from + Buffer.byteLength(before), gain, ratio: 0.6, bytes: Buffer.from(after) }
}
/** Read back with a fixed sum for each Chinese text, ten source tokens long. */
const reader = (sums: Record<string, number>) => vi.fn(async (parts: PlamoPart[]) => {
  const text = parts[2] as string
  if (!(text in sums)) throw new Error(`unexpected ${text}`)
  return { sum: sums[text], tokens: 10 }
})
const source = 'No stalls were damaged. We closed early.', written = '沒有任何車輛受損。我們提前收工。'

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
