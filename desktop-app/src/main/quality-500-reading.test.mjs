import { Buffer } from 'node:buffer'
import { expect, it, vi } from 'vitest'
import { secondLook, versions } from './second-look'

const replace = (written, text) => ({
  from: 0, to: Buffer.byteLength(written), bytes: Buffer.from(text), gain: 0, ratio: 0.6
})
const offered = (source, written, ...texts) =>
  versions(source, 'en', written, texts.map(text => replace(written, text))).map(v => v.text)

it('retains the translated order, signs and units even when the source order differs', () => {
  const written = '乙為−３％，甲為２％。'
  const good = '乙占-3%，甲占2%。'
  expect(offered('A is 2%, B is -3%.', written, good, '乙為3%，甲為2%。',
    '乙為2%，甲為-3%。', '乙為-3，甲為2%。')).toEqual([good])
})

it('keeps repeated Latin names even when the same letters are still present', () => {
  const good = 'Éva 看見 Eve，Éva 揮手。'
  expect(offered('Éva saw Eve and Éva waved.', 'Éva 看到 Eve，Éva 揮手。',
    'Éva 看到 Eve，她揮手。', 'Eve 看到 Éva，Éva 揮手。', good)).toEqual([good])
})

it('does not score dropped negatives, deleted echoes or spacing-only edits', async () => {
  const written = '咚！咚！門沒開。我沒走。'
  const score = vi.fn()
  const list = ['咚！門沒開。我沒走。', '咚！咚！門開了。我沒走。', '咚！ 咚！門沒開。我沒走。']
  expect(await secondLook('ドン！ドン！扉は開かなかった。私は帰らなかった。', 'ja', written,
    list.map(text => replace(written, text)), score)).toBeUndefined()
  expect(score).not.toHaveBeenCalled()
})

it('scores a distinct local paraphrase once and allows a different negative marker', async () => {
  const written = '門沒開。風停了。'
  const score = vi.fn(async parts => ({ tokens: 10, sum: parts[2] === '門未開。' ? -10 : -40 }))
  const list = ['門未開。風停了。', '門未開。 風停了。']
  expect(await secondLook('扉は開かなかった。風が止んだ。', 'ja', written,
    list.map(text => replace(written, text)), score)).toBe(list[0])
  expect(score).toHaveBeenCalledTimes(2)
  expect(score.mock.calls.map(([parts]) => parts.at(-1))).toEqual(['扉は開かなかった。', '扉は開かなかった。'])
})
