import { expect, it } from 'vitest'
import { absorbedAcknowledgement } from './overlap-caption'

it('reconciles an acknowledgement when the whole primary arrives late', () => {
  expect(absorbedAcknowledgement('了解!', '了解まだそこでpk取れてよ')).toBe(true)
  expect(absorbedAcknowledgement('なるほど。', 'なるほど！')).toBe(true)
  expect(absorbedAcknowledgement('わかった', 'わかった、次は左だよ')).toBe(true)
  for (const line of ['了解？', '了解しない', '了解って言った', '「了解」って', '了解じゃない', '何を了解したの']) {
    expect(absorbedAcknowledgement('了解!', line)).toBe(false)
  }
  expect(absorbedAcknowledgement('逃げて', '逃げてまだそこにいる')).toBe(false)
  expect(absorbedAcknowledgement('了解、後ろにいる', '了解まだそこで')).toBe(false)
})
