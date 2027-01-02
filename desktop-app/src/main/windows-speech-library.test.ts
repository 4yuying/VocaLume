import { win32 } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { configureSpeechReceipts } from '../engines/speech-files'
import { configureHaas, haasModels, haasPaths } from '../engines/stt/haas-library'
import { bindQasr, qasrOptions } from '../engines/stt/qwen-speech-library'
import { installModel, modelStatus, requireSpeechChoice } from './local-models'

// Exercise the actual Windows resolvers, receipt checks and library operations on any host.
const f = vi.hoisted(() => ({
  models: 'D:\\Fixture Models', stat: vi.fn(), native: vi.fn(), access: vi.fn(),
  mkdir: vi.fn(), matches: vi.fn(), transfer: vi.fn()
}))
vi.mock('node:path', async importOriginal => {
  const { win32 } = await importOriginal<typeof import('node:path')>()
  return { ...win32, win32 }
})
vi.mock('node:os', () => ({ homedir: () => 'C:\\Fixture', availableParallelism: () => 4, totalmem: () => 8 * 2 ** 30 }))
vi.mock('node:fs', () => ({
  constants: { R_OK: 4, F_OK: 0, X_OK: 1 }, mkdirSync: f.mkdir, accessSync: f.access,
  lstatSync: f.stat, statSync: f.stat, realpathSync: Object.assign(vi.fn(), { native: f.native })
}))
vi.mock('../engines/model-transfer', () => ({
  matches: f.matches, waitForTransfer: (job: Promise<boolean>) => job, importWeight: f.transfer
}))
vi.mock('../engines/model-downloader', () => ({
  getModelsDir: () => f.models, downloadModelAsset: f.transfer, downloadModel: f.transfer, downloadGGUF: f.transfer,
  PLAMO_3_VARIANTS: { Q4_K_M: {} }, HY_MT3_VARIANTS: { Q4_K_M: {} },
  isGGUFDownloaded: () => false, isModelDownloaded: () => false
}))
vi.mock('../engines/stt/SenseVoiceSherpaEngine', () => ({ isSenseVoiceModelInstalled: () => false }))
vi.mock('../engines/stt/KoreanZipformerEngine', () => ({ isKoreanZipformerModelInstalled: () => false }))

const app = 'C:\\Program Files\\VocaLume'
const exe = win32.join(app, 'VocaLume.exe')
const resources = win32.join(app, 'resources')
const bundle = win32.join(resources, 'haas-ja')
const worker = win32.join(bundle, 'speech.exe')
const loader = win32.join(app, 'vulkan-1.dll')
const local = 'C:\\Fixture\\AppData\\Local'
const legacy = win32.join(local, 'VocaLume', 'haas-ja')
const old = win32.join(legacy, 'speech.exe')
const library = win32.join(f.models, 'haas-ja')
const name = 'Qwen3-ASR-0.6B-Q8_0.gguf'
const qwen = win32.join(f.models, 'speech-gguf', name)
const saved = { ja: 'haas5', yue: 'qasr' } as const
const open = () => qasrOptions('qasr', 'yue', 'yue', saved, null)
const weight = (id: 'haas5' | 'haas8') => win32.join(legacy, haasModels[id].name)
const files = new Map<string, number>()
const dirs = new Set([resources, bundle, win32.dirname(legacy), legacy])

beforeEach(() => {
  vi.stubGlobal('process', Object.create(process, {
    platform: { value: 'win32' }, arch: { value: 'x64' },
    resourcesPath: { value: resources }, execPath: { value: exe },
    env: { value: { LOCALAPPDATA: local, SystemRoot: 'C:\\Windows', PATH: legacy } }
  }))
  configureSpeechReceipts()
  configureHaas(library, () => saved.ja)
  files.clear()
  for (const path of [exe, worker, loader, old]) files.set(path, 1)
  files.set(weight('haas5'), haasModels.haas5.bytes)
  files.set(weight('haas8'), haasModels.haas8.bytes)
  files.set(qwen, 841502336)
  f.stat.mockImplementation((path: string, options?: { bigint?: boolean }) => {
    if (!dirs.has(path) && !files.has(path)) throw Object.assign(new Error('absent'), { code: 'ENOENT' })
    const bytes = files.get(path) ?? 0
    return {
      isDirectory: () => dirs.has(path), isFile: () => files.has(path), nlink: 1,
      size: options?.bigint ? BigInt(bytes) : bytes
    }
  })
  f.access.mockImplementation((path: string) => { if (!files.has(path)) throw new Error('unreadable') })
  f.native.mockImplementation((path: string) => path)
  f.matches.mockResolvedValue(true)
})
afterEach(() => {
  configureSpeechReceipts()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it.each(['haas5', 'haas8'] as const)('verifies legacy %s in place with the bundled worker and no download', async id => {
  configureHaas(library, () => id)
  const selected = { ja: id }
  const expected = { directory: bundle, binary: worker, model: weight(id), ready: true }
  expect(modelStatus(selected).installed).toContain(id)
  expect(requireSpeechChoice(selected, 'ja', null)).toBe(id)
  expect(haasPaths(id === 'haas8')).toEqual(expected)
  expect(f.matches).not.toHaveBeenCalled()
  files.delete(weight(id === 'haas5' ? 'haas8' : 'haas5'))
  await installModel(id)
  expect(f.matches).toHaveBeenCalledExactlyOnceWith(weight(id), haasModels[id].sha, expect.any(AbortSignal))
  files.delete(old)
  expect(haasPaths(id === 'haas8')).toEqual(expected)
  expect(f.mkdir).not.toHaveBeenCalled()
  expect(f.transfer).not.toHaveBeenCalled()
})

it.each([worker, loader, exe])('rechecks the bound Qwen route and keeps only Haas on legacy after losing %s', async missing => {
  await installModel('qasr')
  const bound = bindQasr(open)
  expect(bound).toMatchObject({ binary: worker, model: qwen, language: 'yue' })
  bound.validate('yue')
  files.delete(missing)
  const status = modelStatus(saved)
  expect(status.supported).not.toContain('qasr')
  expect(status.installed).not.toContain('qasr')
  expect(status.active).toEqual(saved)
  expect(() => requireSpeechChoice(saved, 'yue', null)).toThrow()
  expect(() => bound.validate('yue')).toThrow('Qwen speech worker unavailable')
  await expect(installModel('qasr')).rejects.toThrow('Unsupported model')
  expect(requireSpeechChoice(saved, 'ja', null)).toBe('haas5')
  expect(haasPaths()).toEqual({ directory: legacy, binary: old, model: weight('haas5'), ready: true })
  await installModel('haas5')
  expect(f.matches).toHaveBeenLastCalledWith(weight('haas5'), haasModels.haas5.sha, expect.any(AbortSignal))
  files.delete(old)
  expect(haasPaths().ready).toBe(false)
  expect(() => requireSpeechChoice(saved, 'ja', null)).toThrow()
  files.set(missing, 1)
  expect(requireSpeechChoice(saved, 'yue', null)).toBe('qasr')
  expect(open().binary).toBe(worker)
  expect(haasPaths()).toEqual({ directory: bundle, binary: worker, model: weight('haas5'), ready: true })
  expect(f.transfer).not.toHaveBeenCalled()
})

it('rejects a bundled worker resolving to the old executable, even with verified Qwen weights', async () => {
  await installModel('qasr')
  const bound = bindQasr(open)
  f.native.mockImplementation((path: string) => path === worker ? old : path)
  expect(() => bound.validate('yue')).toThrow('Qwen speech worker unavailable')
  expect(haasPaths()).toMatchObject({ binary: old, model: weight('haas5'), ready: true })
  expect(f.transfer).not.toHaveBeenCalled()
})

it('does not look up Qwen weights in LOCALAPPDATA even when the same filename exists', () => {
  files.delete(qwen)
  const other = win32.join(legacy, name)
  files.set(other, 841502336)
  const status = modelStatus(saved)
  expect(status.supported).toContain('qasr')
  expect(status.installed).not.toContain('qasr')
  expect(() => requireSpeechChoice(saved, 'yue', null)).toThrow()
  expect(f.stat.mock.calls.some(([path]) => path === other)).toBe(false)
  expect(f.transfer).not.toHaveBeenCalled()
})

it('prefers configured weights, then rejects a damaged legacy Q5 without substituting Q8', async () => {
  const current = win32.join(library, haasModels.haas5.name)
  files.set(current, haasModels.haas5.bytes)
  expect(haasPaths().model).toBe(current)
  files.delete(current)
  expect(haasPaths().model).toBe(weight('haas5'))
  f.matches.mockResolvedValueOnce(false)
  await expect(installModel('haas5')).rejects.toThrow()
  expect(f.matches).toHaveBeenCalledExactlyOnceWith(weight('haas5'), haasModels.haas5.sha, expect.any(AbortSignal))
  expect(haasPaths().ready).toBe(false)
  expect(() => requireSpeechChoice(saved, 'ja', null)).toThrow()
  expect(requireSpeechChoice({ ja: 'haas8' }, 'ja', null)).toBe('haas8')
  expect(f.transfer).not.toHaveBeenCalled()
})
