import { expect, it } from 'vitest'
import { shortenRuns } from './page-runs'

it('preserves repeated digits and repeated alphanumeric units in rejected page retries', () => {
  for (const token of ['0', '１２', 'A7', '١٢', '3.']) {
    const text = 'Ref ' + token.repeat(9) + ' END'
    expect(shortenRuns(text)).toBe(text)
  }
})

it('still shortens a long sound without changing a nearby amount or short echo', () => {
  const amount = '1' + '0'.repeat(8)
  expect(shortenRuns(amount + '円。' + 'ドン'.repeat(9) + '！')).toBe(amount + '円。' + 'ドン'.repeat(4) + '！')
  expect(shortenRuns('Tap! Tap!')).toBe('Tap! Tap!')
})
