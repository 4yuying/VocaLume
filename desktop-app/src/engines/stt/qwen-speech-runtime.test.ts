import { afterEach, expect, it, vi } from 'vitest'
import { join, resolve, win32 } from 'node:path'
import { bundledSpeechBinary, haasBinaryAvailable, haasPaths } from './haas-library'

const f = vi.hoisted(() => ({
  access: vi.fn(), stat: vi.fn(), real: vi.fn(), native: vi.fn(), lstat: vi.fn(), usable: vi.fn()
}))
vi.mock('node:fs', () => ({
  accessSync: f.access, statSync: f.stat, lstatSync: f.lstat,
  realpathSync: Object.assign(f.real, { native: f.native }), constants: { X_OK: 1, R_OK: 4, F_OK: 0 }
}))
vi.mock('../speech-files', () => ({ speechPath: vi.fn(), usable: f.usable }))

const root = resolve('/fixture/Resources')
const worker = join(root, 'haas-ja', 'speech')
function install(platform: string, arch: string, resourcesPath: string) {
  vi.stubGlobal('process', Object.create(process, {
    platform: { value: platform }, arch: { value: arch }, resourcesPath: { value: resourcesPath }
  }))
  f.stat.mockReturnValue({ isFile: () => true })
  f.real.mockImplementation((path: string) => path)
}
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks() })

it.each([
  ['linux', 'arm64', root], ['win32', 'arm64', root], ['win32', 'ia32', root], ['darwin', 'x64', root],
  ['darwin', 'arm64', ''], ['darwin', 'arm64', 'relative']
])('ignores other architectures and missing bundle roots (%s %s %s)', (os, arch, dir) => {
  install(os, arch, dir)
  expect(bundledSpeechBinary()).toBeUndefined()
  expect(f.stat).not.toHaveBeenCalled()
  expect(f.lstat).not.toHaveBeenCalled()
})

it('accepts only an executable inside the existing Apple Silicon bundle', () => {
  install('darwin', 'arm64', root)
  expect(bundledSpeechBinary()).toBe(worker)
  expect(f.access).toHaveBeenCalledWith(worker, 1)
  f.real.mockImplementationOnce(() => resolve('/outside/speech'))
  expect(bundledSpeechBinary()).toBeUndefined()
  f.access.mockImplementationOnce(() => { throw new Error('not executable') })
  expect(bundledSpeechBinary()).toBeUndefined()
  f.stat.mockImplementationOnce(() => { throw new Error('missing from bundle') })
  expect(bundledSpeechBinary()).toBeUndefined()
  expect(f.stat.mock.calls.every(([path]) => path === worker)).toBe(true)
})

const app = 'C:\\Program Files\\VocaLume'
const exe = win32.join(app, 'VocaLume.exe')
const resources = win32.join(app, 'ReSoUrCeS')
const folder = win32.join(resources, 'haas-ja')
const bundled = win32.join(folder, 'speech.exe')
const systemLoader = 'D:\\Windows\\System32\\vulkan-1.dll'
const appLoader = win32.join(app, 'vulkan-1.dll')
const local = 'C:\\Fixture User\\AppData\\Local'
const legacy = win32.join(local, 'VocaLume', 'haas-ja')
const old = win32.join(legacy, 'speech.exe')
const weight = join(legacy, 'haas-q8.gguf')

function windows(files: string[], root = resources, executable = exe) {
  vi.stubGlobal('process', Object.create(process, {
    platform: { value: 'win32' }, arch: { value: 'x64' },
    execPath: { value: executable }, resourcesPath: { value: root },
    env: { value: { LOCALAPPDATA: local, SystemRoot: 'D:\\Windows', PATH: 'C:\\Untrusted' } }
  }))
  const dirs = [resources, folder, win32.dirname(legacy), legacy]
  f.lstat.mockImplementation((path: string) => {
    if (!dirs.includes(path) && !files.includes(path)) throw new Error('absent')
    return { isDirectory: () => dirs.includes(path), isFile: () => files.includes(path), nlink: 1, size: 1 }
  })
  f.native.mockImplementation((path: string) => path.toUpperCase())
  f.usable.mockImplementation((path: string) => path === weight)
}

it('uses the Windows x64 bundle and checks System32 first while retaining old Haas weights', () => {
  windows([exe, bundled, old, systemLoader, appLoader])
  expect(bundledSpeechBinary()).toBe(bundled)
  expect(haasBinaryAvailable()).toBe(true)
  expect(haasPaths()).toMatchObject({ directory: folder, binary: bundled, model: weight, ready: true })
  expect(f.lstat).toHaveBeenCalledWith(systemLoader)
  expect(f.lstat).not.toHaveBeenCalledWith(appLoader)
  expect(f.lstat).not.toHaveBeenCalledWith(old)
})

it('accepts the loader next to VocaLume.exe when System32 lacks it and rechecks on reuse', () => {
  windows([exe, bundled, appLoader])
  expect(bundledSpeechBinary()).toBe(bundled)
  f.native.mockImplementation((path: string) => path === appLoader ? 'C:\\Other\\vulkan-1.dll' : path)
  expect(bundledSpeechBinary()).toBeUndefined()
  expect(haasBinaryAvailable()).toBe(false)
})

it.each([
  { issue: 'no loader', files: [exe, bundled, 'C:\\Untrusted\\vulkan-1.dll'] },
  { issue: 'no worker', files: [exe, systemLoader, appLoader] },
  { issue: 'no application', files: [bundled, appLoader] }
])('does not advertise a Windows worker with $issue even when weights are present', ({ files }) => {
  windows(files)
  expect(bundledSpeechBinary()).toBeUndefined()
  expect(haasBinaryAvailable()).toBe(false)
  expect(haasPaths().ready).toBe(false)
  expect(f.lstat.mock.calls.some(([path]) => path.startsWith('C:\\Untrusted'))).toBe(false)
})

it.each([resources, folder, bundled, exe, systemLoader])('rejects Windows redirection of %s', target => {
  windows([exe, bundled, systemLoader])
  f.native.mockImplementation((path: string) => path === target ? 'C:\\Outside\\' + win32.basename(path) : path)
  expect(bundledSpeechBinary()).toBeUndefined()
  expect(haasPaths().ready).toBe(false)
})

it.each(['', 'resources', 'C:\\Elsewhere\\resources'])('rejects unrelated resources %s', dir => {
  windows([exe, bundled, systemLoader], dir)
  expect(bundledSpeechBinary()).toBeUndefined()
  expect(f.lstat).not.toHaveBeenCalled()
})

it('rejects another application with a neighbouring loader', () => {
  windows([bundled, appLoader, win32.join(app, 'other.exe')], resources, win32.join(app, 'other.exe'))
  expect(bundledSpeechBinary()).toBeUndefined()
})

it.each([
  { regular: false, nlink: 1, size: 1 }, { regular: true, nlink: 2, size: 1 }, { regular: true, nlink: 1, size: 0 }
])('requires a regular single-link speech.exe ($regular, $nlink, $size)', ({ regular, nlink, size }) => {
  windows([exe, bundled, systemLoader])
  const lookup = f.lstat.getMockImplementation()!
  f.lstat.mockImplementation((path: string) => path === bundled ? { isFile: () => regular, nlink, size } : lookup(path))
  expect(bundledSpeechBinary()).toBeUndefined()
})

it.each([true, false])('keeps a valid old Haas installation separate from Qwen (new exe present: %s)', present => {
  windows(present ? [exe, bundled, old] : [exe, systemLoader, old])
  expect(bundledSpeechBinary()).toBeUndefined()
  expect(f.lstat).not.toHaveBeenCalledWith(old)
  expect(haasPaths()).toMatchObject({ directory: legacy, binary: old, model: weight, ready: true })
  f.native.mockImplementation((path: string) => path === old ? bundled : path)
  expect(haasBinaryAvailable()).toBe(false)
})
