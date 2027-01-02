import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ModelLanguage, ModelStatus, SpeechSelections } from '../model-catalog'
import type { AppContext } from './app-context'

// Only the process boundary, unrelated engines, and external I/O are replaced.
// The real library IPC, model catalog, downloader, transfer and SHA checks run.
type Handler = (event: unknown, ...args: unknown[]) => ModelStatus | Promise<ModelStatus>
const fixture = vi.hoisted(() => ({
  deniedRead: '', moveAtTransfer: '', onDeniedRead: undefined as (() => void) | undefined,
  root: '', saved: '{}', writeError: '', unreadable: '', deniedOpen: '', picked: '', sense: false, handlers: new Map<string, Handler>()
}))
vi.mock('electron', () => ({
  app: { getPath(key: string) {
    if (key !== 'userData' || !fixture.root) throw new Error('Unexpected profile access')
    return fixture.root
  } },
  ipcMain: { handle: (name: string, fn: Handler) => fixture.handlers.set(name, fn) },
  dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [fixture.picked] }) }
}))
vi.mock('./store', () => ({ store: {
  get(key: string) {
    if (key !== 'speechSelections') throw new Error('Unexpected preference')
    return JSON.parse(fixture.saved)
  },
  set(key: string, value: SpeechSelections) {
    if (key !== 'speechSelections') throw new Error('Unexpected preference')
    fixture.saved = JSON.stringify(value)
  }
} }))
vi.mock('./mdm-config', () => ({ getMdmConfig: () => ({ lockedSttEngine: null }) }))
vi.mock('./stream-recognizer', () => ({ cancelStandby: vi.fn() }))
vi.mock('../engines/stt/haas-library', () => ({
  haasBinaryAvailable: () => !!fixture.picked, bundledSpeechBinary: () => undefined,
  haasModels: { haas5: { name: 'local.gguf', bytes: local.length, sha: createHash('sha256').update(local).digest('hex') } },
  haasFile(id: string) {
    const path = join(fixture.root, 'models', 'haas-ja', 'local.gguf')
    return id === 'haas5' && existsSync(path) ? path : undefined
  }
}))
vi.mock('../engines/stt/SenseVoiceSherpaEngine', () => ({ isSenseVoiceModelInstalled: () => fixture.sense }))
vi.mock('../engines/stt/KoreanZipformerEngine', () => ({ isKoreanZipformerModelInstalled: () => false }))
vi.mock('node:fs', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return { ...actual, accessSync(...args: Parameters<typeof actual.accessSync>) {
    if (fixture.unreadable && args[0] === fixture.unreadable) {
      throw Object.assign(new Error('simulated permission change'), { code: 'EACCES' })
    }
    return actual.accessSync(...args)
  }, openSync(...args: Parameters<typeof actual.openSync>) {
    if (fixture.deniedOpen && args[0] === fixture.deniedOpen) {
      throw Object.assign(new Error('open denied ' + fixture.deniedOpen), { code: 'EACCES', path: fixture.deniedOpen })
    }
    return actual.openSync(...args)
  }, createReadStream(...args: Parameters<typeof actual.createReadStream>) {
    if (fixture.deniedRead && args[0] === fixture.deniedRead) {
      fixture.onDeniedRead?.()
      throw Object.assign(new Error('read denied ' + fixture.deniedRead), { code: 'EACCES', path: fixture.deniedRead })
    }
    return actual.createReadStream(...args)
  }, statSync(...args: Parameters<typeof actual.statSync>) {
    // The initial receipt checks bigint metadata. Move the six-byte fixture
    // only at the later bare stat used by the real transfer.
    if (fixture.moveAtTransfer && args[0] === fixture.moveAtTransfer && args.length === 1) {
      actual.renameSync(fixture.moveAtTransfer, fixture.moveAtTransfer + '.moved')
      fixture.moveAtTransfer = ''
    }
    return actual.statSync(...args)
  }, createWriteStream(...args: Parameters<typeof actual.createWriteStream>) {
    if (fixture.writeError && args[0] === join(fixture.root, 'models', 'fixture.bin.partial')) {
      throw Object.assign(new Error('simulated write failure'), { code: fixture.writeError })
    }
    return actual.createWriteStream(...args)
  } }
})

const payload = '012345'
const local = 'abcdef'
const receipts = new Map<string, { stamp: string; valid: boolean }>()
const sha256 = createHash('sha256').update(payload).digest('hex')
const url = 'https://fixture.invalid/weight'
const request = vi.fn<typeof fetch>()
const suffix = () => new Response('345', { status: 206, headers: {
  'content-range': 'bytes 3-5/6', 'content-length': '3'
} })
const file = () => join(fixture.root, 'models', 'fixture.bin')

beforeEach(() => {
  fixture.root = mkdtempSync(join(tmpdir(), 'vl-library-ipc-'))
  fixture.saved = '{}'
  fixture.writeError = ''
  fixture.unreadable = ''
  fixture.deniedOpen = ''
  fixture.deniedRead = ''
  fixture.moveAtTransfer = ''
  fixture.onDeniedRead = undefined
  fixture.picked = ''
  fixture.sense = false
  receipts.clear()
  request.mockReset().mockImplementation(async () => { throw new Error('Unplanned fixture request') })
  vi.stubGlobal('fetch', request)
})
afterEach(() => {
  vi.unstubAllGlobals()
  fixture.handlers.clear()
  vi.resetModules()
  // Only this test's mkdtemp folder, never the app's userData.
  if (fixture.root) rmSync(fixture.root, { recursive: true, force: true })
  fixture.root = ''
})

async function boot(pipeline: unknown = null) {
  // Drop the real in-flight maps and in-memory receipts. Keep the tiny file
  // system fixture, serialized preferences and receipt store across launches.
  vi.resetModules()
  fixture.handlers.clear()
  const downloader = await import('../engines/model-downloader')
  const { configureSpeechReceipts } = await import('../engines/speech-files')
  configureSpeechReceipts({ read: key => receipts.get(key), write: (key, value) => receipts.set(key, value) })
  const variant = 'large-v3-turbo'
  downloader.WHISPER_VARIANTS[variant] = {
    ...downloader.WHISPER_VARIANTS[variant], filename: 'fixture.bin', bytes: payload.length, sha256, url
  }
  const { registerLibraryIpc } = await import('./ipc/library-ipc')
  const { requireSpeechChoice } = await import('./local-models')
  const { engineOf, whisperChoices } = await import('../model-catalog')
  const sender = { mainFrame: {} }
  registerLibraryIpc({ mainWindow: { webContents: sender }, pipeline, pipelineStarting: false } as unknown as AppContext)
  const invoke = async (name: string, ...args: unknown[]) => {
    const handle = fixture.handlers.get('library-' + name)
    if (!handle) throw new Error('Missing library handler')
    return handle({ sender, senderFrame: sender.mainFrame }, ...args)
  }
  return {
    status: () => invoke('status'),
    installText: (id: 'plamo' | 'hymt') => invoke('install', id),
    downloader,
    install: () => invoke('install', 'turbo'),
    importLocal: () => invoke('import', 'haas5'),
    pause: (id: 'turbo' | 'plamo' | 'hymt' = 'turbo') => invoke('pause', id),
    select: (lang: ModelLanguage, id: 'auto' | 'turbo' | 'haas5' | 'sense' = 'turbo') => invoke('select', lang, id),
    resolved: (lang: ModelLanguage) => {
      const choice = requireSpeechChoice(JSON.parse(fixture.saved), lang, null)
      if (choice !== 'turbo' || engineOf(choice, 'sensevoice-sherpa') !== 'whisper-local') {
        throw new Error('Unexpected route')
      }
      return downloader.getModelPath(whisperChoices[choice])
    }
  }
}

it('lets Auto clear only the incompatible Cantonese preference after an upgrade', async () => {
  fixture.saved = JSON.stringify({ zh: 'base', yue: 'base' })
  const api = await boot()
  const state = await api.status()
  expect(state.invalidSelections).toEqual(['yue'])
  expect(state.active).toEqual({ zh: 'base' })
  expect(() => api.resolved('yue')).toThrow(/模型庫/)
  expect((await api.select('yue', 'auto')).invalidSelections).toEqual([])
  expect(JSON.parse(fixture.saved)).toEqual({ zh: 'base' })
  expect(request).not.toHaveBeenCalled()
})

function serveFirstHalf() {
  request.mockImplementationOnce(async (_url, init) => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('012'))
      init!.signal!.addEventListener('abort', () => controller.error(new Error('paused')), { once: true })
    }
  }), { headers: { 'content-length': '6' } }))
}

it('pauses after real bytes arrive, resumes after reload and shares one completed weight across five language choices', async () => {
  let api = await boot()
  serveFirstHalf()
  const pending = api.install()
  try {
    await vi.waitFor(() => expect(readFileSync(file() + '.partial', 'utf8')).toBe('012'), { timeout: 2000 })
    expect((await api.status()).busy).toBe('turbo')
    await expect(api.select('ko')).rejects.toThrow(/unavailable/)
  } finally {
    await api.pause()
    await pending
  }
  expect((await api.status()).failure).toBeUndefined()
  expect(existsSync(file())).toBe(false)
  expect(readFileSync(file() + '.partial', 'utf8')).toBe('012')
  api = await boot()
  expect((await api.status()).installed).not.toContain('turbo')
  expect(request).toHaveBeenCalledTimes(1)
  request.mockResolvedValueOnce(suffix())
  expect((await api.install()).installed).toContain('turbo')
  expect(request.mock.calls.map(([address, init]) => [address, new Headers(init?.headers).get('range')]))
    .toEqual([[url, null], [url, 'bytes=3-']])
  expect(readFileSync(file(), 'utf8')).toBe(payload)
  expect(existsSync(file() + '.partial')).toBe(false)
  const languages = ['ko', 'ja', 'en', 'zh', 'yue'] as const
  for (const language of languages) {
    await api.install()
    expect((await api.select(language)).active[language]).toBe('turbo')
    expect(api.resolved(language)).toBe(file())
  }
  api = await boot()
  expect((await api.status()).active).toEqual(Object.fromEntries(languages.map(lang => [lang, 'turbo'])))
  await api.select('zh', 'auto')
  api = await boot()
  expect((await api.status()).active).toEqual({ ko:'turbo', ja:'turbo', en:'turbo', yue:'turbo' })
  await api.install()
  expect(readdirSync(join(fixture.root, 'models')).filter(name => name.endsWith('.bin'))).toEqual(['fixture.bin'])
  expect(request).toHaveBeenCalledTimes(2)
})

it('switches models independently in all five languages after a local import and a shared paused install', async () => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'win32' }, arch: { value: 'x64' } }))
  fixture.picked = join(fixture.root, 'source.gguf')
  writeFileSync(fixture.picked, local)
  fixture.sense = true // Already installed legacy runtime, no native engine runs.
  const saved = { ja: 'haas5', zh: 'sense', en: 'sense', ko: 'sense', yue: 'sense' } as const
  let api = await boot()
  expect(['whisper-local', 'sensevoice-sherpa']).toContain((await api.status()).windowsJapanese)
  expect((await api.importLocal()).installed).toContain('haas5')
  expect((await api.status()).windowsJapanese).toBe('haas-ja-fast')
  expect((await api.status()).active).toEqual({})
  const languages = ['ja', 'zh', 'en', 'ko', 'yue'] as const
  for (const lang of languages) await api.select(lang, saved[lang])
  expect(request).not.toHaveBeenCalled()

  writeFileSync(file() + '.partial', '012')
  request.mockImplementationOnce((_url, init) => new Promise<Response>((_, reject) => {
    init!.signal!.addEventListener('abort', () => reject(new Error('paused')), { once: true })
  }))
  const pending = [api.install(), api.install()]
  const paused = await api.pause()
  await Promise.all(pending)
  expect(paused.active).toEqual(saved)
  expect(paused.busy).toBeUndefined()
  expect(paused.failure).toBeUndefined()
  expect(request).toHaveBeenCalledTimes(1)

  api = await boot()
  expect((await api.status()).active).toEqual(saved)
  request.mockResolvedValueOnce(suffix())
  await Promise.all([api.install(), api.install()])
  expect(request.mock.calls.map(([, init]) => new Headers(init?.headers).get('range')))
    .toEqual(['bytes=3-', 'bytes=3-'])
  expect((await api.status()).active).toEqual(saved)
  for (const lang of languages) {
    const swapped = { ...saved, [lang]: 'turbo' }
    expect((await api.select(lang)).active).toEqual(swapped)
    api = await boot()
    expect((await api.status()).active).toEqual(swapped)
    expect(api.resolved(lang)).toBe(file())
    expect((await api.select(lang, saved[lang])).active).toEqual(saved)
  }
  api = await boot()
  expect((await api.install()).installed).toEqual(expect.arrayContaining(['turbo', 'sense', 'haas5']))
  expect(JSON.parse(fixture.saved)).toEqual(saved)
  expect(readFileSync(fixture.picked, 'utf8')).toBe(local)
  expect(readFileSync(join(fixture.root, 'models', 'haas-ja', 'local.gguf'), 'utf8')).toBe(local)
  expect(request).toHaveBeenCalledTimes(2)
})

it('does not redownload a shared Whisper file on install after a temporary read denial', async () => {
  let api = await boot()
  api.downloader.getModelsDir()
  writeFileSync(file(), payload)
  await api.select('zh')
  await api.select('en')
  fixture.unreadable = file()
  api = await boot()
  expect(() => api.resolved('zh')).toThrow(/模型庫/)
  expect(request).not.toHaveBeenCalled()

  request.mockResolvedValueOnce(new Response(payload))
  const result = await api.install().catch((error: unknown) => error)
  expect(request).not.toHaveBeenCalled()
  expect(result).toMatchObject({ code: 'EACCES' })
  expect((await api.status()).failureReason).toBe('fileAccess')
  fixture.unreadable = ''
  expect(api.resolved('zh')).toBe(file())
  expect(api.resolved('en')).toBe(file())
})

it.each(['fixture.bin', 'fixture.recovered.bin'])('does not redownload an inaccessible %s on Windows', async name => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'win32' }, arch: { value: 'x64' } }))
  const api = await boot()
  const path = join(api.downloader.getModelsDir(), name)
  for (const data of [payload, '01']) {
    writeFileSync(path, data)
    fixture.deniedOpen = path
    await expect(api.install()).rejects.toMatchObject({ code: 'EACCES' })
    expect(request).not.toHaveBeenCalled()
    expect(readFileSync(path, 'utf8')).toBe(data)
  }
})

it('uses a readable repaired Whisper file if the original is temporarily inaccessible', async () => {
  const api = await boot()
  const path = join(api.downloader.getModelsDir(), 'fixture.recovered.bin')
  writeFileSync(file(), payload)
  writeFileSync(path, payload)
  fixture.unreadable = file()
  await api.install()
  expect(request).not.toHaveBeenCalled()
  await api.select('en')
  expect(api.resolved('en')).toBe(path)
})

it('rejects an equal-size replacement at selection, preserves old choices and repairs only after explicit install', async () => {
  let api = await boot()
  request.mockResolvedValueOnce(new Response(payload))
  await api.install()
  await api.select('ko')
  renameSync(file(), file() + '.original')
  writeFileSync(file(), 'broken')
  api = await boot()
  await expect(api.select('en')).rejects.toThrow(/損壞/)
  const status = await api.status()
  expect(status.installed).not.toContain('turbo')
  expect(status.active).toEqual({ ko: 'turbo' })
  expect(() => api.resolved('ko')).toThrow(/模型庫/)
  expect(request).toHaveBeenCalledTimes(1)
  request.mockResolvedValueOnce(new Response(payload))
  await api.install()
  expect(readFileSync(file(), 'utf8')).toBe('broken')
  expect(readFileSync(file() + '.original', 'utf8')).toBe(payload)
  api = await boot()
  expect(api.resolved('ko')).toBe(join(fixture.root, 'models', 'fixture.recovered.bin'))
  expect((await api.select('en')).active).toEqual({ ko: 'turbo', en: 'turbo' })
  expect(request).toHaveBeenCalledTimes(2)
})

it('remembers an install-time digest failure and resumes the repair without overwriting the saved model', async () => {
  let api = await boot()
  fixture.saved = JSON.stringify({ en: 'turbo', yue: 'turbo' })
  const original = api.downloader.getModelPath('large-v3-turbo')
  writeFileSync(original, 'broken')
  await expect(api.install()).rejects.toThrow(/損壞/)
  expect((await api.status()).failure).toBe('turbo')
  const repair = join(fixture.root, 'models', 'fixture.recovered.bin')
  writeFileSync(repair + '.partial', '012')
  api = await boot()
  expect((await api.status()).installed).not.toContain('turbo')
  expect(() => api.resolved('en')).toThrow(/模型庫/)
  expect(request).not.toHaveBeenCalled()
  request.mockResolvedValueOnce(suffix())
  await api.install()
  api = await boot()
  expect((await api.install()).active).toEqual({ en: 'turbo', yue: 'turbo' })
  expect(api.resolved('en')).toBe(repair)
  expect(readFileSync(original, 'utf8')).toBe('broken')
  expect(request.mock.calls.map(([, init]) => new Headers(init?.headers).get('range'))).toEqual(['bytes=3-'])
})

it('rejects a stale full-length checkpoint beside a truncated Whisper file and leaves both intact', async () => {
  const api = await boot()
  const original = api.downloader.getModelPath('large-v3-turbo')
  writeFileSync(original, '01')
  writeFileSync(original + '.partial', 'broken')
  request.mockResolvedValueOnce(new Response(null, { status: 404 }))
  await expect(api.install()).rejects.toThrow(/404/)
  expect(request).toHaveBeenCalledTimes(1)
  expect((await api.status()).installed).not.toContain('turbo')
  expect(readFileSync(original, 'utf8')).toBe('01')
  expect(readFileSync(original + '.partial', 'utf8')).toBe('broken')
  expect(existsSync(join(fixture.root, 'models', 'fixture.recovered.bin'))).toBe(false)
})

it.each(['ENOSPC', 'EIO', 'EPERM', 'EMFILE'])('surfaces %s once and resumes only on request', async code => {
  let api = await boot()
  expect((await api.status()).installed).not.toContain('turbo')
  writeFileSync(file() + '.partial', '012')
  fixture.writeError = code
  request.mockResolvedValueOnce(suffix())
  await expect(api.install()).rejects.toMatchObject({ code })
  const state = await api.status()
  expect(state.busy).toBeUndefined()
  expect(state.failure).toBe('turbo')
  expect(state.installed).not.toContain('turbo')
  expect(existsSync(file())).toBe(false)
  expect(readFileSync(file() + '.partial', 'utf8')).toBe('012')
  expect(request).toHaveBeenCalledTimes(1)
  fixture.writeError = ''
  api = await boot()
  expect((await api.status()).busy).toBeUndefined()
  expect(request).toHaveBeenCalledTimes(1)
  request.mockResolvedValueOnce(suffix())
  const complete = await api.install()
  expect(complete.failure).toBeUndefined()
  expect(complete.installed).toContain('turbo')
  expect(request.mock.calls.map(([, init]) => new Headers(init?.headers).get('range')))
    .toEqual(['bytes=3-', 'bytes=3-'])
  expect(readFileSync(file(), 'utf8')).toBe(payload)
})

it('blocks model writes during internal reinitialization even without an IPC startup flag', async () => {
  const api = await boot({ active: false, state: 'initializing' })
  fixture.saved = JSON.stringify({ ko: 'turbo' })
  await expect(api.select('ko', 'auto')).rejects.toThrow('Stop captions first')
  await expect(api.install()).rejects.toThrow('Stop captions first')
  expect((await api.status()).active).toEqual({ ko: 'turbo' })
  expect(request).not.toHaveBeenCalled()
})

async function bootText(id: 'plamo' | 'hymt') {
  const api = await boot()
  const variants = id === 'plamo' ? api.downloader.PLAMO_3_VARIANTS : api.downloader.HY_MT3_VARIANTS
  const { filename } = Object.assign(variants.Q4_K_M, { bytes: payload.length, sha256, url })
  return { ...api, filename }
}

it.each(['plamo', 'hymt'] as const)('resumes the first %s install and refetches only a missing weight after reload', async id => {
  // Separate URLs and digests make a fetch for the wrong half of the pair observable.
  const speechUrl = url + '/speech'
  const open = async () => {
    const api = await bootText(id)
    Object.assign(api.downloader.WHISPER_VARIANTS['large-v3-turbo'], {
      url: speechUrl, sha256: createHash('sha256').update(local).digest('hex')
    })
    return api
  }
  request.mockImplementation(async () => new Response(null, { status: 404 }))
  expect(existsSync(join(fixture.root, 'models'))).toBe(false)
  let api = await open()
  const text = join(fixture.root, 'models', 'gguf', api.filename)
  const part = text + '.partial'
  request.mockResolvedValueOnce(new Response(local))
  await api.install()
  await api.select('en')
  serveFirstHalf()
  const pending = api.installText(id)
  try {
    await vi.waitFor(() => expect(readFileSync(part, 'utf8')).toBe('012'), { timeout: 2000 })
    expect((await api.status()).busy).toBe(id)
  } finally {
    await api.pause(id)
    await pending
  }
  expect((await api.status()).failure).toBeUndefined()
  api = await open()
  expect((await api.status()).installed).not.toContain(id)
  expect(api.downloader.installedGGUFPath(api.filename)).toBeUndefined()
  expect(existsSync(text)).toBe(false)
  expect(readFileSync(part, 'utf8')).toBe('012')
  expect(request).toHaveBeenCalledTimes(2)
  request.mockResolvedValueOnce(suffix())
  expect((await api.installText(id)).installed).toContain(id)
  expect(existsSync(part)).toBe(false)
  expect(readFileSync(text, 'utf8')).toBe(payload)

  // No warm module or receipt may be necessary to use the completed pair.
  receipts.clear()
  api = await open()
  expect(api.resolved('en')).toBe(file())
  await api.install()
  await api.installText(id)
  expect(Array.from(receipts.values(), r => r.valid)).toEqual([true, true])
  expect(await api.downloader.downloadGGUF(api.filename, url)).toBe(text)
  expect(request).toHaveBeenCalledTimes(3)

  for (const [lost, path, bytes] of [[id, text, payload], ['turbo', file(), local]] as const) {
    const count = request.mock.calls.length
    renameSync(path, path + '.moved')
    api = await open()
    const status = await api.status()
    expect(status.active).toEqual({ en: 'turbo' })
    expect(status.installed).not.toContain(lost)
    expect(status.installed).toContain(lost === id ? 'turbo' : id)
    if (lost === 'turbo') expect(() => api.resolved('en')).toThrow(/模型庫/)
    else expect(api.downloader.installedGGUFPath(api.filename)).toBeUndefined()
    expect(request).toHaveBeenCalledTimes(count)
    request.mockResolvedValueOnce(new Response(bytes))
    const restored = lost === 'turbo' ? await api.install() : await api.installText(id)
    expect(restored.installed).toContain(lost)
    expect(readFileSync(path, 'utf8')).toBe(bytes)
    expect(readFileSync(path + '.moved', 'utf8')).toBe(bytes)
    expect(existsSync(path + '.partial')).toBe(false)
  }
  api = await open()
  expect(api.resolved('en')).toBe(file())
  expect(await api.downloader.downloadModel(undefined, 'large-v3-turbo')).toBe(file())
  expect(await api.downloader.downloadGGUF(api.filename, url)).toBe(text)
  expect(request.mock.calls.map(([address, init]) => [address, new Headers(init?.headers).get('range')]))
    .toEqual([[speechUrl, null], [url, null], [url, 'bytes=3-'], [url, null], [speechUrl, null]])
})

it.each(['plamo', 'hymt'] as const)('redacts a denied full %s checkpoint, prioritizes abort, and reuses it on recovery', async id => {
  const api = await bootText(id)
  const root = api.downloader.getGGUFDir()
  const original = join(root, api.filename)
  const part = original + '.partial'
  writeFileSync(part, payload)
  fixture.deniedRead = part
  const failure = await api.downloader.downloadGGUF(api.filename, url).then(() => null, error => error)
  expect(failure).toMatchObject({ code: 'EACCES' })
  expect(failure.message).not.toContain(root)
  for (const key of ['path', 'dest', 'cause']) expect(failure).not.toHaveProperty(key)
  await expect(api.installText(id)).rejects.toMatchObject({ code: 'EACCES' })
  expect((await api.status()).failureReason).toBe('fileAccess')
  const controller = new AbortController()
  const reason = new Error('cancel during verification')
  fixture.onDeniedRead = () => controller.abort(reason)
  await expect(api.downloader.downloadGGUF(api.filename, url, undefined, sha256, { signal: controller.signal }))
    .rejects.toBe(reason)
  expect(existsSync(original)).toBe(false)
  expect(readFileSync(part, 'utf8')).toBe(payload)
  expect(receipts.size).toBe(0)
  fixture.deniedRead = ''
  await expect(api.downloader.downloadGGUF(api.filename, url)).resolves.toBe(original)
  expect((await api.status()).installed).toContain(id)
  expect(readFileSync(original, 'utf8')).toBe(payload)
  expect(request).not.toHaveBeenCalled()
})

it.each(['plamo', 'hymt'] as const)('never fetches %s if a permission fallback disappears before the transfer', async id => {
  const api = await bootText(id)
  const root = api.downloader.getGGUFDir()
  const original = join(root, api.filename)
  const folder = join(root, '.recovered')
  const other = join(folder, api.filename)
  mkdirSync(folder)
  writeFileSync(original, payload)
  writeFileSync(other, payload)
  writeFileSync(other + '.partial', '012')
  fixture.unreadable = original
  request.mockImplementation(async () => suffix())
  for (const repair of [false, true]) {
    expect((await api.status()).installed).toContain(id)
    expect(api.downloader.installedGGUFPath(api.filename)).toBe(other)
    fixture.moveAtTransfer = other
    await expect(api.downloader.downloadGGUF(api.filename, url, undefined, sha256,
      { verifyExisting: repair }, repair)).rejects.toMatchObject({ code: 'EACCES' })
    expect(fixture.moveAtTransfer).toBe('')
    expect(request).not.toHaveBeenCalled()
    expect((await api.status()).installed).not.toContain(id)
    expect(readFileSync(original, 'utf8')).toBe(payload)
    expect(readFileSync(other + '.partial', 'utf8')).toBe('012')
    expect(readFileSync(other + '.moved', 'utf8')).toBe(payload)
    renameSync(other + '.moved', other)
  }
  expect((await api.status()).installed).toContain(id)
  fixture.unreadable = ''
  expect(api.downloader.installedGGUFPath(api.filename)).toBe(original)
  expect(receipts.size).toBe(0)
  expect(request).not.toHaveBeenCalled()
})

it.each(['plamo', 'hymt'] as const)('rechecks %s access after restart without discarding receipts or redownloading', async id => {
  let api = await bootText(id)
  const root = api.downloader.getGGUFDir()
  const path = join(root, api.filename)
  const other = join(root, '.recovered', api.filename)
  writeFileSync(path, payload)
  await api.installText(id)
  expect(receipts.size).toBe(1)
  fixture.unreadable = path
  api = await bootText(id)
  expect((await api.status()).installed).not.toContain(id)
  await expect(api.installText(id)).rejects.toMatchObject({ code: 'EACCES' })
  expect((await api.status()).failureReason).toBe('fileAccess')
  expect(existsSync(join(root, '.recovered'))).toBe(false)
  mkdirSync(join(root, '.recovered'))
  writeFileSync(other, payload)
  expect(api.downloader.installedGGUFPath(api.filename)).toBe(other)
  expect(await api.downloader.downloadGGUF(api.filename, url)).toBe(other)
  expect((await api.installText(id)).installed).toContain(id)
  fixture.unreadable = ''
  expect(api.downloader.installedGGUFPath(api.filename)).toBe(path)
  expect(Array.from(receipts.values(), r => r.valid)).toEqual([true, true])
  expect(readFileSync(path, 'utf8')).toBe(payload)
  expect(readFileSync(other, 'utf8')).toBe(payload)
  expect(request).not.toHaveBeenCalled()
})

it.each(['plamo', 'hymt'] as const)('respects Windows open denial for %s despite access success, including a short file', async id => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'win32' }, arch: { value: 'x64' } }))
  let api = await bootText(id)
  const root = api.downloader.getGGUFDir()
  const original = join(root, api.filename)
  const folder = join(root, '.recovered')
  const other = join(folder, api.filename)
  writeFileSync(original, payload)
  await api.installText(id)
  expect(receipts.size).toBe(1)
  fixture.deniedOpen = original
  api = await bootText(id)
  for (const contents of [payload, '01']) {
    if (contents !== payload) writeFileSync(original, contents)
    expect((await api.status()).installed).not.toContain(id)
    const error = await api.installText(id).then(() => null, failure => failure)
    expect(error).toMatchObject({ code: 'EACCES' })
    expect(error.message).not.toContain(root)
    expect(error).not.toHaveProperty('path')
    expect((await api.status()).failureReason).toBe('fileAccess')
    expect(existsSync(folder)).toBe(false)
    expect(readFileSync(original, 'utf8')).toBe(contents)
    expect(request).not.toHaveBeenCalled()
  }
  mkdirSync(folder)
  writeFileSync(other, payload)
  expect((await api.installText(id)).installed).toContain(id)
  expect(api.downloader.installedGGUFPath(api.filename)).toBe(other)
  expect(receipts.size).toBe(2)
  fixture.deniedOpen = other
  writeFileSync(other + '.partial', '012')
  await expect(api.installText(id)).rejects.toMatchObject({ code: 'EACCES' })
  expect(readFileSync(other + '.partial', 'utf8')).toBe('012')
  expect(readFileSync(original, 'utf8')).toBe('01')
  expect(readFileSync(other, 'utf8')).toBe(payload)
  expect(request).not.toHaveBeenCalled()
})

it.each(['plamo', 'hymt'] as const)('preserves an unreadable %s recovery and its checkpoint when the original is absent', async id => {
  const api = await bootText(id)
  const root = api.downloader.getGGUFDir()
  const other = join(root, '.recovered', api.filename)
  mkdirSync(join(root, '.recovered'))
  writeFileSync(other, payload)
  writeFileSync(other + '.partial', '012')
  fixture.unreadable = other
  expect((await api.status()).installed).not.toContain(id)
  await expect(api.downloader.downloadGGUF(api.filename, url)).rejects.toMatchObject({ code: 'EACCES' })
  await expect(api.installText(id)).rejects.toMatchObject({ code: 'EACCES' })
  expect((await api.status()).failureReason).toBe('fileAccess')
  expect(existsSync(join(root, api.filename))).toBe(false)
  expect(receipts.size).toBe(0)
  fixture.unreadable = ''
  expect(api.downloader.installedGGUFPath(api.filename)).toBe(other)
  expect(readFileSync(other, 'utf8')).toBe(payload)
  expect(readFileSync(other + '.partial', 'utf8')).toBe('012')
  expect(request).not.toHaveBeenCalled()
})

it.each(['plamo', 'hymt'] as const)('checks the good original checkpoint for %s even with a bad full repair', async id => {
  const api = await bootText(id)
  const root = api.downloader.getGGUFDir()
  const original = join(root, api.filename)
  const recovered = join(root, '.recovered', api.filename)
  mkdirSync(join(root, '.recovered'))
  writeFileSync(original, '01')
  writeFileSync(original + '.partial', payload)
  writeFileSync(recovered + '.partial', id === 'plamo' ? 'broken' : 'too-long')
  request.mockResolvedValue(new Response(null, { status: 404 }))
  expect((await api.installText(id)).installed).toContain(id)
  expect(request).not.toHaveBeenCalled()
  expect(readFileSync(recovered, 'utf8')).toBe(payload)
  expect(readFileSync(original, 'utf8')).toBe('01')
  expect(readFileSync(original + '.partial', 'utf8')).toBe(payload)
})

it.each(['plamo', 'hymt'] as const)('recovers %s offline after publication stopped with a complete checkpoint', async id => {
  let api = await bootText(id)
  const original = join(api.downloader.getGGUFDir(), api.filename)
  const recovered = join(api.downloader.getGGUFDir(), '.recovered', api.filename)
  const old = id === 'plamo' ? '01' : 'broken'
  writeFileSync(original, old)
  writeFileSync(original + '.partial', payload)
  request.mockImplementation(async () => new Response(null, { status: 404 }))
  if (old.length === payload.length) {
    await expect(api.installText(id)).rejects.toThrow(/損壞/)
    expect((await api.status()).failure).toBe(id)
    mkdirSync(join(api.downloader.getGGUFDir(), '.recovered'))
    writeFileSync(recovered + '.partial', '012')
  }
  api = await bootText(id)
  expect((await api.status()).installed).not.toContain(id)
  await expect(api.downloader.downloadGGUF(api.filename, url)).rejects.toThrow('left unchanged')
  expect(existsSync(recovered)).toBe(false)
  await Promise.all([api.installText(id), api.installText(id)])
  api = await bootText(id)
  expect((await api.installText(id)).installed).toContain(id)
  expect(api.downloader.installedGGUFPath(api.filename)).toBe(recovered)
  expect(readFileSync(recovered, 'utf8')).toBe(payload)
  expect(readFileSync(original, 'utf8')).toBe(old)
  expect(readFileSync(original + '.partial', 'utf8')).toBe(payload)
  if (old.length === payload.length) expect(readFileSync(recovered + '.partial', 'utf8')).toBe('012')
  expect(request).not.toHaveBeenCalled()
})

it.each(['plamo','hymt'] as const)('repairs %s only on install and reuses the same verified basename after restart', async id => {
  const launch = () => bootText(id)
  let api = await launch()
  const { filename } = api
  const dir = api.downloader.getGGUFDir()
  const original = join(dir, filename)
  const recovered = join(dir, '.recovered', filename)
  writeFileSync(original, 'old')
  expect((await api.status()).installed).not.toContain(id)
  await expect(api.downloader.downloadGGUF(filename, url)).rejects.toThrow('left unchanged')
  expect(request).not.toHaveBeenCalled()
  expect(existsSync(join(dir, '.recovered'))).toBe(false)

  request.mockResolvedValueOnce(new Response('broken'))
  await expect(api.installText(id)).rejects.toThrow(/SHA256/)
  expect(readFileSync(original, 'utf8')).toBe('old')
  expect(existsSync(recovered)).toBe(false)
  writeFileSync(recovered + '.partial', '012')
  api = await launch()
  request.mockResolvedValueOnce(suffix())
  expect((await api.installText(id)).installed).toContain(id)
  expect(new Headers(request.mock.calls[1][1]?.headers).get('range')).toBe('bytes=3-')
  expect(readFileSync(recovered, 'utf8')).toBe(payload)
  expect(readFileSync(original, 'utf8')).toBe('old')
  api = await launch()
  expect(api.downloader.installedGGUFPath(filename)).toBe(recovered)
  await expect(api.downloader.downloadGGUF(filename, url)).resolves.toBe(recovered)
  expect((await api.status()).installed).toContain(id)
  expect(request).toHaveBeenCalledTimes(2)

  writeFileSync(recovered, 'bad')
  await expect(api.installText(id)).rejects.toThrow('left unchanged')
  expect(readFileSync(original, 'utf8')).toBe('old')
  expect(readFileSync(recovered, 'utf8')).toBe('bad')
  expect(request).toHaveBeenCalledTimes(2)
})

it.each([
  ['plamo', '012'], ['hymt', '012'], ['plamo', payload], ['hymt', payload]
] as const)('keeps the %s repair checkpoint %s when the damaged original is moved before restart', async (id, prefix) => {
  let api = await bootText(id)
  const { filename } = api
  const dir = api.downloader.getGGUFDir()
  const original = join(dir, filename)
  const recovered = join(dir, '.recovered', filename)
  mkdirSync(join(dir, '.recovered'))
  writeFileSync(original, 'old')
  writeFileSync(recovered + '.partial', prefix)
  renameSync(original, original + '.bak')

  api = await bootText(id)
  request.mockImplementation(async () => new Response(null, { status: 404 }))
  expect((await api.status()).installed).not.toContain(id)
  await expect(api.downloader.downloadGGUF(filename, url)).rejects.toThrow(/模型庫/)
  expect(request).not.toHaveBeenCalled()
  expect(readFileSync(recovered + '.partial', 'utf8')).toBe(prefix)

  if (prefix !== payload) request.mockResolvedValueOnce(suffix())
  expect((await api.installText(id)).installed).toContain(id)
  api = await bootText(id)
  await expect(api.downloader.downloadGGUF(filename, url)).resolves.toBe(recovered)
  expect(request.mock.calls.map(([, init]) => new Headers(init?.headers).get('range')))
    .toEqual(prefix === payload ? [] : ['bytes=3-'])
  expect(readFileSync(recovered, 'utf8')).toBe(payload)
  expect(readFileSync(original + '.bak', 'utf8')).toBe('old')
  for (const path of [original, original + '.partial', recovered + '.partial']) expect(existsSync(path)).toBe(false)
})
