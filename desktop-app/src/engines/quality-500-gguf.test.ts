import { beforeEach, describe, expect, it, vi } from 'vitest'
import { join } from 'path'
import { downloadGGUF, expectedGGUFBytes, HY_MT3_VARIANTS, isGGUFDownloaded, PLAMO_3_VARIANTS } from './model-downloader'

const fake = vi.hoisted(() => ({
  inspect: vi.fn(), target: vi.fn(),
  exists: vi.fn(() => true),
  transfer: vi.fn(async (path: string) => path)
}))
vi.mock('electron', () => ({ app: { getPath: () => 'mock-profile' } }))
vi.mock('node:fs', () => ({
  lstatSync: fake.inspect, existsSync: fake.exists, mkdirSync: vi.fn(), statSync: fake.target
}))
vi.mock('./model-transfer', () => ({ downloadModelAsset: fake.transfer }))

beforeEach(() => {
  fake.inspect.mockReset()
  fake.transfer.mockClear()
  fake.exists.mockClear()
})

describe.each([
  { spec: PLAMO_3_VARIANTS.Q4_K_M, bytes: 573126848 },
  { spec: HY_MT3_VARIANTS.Q4_K_M, bytes: 1348432160 }
])('pinned GGUF $bytes', ({ spec, bytes }) => {
  const { filename, url, sha256 } = spec
  const path = join('mock-profile', 'models', 'gguf', filename)
  it('accepts an exact regular file without requesting a startup digest', async () => {
    expect(expectedGGUFBytes(filename)).toBe(bytes)
    fake.inspect.mockReturnValue({ size: bytes, isFile: () => true })
    expect(isGGUFDownloaded(filename)).toBe(true)
    expect(fake.inspect).toHaveBeenCalledWith(path, { throwIfNoEntry: false })
    await downloadGGUF(filename, url, undefined, sha256)
    expect(fake.transfer).toHaveBeenCalledWith(path, url, filename, undefined, sha256, { bytes })
  })

  it('retains the pinned digest for callers without a checksum and rejects a different source', async () => {
    await downloadGGUF(filename, url)
    expect(fake.transfer).toHaveBeenCalledWith(path, url, filename, undefined, sha256, { bytes })
    await expect(downloadGGUF(filename, 'other')).rejects.toThrow('Conflicting')
    await expect(downloadGGUF(filename, url, undefined, 'other')).rejects.toThrow('Conflicting')
    expect(fake.transfer).toHaveBeenCalledOnce()
  })

  it('blocks short, empty, oversized and non-regular entries before transfer', async () => {
    for (const size of [0, bytes - 1, bytes + 1, bytes]) {
      fake.inspect.mockReturnValue({ size, isFile: () => size !== bytes, isDirectory: () => false })
      expect(isGGUFDownloaded(filename)).toBe(false)
      await expect(downloadGGUF(filename, url, undefined, sha256)).rejects.toThrow('left unchanged')
    }
    expect(fake.transfer).not.toHaveBeenCalled()
  })

  it('can read an external file while rejecting a dangling link', async () => {
    fake.inspect.mockReturnValue({ isSymbolicLink: () => true })
    fake.target.mockReturnValue({ size:bytes, isFile:()=>true })
    expect(isGGUFDownloaded(filename)).toBe(true)
    fake.target.mockReturnValue(undefined)
    expect(isGGUFDownloaded(filename)).toBe(false)
    await expect(downloadGGUF(filename,url)).rejects.toThrow('left unchanged')
    expect(fake.transfer).not.toHaveBeenCalled()
  })

  it('allows a missing file and preserves explicit verification and cancellation', async () => {
    const signal = new AbortController().signal
    expect(isGGUFDownloaded(filename)).toBe(false)
    await downloadGGUF(filename, url, undefined, sha256, { signal, verifyExisting: true })
    expect(fake.transfer).toHaveBeenCalledWith(path, url, filename, undefined, sha256,
      { signal, verifyExisting: true, bytes })
  })

  it('never treats inaccessible entries or conflicting lengths as fresh downloads', async () => {
    fake.inspect.mockImplementation(() => { throw new Error('EACCES') })
    expect(isGGUFDownloaded(filename)).toBe(false)
    await expect(downloadGGUF(filename, url)).rejects.toThrow('EACCES')
    await expect(downloadGGUF(filename, url, undefined, sha256, { bytes: 1 })).rejects.toThrow('Conflicting')
    expect(fake.transfer).not.toHaveBeenCalled()
  })
})

it('retains legacy lookup and transfer options for other variants', async () => {
  const filename = 'other-Q4_K_M.gguf'
  expect(expectedGGUFBytes(filename)).toBeUndefined()
  expect(isGGUFDownloaded(filename)).toBe(true)
  expect(fake.exists).toHaveBeenCalledWith(join('mock-profile', 'models', 'gguf', filename))
  await downloadGGUF(filename, 'mock-url')
  expect(fake.inspect).not.toHaveBeenCalled()
  expect(fake.transfer).toHaveBeenCalledWith(expect.any(String), 'mock-url', filename, undefined, undefined, undefined)
})

it('never follows a recovery directory symlink or a linked repair target', async () => {
  const { filename, url } = PLAMO_3_VARIANTS.Q4_K_M
  const folder = join('mock-profile', 'models', 'gguf', '.recovered')
  const link = { isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true }
  for (const parent of [link, { isDirectory: () => true }]) {
    fake.inspect.mockImplementation((path: string) =>
      path === folder ? parent : path === join(folder, filename) ? link : { size: 1, isFile: () => true })
    expect(isGGUFDownloaded(filename)).toBe(false)
    await expect(downloadGGUF(filename, url, undefined, undefined, undefined, true)).rejects.toThrow('left unchanged')
  }
  expect(fake.transfer).not.toHaveBeenCalled()
})
