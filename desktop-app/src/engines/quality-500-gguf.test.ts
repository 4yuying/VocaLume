import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { join } from 'path'
import { downloadGGUF, expectedGGUFBytes, HY_MT3_VARIANTS, installedGGUFPath, isGGUFDownloaded, PLAMO_3_VARIANTS } from './model-downloader'

const fake = vi.hoisted(() => ({
  inspect: vi.fn(), target: vi.fn(), metadata: vi.fn(), access: vi.fn(), digest: vi.fn(),
  open: vi.fn(), close: vi.fn(), mkdir: vi.fn(),
  exists: vi.fn(() => true),
  transfer: vi.fn(async (path: string) => path)
}))
vi.mock('electron', () => ({ app: { getPath: () => 'mock-profile' } }))
vi.mock('node:fs', () => ({
  lstatSync: fake.inspect, existsSync: fake.exists, mkdirSync: fake.mkdir,
  openSync: fake.open, closeSync: fake.close,
  statSync: (path: string, options?: { bigint?: boolean }) =>
    options?.bigint ? fake.metadata(path) : fake.target(path),
  constants: { R_OK: 4 }, accessSync: fake.access
}))
vi.mock('./model-transfer', () => ({ downloadModelAsset: fake.transfer, matches: fake.digest }))

beforeEach(() => {
  fake.inspect.mockReset()
  fake.target.mockReset()
  fake.metadata.mockReset()
  fake.access.mockReset()
  fake.open.mockReset().mockReturnValue(7)
  fake.close.mockReset()
  fake.mkdir.mockClear()
  fake.digest.mockClear()
  fake.transfer.mockClear()
  fake.exists.mockClear()
})
afterEach(() => { vi.unstubAllGlobals() })

describe.each([
  { spec: PLAMO_3_VARIANTS.Q4_K_M, bytes: 573126848 },
  { spec: HY_MT3_VARIANTS.Q4_K_M, bytes: 1348432160 }
])('pinned GGUF $bytes', ({ spec, bytes }) => {
  const { filename, url, sha256 } = spec
  const path = join('mock-profile', 'models', 'gguf', filename)
  beforeEach(() => {
    fake.metadata.mockReturnValue({ size: BigInt(bytes), isFile: () => true })
  })
  it('accepts an exact regular file without requesting a startup digest', async () => {
    expect(expectedGGUFBytes(filename)).toBe(bytes)
    fake.inspect.mockReturnValue({ size: bytes, isFile: () => true })
    expect(isGGUFDownloaded(filename)).toBe(true)
    expect(fake.inspect).toHaveBeenCalledWith(path, { throwIfNoEntry: false })
    await downloadGGUF(filename, url, undefined, sha256)
    expect(fake.transfer).toHaveBeenCalledWith(path, url, filename, undefined, sha256, { bytes })
    expect(fake.digest).not.toHaveBeenCalled()
  })

  it('does not start a transfer when the exact file cannot be read, even on repair', async () => {
    fake.inspect.mockImplementation((p: string) => p === path ? { size: bytes, isFile: () => true } : undefined)
    fake.access.mockImplementation(() => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) })
    expect(installedGGUFPath(filename)).toBeUndefined()
    expect(fake.access).toHaveBeenCalledWith(path, 4)
    for (const repair of [false, true]) {
      await expect(downloadGGUF(filename, url, undefined, sha256, undefined, repair))
        .rejects.toMatchObject({ code: 'EACCES' })
    }
    expect(fake.transfer).not.toHaveBeenCalled()
    expect(fake.digest).not.toHaveBeenCalled()
    fake.access.mockReset()
    expect(installedGGUFPath(filename)).toBe(path)
  })

  it('can use a regular recovery if the original stat is denied, without following a recovery link', async () => {
    const folder = join('mock-profile', 'models', 'gguf', '.recovered')
    const other = join(folder, filename)
    let link = false
    fake.inspect.mockImplementation((p: string) => {
      if (p === path) throw Object.assign(new Error('private path'), { code: 'EPERM' })
      if (p === folder) return { isDirectory: () => true }
      if (p === other) return { isFile: () => !link, isSymbolicLink: () => link, size: bytes }
    })
    expect(installedGGUFPath(filename)).toBe(other)
    link = true
    expect(installedGGUFPath(filename)).toBeUndefined()
    await expect(downloadGGUF(filename, url)).rejects.toMatchObject({ code: 'EACCES' })
    expect(fake.target).not.toHaveBeenCalled()
    expect(fake.transfer).not.toHaveBeenCalled()
    expect(fake.digest).not.toHaveBeenCalled()
  })

  it('checks the actual Windows read handle, even with successful access and a valid-size primary', async () => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'win32' } }))
    const folder = join('mock-profile', 'models', 'gguf', '.recovered')
    const other = join(folder, filename)
    fake.inspect.mockImplementation((p: string) => p === folder ? { isDirectory: () => true }
      : p === path || p === other ? { size: bytes, isFile: () => true } : undefined)
    fake.open.mockImplementation((p: string) => {
      if (p === path) throw Object.assign(new Error('private account'), { code: 'EACCES', path: p })
      return 0
    })
    expect(installedGGUFPath(filename)).toBe(other)
    expect(fake.open.mock.calls).toEqual([[path, 'r'], [other, 'r']])
    expect(fake.close.mock.calls).toEqual([[0]])
    await expect(downloadGGUF(filename, url)).resolves.toBe(other)
    expect(fake.transfer).toHaveBeenCalledWith(other, url, filename, undefined, sha256, { bytes, existingOnly: true })
    fake.open.mockReturnValue(7)
    expect(installedGGUFPath(filename)).toBe(path)
    expect(fake.close.mock.calls).toEqual([[0], [0], [7]])
    expect(fake.digest).not.toHaveBeenCalled()
  })

  it('respects an existing cancellation before probing the pinned library', async () => {
    const control = new AbortController()
    const reason = new Error('cancel before lookup')
    control.abort(reason)
    await expect(downloadGGUF(filename, url, undefined, sha256, { signal: control.signal })).rejects.toBe(reason)
    expect(fake.exists).not.toHaveBeenCalled()
    expect(fake.inspect).not.toHaveBeenCalled()
    expect(fake.transfer).not.toHaveBeenCalled()
  })

  it('redacts transfer destinations and preserves ordinary errors', async () => {
    const privateError = Object.assign(new Error('denied ' + path), { code: 'EPERM', dest: path })
    fake.transfer.mockRejectedValueOnce(privateError)
    const failure = await downloadGGUF(filename, url).then(() => null, error => error)
    expect(failure).toMatchObject({ code: 'EPERM' })
    expect(failure.message).not.toContain('mock-profile')
    expect(failure).not.toHaveProperty('dest')
    for (const error of [new Error('I/O error'), new Error('HTTP/1.1 403 Forbidden'), new Error('SHA256 mismatch')]) {
      fake.transfer.mockRejectedValueOnce(error)
      await expect(downloadGGUF(filename, url)).rejects.toBe(error)
    }
  })

  it('does not classify a short unreadable regular file as a repair or open any POSIX handle', async () => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'linux' } }))
    fake.inspect.mockImplementation((p: string) => p === path ? { size: bytes - 1, isFile: () => true } : undefined)
    fake.access.mockImplementation(() => { throw Object.assign(new Error('private account'), { code: 'EPERM' }) })
    for (const repair of [false, true]) {
      await expect(downloadGGUF(filename, url, undefined, sha256, undefined, repair))
        .rejects.toMatchObject({ code: 'EACCES' })
    }
    expect(fake.mkdir).not.toHaveBeenCalled()
    expect(fake.transfer).not.toHaveBeenCalled()
    fake.access.mockReset()
    await expect(downloadGGUF(filename, url)).rejects.toThrow('left unchanged')
    expect(fake.open).not.toHaveBeenCalled()
    expect(fake.digest).not.toHaveBeenCalled()
  })

  it('keeps recovery-folder and checkpoint errors free of personal paths', async () => {
    const folder = join('mock-profile', 'models', 'gguf', '.recovered')
    for (const blocked of [folder, join(folder, filename) + '.partial']) {
      fake.inspect.mockImplementation((p: string) => {
        if (p === blocked) throw Object.assign(new Error('permission denied: ' + p), { path: p, code: 'EPERM' })
        if (p === folder) return { isDirectory: () => true }
      })
      const failure = await downloadGGUF(filename, url).then(() => null, error => error)
      expect(failure).toMatchObject({ code: 'EPERM' })
      expect(failure).not.toHaveProperty('path')
      expect(failure.message).not.toContain('mock-profile')
    }
    expect(fake.transfer).not.toHaveBeenCalled()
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
