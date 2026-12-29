import { afterEach, expect, it, vi } from 'vitest'
import { join, resolve } from 'node:path'
import { bundledSpeechBinary } from './haas-library'

const f = vi.hoisted(() => ({
  access: vi.fn(), stat: vi.fn(), real: vi.fn()
}))
vi.mock('node:fs', () => ({
  accessSync: f.access, statSync: f.stat, realpathSync: f.real, constants: { X_OK: 1 }
}))
vi.mock('../speech-files', () => ({ speechPath: vi.fn(), usable: vi.fn() }))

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
  ['linux', 'arm64', root], ['win32', 'x64', root], ['darwin', 'x64', root],
  ['darwin', 'arm64', ''], ['darwin', 'arm64', 'relative']
])('ignores other architectures and missing bundle roots (%s %s %s)', (os, arch, dir) => {
  install(os, arch, dir)
  expect(bundledSpeechBinary()).toBeUndefined()
  expect(f.stat).not.toHaveBeenCalled()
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
