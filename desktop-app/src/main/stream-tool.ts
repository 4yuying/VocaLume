import { execFile } from 'node:child_process'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { downloadModelAsset } from '../engines/model-downloader'

const run = promisify(execFile)

const RELEASE_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download'
/** The first run of a new copy waits for the system's malware scan. */
const FIRST_RUN_TIMEOUT_MS = 120_000
/** Written last, so an interrupted installation is never used. */
const VERSION_FILE = 'version.txt'

/** Unpacked builds start in 0.2 s. The single-file builds unpack themselves on every run (6 s). */
export function releaseBuild(platform: NodeJS.Platform, arch: string): { archive: string; program: string } {
  if (platform === 'win32') return { archive: 'yt-dlp_win.zip', program: 'yt-dlp.exe' }
  const name = platform !== 'linux' ? 'yt-dlp_macos' : arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux'
  return { archive: `${name}.zip`, program: name }
}

const { archive, program } = releaseBuild(process.platform, process.arch)

export interface StreamTool {
  path: string
  version: string
}

/** Read one file's SHA-256 from the release's checksum list. */
export function releaseChecksum(checksums: string, filename: string): string {
  for (const line of checksums.split('\n')) {
    const [hash, name] = line.trim().split(/\s+/)
    if (name === filename && /^[0-9a-f]{64}$/.test(hash)) return hash
  }
  throw new Error(`No published checksum for ${filename}`)
}

/** Find the newest complete copy of yt-dlp. */
export async function installedStreamTool(root: string): Promise<StreamTool | null> {
  const folders = await readdir(root).catch(() => [] as string[])
  const tools = await Promise.all(folders.map(async folder => ({
    path: join(root, folder, program),
    version: (await readFile(join(root, folder, VERSION_FILE), 'utf8').catch(() => '')).trim()
  })))
  return tools.filter(tool => tool.version).sort((a, b) => b.version.localeCompare(a.version))[0] ?? null
}

async function unpack(file: string, folder: string): Promise<void> {
  await mkdir(folder, { recursive: true })
  // Both tools ship with the system. The full path avoids a GNU tar, which cannot read zip files.
  if (process.platform === 'win32') {
    await run(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', file, '-C', folder], { windowsHide: true })
  } else if (process.platform === 'linux') {
    await run('unzip', ['-o', '-q', file, '-d', folder])
  } else {
    await run('/usr/bin/ditto', ['-x', '-k', file, folder])
  }
}

/** Download the latest official yt-dlp release and use it only if its published checksum matches. */
export async function installStreamTool(root: string, onProgress: (message: string) => void): Promise<StreamTool> {
  await mkdir(root, { recursive: true })
  const response = await fetch(`${RELEASE_URL}/SHA2-256SUMS`, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`Checksum list unavailable: ${response.status}`)
  const checksum = releaseChecksum(await response.text(), archive)
  const name = checksum.slice(0, 16)
  const folder = join(root, name)
  if (!await readFile(join(folder, VERSION_FILE)).catch(() => null)) {
    const file = await downloadModelAsset(join(root, `${name}.zip`), `${RELEASE_URL}/${archive}`, 'yt-dlp', onProgress, checksum)
    await rm(folder, { recursive: true, force: true })
    await unpack(file, folder)
    const { stdout } = await run(join(folder, program), ['--version'], { timeout: FIRST_RUN_TIMEOUT_MS, windowsHide: true })
    await writeFile(join(folder, VERSION_FILE), stdout.trim())
  }
  // A copy that is still running stays until the next update.
  const others = (await readdir(root)).filter(entry => entry !== name)
  await Promise.allSettled(others.map(entry => rm(join(root, entry), { recursive: true, force: true })))
  const tool = await installedStreamTool(root)
  if (!tool) throw new Error('yt-dlp was installed but could not be found')
  return tool
}
