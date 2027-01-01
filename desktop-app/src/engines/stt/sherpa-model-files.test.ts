import { copyFile, link, mkdtemp, rename, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'

const disk = vi.hoisted(() => new Map<string, number>())
const transfer = vi.hoisted(() => vi.fn())
const worker = vi.hoisted(() => vi.fn())
vi.mock('./whisper-worker-client', () => ({
  WhisperWorkerClient: class {
    constructor(options: unknown) { worker(options) }
    initialize = vi.fn().mockResolvedValue(undefined)
    dispose = vi.fn()
  }
}))
const digest = vi.hoisted(() => vi.fn())
const unreadable = vi.hoisted(() => new Map<string, 'stat' | 'access' | 'open'>())
vi.mock('electron', () => ({ app: { getPath: () => '/test' } }))
vi.mock('../model-transfer', async importOriginal => ({
  ...await importOriginal<typeof import('../model-transfer')>(), downloadModelAsset: transfer, matches: digest
}))
const unpack = vi.hoisted(() => vi.fn())
vi.mock('child_process', async importOriginal => ({
  ...await importOriginal<typeof import('child_process')>(), execFile: unpack
}))
vi.mock('node:fs/promises', async importOriginal => ({
  ...await importOriginal<typeof import('node:fs/promises')>(), mkdir: vi.fn(),
  copyFile: vi.fn(), link: vi.fn(), rename: vi.fn(),
  mkdtemp: vi.fn().mockResolvedValue('/test/staging'), rm: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('node:fs', async importOriginal => ({
  ...await importOriginal<typeof import('node:fs')>(),
  mkdirSync: vi.fn(),
  existsSync: (path: string) => disk.has(path),
  accessSync(path: string) {
    if (unreadable.get(path) === 'access') throw Object.assign(new Error(path), { code: 'EACCES' })
  },
  openSync(path: string) {
    if (unreadable.get(path) === 'open') throw Object.assign(new Error(path), { code: 'EBUSY' })
    return 42
  },
  closeSync: vi.fn(),
  lstatSync(path: string) {
    if (!disk.has(path)) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    return {}
  },
  statSync(path: string, options?: { bigint?: boolean }) {
    if (unreadable.get(path) === 'stat') throw Object.assign(new Error(path), { code: 'EPERM' })
    const size = disk.get(path)
    if (size === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    return { isFile: () => size >= 0, size: options?.bigint ? BigInt(Math.abs(size)) : Math.abs(size) }
  }
}))

vi.mock('./haas-library', async importOriginal => ({
  ...await importOriginal<typeof import('./haas-library')>(),
  haasBinaryAvailable: () => true, haasFile: () => undefined,
  bundledSpeechBinary: () => join('/test', 'speech')
}))

import { installModel, verifySelection } from '../../main/local-models'
import { configureSpeechReceipts } from '../speech-files'
import { SenseVoiceSherpaEngine, isSenseVoiceModelInstalled } from './SenseVoiceSherpaEngine'
import { ensureKoreanZipformerModel, isKoreanZipformerModelInstalled } from './KoreanZipformerEngine'
import { KOREAN_ZIPFORMER_DIR, KOREAN_ZIPFORMER_FILES } from './korean-zipformer-model'

const root = join('/test', 'models', 'sherpa-onnx')
const current = join(root, 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17')
const legacy = current.replace('-int8-', '-')
function pair(dir: string) {
  disk.set(join(dir, 'model.int8.onnx'), 230000000)
  disk.set(join(dir, 'tokens.txt'), 300000)
}

beforeEach(() => {
  disk.clear()
  unreadable.clear()
  configureSpeechReceipts()
  digest.mockReset().mockResolvedValue(true)
  transfer.mockReset()
  worker.mockClear()
})

it.each(['ENOSPC', 'EDQUOT', 'EEXIST', 'notify'])('protects the SenseVoice checkpoint on Windows (%s)', async failure => {
  const stage = '/test/staging'
  const archive = current + '.tar.bz2'
  const snapshot = join(stage, basename(archive))
  const part = archive + '.partial'
  const exe = join('/test/app', '7zip', '7za.exe')
  const control = new AbortController()
  const stop = new Error('window closed')
  disk.set(exe, 1)
  if (failure === 'EEXIST') disk.set(part, 42)
  transfer.mockImplementation(async () => { disk.set(snapshot, 60); return snapshot })
  vi.mocked(copyFile).mockImplementation(async (from, to) => {
    if (failure !== 'notify') throw Object.assign(new Error(failure), { code: failure })
    disk.set(String(to), disk.get(String(from))!)
  })
  vi.mocked(link).mockImplementation(async (from, to) => {
    if (disk.has(String(to))) throw new Error('occupied')
    disk.set(String(to), disk.get(String(from))!)
  })
  unpack.mockImplementation((_exe, args, _options, done) => {
    if (args[1] === '-ttar') control.abort(stop)
    done(control.signal.reason ?? null)
  })
  vi.stubGlobal('process', Object.create(process, {
    platform: { value: 'win32' }, resourcesPath: { value: '/test/app' }
  }))
  try {
    const engine = new SenseVoiceSherpaEngine({ modelsRoot: root, onProgress(message) {
      if (failure === 'notify' && message === 'SenseVoice Small download complete') throw stop
    } })
    await expect(engine.installWeights(control.signal)).rejects.toBe(stop)
    if (failure === 'notify') expect(unpack).not.toHaveBeenCalled()
    else expect(unpack.mock.calls.map(([bin, args]) => [bin, args])).toEqual([
      [exe, ['x', '-tbzip2', snapshot, '-o' + stage, '-y']],
      [exe, ['x', '-ttar', join(stage, basename(current) + '.tar'), '-o' + stage, '-y']]
    ])
    expect(copyFile).toHaveBeenCalledWith(snapshot, part, expect.any(Number))
    if (failure === 'ENOSPC' || failure === 'EDQUOT') expect(link).toHaveBeenCalledWith(snapshot, part)
    else expect(link).not.toHaveBeenCalled()
    expect(disk.get(part)).toBe(failure === 'EEXIST' ? 42 : 60)
  } finally {
    vi.unstubAllGlobals()
    vi.mocked(copyFile).mockReset()
    vi.mocked(link).mockReset()
    unpack.mockReset()
  }
})

it.each(['before-copy', 'after-copy', 'fresh', 'interrupted', 'checkpoint', 'checkpoint-changed'])('does not extract or remove a replacement SenseVoice archive (%s)', async when => {
  const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
  const saved = current + '.tar.bz2'
  const snapshot = join('/test/staging', basename(saved))
  const pairDir = join('/test/staging', 'pair-private')
  vi.mocked(mkdtemp).mockImplementation(async prefix => String(prefix).endsWith('pair-') ? pairDir : '/test/staging')
  // Distinct values stand for the verified bytes and a replacement at the shared path.
  transfer.mockImplementation(async (path: string) => {
    if (when === 'fresh' || when === 'interrupted') {
      disk.set(snapshot, 60)
      return snapshot
    }
    if (when === 'checkpoint' || when === 'checkpoint-changed') {
      disk.set(path, 61)
      disk.set(path + '.partial', when === 'checkpoint' ? 60 : 61)
      return path + '.partial'
    }
    disk.set(path, 60)
    if (when === 'before-copy') disk.set(path, 61)
    return path
  })
  vi.mocked(copyFile).mockImplementation(async (from, to) => {
    disk.set(String(to), disk.get(String(from))!)
    if (when === 'after-copy') disk.set(saved, 61)
  })
  digest.mockImplementation(async (path: string) => disk.get(path) === 60)
  unpack.mockImplementation((_bin, _args, _options, done) => {
    if (when === 'interrupted') return done(new Error('Extraction aborted'))
    pair(join('/test/staging', basename(current)))
    done(null)
  })
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to === current) {
      expect(from).toBe(pairDir)
      pair(current)
    }
  })
  vi.mocked(rm).mockClear()
  try {
    const install = new SenseVoiceSherpaEngine({ modelsRoot: root }).installWeights()
    if (when === 'before-copy' || when === 'checkpoint-changed') {
      await expect(install).rejects.toThrow('archive changed')
      expect(unpack).not.toHaveBeenCalled()
      expect(rename).not.toHaveBeenCalled()
    } else if (when === 'interrupted') {
      await expect(install).rejects.toThrow('Extraction aborted')
      expect(copyFile).toHaveBeenCalledWith(snapshot, saved + '.partial', expect.any(Number))
      expect(disk.get(saved + '.partial')).toBe(60)
    } else {
      await expect(install).resolves.toBe(current)
      if (when === 'fresh') expect(copyFile).not.toHaveBeenCalled()
      expect(unpack).toHaveBeenCalledOnce()
      expect(unpack.mock.calls[0][1][1]).toBe(snapshot)
    }
    expect(transfer).toHaveBeenCalledOnce()
    if (when === 'checkpoint' || when === 'checkpoint-changed') {
      expect(copyFile).toHaveBeenCalledTimes(1)
      expect(copyFile).toHaveBeenCalledWith(saved + '.partial', snapshot, expect.any(Number))
      expect(disk.get(saved)).toBe(61)
      expect(disk.get(saved + '.partial')).toBe(when === 'checkpoint' ? 60 : 61)
    }
    expect(transfer.mock.calls[0][5]).toMatchObject({ verifyExisting: true, archiveSink: snapshot })
    expect(digest).toHaveBeenCalledWith(snapshot, transfer.mock.calls[0][4], undefined)
    expect(vi.mocked(rm).mock.calls.map(([path]) => path)).toEqual(['/test/staging'])
  } finally {
    vi.mocked(mkdtemp).mockResolvedValue('/test/staging')
    vi.mocked(copyFile).mockReset()
    vi.mocked(rename).mockReset()
    unpack.mockReset()
    platform.mockRestore()
  }
})

it('never combines an isolated legacy vocabulary with a current model', () => {
  disk.set(join(current, 'model.int8.onnx'), 230000000)
  disk.set(join(legacy, 'tokens.txt'), 300000)
  expect(isSenseVoiceModelInstalled()).toBe(false)
  disk.set(join(current, 'tokens.txt'), 1)
  expect(isSenseVoiceModelInstalled(root)).toBe(false)
  disk.set(join(current, 'tokens.txt'), -300000)
  expect(isSenseVoiceModelInstalled(root)).toBe(false)
})

it('prefers a complete current pair and preserves legacy-only installs', async () => {
  const engine = new SenseVoiceSherpaEngine({ modelsRoot: root })
  pair(legacy)
  expect(isSenseVoiceModelInstalled()).toBe(true)
  expect(await engine.installWeights()).toBe(legacy)
  pair(current)
  expect(await engine.installWeights()).toBe(current)
  disk.set(join(current, 'model.int8.onnx'), 17)
  expect(await engine.installWeights()).toBe(legacy)
  disk.set(join(legacy, 'tokens.txt'), 0)
  pair(current + '.recovered')
  expect(await engine.installWeights()).toBe(current + '.recovered')
  expect(transfer).not.toHaveBeenCalled()
})

it.each([
  ['darwin', 'model.int8.onnx', 'access'],
  ['darwin', 'tokens.txt', 'stat'],
  ['win32', 'tokens.txt', 'open']
] as const)('blocks automatic SenseVoice download on %s when %s fails %s', async (os, file, probe) => {
  const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue(os)
  const engine = new SenseVoiceSherpaEngine({ modelsRoot: root })
  try {
    disk.set(current, -1)
    pair(current)
    unreadable.set(join(current, file), probe)
    transfer.mockRejectedValue(new Error('unexpected download'))
    expect(isSenseVoiceModelInstalled(root)).toBe(false)
    await expect(engine.initialize()).rejects.toMatchObject({
      code: 'EACCES', message: expect.stringMatching(/權限.*重試/)
    })
    await expect(installModel('sense')).rejects.toMatchObject({ code: 'EACCES' })
    expect(worker).not.toHaveBeenCalled()
    pair(legacy)
    expect(await engine.installWeights()).toBe(legacy)
    pair(current + '.recovered')
    expect(await engine.installWeights()).toBe(current + '.recovered')
    unreadable.clear()
    expect(await engine.installWeights()).toBe(current)
    expect(transfer).not.toHaveBeenCalled()
  } finally {
    platform.mockRestore()
    await engine.dispose()
  }
})

it.each(['missing', 'short'])('allows SenseVoice repair for a %s vocabulary', async state => {
  disk.set(current, -1)
  disk.set(join(current, 'model.int8.onnx'), 230000000)
  if (state === 'short') disk.set(join(current, 'tokens.txt'), 1)
  const stop = new Error('fixture stop')
  transfer.mockRejectedValueOnce(stop)
  await expect(new SenseVoiceSherpaEngine({ modelsRoot: root }).installWeights()).rejects.toBe(stop)
  expect(transfer).toHaveBeenCalledOnce()
})

it('preserves occupied incomplete locations without a transfer', async () => {
  disk.set(current, -1)
  disk.set(current + '.recovered', -1)
  await expect(new SenseVoiceSherpaEngine({ modelsRoot: root }).installWeights()).rejects.toThrow('preserved')
  expect(transfer).not.toHaveBeenCalled()
})

it('checks every Korean asset cheaply and verifies hashes only on preparation', async () => {
  const files = Object.values(KOREAN_ZIPFORMER_FILES)
  const dir = join(root, KOREAN_ZIPFORMER_DIR)
  expect(files.reduce((n, f) => n + f.bytes, 0)).toBe(159674277)
  for (const f of files) disk.set(join(dir, f.name), f.bytes)
  expect(isKoreanZipformerModelInstalled()).toBe(true)
  for (const f of files) {
    const path = join(dir, f.name)
    for (const size of [f.bytes - 1, f.bytes + 1, -f.bytes]) {
      disk.set(path, size)
      expect(isKoreanZipformerModelInstalled(root)).toBe(false)
    }
    disk.set(path, f.bytes)
  }
  expect(transfer).not.toHaveBeenCalled()
  expect(digest).not.toHaveBeenCalled()
  await verifySelection('zipko')
  expect(await ensureKoreanZipformerModel(root)).toBe(dir)
  expect(digest).toHaveBeenCalledTimes(4)
  for (const f of files) expect(digest).toHaveBeenCalledWith(join(dir, f.name), f.sha256, expect.any(AbortSignal))
  expect(transfer).not.toHaveBeenCalled()
})

it('stops an interrupted Korean verification before reading the remaining files', async () => {
  const dir = join(root, KOREAN_ZIPFORMER_DIR)
  for (const file of Object.values(KOREAN_ZIPFORMER_FILES)) disk.set(join(dir, file.name), file.bytes)
  const caller = new AbortController()
  const paused = new Error('selection interrupted')
  digest.mockImplementationOnce((_path: string, _sha: string, signal: AbortSignal) =>
    new Promise<boolean>(resolve => signal.addEventListener('abort', () => resolve(false), { once: true })))
  const wait = verifySelection('zipko', caller.signal)
  expect(digest).toHaveBeenCalledTimes(1)
  caller.abort(paused)
  await expect(wait).rejects.toBe(paused)
  expect(digest.mock.calls[0][2].aborted).toBe(true)
  expect(digest).toHaveBeenCalledTimes(1)
  expect(transfer).not.toHaveBeenCalled()
  await verifySelection('zipko')
  expect(digest).toHaveBeenCalledTimes(5)
})

it('passes the exact size and SHA for each missing component', async () => {
  const files = Object.values(KOREAN_ZIPFORMER_FILES)
  const dir = join(root, KOREAN_ZIPFORMER_DIR)
  expect(await ensureKoreanZipformerModel(root)).toBe(dir)
  expect(transfer).toHaveBeenCalledTimes(4)
  for (const f of files) {
    expect(transfer).toHaveBeenCalledWith(join(dir, f.name), expect.any(String), f.name,
      undefined, f.sha256, expect.objectContaining({ bytes: f.bytes, verifyExisting: true }))
  }
})

it('preserves a readable legacy pair when the current vocabulary cannot be read', async () => {
  pair(current)
  pair(legacy)
  unreadable.set(join(current, 'tokens.txt'), 'access')
  const engine = new SenseVoiceSherpaEngine({ installedOnly: true, modelsRoot: root })
  expect(await engine.installWeights()).toBe(legacy)
  unreadable.set(join(legacy, 'model.int8.onnx'), 'access')
  await expect(engine.installWeights()).rejects.toThrow(/模型庫/)
  expect(transfer).not.toHaveBeenCalled()
})

it.each([
  ['haas5', 'haas-ja', 'haas-q5.gguf'],
  ['qasr', 'speech-gguf', 'Qwen3-ASR-0.6B-Q8_0.gguf']
] as const)('supplies the original checkpoint for explicit %s repair', async (id, folder, name) => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' }, arch: { value: 'arm64' } }))
  try {
    const original = join('/test', 'models', folder, name)
    disk.set(original, 1)
    transfer.mockRejectedValueOnce(new Error('fixture stop'))
    await expect(installModel(id)).rejects.toThrow('fixture stop')
    expect(transfer).toHaveBeenCalledWith(original.replace(/\.gguf$/, '.recovered.gguf'),
      expect.any(String), name, expect.any(Function), expect.any(String),
      expect.objectContaining({ repairFrom: original, verifyExisting: true }))
  } finally { vi.unstubAllGlobals() }
})

it('rejects a same-size damaged Korean selection and repairs in a separate directory', async () => {
  const dir = join(root, KOREAN_ZIPFORMER_DIR)
  for (const file of Object.values(KOREAN_ZIPFORMER_FILES)) disk.set(join(dir, file.name), file.bytes)
  digest.mockResolvedValueOnce(false)
  await expect(verifySelection('zipko')).rejects.toThrow(/損壞/)
  expect(isKoreanZipformerModelInstalled(root)).toBe(false)
  expect(transfer).not.toHaveBeenCalled()
  await expect(ensureKoreanZipformerModel(root)).rejects.toThrow(/模型庫/)
  expect(await ensureKoreanZipformerModel(root, undefined, undefined, true)).toBe(dir + '.recovered')
  expect(transfer).toHaveBeenCalledTimes(4)
  for (const [path, , name, , , options] of transfer.mock.calls) {
    expect(path).toBe(join(dir + '.recovered', name))
    expect(options.repairFrom).toBe(join(dir, name))
    expect(options.reuseOriginal).toBe(name !== KOREAN_ZIPFORMER_FILES.encoder.name)
  }
})

it('a paused joiner cannot release the Korean preparation lock', async () => {
  const gate = Promise.withResolvers<void>()
  transfer.mockImplementationOnce(() => gate.promise)
  const owner = ensureKoreanZipformerModel(root)
  const controller = new AbortController()
  const waiter = ensureKoreanZipformerModel(root, undefined, controller.signal)
  controller.abort(new Error('pause'))
  try {
    await expect(waiter).rejects.toThrow('pause')
    const third = ensureKoreanZipformerModel(root)
    gate.resolve()
    await third
  } finally { gate.resolve(); await owner }
  expect(transfer).toHaveBeenCalledTimes(4)
})

it('marks a corrupt existing component found during automatic preparation for explicit repair', async () => {
  const dir = join(root, KOREAN_ZIPFORMER_DIR)
  const encoder = KOREAN_ZIPFORMER_FILES.encoder
  disk.set(join(dir, encoder.name), encoder.bytes)
  digest.mockResolvedValueOnce(false)
  await expect(ensureKoreanZipformerModel(root)).rejects.toThrow(/損壞/)
  await expect(ensureKoreanZipformerModel(root)).rejects.toThrow(/模型庫/)
  expect(transfer).not.toHaveBeenCalled()
  expect(await ensureKoreanZipformerModel(root, undefined, undefined, true)).toBe(dir + '.recovered')
  expect(transfer).toHaveBeenCalledTimes(4)
})

it('shares a Windows library transfer across languages and lets one waiting recognizer leave', async () => {
  const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  const library = new SenseVoiceSherpaEngine({ modelsRoot: root })
  const en = new SenseVoiceSherpaEngine({ modelsRoot: root, sourceLanguage: 'en' })
  const ko = new SenseVoiceSherpaEngine({ modelsRoot: root, sourceLanguage: 'ko' })
  try {
    const offline = new Error('offline')
    transfer.mockRejectedValue(offline)
    const pending = Promise.allSettled([library.installWeights(), en.initialize(), ko.initialize()])
    await ko.dispose()
    expect(await pending).toEqual([
      { status: 'rejected', reason: offline },
      { status: 'rejected', reason: offline },
      { status: 'rejected', reason: expect.objectContaining({ name: 'AbortError' }) }
    ])
    expect(transfer).toHaveBeenCalledOnce()
    expect(worker).not.toHaveBeenCalled()

    pair(legacy)
    await en.initialize()
    expect(worker).toHaveBeenCalledWith(expect.objectContaining({
      initPayload: { installedOnly: true, modelsRoot: root, sourceLanguage: 'en' }
    }))
    expect(transfer).toHaveBeenCalledOnce()
  } finally {
    platform.mockRestore()
    await Promise.all([library.dispose(), en.dispose(), ko.dispose()])
  }
})

it('cancels a Windows startup that owns the download before opening a worker', async () => {
  const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  const engine = new SenseVoiceSherpaEngine({ modelsRoot: root })
  try {
    transfer.mockImplementation(async (...args) => {
      args[5]?.signal?.throwIfAborted()
      throw new Error('unexpected transfer')
    })
    const pending = Promise.allSettled([engine.initialize()])
    await engine.dispose()
    expect(await pending).toEqual([{ status: 'rejected', reason: expect.objectContaining({ name: 'AbortError' }) }])
    expect(worker).not.toHaveBeenCalled()
    expect(transfer).toHaveBeenCalledOnce()
    expect(transfer.mock.calls[0][5].signal.aborted).toBe(true)
  } finally {
    platform.mockRestore()
    await engine.dispose()
  }
})
