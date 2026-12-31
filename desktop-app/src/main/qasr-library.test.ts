import { beforeEach, expect, it, vi } from 'vitest'
import { join, resolve } from 'node:path'
import { engineOf, modelLanguages, profileFor, speechOptions, type SpeechSelections } from '../model-catalog'
import { bindQasr, qasrOptions } from '../engines/stt/qwen-speech-library'
import { registerLibraryIpc } from './ipc/library-ipc'
import { isPrivateSpeechId, requiresQasrRestart } from './caption-route'
import { installModel, modelStatus, requireSpeechChoice, verifySelection } from './local-models'
import type { AppContext } from './app-context'

const f = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  binary: '', available: false, checked: false, saved: {} as SpeechSelections,
  transfer: vi.fn(), sha: vi.fn(), lock: null as string | null
}))
vi.mock('electron', () => ({ ipcMain: { handle: (id: string, cb: (...args: unknown[]) => Promise<unknown>) => f.handlers.set(id, cb) }, dialog: {} }))
vi.mock('node:fs', () => ({ mkdirSync: vi.fn() }))
vi.mock('./store', () => ({ store: {
  get: (key: string) => key === 'speechSelections' ? f.saved : undefined,
  set: (key: string, value: SpeechSelections) => { expect(key).toBe('speechSelections'); f.saved = value }
} }))
vi.mock('./mdm-config', () => ({ getMdmConfig: () => ({ lockedSttEngine: f.lock }) }))
vi.mock('./stream-recognizer', () => ({ cancelStandby: vi.fn() }))
vi.mock('../engines/model-transfer', () => ({ importWeight: vi.fn() }))
vi.mock('../engines/model-downloader', () => ({
  getModelsDir: () => resolve('/fixture/models'), downloadModelAsset: f.transfer,
  PLAMO_3_VARIANTS: { Q4_K_M: {} }, HY_MT3_VARIANTS: { Q4_K_M: {} },
  isGGUFDownloaded: () => false, isModelDownloaded: () => false
}))
vi.mock('../engines/speech-files', () => ({
  speechPath: (path: string) => path, usable: () => f.available,
  verified: () => f.available && f.checked, verifySpeechFile: f.sha
}))
vi.mock('../engines/stt/haas-library', () => ({
  haasBinaryAvailable: () => false, bundledSpeechBinary: () => f.binary || undefined
}))
vi.mock('../engines/stt/SenseVoiceSherpaEngine', () => ({ isSenseVoiceModelInstalled: () => false }))
vi.mock('../engines/stt/KoreanZipformerEngine', () => ({ isKoreanZipformerModelInstalled: () => false }))

const root = resolve('/fixture/models')
const name = 'Qwen3-ASR-0.6B-Q8_0.gguf'
const model = join(root, 'speech-gguf', name)
const sha = '416e10c15b4a3d9002bd337d18fc450233fdf68502b6e10d1379d2789838afd0'
const sender = { mainFrame: {} }
const event = { sender, senderFrame: sender.mainFrame }
beforeEach(() => {
  f.lock = null
  f.binary = resolve('/fixture/haas-ja/speech')
  f.saved = { zh: 'base' }
  f.available = false
  f.checked = false
  f.transfer.mockReset().mockImplementation(async () => { f.available = true; return model })
  f.sha.mockReset().mockImplementation(async () => { f.checked = true })
  registerLibraryIpc({ mainWindow: { webContents: sender } } as unknown as AppContext)
})

it('only installs on request, shares one pinned file and preserves other languages', async () => {
  expect(engineOf('qasr', 'qwen3-asr')).toBe('speech-qwen3')
  expect(['speech-qwen3', 'qasr', 'qwen3-asr', 'qwen-asr-native', undefined].map(isPrivateSpeechId))
    .toEqual([true, true, false, false, false])
  for (const lang of modelLanguages) expect(speechOptions(lang, true, true).at(-1)).toBe('qasr')
  expect(modelStatus().installed).not.toContain('qasr')
  await expect(f.handlers.get('library-select')!(event, 'ko', 'qasr')).rejects.toThrow()
  expect(f.transfer).not.toHaveBeenCalled()
  await f.handlers.get('library-install')!(event, 'qasr')
  expect(f.transfer).toHaveBeenCalledWith(model,
    'https://huggingface.co/sakasegawa/Qwen3-ASR-0.6B-GGUF/resolve/e6744a19008a6296a361d58868077101e85d210b/' + name,
    name, expect.any(Function), sha, { bytes: 841502336, signal: expect.any(AbortSignal), verifyExisting: true })
  expect(f.saved).toEqual({ zh: 'base' })
  const select = f.handlers.get('library-select')!
  await select(event, 'yue', 'qasr')
  expect(f.saved).toEqual({ zh: 'base', yue: 'qasr' })
  await select(event, 'ko', 'qasr')
  await installModel('qasr')
  expect(f.transfer).toHaveBeenCalledTimes(1)
  expect(f.saved).toEqual({ zh: 'base', yue: 'qasr', ko: 'qasr' })
  expect(profileFor(f.saved, 'auto')).toBeUndefined()
  await expect(select(event, 'fr', 'qasr')).rejects.toThrow()
  await select(event, 'ko', 'auto')
  expect(f.saved).toEqual({ zh: 'base', yue: 'qasr' })
})

it.each([...modelLanguages])('binds %s to the current session and verified paths', async source => {
  f.available = true
  const saved: SpeechSelections = { [source]: 'qasr' }
  const open = () => qasrOptions('qasr', source, source, saved, f.lock)
  expect(requireSpeechChoice(saved, source, null)).toBe('qasr')
  expect(open).toThrow()
  await verifySelection('qasr')
  expect(f.sha).toHaveBeenCalledWith(model, 841502336, sha, undefined)
  expect(open()).toEqual({ language: source, model, binary: f.binary })
  const bound = bindQasr(open)
  expect(() => bound.validate(source)).not.toThrow()
  expect(() => bound.validate('auto')).toThrow()
  expect(() => bound.validate(source === 'ko' ? 'en' : 'ko')).toThrow()
  const original = f.binary
  f.binary = resolve('/another/speech')
  expect(() => bound.validate(source)).toThrow()
  f.binary = original
  expect(() => qasrOptions(undefined, source, source, saved, null)).toThrow()
  expect(() => qasrOptions('qasr', source, 'auto', saved, null)).toThrow()
  expect(() => qasrOptions('qasr', source, source, {}, null)).toThrow()
  f.lock = 'sensevoice-sherpa'
  expect(() => bound.validate(source)).toThrow()
  expect(open).toThrow()
  f.lock = null
  f.checked = false
  expect(open).toThrow()
  f.checked = true
  f.binary = ''
  expect(open).toThrow()
  expect(modelStatus(saved).supported).not.toContain('qasr')
  expect(modelStatus(saved).active).toEqual(saved)
  await expect(installModel('qasr')).rejects.toThrow()
  expect(f.transfer).not.toHaveBeenCalled()
})

it('rejects a bad digest and a changed runtime without persisting a choice', async () => {
  f.available = true
  const select = f.handlers.get('library-select')!
  f.sha.mockRejectedValueOnce(new Error('digest'))
  await expect(select(event, 'ja', 'qasr')).rejects.toThrow('digest')
  f.sha.mockImplementationOnce(async () => { f.checked = true; f.binary = resolve('/other/speech') })
  await expect(select(event, 'ja', 'qasr')).rejects.toThrow()
  expect(f.saved).toEqual({ zh: 'base' })
  expect(f.transfer).not.toHaveBeenCalled()
})

it('requires restart entering and leaving the private route', () => {
  const saved = { ko: 'qasr', ja: 'qasr' } as const
  expect(requiresQasrRestart(saved, 'en', 'ko')).toBe(true)
  expect(requiresQasrRestart(saved, 'ko', 'ja')).toBe(true)
  expect(requiresQasrRestart({}, 'ko', 'en', 'qasr')).toBe(true)
  expect(requiresQasrRestart(saved, 'ko', 'ko')).toBe(false)
  expect(requiresQasrRestart(saved, 'zh', 'en')).toBe(false)
})

it('keeps a newer Auto choice and rechecks policy after the hash finishes', async () => {
  const select = f.handlers.get('library-select')!
  f.available = true
  for (const action of ['auto', 'lock']) {
    const gate = Promise.withResolvers<void>()
    f.sha.mockImplementationOnce(async () => { await gate.promise; f.checked = true })
    const older = select(event, 'ja', 'qasr')
    if (action === 'auto') await select(event, 'ja', 'auto')
    else f.lock = 'whisper-local'
    gate.resolve()
    if (action === 'auto') await older
    else await expect(older).rejects.toThrow('unavailable')
    expect(f.saved).toEqual({ zh: 'base' })
  }
  expect(f.transfer).not.toHaveBeenCalled()
})

it('passes cancellation to the verifier and refuses a late success', async () => {
  const ctl = new AbortController()
  f.available = true
  f.sha.mockImplementationOnce(async () => { ctl.abort(); f.checked = true })
  await expect(verifySelection('qasr', ctl.signal)).rejects.toThrow()
  expect(f.sha).toHaveBeenCalledWith(model, 841502336, sha, ctl.signal)
  expect(f.transfer).not.toHaveBeenCalled()
})

it('blocks changing the model during a replacement, including the temporary idle state', async () => {
  for (const pipeline of [{ state: 'initializing' }, {
    state: 'idle', sessionStartTime: 0, currentConfig: { selectedSpeech: 'qasr' }
  }]) {
    registerLibraryIpc({ mainWindow: { webContents: sender }, pipeline } as unknown as AppContext)
    await expect(f.handlers.get('library-select')!(event, 'ja', 'auto')).rejects.toThrow('Stop captions')
  }
  expect(f.saved).toEqual({ zh: 'base' })
})

it('preserves other preferences when the user pauses an explicit install and retries', async () => {
  const install = f.handlers.get('library-install')!
  const pause = f.handlers.get('library-pause')!
  f.transfer.mockImplementationOnce((_path: unknown, _url: unknown, _label: unknown, _notify: unknown, _sha: unknown, options: { signal: AbortSignal }) =>
    new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })))
  const pending = install(event, 'qasr')
  expect(modelStatus().busy).toBe('qasr')
  await pause(event, 'qasr')
  await pending
  expect(modelStatus().busy).toBeUndefined()
  expect(modelStatus().failure).toBeUndefined()
  expect(modelStatus().installed).not.toContain('qasr')
  await install(event, 'qasr')
  expect(f.transfer).toHaveBeenCalledTimes(2)
  expect(f.saved).toEqual({ zh: 'base' })
})

it.each([['darwin', 'arm64'], ['win32', 'x64']])('reopens only the selected runtime and lists both on %s/%s', async (os, cpu) => {
  const library = await import('../engines/stt/haas-library')
  const haas = vi.spyOn(library, 'haasBinaryAvailable')
  const bundled = vi.spyOn(library, 'bundledSpeechBinary')
  const platform = process.platform, arch = process.arch
  try {
    Object.defineProperty(process, 'platform', { value: os })
    Object.defineProperty(process, 'arch', { value: cpu })
    f.binary = join(root, 'haas-ja', os === 'win32' ? 'speech.exe' : 'speech')
    f.available = true
    expect(requireSpeechChoice({ ja: 'qasr' }, 'ja', null)).toBe('qasr')
    expect(haas).not.toHaveBeenCalled()
    expect(bundled).toHaveBeenCalledOnce()
    bundled.mockClear()
    expect(() => requireSpeechChoice({ ja: 'haas5' }, 'ja', null)).toThrow()
    expect(haas).toHaveBeenCalledOnce()
    expect(bundled).not.toHaveBeenCalled()
    expect(modelStatus().supported).toContain('qasr')
    expect(haas).toHaveBeenCalledTimes(2)
    expect(bundled).toHaveBeenCalled()
    expect(f.transfer).not.toHaveBeenCalled()
  } finally {
    haas.mockRestore()
    bundled.mockRestore()
    Object.defineProperty(process, 'platform', { value: platform })
    Object.defineProperty(process, 'arch', { value: arch })
  }
})
