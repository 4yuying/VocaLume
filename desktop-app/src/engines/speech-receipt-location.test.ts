import { expect, it, vi } from 'vitest'
import { configureSpeechReceipts, usable, verified, verifySpeechFile } from './speech-files'
import { matches } from './model-transfer'

const permission = vi.hoisted(() => vi.fn())
vi.mock('node:fs', async importOriginal => ({
  ...await importOriginal<typeof import('node:fs')>(),
  statSync: () => ({ isFile: () => true, size: 3n, dev: 1n, ino: 2n, birthtimeNs: 3n, mtimeNs: 4n, ctimeNs: 5n }),
  accessSync: permission
}))
vi.mock('./model-transfer', () => ({ matches: vi.fn(async () => true) }))

it('rechecks read permission after restart and never transfers a receipt to a new location', async () => {
  const receipts = new Map<string, { stamp: string; valid: boolean }>()
  const cache = {
    read: (key: string) => receipts.get(key),
    write: (key: string, value: {stamp: string; valid: boolean}) => { receipts.set(key, value) }
  }
  configureSpeechReceipts(cache)
  await verifySpeechFile('legacy/model.bin', 3, 'digest')
  configureSpeechReceipts(cache)
  permission.mockImplementation(() => { throw new Error('EACCES') })
  expect(usable('legacy/model.bin', 3, 'digest')).toBe(false)
  await expect(verifySpeechFile('legacy/model.bin', 3, 'digest')).rejects.toThrow()
  permission.mockImplementation(() => undefined)
  expect(verified('legacy/model.bin', 3, 'digest')).toBe(true)
  expect(verified('new/model.bin', 3, 'digest')).toBe(false)
  await verifySpeechFile('new/model.bin', 3, 'digest')
  expect(matches).toHaveBeenCalledTimes(2)
  expect(receipts.size).toBe(2)
})
