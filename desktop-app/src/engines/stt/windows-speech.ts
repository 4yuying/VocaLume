import { accessSync, constants, lstatSync, realpathSync } from 'node:fs'
import { win32 } from 'node:path'

// No UNC or drive-relative paths. Do not add a user-controlled list to PATH.
export const localDrivePath = (p: string): boolean =>
  /^[a-z]:[\\/]/i.test(p) && !p.split(/[\\/]/).includes('..')

function file(path: string): boolean {
  try {
    const s = lstatSync(path)
    if (!s.isFile() || s.nlink !== 1 || s.size <= 0 || win32.relative(path, realpathSync.native(path))) return false
    accessSync(path, constants.R_OK)
    return true
  } catch { return false }
}

export function windowsWorker(folder: string): string | undefined {
  if (!localDrivePath(folder)) return
  try {
    for (const dir of [win32.dirname(folder), folder]) {
      if (!lstatSync(dir).isDirectory() || win32.relative(dir, realpathSync.native(dir))) return
    }
    const exe = win32.join(folder, 'speech.exe')
    if (file(exe)) return exe
  } catch { return }
}

function localEnv(name: string): string | undefined {
  const key = Object.keys(process.env).find(k => k.toUpperCase() === name)
  const value = key && process.env[key]
  return value && localDrivePath(value) && !value.includes(';') ? value : undefined
}

function systemRoot(): string | undefined {
  return localEnv('SYSTEMROOT') ?? localEnv('WINDIR')
}

// The Vulkan loader is a launch dependency even for CPU inference. Never
// search the caller's PATH or use the legacy Haas directory for Qwen.
function installedApp(worker: string): string | undefined {
  const root = process.resourcesPath
  if (!root || !process.execPath || ![worker, root, process.execPath].every(localDrivePath)) return
  const app = win32.dirname(process.execPath)
  if (win32.basename(process.execPath).toLowerCase() !== 'vocalume.exe' ||
      win32.relative(win32.join(app, 'resources'), root) ||
      win32.relative(win32.join(root, 'haas-ja', 'speech.exe'), worker)) return
  return app
}

function loader(worker: string, system: string | undefined): 'system' | { dir: string } | undefined {
  if (system && file(win32.join(system, 'System32', 'vulkan-1.dll'))) return 'system'
  const dir = installedApp(worker)
  if (dir && !dir.includes(';') && file(worker) && file(process.execPath) && file(win32.join(dir, 'vulkan-1.dll'))) return { dir }
}

export function windowsBundle(): string | undefined {
  const root = process.resourcesPath
  if (!root || !localDrivePath(root)) return
  const folder = win32.join(root, 'haas-ja')
  if (!installedApp(win32.join(folder, 'speech.exe')) || !file(process.execPath)) return
  const worker = windowsWorker(folder)
  if (worker && loader(worker, systemRoot())) return worker
}

export function windowsSpeechLaunchOptions(binary: string) {
  const env: NodeJS.ProcessEnv = { SPEECH_NO_UPDATE_CHECK: '1' }
  const root = systemRoot()
  if (root) {
    env.SystemRoot = root
    env.WINDIR = root
  }
  for (const name of ['TEMP', 'TMP']) {
    const value = localEnv(name)
    if (value) env[name] = value
  }
  const entry = loader(binary, root)
  if (entry && entry !== 'system') env.PATH = entry.dir
  return { cwd: win32.dirname(binary), windowsHide: true, shell: false as const, env }
}
