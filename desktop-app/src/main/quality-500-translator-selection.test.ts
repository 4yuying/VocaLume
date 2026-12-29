import { expect, it, vi } from 'vitest'
import { shareTranslatorSelection } from './companion-scheduler'

it('releases the old reference once and keeps repeated paragraphs independent', async () => {
  const release = vi.fn(async () => {})
  const translate = vi.fn(async (text: string) => text)
  const select = shareTranslatorSelection(async (_mode: string) => {
    await release()
    return { translate }
  })
  const read = async (text: string) => (await select('offline-plamo3')).translate(text)
  expect(await Promise.all([read('same'), read('same'), read('other')])).toEqual(['same', 'same', 'other'])
  expect(release).toHaveBeenCalledTimes(1)
  expect(translate).toHaveBeenCalledTimes(3)
})

it('shares a failed selection only until settlement, with no automatic retry', async () => {
  let calls = 0
  const select = shareTranslatorSelection(async (mode: string) => {
    if (++calls === 1) throw new Error('release failed')
    return mode
  })
  const results = await Promise.allSettled([select('a'), select('a')])
  expect(results.map(r => r.status)).toEqual(['rejected', 'rejected'])
  expect(calls).toBe(1)
  expect(await select('a')).toBe('a')
  expect(calls).toBe(2)
})

it('isolates sockets and modes and ignores stale cleanup', async () => {
  let resume!: () => void
  const gate = new Promise<void>(resolve => { resume = resolve })
  const factory = async (mode: string) => {
    if (mode === 'b') await gate
    return { mode }
  }
  const first = shareTranslatorSelection(factory)
  const second = shareTranslatorSelection(factory)
  const old = first('a')
  const current = first('b')
  const other = second('b')
  expect((await old).mode).toBe('a')
  expect(first('b')).toBe(current)
  resume()
  expect(await current).not.toBe(await other)
  expect(first('b')).not.toBe(current)
})
