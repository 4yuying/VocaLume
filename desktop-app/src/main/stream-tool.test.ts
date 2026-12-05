import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ execFile: vi.fn(), download: vi.fn() }))
vi.mock('node:child_process', () => ({ execFile: mocks.execFile }))
vi.mock('../engines/model-downloader', () => ({ downloadModelAsset: mocks.download }))

import { installedStreamTool, installStreamTool, releaseBuild, releaseChecksum } from './stream-tool'

const { program, archive } = releaseBuild(process.platform, process.arch)
const checksum = 'ab'.repeat(32)
let root = ''

beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'stream-tool-')) })
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  await rm(root, { recursive: true, force: true })
})

async function addCopy(folder: string, version?: string): Promise<void> {
  await mkdir(join(root, folder), { recursive: true })
  await writeFile(join(root, folder, program), '')
  if (version) await writeFile(join(root, folder, 'version.txt'), version)
}

describe('releaseBuild', () => {
  it.each([
    ['darwin', 'arm64', 'yt-dlp_macos'],
    ['linux', 'x64', 'yt-dlp_linux'],
    ['linux', 'arm64', 'yt-dlp_linux_aarch64']
  ] as const)('picks the %s %s build', (platform, arch, name) => {
    expect(releaseBuild(platform, arch)).toEqual({ archive: `${name}.zip`, program: name })
  })

  it('picks the Windows build', () => {
    expect(releaseBuild('win32', 'x64')).toEqual({ archive: 'yt-dlp_win.zip', program: 'yt-dlp.exe' })
  })
})

describe('releaseChecksum', () => {
  it('reads the line for the requested file', () => {
    expect(releaseChecksum(`${'0'.repeat(64)}  other.zip\n${checksum}  ${archive}\n`, archive)).toBe(checksum)
  })

  it.each([`not-a-hash  ${archive}`, `${checksum}  ${archive}.asc`, ''])('refuses %j', list => {
    expect(() => releaseChecksum(list, archive)).toThrow('No published checksum')
  })
})

describe('installedStreamTool', () => {
  it('finds the newest complete copy', async () => {
    await addCopy('old', '2026.01.01')
    await addCopy('new', '2026.11.23')
    await addCopy('interrupted')

    await expect(installedStreamTool(root)).resolves.toEqual({ path: join(root, 'new', program), version: '2026.11.23' })
  })

  it('is empty before the first download', async () => {
    await expect(installedStreamTool(join(root, 'missing'))).resolves.toBeNull()
  })
})

describe('installStreamTool', () => {
  const publish = (): void => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => `${checksum}  ${archive}\n` })))
    mocks.download.mockImplementation(async (file: string) => { await writeFile(file, 'zip'); return file })
    // The first command unpacks into its last argument (macOS, Linux) or the -C folder (Windows), the second asks for the version.
    mocks.execFile.mockImplementation((file: string, args: string[], _options: unknown, done: unknown) => {
      const finish = (typeof done === 'function' ? done : _options) as (error: Error | null, value: unknown) => void
      const target = args.includes('-C') ? args[args.indexOf('-C') + 1] : args[args.length - 1]
      const unpacking = basename(file) !== program
      void (unpacking ? writeFile(join(target, program), '') : Promise.resolve())
        .then(() => finish(null, { stdout: '2026.11.23\n', stderr: '' }))
    })
  }

  it('downloads against the published checksum and removes older copies', async () => {
    await addCopy('old', '2026.01.01')
    publish()

    const tool = await installStreamTool(root, () => {})

    expect(mocks.download.mock.calls[0][4]).toBe(checksum)
    expect(mocks.download.mock.calls[0][1]).toContain(`github.com/yt-dlp/yt-dlp/releases/latest/download/${archive}`)
    expect(tool.version).toBe('2026.11.23')
    expect(await readdir(root)).toEqual([checksum.slice(0, 16)])
  })

  it('does not download the same release twice', async () => {
    await addCopy(checksum.slice(0, 16), '2026.11.23')
    publish()

    await installStreamTool(root, () => {})

    expect(mocks.download).not.toHaveBeenCalled()
  })

  it('keeps the installed copy when the download fails', async () => {
    await addCopy('old', '2026.01.01')
    publish()
    mocks.download.mockRejectedValue(new Error('checksum mismatch'))

    await expect(installStreamTool(root, () => {})).rejects.toThrow('checksum mismatch')
    await expect(installedStreamTool(root)).resolves.toMatchObject({ version: '2026.01.01' })
  })

  it('stops when the checksum list is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })))

    await expect(installStreamTool(root, () => {})).rejects.toThrow('503')
    expect(mocks.download).not.toHaveBeenCalled()
  })
})
