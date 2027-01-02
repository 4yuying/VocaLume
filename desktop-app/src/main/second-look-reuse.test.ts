import { expect, it, vi } from 'vitest'
import { readBackParts, secondLook } from './second-look'

it('splits each original once and scores both sentences and both edits in full', async () => {
  // Full-width digits distinguish the raw inputs from normalized anchor checks.
  const source = 'Door １ is open. Door ２ is closed.'
  const written = '１號門開著。２號門關著。'
  const edits = [['開著', '已開'], ['關著', '已關']].map(([before, after]) => {
    const from = Buffer.byteLength(written.slice(0, written.indexOf(before)))
    return { from, to: from + Buffer.byteLength(before), bytes: Buffer.from(after), gain: -0.1, ratio: 0.9 }
  })
  const calls: [ReturnType<typeof readBackParts>, number][] = []
  const match = vi.spyOn(String.prototype, 'match')
  let result: Promise<string | undefined>, scans: string[]
  try {
    result = secondLook(source, 'en', written, edits, async (parts, scored) => {
      calls.push([parts, scored])
      return { sum: String(parts[2]).includes('已') ? -3 : -12, tokens: 3 }
    })
    scans = match.mock.contexts.map(String)
  } finally {
    match.mockRestore()
  }
  expect(await result).toBe('１號門已開。２號門已關。')
  expect(calls).toHaveLength(4)
  for (const [text, original] of [
    ['１號門開著。', 'Door １ is open.'], ['１號門已開。', 'Door １ is open.'],
    ['２號門關著。', 'Door ２ is closed.'], ['２號門已關。', 'Door ２ is closed.']
  ]) expect(calls).toContainEqual([readBackParts(text, original, 'en'), 1])
  for (const input of [source, written]) expect(scans.filter(value => value === input)).toHaveLength(1)
})
