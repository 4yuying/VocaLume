import { it, expect, vi } from 'vitest'
import { EventEmitter } from 'events'
import { connect } from 'net'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CompanionScheduler } from './companion-scheduler'
import { GuidedPageRetry } from './guided-page-retry'
import { liveWork } from './live-work'
import { companionEndpoint, startExtensionCompanion } from './extension-companion'
import type { AppContext } from './app-context'
import { HunyuanMT2Translator } from '../engines/translator/HunyuanMT2Translator'
import { PLaMo3Translator } from '../engines/translator/PLaMo3Translator'
import { store } from './store'
import { startPipeline } from './ipc/pipeline-ipc'
import * as speechModels from './local-models'
import * as models from '../engines/model-downloader'
import * as haas from '../engines/stt/haas-library'
import * as transcriptGuard from '../engines/stt/transcript-guard'

// Observe the incoming request at the real evidence check, before recognition
// can suspend. Keep only a boolean in the assertion, never report the payload.
function observeWireAudio() {
  const retained: boolean[] = []
  const original = transcriptGuard.speechEvidenceFor
  const spy = vi.spyOn(transcriptGuard, 'speechEvidenceFor').mockImplementation((value, duration, packet) => {
    retained.push(!!packet && 'audio' in packet && typeof packet.audio === 'string')
    return original(value, duration, packet)
  })
  return { retained, restore: () => spy.mockRestore() }
}

const policy = vi.hoisted(() => ({ lockedSttEngine: null, lockedEngine: null as string | null }))
vi.mock('./mdm-config', () => ({ getMdmConfig: () => policy }))
vi.mock('./store', () => {
  // Per-test own properties can override this getter and remove them on cleanup.
  class StubStore {
    get = vi.fn((key: string) => key === 'sourceLanguage' ? 'ja' : key === 'targetLanguage' ? 'zh' : undefined)
    set = vi.fn()
    get store() {
      return new Proxy({}, { get: (_, key) => this.get(String(key)) })
    }
  }
  return { store: new StubStore() }
})
vi.mock('./ipc/pipeline-ipc', () => ({ startPipeline: vi.fn(async () => ({ success: true })) }))
const textInference = vi.hoisted(() => vi.fn(async () => 'こんにちは'))
const clearTextHistory = vi.hoisted(() => vi.fn((_model: object) => {}))
const disposeTextModel = vi.hoisted(() => vi.fn(async (_model?: object) => {}))
const loadTextModel = vi.hoisted(() => vi.fn((_model?: object) => {}))

it('uses a Windows named pipe instead of an unsupported Unix socket path', () => {
  const first = companionEndpoint('C:\\Users\\one\\caption', 'win32')
  expect(first.startsWith('\\\\.\\pipe\\japanese-live-caption-')).toBe(true)
  expect(first.slice(-20)).toMatch(/^[a-f0-9]{20}$/)
  expect(companionEndpoint('C:\\Users\\one\\caption', 'win32')).toBe(first)
  expect(companionEndpoint('/tmp/caption', 'linux')).toBe('/tmp/caption/desktop.sock')
})

vi.mock('../engines/translator/PLaMo3Translator', () => ({ PLaMo3Translator: class {
  constructor() { loadTextModel(this) }
  clearTextHistory() { clearTextHistory(this) }
  async initialize() {}
  async dispose() { await disposeTextModel(this) }
  async translate(...args: unknown[]) { return textInference(...(args as [])) }
} }))

it('reads a fresh, consistent set of page preferences for each admission only', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-page-read-'))
  const pipeline = Object.assign(new EventEmitter(), { active: false, running: false })
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory)
  const socket = connect(companionEndpoint(directory))
  socket.setEncoding('utf8')
  let buffer = ''
  const messages: Array<{ id: number; ok: boolean }> = []
  socket.on('data', chunk => {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop()!
    for (const line of lines) messages.push(JSON.parse(line))
  })
  const params = { translationEngine: 'offline-plamo3', glossaryTerms: [] as Array<{ source: string; target: string }> }
  const read = vi.fn(() => ({ ...params }))
  Object.defineProperty(store, 'store', { get: read, configurable: true })
  vi.mocked(store.get).mockImplementation(key => params[key as keyof typeof params] as never)
  loadTextModel.mockClear()
  disposeTextModel.mockClear()
  textInference.mockClear()
  const request = async (id: number, interactive = false) => {
    socket.write(JSON.stringify({ id, op: 'translate', direction: 'en-zh',
      text: 'Please return the stone.', interactive, ...(!interactive && { pageRun: 'f3d00ca4-4804-4109-8deb-8b89c45bd6ae:1' }) }) + '\n')
    await vi.waitFor(() => expect(messages[id - 1]).toMatchObject({ id, ok: true }), { interval: 5 })
  }
  try {
    await request(1)
    const calls: unknown[][] = textInference.mock.calls
    expect(read).toHaveBeenCalledOnce()
    expect(calls[0][3]).toMatchObject({ pagePrompt: true })
    expect(calls[0][3]).not.toHaveProperty('glossary')
    params.glossaryTerms = [{ source: 'stone', target: '石頭' }]
    await request(2)
    expect(read).toHaveBeenCalledTimes(2)
    expect(calls[1][3]).toMatchObject({ glossary: params.glossaryTerms })
    expect(calls[1][3]).not.toHaveProperty('webGroup')
    params.glossaryTerms = [{ source: 'stone', target: '石塊' }]
    await request(3, true)
    expect(read).toHaveBeenCalledTimes(3)
    expect(calls[2][3]).toMatchObject({ glossary: params.glossaryTerms })
    expect(calls[2][3]).not.toHaveProperty('webGroup')
    expect(calls[2][3]).not.toHaveProperty('pagePrompt')
    params.glossaryTerms = []
    await request(4, true)
    expect(read).toHaveBeenCalledTimes(4)
    expect(calls[3][3]).not.toHaveProperty('glossary')
    // Ordinary text and live text still re-read the active engine when admitted.
    for (const [id, liveCaption] of [[5, false], [6, true]] as const) {
      params.glossaryTerms = [{ source: 'stone', target: liveCaption ? '石頭' : '石塊' }]
      vi.mocked(store.get).mockClear()
      socket.write(JSON.stringify({ id, op: 'translate', direction: 'en-zh', text: 'A stone.', liveCaption }) + '\n')
      await vi.waitFor(() => expect(messages[id - 1]).toMatchObject({ id, ok: true }), { interval: 5 })
      expect(read).toHaveBeenCalledTimes(id)
      expect(vi.mocked(store.get).mock.calls.map(([key]) => key)).toEqual(['translationEngine'])
      expect(calls[id - 1][3]).toMatchObject({ glossary: params.glossaryTerms })
    }
    for (const [id, fields] of [[7, { direction: 'ja-ja', text: 'test' }], [8, { direction: 'en-zh' }]] as const) {
      socket.write(JSON.stringify({ id, op: 'translate', ...fields }) + '\n')
      await vi.waitFor(() => expect(messages[id - 1]).toMatchObject({ id, ok: false }), { interval: 5 })
    }
    expect(calls).toHaveLength(6)
  } finally {
    Reflect.deleteProperty(store, 'store')
    vi.mocked(store.get).mockReset()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    for (const [model] of loadTextModel.mock.calls) {
      await vi.waitFor(() => expect(disposeTextModel).toHaveBeenCalledWith(model), { interval: 5 })
    }
    rmSync(directory, { recursive: true, force: true })
  }
})

it('refreshes the speech choice across verification and keeps credentials out of transcription', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-init-snapshot-'))
  const settings = { sourceLanguage: 'ja', targetLanguage: 'zh', sttEngine: 'haas-ja-fast',
    speechSelections: { ja: 'haas5' }, speechToneMode: 'off', translationEngine: 'offline-plamo3' }
  const credentials = vi.fn(() => 'synthetic-only')
  const read = vi.fn(() => ({ ...settings, get googleApiKey() { return credentials() } }))
  Object.defineProperty(store, 'store', { get: read, configurable: true })
  vi.mocked(store.get).mockImplementation(key => read()[key as keyof ReturnType<typeof read>] as never)
  const choose = vi.spyOn(speechModels, 'requireSpeechChoice').mockImplementation(saved => saved?.ja)
  const verify = vi.spyOn(speechModels, 'verifySelection').mockResolvedValue(undefined)
  verify.mockImplementationOnce(async () => {
    await Promise.resolve()
    settings.speechSelections = { ja: 'haas8' }
  })
  const paths = vi.spyOn(haas, 'haasPaths').mockReturnValue({ ready: true, binary: 'speech', model: 'q8', directory })
  const start = vi.mocked(startPipeline).mockClear()
  const pipeline = Object.assign(new EventEmitter(), { active: false, running: false, stop: vi.fn(async () => {}) })
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory)
  const socket = connect(companionEndpoint(directory))
  const replies: Array<{ id: number; ok: boolean; error?: string }> = []
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', chunk => {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()!
    for (const line of lines) replies.push(JSON.parse(line))
  })
  const request = async (id: number, fields: object = {}) => {
    read.mockClear()
    socket.write(JSON.stringify({ id, op: 'init', sourceLanguage: 'ja', targetLanguage: 'zh', ...fields }) + '\n')
    await vi.waitFor(() => expect(replies[id - 1]?.id).toBe(id), { interval: 5 })
    return replies[id - 1]
  }
  try {
    expect(await request(1, { targetLanguage: 'ja' })).toMatchObject({ ok: false, error: 'Invalid language pair' })
    expect(await request(2, { speechToneMode: 'invalid' })).toMatchObject({ ok: false, error: 'Invalid speech tone setting' })
    expect(choose).not.toHaveBeenCalled()
    expect(await request(3)).toMatchObject({ ok: false, error: 'Speech selection changed' })
    expect(read).toHaveBeenCalledTimes(2)
    expect(start).not.toHaveBeenCalled()
    expect(credentials).not.toHaveBeenCalled()

    // Route changes during the native availability lookup must prevent an early reply.
    paths.mockImplementationOnce(() => {
      settings.translationEngine = 'online-public'
      return { ready: true, binary: 'speech', model: 'q8', directory }
    })
    start.mockResolvedValueOnce({ error: 'test startup failed' })
    expect(await request(4, { early: true })).toMatchObject({ ok: false, error: 'test startup failed' })
    expect(start.mock.calls[0][1]).toMatchObject({ translatorEngineId: 'google-public-translate' })
    settings.translationEngine = 'offline-plamo3'
    credentials.mockClear()
    expect(await request(5, { early: true, translationEnabled: false })).toMatchObject({ ok: true, result: { loading: true } })
    expect(read).toHaveBeenCalledTimes(6)
    expect(credentials).not.toHaveBeenCalled()
    expect(start.mock.calls[1][1]).toMatchObject({ translatorEngineId: 'transcription-only' })
    expect(await request(6)).toMatchObject({ ok: true })
    expect(read).toHaveBeenCalledTimes(4)
    expect(credentials).toHaveBeenCalledOnce()
    expect(start.mock.calls[2][1]).toMatchObject({ translatorEngineId: 'plamo-3' })
    expect(start.mock.calls[2][1]).not.toHaveProperty('apiKey')
    expect(JSON.stringify(replies)).not.toContain('synthetic-only')
  } finally {
    paths.mockRestore()
    verify.mockRestore()
    choose.mockRestore()
    Reflect.deleteProperty(store, 'store')
    vi.mocked(store.get).mockReset()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('releases a drafts-only model while the pipe stays connected without stopping a live App session', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-idle-draft-'))
  const pipeline = Object.assign(new EventEmitter(), { running: true, active: true, stop: vi.fn() })
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory, 80)
  const socket = connect(companionEndpoint(directory))
  socket.setEncoding('utf8')
  let buffer = ''
  const messages: Array<{ id: number; ok: boolean }> = []
  socket.on('data', chunk => {
    buffer += chunk
    let end: number
    while ((end = buffer.indexOf('\n')) >= 0) {
      messages.push(JSON.parse(buffer.slice(0, end)))
      buffer = buffer.slice(end + 1)
    }
  })
  disposeTextModel.mockClear()
  try {
    socket.write(JSON.stringify({ id: 1, op: 'translate', direction: 'ja-zh', text: '明日のライブ' }) + '\n')
    await vi.waitFor(() => expect(messages[0]).toMatchObject({ id: 1, ok: true }), { interval: 5 })
    expect(disposeTextModel).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(disposeTextModel).toHaveBeenCalledOnce())
    expect(socket.destroyed).toBe(false)
    expect(pipeline.stop).not.toHaveBeenCalled()
    socket.write(JSON.stringify({ id: 2, op: 'translate', direction: 'ja-zh', text: '次のライブ' }) + '\n')
    await vi.waitFor(() => expect(messages[1]).toMatchObject({ id: 2, ok: true }), { interval: 5 })
  } finally {
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('hands a loaded PLaMo 3 to the next browser connection and unloads it only after the idle time', async () => {
  // Arrange
  const directory = mkdtempSync(join(tmpdir(), 'jtl-keep-text-'))
  const pipeline = Object.assign(new EventEmitter(), { running: false, active: false, stop: vi.fn() })
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory, 300)
  const translateOnce = async (text: string): Promise<Record<string, unknown>> => {
    const socket = connect(companionEndpoint(directory))
    socket.setEncoding('utf8')
    let buffer = ''
    const reply = new Promise<Record<string, unknown>>(resolve => socket.on('data', chunk => {
      buffer += chunk
      const end = buffer.indexOf('\n')
      if (end >= 0) resolve(JSON.parse(buffer.slice(0, end)))
    }))
    socket.write(JSON.stringify({ id: 1, op: 'translate', direction: 'ja-zh', text }) + '\n')
    try { return await reply } finally { socket.destroy() }
  }
  const loadedBefore = loadTextModel.mock.calls.length
  const models = (): unknown[] => loadTextModel.mock.calls.slice(loadedBefore).map(([model]) => model)
  const unloaded = (): unknown[] => disposeTextModel.mock.calls.map(([model]) => model).filter(model => models().includes(model))
  try {
    // Act
    const first = await translateOnce('明日のライブ')
    const second = await translateOnce('次のライブ')

    // Assert
    expect(first).toMatchObject({ ok: true })
    expect(second).toMatchObject({ ok: true })
    expect(models()).toHaveLength(1)
    expect(clearTextHistory).toHaveBeenCalledWith(models()[0])
    expect(unloaded()).toHaveLength(0)
    await vi.waitFor(() => expect(unloaded()).toHaveLength(1), { timeout: 2000 })
    expect(pipeline.stop).not.toHaveBeenCalled()
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('unloads a kept PLaMo 3 when the companion closes', async () => {
  // Arrange
  const directory = mkdtempSync(join(tmpdir(), 'jtl-keep-close-'))
  const pipeline = Object.assign(new EventEmitter(), { running: false, active: false, stop: vi.fn() })
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory, 60_000)
  const socket = connect(companionEndpoint(directory))
  socket.setEncoding('utf8')
  const reply = new Promise<string>(resolve => socket.once('data', chunk => resolve(String(chunk))))
  const loadedBefore = loadTextModel.mock.calls.length
  const unloaded = (): unknown[] => {
    const models = loadTextModel.mock.calls.slice(loadedBefore).map(([model]) => model)
    return disposeTextModel.mock.calls.map(([model]) => model).filter(model => models.includes(model))
  }
  socket.write(JSON.stringify({ id: 1, op: 'translate', direction: 'ja-zh', text: '明日のライブ' }) + '\n')
  await reply
  socket.destroy()
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(unloaded()).toHaveLength(0)

  // Act
  await new Promise<void>(resolve => server.close(() => resolve()))

  // Assert
  await vi.waitFor(() => expect(unloaded()).toHaveLength(1))
  rmSync(directory, { recursive: true, force: true })
})

it('unloads a kept PLaMo 3 when the next connection loads the large draft model', async () => {
  // Arrange
  const directory = mkdtempSync(join(tmpdir(), 'jtl-keep-swap-'))
  const pipeline = Object.assign(new EventEmitter(), { running: false, active: false, stop: vi.fn() })
  vi.mocked(store.get).mockImplementation(((key: string) => key === 'draftTranslationEngine' ? 'offline-hymt2' : undefined) as typeof store.get)
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory, 60_000)
  const send = async (request: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const socket = connect(companionEndpoint(directory))
    socket.setEncoding('utf8')
    const reply = new Promise<Record<string, unknown>>(resolve => socket.once('data', chunk => resolve(JSON.parse(String(chunk).split('\n')[0]))))
    socket.write(JSON.stringify({ id: 1, op: 'translate', ...request }) + '\n')
    try { return await reply } finally { socket.destroy() }
  }
  const loadedBefore = loadTextModel.mock.calls.length
  const unloaded = (): unknown[] => {
    const models = loadTextModel.mock.calls.slice(loadedBefore).map(([model]) => model)
    return disposeTextModel.mock.calls.map(([model]) => model).filter(model => models.includes(model))
  }
  try {
    await send({ direction: 'ja-zh', text: '明日のライブ' })
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(unloaded()).toHaveLength(0)

    // Act
    const draft = await send({ direction: 'zh-ja', text: '明天的直播', quality: 'quality' })

    // Assert
    expect(draft).toMatchObject({ ok: true })
    expect(unloaded()).toHaveLength(1)
  } finally {
    vi.mocked(store.get).mockReset()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

vi.mock('../engines/translator/HunyuanMT2Translator', () => ({ HunyuanMT2Translator: class {
  async initialize() {} async dispose() {}
  async translate(_text: string, from: string) { return from === 'ja' ? '今天公休。' : '新しいモデル' }
} }))

it('reports background window state without opening settings, and opens them only on request', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-status-'))
  const pipeline = Object.assign(new EventEmitter(), { active: false })
  const page = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isLoadingMainFrame: vi.fn(() => true), send: vi.fn()
  })
  const openSettings = vi.fn(() => ({ isDestroyed: () => false, webContents: page }))
  const ctx = { pipeline, mainWindow: null, subtitleWindow: null, openSettings } as unknown as AppContext
  const server = await startExtensionCompanion(ctx, directory)
  const socket = connect(companionEndpoint(directory))
  socket.setEncoding('utf8')
  let buffer = ''
  const messages: Array<Record<string, unknown>> = []
  socket.on('data', data => {
    buffer += data
    let end: number
    while ((end = buffer.indexOf('\n')) >= 0) { messages.push(JSON.parse(buffer.slice(0, end))); buffer = buffer.slice(end + 1) }
  })
  try {
    socket.write(JSON.stringify({ id: 1, op: 'status' }) + '\n')
    await vi.waitFor(() => expect(messages).toHaveLength(1))
    expect(messages[0]).toMatchObject({ ok: true, result: { desktopUI: false, desktopOverlay: false, captureActive: false } })
    expect(openSettings).not.toHaveBeenCalled()
    socket.write(JSON.stringify({ id: 2, op: 'settings' }) + '\n')
    await vi.waitFor(() => expect(messages).toHaveLength(2))
    expect(messages[1]).toMatchObject({ ok: true, result: { opened: true } })
    expect(openSettings).toHaveBeenCalledTimes(1)
    expect(page.send).not.toHaveBeenCalled()
    page.emit('did-finish-load')
    expect(page.send).toHaveBeenCalledWith('shortcut-action', 'show-models')
    page.isLoadingMainFrame.mockReturnValue(false)
    socket.write(JSON.stringify({ id: 3, op: 'settings' }) + '\n')
    await vi.waitFor(() => expect(messages).toHaveLength(3))
    expect(page.send).toHaveBeenCalledTimes(2)
    expect(page.send).toHaveBeenLastCalledWith('shortcut-action', 'show-models')

    ctx.openSettings = () => null
    socket.write(JSON.stringify({ id: 4, op: 'settings' }) + '\n')
    await vi.waitFor(() => expect(messages).toHaveLength(4))
    expect(messages[3]).toMatchObject({ id: 4, ok: false, error: 'Desktop settings unavailable' })
    expect(page.send).toHaveBeenCalledTimes(2)
  } finally {
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('shares App system captions with matching languages and leaves App ownership on detach', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-mirror-'))
  const pipeline = Object.assign(new EventEmitter(), { active: true, running: true,
    sessionStartTime: 100 as number | null, stop: vi.fn(async () => {}), process: vi.fn() })
  const ctx = { pipeline, pipelineInputOwner: 'app', pipelineInputSource: 'microphone', pipelineStarting: true } as unknown as AppContext
  const server = await startExtensionCompanion(ctx, directory)
  const socket = connect(companionEndpoint(directory))
  let buffer = ''
  const messages: Array<Record<string, unknown>> = []
  socket.setEncoding('utf8')
  socket.on('data', data => {
    buffer += data
    let end: number
    while ((end = buffer.indexOf('\n')) >= 0) { messages.push(JSON.parse(buffer.slice(0, end))); buffer = buffer.slice(end + 1) }
  })
  const request = (message: object): void => { socket.write(JSON.stringify(message) + '\n') }
  const selection = { op: 'browser-claim', subscription: 'current-tab', sourceLanguage: 'ja', targetLanguage: 'zh' }
  const result = { sourceText: 'こんにちは', translatedText: '您好。', sourceLanguage: 'ja', targetLanguage: 'zh', timestamp: 1000 }
  try {
    request({ id: 1, ...selection })
    await vi.waitFor(() => expect(messages[0]).toMatchObject({ id: 1, result: { role: 'starting' } }))
    ctx.pipelineStarting = false
    const preferences: Record<string, string> = { audioSource: 'system', sourceLanguage: 'ja', targetLanguage: 'zh' }
    vi.mocked(store.get).mockImplementation(key => preferences[String(key)] as never)
    request({ id: 2, ...selection })
    await vi.waitFor(() => expect(messages[1]).toMatchObject({ id: 2, result: { role: 'incompatible', reason: 'audio-source' } }))
    // A preferences edit cannot make a microphone shared, nor alter the active system source.
    ctx.pipelineInputSource = 'system'
    preferences.audioSource = 'microphone'
    request({ id: 3, ...selection, targetLanguage: 'en' })
    await vi.waitFor(() => expect(messages[2]).toMatchObject({ id: 3, result: { role: 'incompatible', reason: 'language' } }))
    request({ id: 4, ...selection })
    await vi.waitFor(() => expect(messages[3]).toMatchObject({ id: 4, result: { role: 'shared', subscription: 'current-tab' } }))
    pipeline.emit('result', result)
    pipeline.emit('ger-corrected', { ...result, translatedText: '大家好。', captionRevision: 1 })
    await vi.waitFor(() => expect(messages).toHaveLength(6))
    expect(messages[4]).toMatchObject({ event: 'shared-caption', result: { translated: '您好。', timestamp: 1000, revision: 0 } })
    expect(messages[5]).toMatchObject({ event: 'shared-caption', result: { translated: '大家好。', timestamp: 1000, revision: 1 } })
    request({ id: 5, op: 'release-capture', subscription: 'current-tab' })
    await vi.waitFor(() => expect(messages[6]).toMatchObject({ id: 5, ok: true }))
    pipeline.emit('result', { ...result, timestamp: 1001 })
    request({ id: 6, op: 'status' })
    await vi.waitFor(() => expect(messages[7]).toMatchObject({ id: 6, result: { captureActive: true } }))
    request({ id: 7, ...selection })
    await vi.waitFor(() => expect(messages[8]).toMatchObject({ id: 7, result: { role: 'shared' } }))
    ctx.pipelineStarting = true
    pipeline.emit('state-change', 'idle') // temporary recovery retains the session clock
    pipeline.sessionStartTime = null
    pipeline.emit('state-change', 'idle') // the App stopped during a restart
    pipeline.sessionStartTime = 200
    ctx.pipelineStarting = false
    pipeline.emit('result', { ...result, timestamp: 1002 })
    pipeline.emit('ger-corrected', { ...result, timestamp: 1002 })
    request({ id: 8, op: 'status' })
    await vi.waitFor(() => expect(messages[10]).toMatchObject({ id: 8 }))
    expect(messages[9]).toMatchObject({ event: 'shared-ended', subscription: 'current-tab' })

    const captionPair = { source: 'yue', target: 'zh' }
    const currentConfig = { selectedSpeech: 'sense' }
    Object.assign(pipeline, { captionPair, currentConfig })
    request({ id: 9, ...selection, sourceLanguage: 'yue' })
    await vi.waitFor(() => expect(messages[11]).toMatchObject({ id: 9, result: { role: 'shared' } }))
    const spoken = { ...result, sourceText: '我哋聽日見。', translatedText: '我們明天見。', sourceLanguage: 'zh' }
    pipeline.emit('result', spoken)
    pipeline.emit('ger-corrected', { ...spoken, captionRevision: 1 })
    expect(spoken.sourceLanguage).toBe('zh')
    await vi.waitFor(() => expect(messages).toHaveLength(14))
    for (const message of messages.slice(12)) {
      expect(message).toMatchObject({ event: 'shared-caption', result: { sourceLanguage: 'yue', targetLanguage: 'zh' } })
    }
    captionPair.source = 'en'
    pipeline.emit('result', { ...result, sourceLanguage: 'en', sourceText: 'unsubscribed source' })
    pipeline.emit('ger-corrected', spoken)
    request({ id: 10, op: 'status' })
    await vi.waitFor(() => expect(messages[15]).toMatchObject({ id: 10 }))
    expect(messages[14]).toEqual({ event: 'shared-ended', subscription: 'current-tab', reason: 'language' })
    expect(JSON.stringify(messages)).not.toContain('unsubscribed source')
    captionPair.source = 'ja'
    request({ id: 11, ...selection })
    await vi.waitFor(() => expect(messages[16]).toMatchObject({ id: 11, result: { role: 'shared' } }))
    request({ id: 12, op: 'cancel-translation' })
    request({ id: 13, op: 'resume-shared', subscription: 'other-tab', translationEnabled: true })
    await vi.waitFor(() => expect(messages[18]).toMatchObject({ id: 13, result: { resumed: false } }))
    pipeline.emit('result', { ...result, timestamp: 1100 })
    await vi.waitFor(() => expect(messages[19]).toMatchObject({ event: 'shared-caption', result: { translated: '', timestamp: 1100 } }))
    request({ id: 14, op: 'resume-shared', subscription: 'current-tab', translationEnabled: true })
    await vi.waitFor(() => expect(messages[20]).toMatchObject({ id: 14, result: { resumed: true } }))
    Object.assign(pipeline, { transcriptionOnly: true })
    pipeline.emit('result', { ...result, translatedText: '', transcriptionOnly: true, timestamp: 1150 })
    await vi.waitFor(() => expect(messages[21]).toMatchObject({ event: 'shared-caption',
      result: { text: 'こんにちは', translated: '', transcriptionOnly: true, timestamp: 1150 } }))
    Object.assign(pipeline, { transcriptionOnly: false })
    pipeline.emit('result', { ...result, timestamp: 1200 })
    request({ id: 15, op: 'release-capture', subscription: 'current-tab' })
    await vi.waitFor(() => expect(messages[23]).toMatchObject({ id: 15, ok: true }))
    expect(messages[22]).toMatchObject({ event: 'shared-caption', result: { translated: '您好。', timestamp: 1200 } })
    request({ id: 16, op: 'resume-shared', subscription: 'current-tab', translationEnabled: true })
    await vi.waitFor(() => expect(messages[24]).toMatchObject({ id: 16, result: { resumed: false } }))
    expect(messages.slice(17).filter(m => m.event === 'shared-caption')).toHaveLength(3)
    // A worker reconnect must not turn an existing desktop capture into a mirror.
    request({ id: 17, op: 'init', failureOwner: 'worker', sourceLanguage: 'ja', targetLanguage: 'zh' })
    await vi.waitFor(() => expect(messages[25]).toMatchObject({ id: 17, ok: false, error: expect.stringContaining('Stop desktop audio') }))
    expect(pipeline.stop).not.toHaveBeenCalled()
    expect(pipeline.process).not.toHaveBeenCalled()
  } finally {
    vi.mocked(store.get).mockReset()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('drains fragmented companion lines in order and checks the receive limit before dispatch', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-frames-'))
  const pipeline = Object.assign(new EventEmitter(), { active: false, running: false })
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory)
  const accepted = new Promise<import('net').Socket>(resolve => server.once('connection', peer => resolve(peer)))
  const socket = connect(companionEndpoint(directory))
  const peer = await accepted
  const writes = vi.spyOn(peer, 'write').mockReturnValue(true)
  try {
    // Inject decoded chunks directly so OS coalescing cannot change the splits.
    peer.emit('data', '{"op":"status","id":1,"pad":"音🎙')
    peer.emit('data', 'A'.repeat(4096))
    expect(writes).not.toHaveBeenCalled()
    peer.emit('data', 'B'.repeat(4095) + '"}\r\n\n{"op":"status","id":2}\n{"op":')
    expect(writes).toHaveBeenCalledTimes(3)
    peer.emit('data', '"status","id":3}\n')
    expect(writes.mock.calls.map(([line]) => JSON.parse(String(line)))).toMatchObject([
      { id: 1, ok: true }, { ok: false, error: 'Invalid request' }, { id: 2, ok: true }, { id: 3, ok: true }
    ])

    const status = '{"op":"status","id":4}'
    peer.emit('data', status.padStart(1_999_999))
    peer.emit('data', '\n')
    expect(writes).toHaveBeenCalledTimes(5)
    expect(JSON.parse(String(writes.mock.calls[4][0]))).toMatchObject({ id: 4, ok: true })
    peer.emit('data', status.padStart(2_000_000))
    expect(peer.destroyed).toBe(false)
    peer.emit('data', '\n')
    expect(peer.destroyed).toBe(true)
    expect(writes).toHaveBeenCalledTimes(5)
  } finally {
    writes.mockRestore()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('emits Japanese before translation, rejects invalid audio, and continues after errors', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-'))
  const pipeline = Object.assign(new EventEmitter(), {
    active: false, running: true, stop: vi.fn(async () => {}),
    canOverlapFinalTranslation: false, prepareFinalStreaming: vi.fn(),
    processStreaming: vi.fn(async () => { pipeline.emit('interim-result', {sourceText:'こんにちは',translatedText:'',isInterim:true,timestamp:1}); return {sourceText:'こんにちは',translatedText:''} }),
    finalizeStreaming: vi.fn(async () => ({sourceText:'こんにちは',translatedText:'你好',timestamp:2})),
    process: vi.fn(async () => { pipeline.emit('source-result', '魚'); return { sourceText: '魚', translatedText: '魚' } })
  })
  const ctx = { pipeline } as unknown as AppContext
  const server = await startExtensionCompanion(ctx, directory)
  const socket = connect(companionEndpoint(directory))
  const messages: Array<Record<string, unknown>> = []
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', data => { buffer += data; let i: number; while ((i = buffer.indexOf('\n')) >= 0) { messages.push(JSON.parse(buffer.slice(0, i))); buffer = buffer.slice(i + 1) } })
  const wire = observeWireAudio()
  try {
    for (const pair of [{ sourceLanguage: 'ja' }, { sourceLanguage: 'ja', targetLanguage: 'ja' },
      { sourceLanguage: 42, targetLanguage: 'zh' }, { sourceLanguage: 'ja', targetLanguage: 'invalid' }]) {
      socket.write(JSON.stringify({ id: -2, op: 'init', ...pair, speechToneMode: 'off' }) + '\n')
      await vi.waitFor(() => expect(messages).toHaveLength(1))
      expect(messages[0]).toMatchObject({ ok: false, error: expect.stringMatching(/^Invalid (source language|language pair)$/) })
      messages.length = 0
    }
    vi.mocked(startPipeline).mockResolvedValueOnce({ error: 'Model unavailable' })
    socket.write(JSON.stringify({id:-1,op:'init'})+'\n')
    await vi.waitFor(()=>expect(messages).toHaveLength(1))
    expect(messages[0]).toMatchObject({ok:false,error:'Model unavailable'})
    expect(ctx.extensionConnected).toBe(false)
    messages.length=0
    socket.write(JSON.stringify({id:0,op:'init'})+'\n')
    await vi.waitFor(()=>expect(messages).toHaveLength(1))
    messages.length=0
    const samples = new Float32Array([.1, -.25, .875])
    socket.write(JSON.stringify({ id: 1, op: 'decode', audio: Buffer.from(samples.buffer).toString('base64') }) + '\n')
    await vi.waitFor(() => expect(messages).toHaveLength(2))
    expect(messages[0]).toMatchObject({ id: 1, event: 'source', text: '魚' })
    expect(messages[1]).toMatchObject({ id: 1, ok: true, result: { translated: '魚' } })
    socket.write(JSON.stringify({ id: 2, op: 'decode', audio: Buffer.from(new Float32Array([NaN]).buffer).toString('base64') }) + '\n')
    socket.write(JSON.stringify({ id: 3, op: 'translate', direction: 'zh-ja', text: '你好' }) + '\n')
    await vi.waitFor(() => expect(messages).toHaveLength(4))
    expect(messages[2]).toMatchObject({ id: 2, ok: false })
    expect(messages[3]).toMatchObject({ id: 3, ok: true, result: { text: 'こんにちは' } })
    expect(pipeline.process).toHaveBeenCalledTimes(1)
    expect(pipeline.process).toHaveBeenCalledWith(samples, 16000)
    const audio=Buffer.from(new Float32Array([.1]).buffer).toString('base64')
    socket.write(JSON.stringify({id:4,op:'decode',segment:'first',final:false,audio})+'\n')
    await vi.waitFor(()=>expect(messages).toHaveLength(6))
    expect(messages[4]).toMatchObject({event:'caption',segment:'first',result:{text:'こんにちは'}})
    socket.write(JSON.stringify({id:5,op:'decode',segment:'first',final:true,audio})+'\n')
    await vi.waitFor(()=>expect(messages).toHaveLength(7))
    expect(pipeline.processStreaming).toHaveBeenCalledTimes(1)
    expect(pipeline.finalizeStreaming).toHaveBeenCalledTimes(1)
    expect(pipeline.prepareFinalStreaming).not.toHaveBeenCalled()
    pipeline.emit('ger-corrected',{sourceText:'こんにちは！',translatedText:'你好！',timestamp:2})
    await vi.waitFor(()=>expect(messages).toHaveLength(8))
    expect(messages[7]).toMatchObject({segment:'first',result:{correction:true}})
    pipeline.emit('draft-stt-result',{sourceText:'暫定',translatedText:'',isInterim:true,timestamp:3})
    await vi.waitFor(()=>expect(messages).toHaveLength(9))
    expect(messages[8]).toMatchObject({event:'caption',segment:'first',result:{text:'暫定',translated:'',interim:true}})
    vi.mocked(store.get).mockReturnValue('offline-hymt2')
    socket.write(JSON.stringify({id:6,op:'translate',direction:'zh-ja',text:'你好'})+'\n')
    await vi.waitFor(()=>expect(messages).toHaveLength(10))
    expect(messages[9]).toMatchObject({id:6,ok:true,result:{text:'新しいモデル'}})
    vi.mocked(store.get).mockReset()

    socket.write(JSON.stringify({id:7,op:'decode',segment:'second',final:false,audio})+'\n')
    await vi.waitFor(()=>expect(messages.find(m=>m.id===7)).toMatchObject({ok:true}))
    pipeline.finalizeStreaming.mockRejectedValueOnce(new Error('Failed to finalize'))
    socket.write(JSON.stringify({id:8,op:'stop'})+'\n')
    await vi.waitFor(()=>expect(messages.find(m=>m.id===8)).toMatchObject({ok:false}))
    expect(pipeline.stop).toHaveBeenCalledOnce()
    expect(ctx.extensionConnected).toBe(false)

    // Hold global admission so neither the queued init nor the browser claim owns anything yet.
    let unblock!: () => void
    const gate = new Promise<void>(resolve => { unblock = resolve })
    const held = liveWork(ctx).run('final', () => gate)
    const replies = (id: number) => messages.filter(m => m.id === id && !m.event)
    try {
      socket.write([
        { id: 9, op: 'init', subscription: 'withdrawn' },
        { id: 10, op: 'release-capture', subscription: 'withdrawn' },
        { id: 11, op: 'cancel-translation' },
        { id: 12, op: 'init', subscription: 'queued' },
        { id: 13, op: 'decode', segment: 'tail', final: false, audio },
        { id: 14, op: 'release-capture', subscription: 'queued' },
        { id: 15, op: 'browser-claim', subscription: 'tab' },
        { id: 16, op: 'release-capture', subscription: 'tab' },
        { id: 17, op: 'release-capture', subscription: 'retired' },
        { id: 18, op: 'status' }
      ].map(m => JSON.stringify(m) + '\n').join(''))
      await vi.waitFor(() => expect(replies(18)).toHaveLength(1))
      expect(replies(17)).toEqual([{ id: 17, ok: true, result: { stopped: true } }])
      await vi.waitFor(() => expect(replies(10)).toEqual([{ id: 10, ok: true, result: { stopped: true } }]))
      expect(replies(9)).toEqual([expect.objectContaining({ ok: false, code: 'TRANSLATION_DISABLED' })])
      expect(replies(14)).toHaveLength(0)
      expect(replies(16)).toHaveLength(0)
    } finally { unblock(); await held }
    await vi.waitFor(() => expect(replies(16)).toHaveLength(1))
    for (const id of [10, 11, 12, 13, 14, 15, 16, 17]) expect(replies(id)).toEqual([expect.objectContaining({ ok: true })])
    expect(messages).toContainEqual(expect.objectContaining({
      event: 'caption', segment: 'tail', result: expect.objectContaining({ final: true, translated: '你好' })
    }))
    expect(pipeline.finalizeStreaming).toHaveBeenCalledTimes(3)
    expect(pipeline.stop).toHaveBeenCalledTimes(2)
    expect(ctx.extensionConnected).toBe(false)
    // Valid packets 1, 4, 5, 7 and 13. NaN in packet 2 never reaches the guard.
    expect(wire.retained).toEqual([false, false, false, false, false])
  } finally {
    wire.restore()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('rejects excess page translations without disconnecting audio and gives queued audio priority', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-queue-'))
  const order: string[] = []
  const pipeline = Object.assign(new EventEmitter(), {
    active: false, running: true, stop: vi.fn(async () => {}),
    process: vi.fn(async () => { order.push('audio'); return { sourceText: '声', translatedText: '聲音' } })
  })
  const server = await startExtensionCompanion({pipeline} as unknown as AppContext, directory)
  const socket = connect(companionEndpoint(directory))
  const messages: Array<Record<string, unknown>> = []
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', data => {
    buffer += data
    let newline: number
    while ((newline = buffer.indexOf('\n')) >= 0) {
      messages.push(JSON.parse(buffer.slice(0, newline))); buffer = buffer.slice(newline + 1)
    }
  })
  const send = (message: object): void => { socket.write(JSON.stringify(message) + '\n') }
  let release!: (value: string) => void
  try {
    send({id:0,op:'init'})
    await vi.waitFor(() => expect(messages.some(m => m.id === 0 && m.ok)).toBe(true))
    textInference.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    textInference.mockImplementation(async () => { order.push('text'); return 'こんにちは' })
    send({id:1,op:'translate',text:'最初'})
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    for (let id = 2; id < 20; id++) send({id,op:'translate',text:'文字' + id})
    send({id:30,op:'decode',audio:Buffer.from(new Float32Array([.1]).buffer).toString('base64')})
    await vi.waitFor(() => expect(messages.some(m => String(m.error).includes('queue is full'))).toBe(true))
    expect(socket.destroyed).toBe(false)
    release('最初')
    await vi.waitFor(() => expect(messages.some(m => m.id === 30 && m.ok)).toBe(true))
    expect(order[0]).toBe('audio')
    await vi.waitFor(() => expect(messages.filter(m => m.id !== 0)).toHaveLength(20))
    send({id:31,op:'translate',text:'再試行'})
    await vi.waitFor(() => expect(messages.some(m => m.id === 31 && m.ok)).toBe(true))
  } finally {
    release?.('cleanup')
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    textInference.mockReset().mockResolvedValue('こんにちは')
    rmSync(directory, { recursive: true, force: true })
  }
})

it('promotes a matching queued read, shares its result, and separates channel terminology', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-priority-'))
  const order: string[] = []
  let release!: () => void
  let activeSignal: AbortSignal | undefined
  const translation = vi.fn(async (source: string, _from: string, _to: string, context?: { signal?: AbortSignal }) => {
    order.push(source)
    if (source === '処理中' && !activeSignal) {
      activeSignal = context?.signal
      await new Promise<void>(resolve => { release = resolve })
      activeSignal?.throwIfAborted()
    }
    return '字幕'
  })
  const pipeline = Object.assign(new EventEmitter(), {
    active: false, running: false,
    getTranslatorForBackgroundText: () => ({ translate: translation })
  })
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory)
  const socket = connect(companionEndpoint(directory))
  const messages: Array<Record<string, unknown>> = []
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', data => {
    buffer += data
    let newline: number
    while ((newline = buffer.indexOf('\n')) >= 0) {
      messages.push(JSON.parse(buffer.slice(0, newline)))
      buffer = buffer.slice(newline + 1)
    }
  })
  try {
    const request = (id: number, text: string, options?: object) =>
      JSON.stringify({ id, op: 'translate', direction: 'ja-zh', text, ...options }) + '\n'
    socket.write(request(1, '処理中'))
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    socket.write(request(2, 'チャット') + request(3, '共有') + request(4, '共有', { liveCaption: true }) +
      request(5, '共有', { youtubeGlossary: [{ source: '共有', target: '共用' }] }) + request(6, '先頭', { liveCaption: true }))
    // Real native inference acknowledges this signal before releasing its slot.
    await vi.waitFor(() => expect(activeSignal?.aborted).toBe(true))
    release()
    await vi.waitFor(() => expect(messages).toHaveLength(6))
    expect(order).toEqual(['処理中', '共有', '先頭', 'チャット', '共有', '処理中'])
    expect(messages.map(message => message.id)).toEqual([3, 4, 6, 2, 5, 1])
    expect(messages.every(message => message.ok)).toBe(true)
  } finally {
    release?.()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

// T: same data event, before previousTeardown resumes. G: waiting for liveWork.
// M: translate already entered. Only T/G may yield, once per shared page read.
const pageYieldCases: Array<[string, string, number, number, boolean]> = [
  // An independent document identity never changes model grouping. After
  // two actual interruptions only one verified extra look can earn a yield.
  ['lease opening glance PX', 'MM', 3, 4, true],
  ['lease opening glance XP', 'MM', 3, 4, true],
  ['lease opening glance XX', 'MM', 3, 4, true],
  ['lease opening glance PX japanese', 'MM', 3, 4, true],
  ['lease grouped glance PX', 'MM', 3, 4, true],
  ['lease grouped glance XP', 'MM', 3, 4, true],
  ['lease grouped glance PX japanese', 'MM', 3, 4, true],
  ['lease body glance PX', 'MM', 3, 3, true],
  ['lease body glance PX japanese', 'MM', 3, 3, true],
  ['lease body glance PP', 'MM', 2, 2, false],
  ['lease opening glance PP', 'MM', 2, 3, false],
  ['lease opening glance XXX', 'MMM', 3, 4, false],
  ['lease opening glance PX session', 'MM', 2, 4, false],
  ['lease opening glance PX owner', 'MM', 2, 4, false],
  ['lease opening glance PX settings', 'MM', 2, 4, false],
  ['lease opening glance PX expired', 'MM', 2, 4, false],
  ['lease opening glance PX cancel', 'MM', 2, 4, false],
  ['lease opening glance PX busy', 'MM', 2, 4, false],
  ['lease opening glance PX null skipped', 'MM', 2, 4, false],
  ['lease opening glance PX boundary', 'MM', 2, 4, false],
  ['lease opening glance PX fake', 'MM', 2, 4, false],
  ['lease mismatch glance PX', 'MM', 2, 3, false],
  // Short, non-batched opening observed at the reader boundary.
  ['glance P ungrouped en', 'M', 2, 2, true],
  ['glance X ungrouped en', 'M', 2, 2, true],
  ['glance PP ungrouped en', 'MM', 2, 2, false],
  ['glance PX ungrouped en', 'MM', 2, 2, false],
  ['glance XP ungrouped en', 'MM', 2, 2, false],
  ['glance XX ungrouped en', 'MM', 2, 2, false],
  ['glance P ungrouped ja', 'M', 2, 2, true],
  ['glance X ungrouped ja', 'M', 2, 2, true],
  ['glance PP ungrouped ja', 'MM', 2, 2, false],
  ['glance PX ungrouped ja', 'MM', 2, 2, false],
  ['glance XP ungrouped ja', 'MM', 2, 2, false],
  ['glance XX ungrouped ja', 'MM', 2, 2, false],
  ['short en lead quiet', 'M', 2, 3, true],
  ['short en lead preview', 'M', 2, 3, true],
  ['short en lead final', 'M', 2, 3, true],
  ['short en lead abort', 'M', 1, 2, false],
  ['short en lead change', 'M', 1, 2, false],
  ['short en lead settings', 'M', 1, 2, false],
  ['short ja lead quiet', 'M', 2, 3, true],
  ['short ja lead preview', 'M', 2, 3, true],
  ['short ja lead final', 'M', 2, 3, true],
  ['short ja lead abort', 'M', 1, 2, false],
  ['short ja lead change', 'M', 1, 2, false],
  ['short ja lead settings', 'M', 1, 2, false],
  ['nextP glance P ungrouped en', 'M', 2, 3, true],
  ['nextX glance P ungrouped en', 'M', 2, 3, true],
  ['nextP glance P ungrouped ja', 'M', 2, 3, true],
  ['nextX glance P ungrouped ja', 'M', 2, 3, true],
  ['exclude personal', 'M', 2, 2, true],
  ['exclude organisation', 'M', 2, 2, true],
  ['exclude 150', 'M', 2, 2, true],
  ['exclude 149', 'M', 2, 3, true],
  ['exclude heading', 'M', 2, 2, true],
  ['exclude body', 'M', 2, 2, true],
  ['exclude no prompt', 'M', 2, 2, true],
  ['exclude selection', 'M', 2, 2, true],
  ['exclude custom term', 'M', 2, 2, true],
  ['idle', '', 1, 1, true],
  ['burst', 'TM', 2, 3, true],
  ['waiting', 'GM', 2, 3, true],
  ['retry waiting', 'MG', 2, 3, true],
  ['two translations', 'MM', 2, 2, false],
  ['lead preview', 'M', 2, 3, true],
  ['lead final', 'M', 2, 3, true],
  ['lead quiet', 'M', 2, 3, true],
  ['lead text', 'M', 3, 4, true],
  ['lead abort', 'M', 1, 2, false],
  ['lead change', 'M', 1, 2, false],
  ['lead new session', 'M', 2, 3, false],
  ['lead same session', 'M', 2, 3, true],
  ['lead preempt again', 'MM', 2, 3, false],
  ['lead direct final', 'M', 2, 2, true],
  ['continuous previews', 'GGG', 0, 3, false],
  ['opening', 'TM', 1, 2, false],
  ['final', 'TM', 1, 2, false],
  ['bad audio', 'TM', 1, 2, false],
  ['changed session', 'TM', 1, 2, false],
  ['expired retry', 'MG', 1, 3, false],
  ['changed model', 'TM', 1, 2, false],
  ['cancel', 'G', 0, 2, false],
  ['off-on', 'G', 0, 2, false],
  ['disconnect', 'G', 0, 2, false],
  // Same page and session unless specified. P is a guided ordinary preview, X a supplementary glance.
  // In these extra rows passes is a ceiling: a refused yield may be settled before requeue.
  ['glance PX', 'MM', 3, 3, true],
  ['glance PX window', 'MM', 3, 4, true],
  ['lease body glance PX window', 'MM', 3, 4, true],
  ['glance PX shared', 'MM', 3, 3, true],
  ['glance PX japanese', 'MM', 3, 3, true],
  ['glance XP', 'MM', 3, 3, true],
  ['glance XX', 'MM', 3, 3, true],
  ['glance XP waiting', 'GM', 2, 3, true],
  // One shared yield across G and M, even under an adversarial packet sequence.
  ['glance XXP waiting first', 'GMM', 2, 3, false],
  ['glance XPP translating first', 'MGG', 1, 3, false],
  ['glance XXX', 'MMM', 3, 3, false],
  ['glance PP', 'MM', 2, 2, false],
  ['glance PPP', 'GGG', 0, 3, false],
  ['glance PX legacy', 'MM', 2, 2, false],
  ['glance PX session', 'MM', 2, 3, false],
  ['glance PX owner', 'MM', 2, 3, false],
  ['glance PX settings', 'MM', 2, 3, false],
  ['glance PX expired', 'MM', 2, 3, false],
  ['glance PX cancel', 'MM', 2, 3, false],
  ['glance PX busy', 'MM', 2, 3, false],
  ['glance PX null decoded', 'MM', 3, 3, true],
  ['glance PX null skipped', 'MM', 2, 3, false],
  ['glance PX boundary', 'MM', 2, 3, false],
  ['glance PX fake', 'MM', 2, 3, false]
]
it.each(pageYieldCases)('bounds pre-admission page yields: %s', async (name, steps, calls, passes, ok) => {
  const short = name.startsWith('short ')
  const next = name.startsWith('next') ? name[4] : ''
  const mask = name.startsWith('exclude ') ? name.slice(8) : ''
  const lease = /^lease (opening|grouped|body|mismatch) /.exec(name)
  const kind = lease ? name.slice(lease[0].length) : mask ? 'glance P ungrouped en' : short ? name.slice(9) : next ? name.slice(6) : name
  const { power } = await import('./translation-power')
  const directory = mkdtempSync(join(tmpdir(), 'jtl-page-wait-'))
  const settings = { sourceLanguage: 'ja', targetLanguage: 'zh', translationEngine: 'offline-plamo3', glossaryTerms: [] }
  if (mask === 'personal' || mask === 'organisation' || mask === 'custom term') Object.assign(settings, {
    [mask === 'organisation' ? 'orgGlossaryTerms' : 'glossaryTerms']: [
      { source: mask === 'custom term' ? 'paragraph' : 'other', target: '詞條' }
    ]
  })
  const read = vi.fn(() => settings)
  Object.defineProperty(store, 'store', { get: read, configurable: true })
  vi.mocked(store.get).mockImplementation(key => settings[key as keyof typeof settings] as never)
  const translate = vi.fn(async (_text: string, _from: string, _to: string, context: { signal: AbortSignal }) => {
    context.signal.throwIfAborted()
    return '段落'
  })
  for (const point of steps) {
    if (point === 'M') translate.mockImplementationOnce((_text, _from, _to, { signal }) =>
      new Promise<string>((_, reject) => {
        signal.throwIfAborted()
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }))
  }
  if (next) translate.mockImplementationOnce((_text, _from, _to, { signal }) =>
    new Promise<string>((resolve, reject) => {
      signal.throwIfAborted()
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      setImmediate(() => resolve('段落'))
    }))
  let sentNext = false
  const packets = kind.startsWith('glance ') ? kind.split(' ')[1] : ''
  const stream = 'c7f6062a-a6df-4637-b899-4007d9a407ce:0:'
  if (packets) Object.assign(settings, { sttEngine: 'haas-ja-fast' })
  const changes = new Map<string, () => void>()
  if (kind === 'glance PX settings' || kind === 'lead settings') Object.assign(store, {
    onDidChange: (key: string, notify: () => void) => { changes.set(key, notify); return () => changes.delete(key) }
  })
  let pageUntil = 0, restoreTime: () => void = () => {}
  const shared = { id: 'plamo-3', translate }
  let step = 0, release: () => void = () => {}
  const pipeline = Object.assign(new EventEmitter(), {
    active: false, running: true, audioSessionGeneration: 1, currentConfig: { translatorEngineId: shared.id },
    ...(packets && { guidesCaptions: true, captionPair: { source: 'ja', target: 'zh' } }),
    getTranslatorForBackgroundText: () => shared, stop: vi.fn(async () => {}), finalizeStreaming: vi.fn(async () => null),
    processStreaming: vi.fn(async (_audio: Float32Array, _rate: number, evidence?: { glance?: boolean }, onGlanceDecoded?: () => void) => {
      // A separate socket burst, already due when the first preview returns.
      // No sleep or model timing assumption: the next native event is queued first.
      if (next && !sentNext) {
        sentNext = true
        setImmediate(() => {
          const n = next === 'X' ? 12288 : 16384
          burst({
            id: 30, op: 'decode', segment: stream + 1, final: false, guided: true, continuationExpected: false,
            ...(next === 'X' && { glance: true }), audio: Buffer.from(new Float32Array(n).fill(.1).buffer).toString('base64'),
            speechSeconds: n / 16000, speechEndSample: n, captureStartSample: 0, captureEndSample: n
          })
        })
      }
      if (kind === 'changed session' || (kind === 'expired retry' && step === 1)) pipeline.audioSessionGeneration++
      if (kind === 'changed model') {
        settings.translationEngine = 'offline-hymt3'
        shared.id = 'hunyuan-mt-3'
        pipeline.currentConfig.translatorEngineId = shared.id
      }
      if (steps[step + 1] === 'G') holdGlobal()
      if (packets) {
        if (step === 1 && kind === 'glance PX session') pipeline.audioSessionGeneration++
        if (step === 1 && kind === 'glance PX owner') {
          const other = { ...shared }
          pipeline.getTranslatorForBackgroundText = () => other
        }
        if (step === 1 && kind === 'glance PX settings') {
          Object.assign(settings, { glossaryTerms: [{ source: 'paragraph', target: '段落' }] })
          changes.get('glossaryTerms')?.()
        }
        if (step === 1 && kind === 'glance PX expired') {
          const clock = vi.spyOn(Date, 'now').mockReturnValue(pageUntil + 1)
          restoreTime = () => clock.mockRestore()
        }
        if (step === 1 && kind === 'glance PX cancel') burst({ id: 20, op: 'cancel-translation' })
        if (step === 1 && kind === 'glance PX busy') return { busy: true }
        if (evidence?.glance) {
          if (kind === 'glance PX null skipped') return null
          onGlanceDecoded?.()
          if (kind === 'glance PX null decoded') return null
        }
        if (packets[step] === 'X' && kind !== 'glance PX fake')
          return { sourceText: '', translatedText: '', isInterim: true, guide: { pauseSamples: 3072 } }
        return { sourceText: '音', translatedText: '', isInterim: true }
      }
      return null
    })
  })
  if (packets) Object.assign(pipeline.currentConfig, { mode: 'cascade', sttEngineId: 'haas-ja-fast' })
  const ctx = { pipeline } as unknown as AppContext
  const work = liveWork(ctx)
  function holdGlobal(): void {
    const gate = Promise.withResolvers<void>()
    release = () => gate.resolve()
    void work.run('final', () => gate.promise)
  }
  const server = await startExtensionCompanion(ctx, directory)
  const accepted = new Promise<import('net').Socket>(resolve => server.once('connection', socket => resolve(socket)))
  const socket = connect(companionEndpoint(directory))
  const peer = await accepted
  // Deliver an exact burst to the real parser, independent of OS packet boundaries.
  const burst = (...requests: object[]) => peer.emit('data', Buffer.from(requests.map(m => JSON.stringify(m) + '\n').join('')))
  const messages: Array<{ id: number; ok: boolean; result?: { text?: string } }> = []
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', chunk => {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()!
    for (const line of lines) messages.push(JSON.parse(line))
  })
  const replies = (id: number) => messages.filter(m => m.id === id)
  const until = (check: () => void) => vi.waitFor(check, { interval: 3, timeout: 2000 })
  const singleRead = kind === 'glance PX window'
  const observe = singleRead || kind === 'glance PX shared'
  const delayed = vi.spyOn(GuidedPageRetry.prototype, 'outsideQueue')
  // Inject only the two clock readings. Keep the actual socket, deadlines,
  // preview validation, inference admission, cancellation and wake path.
  const preview = GuidedPageRetry.prototype.preview
  const duration = GuidedPageRetry.prototype.waitMs
  const clock = vi.spyOn(GuidedPageRetry.prototype, 'preview')
  const budget = vi.spyOn(GuidedPageRetry.prototype, 'waitMs')
  if (observe) {
    clock.mockImplementation(function (this: GuidedPageRetry, _at, generation, extra) {
      preview.call(this, extra ? 256 : 0, generation, extra)
    })
    budget.mockImplementation(function (this: GuidedPageRetry, _at, generation, left) {
      return duration.call(this, 510, generation, left)
    })
  }
  const queued = vi.spyOn(CompanionScheduler.prototype, 'run')
  const admitted = vi.spyOn(work, 'run')
  const count = (priority: string) => admitted.mock.calls.filter(([p]) => p === priority).length
  const enabled = power.enabled
  try {
    burst({ id: 0, op: 'init' })
    await until(() => expect(replies(0)[0]?.ok).toBe(true))
    // Session selection, rollback fields and engine configuration are
    // separate snapshots. Nothing here represents a text request.
    const readsAtStart = read.mock.calls.length
    expect(readsAtStart).toBe(3)
    pipeline.active = true
    if (packets) {
      expect(replies(0)[0]).toMatchObject({ result: { role: 'desktop', translationEnabled: true, glances: true } })
      expect(ctx.extensionConnected).toBe(true)
      ctx.pipelineInputOwner = 'extension'
      pageUntil = Date.now() + 10_000
    }
    const audio = Buffer.from(new Float32Array([.1]).buffer).toString('base64')
    const ungrouped = short || kind.includes(' ungrouped ')
    const lead = kind.startsWith('lead ')
    const page = { op: 'translate', text: 'A paragraph.', direction: 'en-zh', opening: ungrouped || lead || kind === 'opening',
      ...(lead && { pagePrompt: true }),
      ...(packets && { pagePrompt: true, ...(!ungrouped && kind !== 'glance PX legacy' && { pageUntil }) }),
      ...((kind === 'glance PX japanese' || kind.endsWith(' ungrouped ja') || name.startsWith('short ja ')) && { direction: 'ja-zh', text: 'この文章は次の段落に続きます。' }),
      ...(!ungrouped && { pageRun: 'f3d00ca4-4804-4109-8deb-8b89c45bd6ae:1' }) }
    if (lease) {
      const scope = page.pageRun!
      page.opening = lease[1] !== 'body'
      if (lease[1] === 'opening' || lease[1] === 'body') delete page.pageRun
      Object.assign(page, { pageLease: lease[1] === 'mismatch' ? scope.slice(0, -1) + '2' : scope })
    }
    if (mask === '149' || mask === '150') page.text = 'A'.repeat(Number(mask))
    if (mask === 'selection') Object.assign(page, { interactive: true })
    if (mask === 'no prompt') Object.assign(page, { pagePrompt: false })
    if (mask === 'heading') Object.assign(page, { pageHeading: 'A garden in the afternoon.' })
    if (mask === 'body') page.opening = false
    if (observe) Object.assign(page, { quality: 'fast' })
    const ids = singleRead ? [1] : [1, 2]
    const pair = ids.map(id => ({ ...page, id }))
    if (steps[0] === 'G') holdGlobal()
    if (steps[0] !== 'T') burst(...pair)
    let started = 0
    for (; step < steps.length; step++) {
      const point = steps[step]
      if (point === 'G') await until(() => expect(count('background')).toBe(step + 1))
      if (point === 'M') {
        started++
        await until(() => expect(translate).toHaveBeenCalledTimes(started))
      }
      const id = 10 + step
      const unblock = release
      if (packets) {
        const glance = packets[step] === 'X', fake = glance && kind === 'glance PX fake'
        const boundary = glance && kind === 'glance PX boundary'
        const segment = stream + (boundary ? 2 : 1)
        // Cumulative 16 kHz windows. Weak onset can allow X before the first ordinary preview.
        const start = boundary ? 8192 : 0
        const n = boundary ? 5632 : packets[0] === 'X' ? 5632 + 4096 * step : 8192 + (glance ? 4096 : 8192) * step
        const speechSeconds = (packets.startsWith('XX') ? n - 2560 : n) / 16000
        if (point === 'G') expect(translate).toHaveBeenCalledTimes(started)
        burst({
          id, op: 'decode', segment, final: false, guided: true, continuationExpected: false, ...(glance && { glance: true }),
          audio: Buffer.from(new Float32Array(n).fill(.1).buffer).toString('base64'),
          speechSeconds, speechEndSample: n, captureStartSample: start, captureEndSample: start + n + Number(fake)
        })
        // A first G must surrender admission to the preview while the global owner is held.
        if (point === 'G' && !step) await until(() => expect(count('preview')).toBe(1))
        unblock()
        const cancelled = glance && kind === 'glance PX cancel'
        await until(() => expect(replies(id)[0]?.ok).toBe(!cancelled))
        const args = next ? pipeline.processStreaming.mock.calls[0] : pipeline.processStreaming.mock.lastCall
        expect(args?.slice(0, 3)).toMatchObject([expect.any(Float32Array), 16000, {
          segment, speechSeconds, speechEndSample: n,
          ...(!fake && { guided: true, captureStartSample: start, captureEndSample: start + n })
        }])
        if (glance && !fake) expect(args).toHaveProperty('2.glance', true)
        else expect(args).not.toHaveProperty('2.glance')
        if (glance && kind === 'glance PX busy') expect(replies(id)[0]).toMatchObject({ result: { busy: true } })
        if (glance && kind.startsWith('glance PX null ')) {
          expect(args?.[3]).toEqual(expect.any(Function))
          expect(replies(id)[0]).toMatchObject({ ok: true, result: { text: '', translated: '' } })
          expect(replies(id)[0].result).not.toHaveProperty('guide')
          expect(replies(id)[0].result).not.toHaveProperty('busy')
        } else if (glance && !cancelled && !fake && kind !== 'glance PX busy')
          expect(replies(id)[0]).toMatchObject({ result: { guide: { pauseSamples: 3072 } } })
        if (cancelled) expect(replies(20)[0]).toMatchObject({ ok: true, result: { cancelled: true } })
        if (boundary) expect(pipeline.finalizeStreaming.mock.lastCall).toMatchObject([
          expect.any(Float32Array), 16000, { segment: stream + 1, captureStartSample: 0, captureEndSample: 8192 }
        ])
        continue
      }
      burst(...(point === 'T' ? pair : []), {
        id, op: 'decode', segment: 's:1', final: (point === 'T' && kind === 'final') || kind === 'lead direct final',
        audio: point === 'T' && kind === 'bad audio' ? 'AA==' : audio
      })
      if (lead && steps === 'M' && kind !== 'lead direct final') {
        // The real queue must drain before the check phase. No timed sleep
        // or mock result stands in for the browser's next packet.
        const serial = queued.mock.contexts[0] as CompanionScheduler
        await serial.idle()
        expect(translate).toHaveBeenCalledOnce()
        expect(count('background')).toBe(1)
        expect(pipeline.processStreaming).toHaveBeenCalledOnce()
        if (kind === 'lead preview' || kind === 'lead final') {
          burst({ id: 20, op: 'decode', segment: 's:1', final: kind === 'lead final', audio })
        }
        if (kind === 'lead text') burst({ id: 20, op: 'translate', text: 'Another item.', direction: 'en-zh' })
        if (kind === 'lead settings') changes.get('glossaryTerms')?.()
        if (kind === 'lead abort') burst({ id: 20, op: 'cancel-translation' })
        if (kind === 'lead change' || kind === 'lead new session') pipeline.audioSessionGeneration++
        if (kind === 'lead new session' || kind === 'lead same session') {
          // A new page must not join an expired turn. Two equivalent new
          // requests in the same session can still share one model call.
          if (!page.pageRun) throw new Error('missing page run')
          const pageRun = kind === 'lead new session' ? page.pageRun.slice(0, -1) + '2' : page.pageRun
          burst({ ...page, id: 21, pageRun }, { ...page, id: 22, pageRun })
        }
      }
      if (point === 'G') {
        // The first queued preview must reach the shared queue while the owner is still held.
        if (!steps.slice(0, step).includes('G')) await until(() => expect(count('preview')).toBe(step + 1))
        if (kind === 'cancel') burst({ id: 4, op: 'cancel-translation' })
        if (kind === 'off-on') { power.set(false); power.set(true) }
        if (kind === 'cancel' || kind === 'off-on') {
          await until(() => expect([replies(1)[0]?.ok, replies(2)[0]?.ok]).toEqual([false, false]))
        }
        if (kind === 'disconnect') {
          socket.destroy()
          await until(() => expect(pipeline.listenerCount('interim-result')).toBe(0))
          await until(() => expect(pipeline.stop).toHaveBeenCalledOnce())
        }
        unblock()
      }
      if (kind !== 'disconnect') {
        const acceptedAudio = !(kind === 'cancel' || kind === 'off-on' || (kind === 'bad audio' && point === 'T'))
        await until(() => expect(replies(id)[0]?.ok).toBe(acceptedAudio))
      }
    }
    if (next) {
      await until(() => expect(replies(30)[0]?.ok).toBe(true))
      await until(() => expect(replies(1).length + replies(2).length).toBe(2))
      expect(replies(30)).toHaveLength(1)
      expect(!!pipeline.processStreaming.mock.calls[1]?.[2]?.glance).toBe(next === 'X')
      expect(count('background')).toBe(2)
      expect(translate).toHaveBeenCalledTimes(2)
      for (const id of [1, 2]) expect(replies(id)).toHaveLength(1)
      console.log(name, JSON.stringify({ replies: [1, 2].map(id => replies(id)[0].ok),
        audio: count('preview'), admitted: count('background'), local: queued.mock.calls.filter(([high]) => !high).length }))
      expect(replies(1)[0]).toMatchObject({ ok: true })
    }
    if (kind === 'burst') expect(admitted.mock.calls.filter(([p]) => p !== 'final')[0][0]).toBe('preview')
    if (kind === 'cancel') await until(() => expect(replies(4)[0]?.ok).toBe(true))
    for (const id of ids) {
      if (kind === 'disconnect') expect(replies(id)).toHaveLength(0)
      else {
        await until(() => expect(replies(id)).toEqual([expect.objectContaining({ ok })]))
        if (ok) expect(replies(id)[0].result?.text).toBe('段落')
        if (kind === 'cancel' || kind === 'off-on') expect(replies(id)[0]).toMatchObject({ error: 'TRANSLATION_DISABLED' })
      }
    }
    if (lead) {
      if (kind === 'lead new session' || kind === 'lead same session') for (const id of [21, 22]) {
        await until(() => expect(replies(id)).toEqual([expect.objectContaining({ ok: true })]))
        expect(replies(id)[0].result?.text).toBe('段落')
      }
      if (short) {
        expect(page).not.toHaveProperty('pageRun')
        expect(page).not.toHaveProperty('pageUntil')
        for (const [, , , context] of translate.mock.calls) {
          expect(context).toMatchObject({ pagePrompt: true })
          expect(context).not.toHaveProperty('pageNames')
          expect(context).not.toHaveProperty('webGroup')
        }
        for (const id of [1, 2]) expect(replies(id)).toHaveLength(1)
      }
      expect(count('background')).toBe(calls)
      if (kind === 'lead preview' || kind === 'lead final' || kind === 'lead text' || kind === 'lead abort')
        await until(() => expect(replies(20)[0]?.ok).toBe(true))
      if (kind === 'lead preview' || kind === 'lead final') {
        expect(admitted.mock.calls.slice(-2).map(([p]) => p)).toEqual([kind === 'lead preview' ? 'preview' : 'final', 'background'])
        expect(pipeline.finalizeStreaming).toHaveBeenCalledTimes(kind === 'lead preview' ? 0 : 1)
      }
      if (kind === 'lead text') expect(translate.mock.calls.map(([text]) => text))
        .toEqual(['A paragraph.', 'Another item.', 'A paragraph.'])
      if (kind === 'lead abort') for (const id of [1, 2])
        expect(replies(id)[0]).toMatchObject({ error: 'TRANSLATION_DISABLED' })
    }
    if (packets) {
      await (queued.mock.contexts[0] as CompanionScheduler).idle()
      burst({ id: 99, op: 'status' })
      await until(() => expect(replies(99)[0]?.ok).toBe(true))
      if (observe) {
        expect(clock.mock.calls.map(args => args[2])).toEqual([false, true])
        expect(delayed).toHaveBeenCalledTimes(singleRead ? 1 : 0)
        expect(queued.mock.calls.filter(([high]) => !high)).toHaveLength(passes)
        expect(count('background')).toBe(calls)
        if (singleRead) expect(delayed.mock.calls[0][0]).toBe(14)
      }
      for (const id of ids) {
        expect(replies(id)).toHaveLength(1)
        if (ungrouped && !ok) expect(replies(id)[0]).toMatchObject({ error: 'Preempted by live audio' })
        if (kind === 'glance PX cancel') expect(replies(id)[0]).toMatchObject({ error: 'TRANSLATION_DISABLED' })
      }
      for (let i = 0; i < packets.length; i++) expect(replies(10 + i)).toHaveLength(1)
      if (ungrouped) {
        expect(page).not.toHaveProperty('pageRun')
        expect(page).not.toHaveProperty('pageUntil')
        for (const [, , , options] of translate.mock.calls) {
          if (mask === 'no prompt' || mask === 'selection') expect(options).not.toHaveProperty('pagePrompt')
          else expect(options).toMatchObject({ pagePrompt: true })
          expect(options).not.toHaveProperty('pageNames')
          expect(options).not.toHaveProperty('webGroup')
        }
      }
      if (lease) {
        for (const [, , , options] of translate.mock.calls) {
          expect(options).toMatchObject({ pagePrompt: true, previousSegments: [] })
          expect(options).not.toHaveProperty('webGroup')
          expect(options).not.toHaveProperty('pageLease')
          expect(options).not.toHaveProperty('pageUntil')
          expect('pageNames' in options).toBe(!!page.pageRun && page.direction === 'ja-zh')
        }
      }
      const audios = packets.length + Number(!!next)
      expect(count('preview')).toBe(audios)
      expect(pipeline.finalizeStreaming).toHaveBeenCalledTimes(kind === 'glance PX boundary' ? 1 : 0)
      expect(pipeline.processStreaming).toHaveBeenCalledTimes(audios)
      if (ungrouped) {
        // A handoff stops before global admission. Even if it uses a third
        // local ticket, a text may enter the engine at most twice.
        expect(queued.mock.calls.filter(([high]) => !high)).toHaveLength(mask ? passes : packets.startsWith('P') ? 3 : 2)
        expect(count('background')).toBe(2)
      } else expect(queued.mock.calls.filter(([high]) => !high).length).toBeLessThanOrEqual(passes)
      expect(translate).toHaveBeenCalledTimes(calls)
      return
    }
    expect(queued.mock.calls.filter(([high]) => !high)).toHaveLength(passes)
    expect(translate).toHaveBeenCalledTimes(calls)
    // Count one fresh snapshot per text request, including the independent
    // lead text. Its admission never reuses a page's glossary or document.
    const additional = kind === 'lead new session' || kind === 'lead same session' ? 2 : kind === 'lead text' ? 1 : 0
    expect(read).toHaveBeenCalledTimes(readsAtStart + 2 + additional)
  } finally {
    release()
    restoreTime()
    if (kind === 'glance PX settings' || kind === 'lead settings') Reflect.deleteProperty(store, 'onDidChange')
    power.set(enabled)
    delayed.mockRestore()
    clock.mockRestore()
    budget.mockRestore()
    admitted.mockRestore()
    queued.mockRestore()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    Reflect.deleteProperty(store, 'store')
    vi.mocked(store.get).mockReset()
    rmSync(directory, { recursive: true, force: true })
  }
})

// A succeeds before the interruption. B has two waiting IDs. C has not started.
const pageResumeCases: Array<[string, string[]]> = [
  ['complete', ['B', 'C', 'final', 'C']],
  ['other run', ['C', 'B']],
  ['continuation', ['C', 'B']],
  ['stop live', ['B', 'C']],
  ['cancel', ['B']],
  ['retired session', ['B', 'C']]
]
it.each(pageResumeCases)('resumes a short page read after a final: %s', async (mode, after) => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-page-resume-'))
  const settings = { sourceLanguage: 'ja', targetLanguage: 'zh', sttEngine: 'haas-ja-fast',
    translationEngine: 'offline-plamo3', glossaryTerms: [], orgGlossaryTerms: [] }
  Object.defineProperty(store, 'store', { get: () => settings, configurable: true })
  vi.mocked(store.get).mockImplementation(key => settings[key as keyof typeof settings] as never)
  const a = 'April is warm.', b = 'Birds are singing.', c = 'Clouds cover the hills.'
  const translations: Record<string, string> = { [a]: '四月溫暖。', [b]: '鳥兒在唱歌。', [c]: '山丘籠罩在雲下。' }
  const order: string[] = []
  const samples = 8192
  const audio = Buffer.from(new Float32Array(samples).fill(.1).buffer).toString('base64')
  let reads = 0
  async function translate(text: string, _from: string, _to: string, { signal }: { signal: AbortSignal }): Promise<string> {
    order.push(text.charAt(0))
    const pass = ++reads
    // Interrupt fixed slots, regardless of which paragraph is running. FIFO
    // would spend B's final opportunity in slot four and lose both B replies.
    await Promise.resolve()
    if (pass === 2 || (mode === 'complete' && pass === 4)) {
      const start = pass === 2 ? 0 : samples
      burst({ id: 10 + pass, op: 'decode', audio, final: true, guided: true, continuationExpected: mode === 'continuation',
        segment: 'c7f6062a-a6df-4637-b899-4007d9a407ce:0:' + pass, speechSeconds: samples / 16000,
        speechEndSample: samples, captureStartSample: start, captureEndSample: start + samples })
      signal.throwIfAborted()
    }
    if (pass === 3 && mode === 'stop live') {
      burst({ id: 30, op: 'stop' })
      signal.throwIfAborted()
    }
    // Return a stale success even after cancellation. The companion must discard it.
    if (pass === 3 && mode === 'cancel') burst({ id: 20, op: 'cancel-translation' })
    if (pass === 3 && mode === 'retired session') pipeline.audioSessionGeneration++
    return translations[text]!
  }
  const shared = { id: 'plamo-3', translate }
  const pipeline = Object.assign(new EventEmitter(), {
    active: false, running: true, audioSessionGeneration: 1, guidesCaptions: true,
    currentConfig: { mode: 'cascade', translatorEngineId: shared.id, sttEngineId: settings.sttEngine },
    captionPair: { source: 'ja', target: 'zh' }, getTranslatorForBackgroundText: () => shared,
    stop: vi.fn(async () => {}), finalizeStreaming: async () => {
      order.push('final')
      return { sourceText: '音', translatedText: '聲音', isInterim: false, timestamp: reads }
    }
  })
  const ctx = { pipeline } as unknown as AppContext
  const server = await startExtensionCompanion(ctx, directory)
  const accepted = new Promise<import('net').Socket>(resolve => server.once('connection', socket => resolve(socket)))
  const socket = connect(companionEndpoint(directory))
  const peer = await accepted
  const burst = (...requests: object[]) => peer.emit('data', Buffer.from(requests.map(m => JSON.stringify(m) + '\n').join('')))
  const replies: Array<{ id: number; ok: boolean; result?: unknown; error?: string }> = []
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', chunk => {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()!
    for (const line of lines) {
      const m = JSON.parse(line)
      if (m.id !== undefined && !m.event) replies.push(m)
    }
  })
  const reply = (id: number) => replies.find(m => m.id === id)
  const until = (check: () => void) => vi.waitFor(check, { interval: 3, timeout: 2000 })
  try {
    burst({ id: 0, op: 'init' })
    await until(() => expect(reply(0)).toMatchObject({ ok: true, result: { glances: true } }))
    pipeline.active = true
    ctx.pipelineInputOwner = 'extension'
    const page = { op: 'translate', direction: 'en-zh', quality: 'fast', writingStyle: 'general',
      pagePrompt: true, pageUntil: Date.now() + 10_000, pageRun: 'f3d00ca4-4804-4109-8deb-8b89c45bd6ae:1' }
    const neighbour = mode === 'other run' ? page.pageRun.slice(0, -1) + '2' : page.pageRun
    burst({ ...page, id: 1, text: a }, { ...page, id: 2, text: b },
      { ...page, id: 3, text: c, pageRun: neighbour }, { ...page, id: 4, text: b })
    await until(() => expect([1, 2, 3, 4].every(id => reply(id))).toBe(true))
    if (mode !== 'stop live') burst({ id: 30, op: 'stop' })
    await until(() => expect(reply(30)).toMatchObject({ ok: true, result: { stopped: true } }))
    expect(pipeline.stop).toHaveBeenCalledOnce()
    expect(order).toEqual(['A', 'B', 'final', ...after])
    expect(reply(1)).toMatchObject({ ok: true, result: { text: translations[a] } })
    const extra = mode === 'complete' ? [14] : mode === 'cancel' ? [20] : []
    expect(replies.map(m => m.id).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 12, ...extra, 30])
    for (const id of mode === 'complete' ? [12, 14] : [12])
      expect(reply(id)).toMatchObject({ ok: true, result: { translated: '聲音' } })
    if (mode === 'cancel') expect(reply(20)).toMatchObject({ ok: true, result: { cancelled: true } })
    for (const id of [2, 3, 4]) {
      if (mode === 'cancel' || (id !== 3 && (mode === 'stop live' || mode === 'retired session'))) {
        expect(reply(id)).toMatchObject({ ok: false })
        expect(reply(id)).not.toHaveProperty('result')
        if (mode === 'cancel') expect(reply(id)?.error).toBe('TRANSLATION_DISABLED')
        if (mode === 'retired session') expect(reply(id)?.error).toBe('Page read expired')
      } else expect(reply(id)).toMatchObject({ ok: true, result: { text: translations[id === 3 ? c : b] } })
    }
  } finally {
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    Reflect.deleteProperty(store, 'store')
    vi.mocked(store.get).mockReset()
    rmSync(directory, { recursive: true, force: true })
  }
})

// A real serial PLaMo session waits for its local final. The test clock drives
// the retry window only. Parser, socket writes and both schedulers stay real.
it.each(['pending local final', 'cancel', 'hidden', 'urgent', 'visible', 'legacy', 'recent', 'untrusted', 'muted', 'new segment',
  'opening final', 'opening cancel', 'opening timeout', 'opening legacy',
  'opening edge direct', 'opening edge handoff', 'opening edge pp', 'opening edge repeat', 'opening edge seek',
  'opening edge skipped', 'opening edge overlap', 'opening edge empty final', 'opening edge legacy', 'opening edge no lease',
  'opening edge miss', 'opening edge busy', 'opening edge malformed', 'opening edge cancel', 'opening edge expired',
  'opening edge session', 'opening edge error', 'opening edge spent'])('settles a guided page retry once: %s', async mode => {
  const { GuidedPageRetry: N17Window } = await import('./guided-page-retry')
  const directory = mkdtempSync(join(tmpdir(), 'jtl-guided-retry-'))
  const settings = { sourceLanguage: 'ja', targetLanguage: 'zh', sttEngine: 'haas-ja-fast',
    translationEngine: 'offline-plamo3', glossaryTerms: [], orgGlossaryTerms: [] }
  const previousStore = Object.getOwnPropertyDescriptor(store, 'store')
  const previousGet = vi.mocked(store.get).getMockImplementation()
  Object.defineProperty(store, 'store', { get: () => settings, configurable: true })
  vi.mocked(store.get).mockImplementation(key => settings[key as keyof typeof settings] as never)

  const opening = mode.startsWith('opening ')
  const edge = mode.startsWith('opening edge ')
  const cancel = mode === 'cancel' || mode === 'opening cancel'
  const timing = !opening && mode !== 'pending local final' && !cancel
  const finish = Promise.withResolvers<string>()
  const preview = Promise.withResolvers<void>()
  const final = Promise.withResolvers<void>()
  const following = Promise.withResolvers<void>()
  const translate = vi.fn(async (_text: string, _from: string, _to: string, { signal }: { signal: AbortSignal }) => {
    signal.throwIfAborted()
    return '雲層散開了。'
  })
  const interruptible = () => translate.mockImplementationOnce((_text, _from, _to, { signal }) => new Promise<string>((resolve, reject) => {
    if (timing) void finish.promise.then(resolve)
    signal.throwIfAborted()
    signal.addEventListener('abort', () => reject(mode === 'opening edge error' && translate.mock.calls.length === 2
      ? new Error('Engine failure') : signal.reason), { once: true })
  }))
  interruptible()
  if (mode === 'opening legacy' || edge) interruptible()
  if (mode === 'opening edge spent') interruptible()
  const shared = { id: 'plamo-3', translate }
  const pipeline = Object.assign(new EventEmitter(), {
    active: false, running: true, audioSessionGeneration: 1, guidesCaptions: true,
    currentConfig: { mode: 'cascade', translatorEngineId: shared.id, sttEngineId: settings.sttEngine },
    captionPair: { source: 'ja', target: 'zh' }, getTranslatorForBackgroundText: () => shared,
    canOverlapFinalTranslation: false, prepareFinalStreaming: vi.fn(async () => null),
    processStreaming: vi.fn(async (_audio: Float32Array, _rate: number, evidence?: { glance?: boolean; segment?: string }) => {
      if (edge && evidence?.segment?.endsWith(':2')) {
        await following.promise
        if (mode === 'opening edge miss') return null
        if (mode === 'opening edge busy') return { sourceText: '音', translatedText: '', isInterim: true, busy: true }
      } else if (!evidence?.glance) await preview.promise
      return { sourceText: '音', translatedText: '', isInterim: true }
    }),
    finalizeStreaming: vi.fn(async () => {
      await final.promise
      return { sourceText: '音', translatedText: mode === 'opening edge empty final' ? '' : '聲音', isInterim: false, timestamp: 4 }
    }),
    setTranslationSuspended: vi.fn(), stop: vi.fn(async () => {})
  })
  const ctx = { pipeline } as unknown as AppContext
  const server = await startExtensionCompanion(ctx, directory)
  const accepted = new Promise<import('net').Socket>(resolve => server.once('connection', peer => resolve(peer)))
  const socket = connect(companionEndpoint(directory))
  const peer = await accepted
  socket.resume()
  const writes = vi.spyOn(peer, 'write')
  type Message = { id?: number; event?: string; ok?: boolean; error?: string; result?: unknown }
  const messages = () => writes.mock.calls.map(([chunk]) => JSON.parse(String(chunk)) as Message)
  const replies = (id: number) => messages().filter(m => m.id === id && !m.event)
  const burst = (m: object) => peer.emit('data', Buffer.from(JSON.stringify(m) + '\n'))
  const cue = (id: number, n: number, fields: object = {}) => burst({
    id, op: 'decode', segment: mode === 'new segment' && id === 3 ? 'c7f6062a-a6df-4637-b899-4007d9a407ce:0:2' : 'c7f6062a-a6df-4637-b899-4007d9a407ce:0:1',
    ...(timing && id === 3 && { audioWindow: 1, finishPage: mode !== 'visible',
      ...(mode === 'muted' && { translationEnabled: false }) }),
    ...(opening && id === 3 && { audioWindow: 1 }),
    final: id === 4, guided: true, ...(id === 1 && { glance: true }), continuationExpected: false,
    audio: Buffer.from(new Float32Array(n).fill(.1).buffer).toString('base64'),
    speechSeconds: n / 16000, speechEndSample: n, captureStartSample: 0, captureEndSample: mode === 'untrusted' && id === 3 ? n + 1 : n,
    ...fields
  })
  const flush = () => new Promise<void>(resolve => setImmediate(resolve))
  const outside = vi.spyOn(N17Window.prototype, 'outsideQueue')
  const work = liveWork(ctx)
  const admitted = vi.spyOn(work, 'run')
  const background = () => admitted.mock.calls.filter(([priority]) => priority === 'background').length
  try {
    const negotiated = (timing || opening) && mode !== 'legacy' && mode !== 'opening legacy' && mode !== 'opening edge legacy'
    burst({ id: 0, op: 'init', ...(negotiated && { audioWindow: 1 }) })
    await flush()
    expect(replies(0)).toMatchObject([{ ok: true, result: { glances: true, translationEnabled: true } }])
    if (negotiated) expect(replies(0)[0]?.result).toMatchObject({ audioWindow: 1 })
    pipeline.active = true
    ctx.pipelineInputOwner = 'extension'
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] })
    cue(1, 5632)
    await flush()
    expect(replies(1)).toMatchObject([{ ok: true }])
    expect(pipeline.processStreaming.mock.calls[0]?.[2]).toMatchObject({ glance: true, guided: true })

    await vi.advanceTimersByTimeAsync(32)
    const page = 'f3d00ca4-4804-4109-8deb-8b89c45bd6ae:1'
    burst({ id: 2, op: 'translate', text: 'The clouds cleared.', direction: 'en-zh', quality: 'fast',
      writingStyle: 'general', pagePrompt: true, pageUntil: Date.now() + 10_000,
      ...(opening ? { opening: true, streamOutput: true, pageLease: mode === 'opening edge no lease' ? undefined : page } : { pageRun: page }) })
    await flush()
    expect(translate).toHaveBeenCalledOnce()
    if (edge) {
      // A regular preview may hand this read to a final. A final may also
      // interrupt it directly. Neither packet waits for page translation.
      const pp = mode === 'opening edge pp'
      if (mode === 'opening edge handoff' || pp) {
        cue(3, 9728)
        await vi.advanceTimersByTimeAsync(58)
        preview.resolve()
        await flush()
        expect(replies(3)).toMatchObject([{ ok: true }])
        expect(outside).toHaveBeenCalledOnce()
        await vi.advanceTimersByTimeAsync(pp ? 16 : 1)
      } else preview.resolve()
      if (!pp) {
        cue(4, 12800)
        await flush()
        expect(pipeline.finalizeStreaming).toHaveBeenCalledOnce()
        expect(translate).toHaveBeenCalledOnce()
        await vi.advanceTimersByTimeAsync(140)
        final.resolve()
        await flush()
        expect(replies(4)).toMatchObject([{ ok: true }])
      }
      await flush()
      expect(translate).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(12)
      const stream = 'c7f6062a-a6df-4637-b899-4007d9a407ce:'
      const segment = stream + (pp || mode === 'opening edge repeat' ? '0:1' : mode === 'opening edge seek' ? '1:2'
        : mode === 'opening edge skipped' ? '0:3' : '0:2')
      const start = pp ? 0 : mode === 'opening edge overlap' ? 12799 : 12800
      cue(5, 16384, { segment, audioWindow: 1, captureStartSample: start,
        captureEndSample: start + (mode === 'opening edge malformed' ? 16385 : 16384) })
      await flush()
      expect(translate.mock.calls[1]![3].signal.aborted).toBe(true)
      expect(pipeline.processStreaming.mock.lastCall?.[2]).toMatchObject({ segment })
      expect(background()).toBe(2)
      if (mode === 'opening edge cancel') burst({ id: 6, op: 'cancel-translation' })
      if (mode === 'opening edge session') pipeline.audioSessionGeneration++
      await vi.advanceTimersByTimeAsync(mode === 'opening edge expired' ? 10_001 : 37)
      following.resolve()
      await flush()
      const spent = mode === 'opening edge spent'
      const ok = mode === 'opening edge direct' || mode === 'opening edge handoff'
      if (spent) {
        expect(translate).toHaveBeenCalledTimes(3)
        cue(6, 18432, { segment, audioWindow: 1, glance: true, captureStartSample: start, captureEndSample: start + 18432 })
        await flush()
      }
      expect(background()).toBe(ok || spent ? 3 : 2)
      expect(translate).toHaveBeenCalledTimes(ok || spent ? 3 : 2)
      expect(replies(2)).toMatchObject([ok ? { ok: true, result: { text: '雲層散開了。' } } : { ok: false }])
      expect(replies(5)).toHaveLength(1)
      if (mode === 'opening edge error') expect(replies(2)[0]?.error).toBe('Engine failure')
      if (ok) {
        const ids = messages().filter(m => !m.event).map(m => m.id)
        expect(ids.indexOf(5)).toBeLessThan(ids.indexOf(2))
        expect(translate.mock.calls.map(call => call.slice(0, 3))).toEqual(Array(3).fill(['The clouds cleared.', 'en', 'zh']))
      }
      return
    }
    if (timing) {
      await vi.advanceTimersByTimeAsync(mode === 'recent' ? 31 : 96)
      cue(3, 9728)
      const signal = translate.mock.calls[0]![3].signal
      if (mode === 'hidden' || mode === 'urgent') {
        await vi.advanceTimersByTimeAsync(31)
        expect(signal.aborted).toBe(false)
        expect(pipeline.processStreaming).toHaveBeenCalledTimes(1)
        if (mode === 'urgent') {
          burst({ id: 4, op: 'cancel-translation' })
          expect(signal.aborted).toBe(true)
        } else {
          finish.resolve('雲層散開了。')
          await flush()
          expect(replies(2)).toMatchObject([{ ok: true, result: { text: '雲層散開了。' } }])
          expect(translate).toHaveBeenCalledOnce()
          expect(pipeline.processStreaming).toHaveBeenCalledTimes(2)
        }
      } else expect(signal.aborted).toBe(true)
      preview.resolve()
      final.resolve()
      await flush()
      await vi.advanceTimersByTimeAsync(200)
      await flush()
      expect(replies(2)).toHaveLength(1)
      expect(replies(3)).toHaveLength(1)
      return
    }
    await vi.advanceTimersByTimeAsync(opening ? 90 : 224)
    cue(3, 9728)
    await flush()
    expect(translate.mock.calls[0]![3].signal.aborted).toBe(true)
    expect(pipeline.processStreaming).toHaveBeenCalledTimes(2)
    expect(replies(3)).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(opening ? 36 : 160)
    preview.resolve()
    await flush()
    expect(replies(3)).toMatchObject([{ ok: true }])
    if (mode === 'opening legacy') {
      // Without negotiation, one event-loop turn still starts the retry.
      // The same final two milliseconds later interrupts the second attempt.
      await flush()
      expect(outside).not.toHaveBeenCalled()
      expect(translate).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(2)
      cue(4, 12800)
      await flush()
      expect(translate.mock.calls[1]![3].signal.aborted).toBe(true)
      expect(replies(2)).toMatchObject([{ ok: false, error: 'Preempted by live audio' }])
      final.resolve()
      await flush()
      expect(replies(4)).toMatchObject([{ ok: true }])
      expect(background()).toBe(2)
      return
    }
    expect(outside).toHaveBeenCalledOnce()
    const [delay, turn] = outside.mock.calls[0]!
    if (opening) expect(delay).toBe(16)
    else expect(delay).toBeGreaterThan(32)
    expect(delay).toBeLessThanOrEqual(122)
    expect(turn.aborted).toBe(false)
    expect(background()).toBe(1)
    expect(replies(2)).toHaveLength(0)

    if (mode === 'opening timeout') {
      await vi.advanceTimersByTimeAsync(15)
      expect(background()).toBe(1)
      await vi.advanceTimersByTimeAsync(1)
      await flush()
      expect(replies(2)).toMatchObject([{ ok: true, result: { text: '雲層散開了。' } }])
      expect(background()).toBe(2)
      expect(outside).toHaveBeenCalledOnce()
      return
    }
    // Interrupt the outside wait, then cross its original timer deadline.
    await vi.advanceTimersByTimeAsync(opening ? 2 : 32)
    if (cancel) burst({ id: 4, op: 'cancel-translation' })
    else cue(4, 12800)
    await flush()
    if (cancel) {
      expect(turn.aborted).toBe(true)
      expect(replies(4)).toMatchObject([{ ok: true, result: { cancelled: true } }])
      expect(replies(2)).toEqual([{ id: 2, ok: false, error: 'TRANSLATION_DISABLED', code: 'TRANSLATION_DISABLED' }])
      expect(pipeline.setTranslationSuspended).toHaveBeenLastCalledWith(true)
    } else {
      expect(pipeline.finalizeStreaming).toHaveBeenCalledOnce()
      expect(work.hasDetachedFinals).toBe(false)
      expect(replies(4)).toHaveLength(0)
      expect(replies(2)).toHaveLength(0)
    }
    await vi.advanceTimersByTimeAsync(180)
    await flush()
    expect(background()).toBe(1)
    expect(translate).toHaveBeenCalledOnce()
    if (!cancel) expect(replies(2)).toHaveLength(0)
    final.resolve()
    await flush()
    if (!cancel) {
      expect(replies(4)).toMatchObject([{ ok: true, result: { translated: '聲音' } }])
      expect(replies(2)).toMatchObject([{ ok: true, result: { text: '雲層散開了。' } }])
      const ids = messages().filter(m => !m.event).map(m => m.id)
      expect(ids.indexOf(4)).toBeLessThan(ids.indexOf(2))
    }
    burst({ id: 5, op: 'stop' })
    await flush()
    expect(replies(5)).toMatchObject([{ ok: true, result: { stopped: true } }])
    expect(pipeline.stop).toHaveBeenCalledOnce()
    expect(pipeline.prepareFinalStreaming).not.toHaveBeenCalled()
    expect(pipeline.finalizeStreaming).toHaveBeenCalledTimes(cancel ? 0 : 1)
    expect(outside).toHaveBeenCalledOnce()
    expect(background()).toBe(cancel ? 1 : 2)
    expect(translate).toHaveBeenCalledTimes(cancel ? 1 : 2)
    expect(messages().filter(m => m.id === 2 && m.event)).toHaveLength(0)
    expect(messages().filter(m => m.id !== undefined && !m.event).map(m => m.id).sort()).toEqual([0, 1, 2, 3, 4, 5])
  } finally {
    preview.resolve()
    final.resolve()
    following.resolve()
    vi.useRealTimers()
    writes.mockRestore()
    outside.mockRestore()
    admitted.mockRestore()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    if (previousStore) Object.defineProperty(store, 'store', previousStore)
    else Reflect.deleteProperty(store, 'store')
    vi.mocked(store.get).mockReset()
    if (previousGet) vi.mocked(store.get).mockImplementation(previousGet)
    rmSync(directory, { recursive: true, force: true })
  }
})

it('acknowledges recognized speech before translation, routes late Chinese to its own segment and drains on stop', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-overlap-'))
  const releases: Array<(r: unknown) => void> = []
  const pipeline = Object.assign(new EventEmitter(), {
    active: false, running: true, stop: vi.fn(async () => {}),
    canOverlapFinalTranslation: true,
    prepareFinalStreaming: vi.fn(async () => {
      const sourceText = '文' + (releases.length + 1)
      pipeline.emit('source-result', sourceText)
      return { sourceText, completion: new Promise(resolve => releases.push(resolve)) }
    })
  })
  const server = await startExtensionCompanion({pipeline} as unknown as AppContext, directory)
  const socket = connect(companionEndpoint(directory))
  const messages: any[] = []
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', data => { buffer += data; let n: number; while ((n = buffer.indexOf('\n')) >= 0) { messages.push(JSON.parse(buffer.slice(0,n))); buffer = buffer.slice(n+1) } })
  const send = (m: object) => socket.write(JSON.stringify(m) + '\n')
  try {
    send({id:0,op:'init'})
    await vi.waitFor(() => expect(messages.some(m => m.id === 0 && m.ok)).toBe(true))
    const audio = Buffer.from(new Float32Array([.1]).buffer).toString('base64')
    send({id:1,op:'decode',segment:'first',audio,final:true})
    await vi.waitFor(() => expect(messages.some(m => m.id === 1 && m.result?.pending)).toBe(true))
    send({id:2,op:'decode',segment:'second',audio,final:true})
    await vi.waitFor(() => expect(messages.some(m => m.id === 2 && m.result?.pending)).toBe(true))
    send({id:3,op:'stop'})
    await new Promise(resolve => setTimeout(resolve,20))
    expect(pipeline.stop).not.toHaveBeenCalled()
    releases[0]({sourceText:'文1',translatedText:'第一句',timestamp:1})
    releases[1]({sourceText:'文2',translatedText:'第二句',timestamp:2})
    await vi.waitFor(() => expect(messages.some(m => m.id === 3 && m.ok)).toBe(true))
    expect(messages.filter(m => m.event === 'caption').map(m => [m.segment,m.result.translated])).toEqual([
      ['first','第一句'],['second','第二句']
    ])
    expect(pipeline.stop).toHaveBeenCalledOnce()
  } finally {
    for (const release of releases) release(null)
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory,{recursive:true,force:true})
  }
})

it('releases optional draft repair for arriving audio, keeps the draft, and drains on stop', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-preempt-'))
  const order: string[] = []
  const pipeline = Object.assign(new EventEmitter(), {
    active: false, running: true, stop: vi.fn(async () => {}),
    canOverlapFinalTranslation: false, prepareFinalStreaming: vi.fn(),
    processStreaming: vi.fn(async () => { order.push('audio'); return { sourceText: '声', translatedText: '聲音' } }),
    finalizeStreaming: vi.fn(async () => ({ sourceText: '声', translatedText: '聲音', timestamp: 9 }))
  })
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory)
  const socket = connect(companionEndpoint(directory))
  const messages: Array<Record<string, unknown>> = []
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', data => {
    buffer += data
    let newline: number
    while ((newline = buffer.indexOf('\n')) >= 0) {
      messages.push(JSON.parse(buffer.slice(0, newline))); buffer = buffer.slice(newline + 1)
    }
  })
  const send = (message: object): void => { socket.write(JSON.stringify(message) + '\n') }
  const audio = Buffer.from(new Float32Array([.1]).buffer).toString('base64')
  let repairStarted!: () => void
  try {
    send({ id: 0, op: 'init' })
    await vi.waitFor(() => expect(messages.some(m => m.id === 0 && m.ok)).toBe(true))

    // The complete draft loses the uncertainty marker, so optional repair begins.
    textInference.mockImplementationOnce(async () => { order.push('draft'); return '明日はできませんが、配信の保存映像を観るつもりです。' })
    // The repair call behaves like the worker pool: it rejects when cancelled.
    const started = new Promise<void>(resolve => { repairStarted = resolve })
    textInference.mockImplementationOnce((...args: unknown[]) => {
      order.push('repair')
      repairStarted()
      const context = args[3] as { signal?: AbortSignal } | undefined
      return new Promise<string>((_, reject) => {
        context?.signal?.addEventListener('abort', () => reject(new Error('Translation cancelled')), { once: true })
      })
    })

    send({ id: 1, op: 'translate', direction: 'zh-ja', text: '明天可能沒辦法來看，但我會看直播存檔，不要勉強自己喔' })
    await started
    send({ id: 2, op: 'decode', audio, segment: 's1' })

    // Audio runs without waiting for the repair, and the draft is not destroyed.
    await vi.waitFor(() => expect(messages.some(m => m.id === 2 && m.ok)).toBe(true))
    expect(order).toEqual(['draft', 'repair', 'audio'])
    const draft = messages.find(m => m.id === 1)?.result as { text: string, reviewWarning?: string, repaired?: boolean }
    expect(draft.text).toBe('明日はできませんが、配信の保存映像を観るつもりです。')
    expect(draft.reviewWarning).toBeTruthy()
    expect(draft.repaired).toBeFalsy()

    send({ id: 3, op: 'stop' })
    await vi.waitFor(() => expect(messages.some(m => m.id === 3 && m.ok)).toBe(true))
    expect(messages.filter(m => m.id !== undefined && m.ok !== true)).toEqual([])
  } finally {
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    textInference.mockReset().mockResolvedValue('こんにちは')
    rmSync(directory, { recursive: true, force: true })
  }
})

it.each([false, true])('keeps the caption model for the next page after an idle large draft (queued expiry %s)', async queuedExpiry => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-caption-text-'))
  const settings = { sourceLanguage: 'ja', targetLanguage: 'zh', sttEngine: 'haas-ja-fast',
    translationEngine: 'offline-plamo3', draftTranslationEngine: 'offline-hymt2' }
  vi.mocked(store.get).mockImplementation(key => settings[key as keyof typeof settings] as never)
  Object.defineProperty(store, 'store', { get: () => settings, configurable: true })
  const releaseDraft = vi.spyOn(HunyuanMT2Translator.prototype, 'dispose')
  let shared: PLaMo3Translator | null = null
  const pipeline = Object.assign(new EventEmitter(), {
    running: false, active: false, stop: vi.fn(async () => shared), getTranslatorForBackgroundText: () => shared
  })
  const idleMs = queuedExpiry ? 3_600_001 : undefined // Unique delay for the timer spy.
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory, idleMs)
  const socket = connect(companionEndpoint(directory))
  socket.setEncoding('utf8')
  const replies = new Map<number, { ok: boolean }>()
  let buffer = ''
  socket.on('data', chunk => {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop()!
    for (const line of lines) {
      const reply = JSON.parse(line)
      if (reply.id !== undefined) replies.set(reply.id, reply)
    }
  })
  const request = async (id: number, op: string, fields = {}) => {
    socket.write(JSON.stringify({ id, op, ...fields }) + '\n')
    await vi.waitFor(() => expect(replies.get(id)?.ok).toBe(true), { interval: 5 })
  }
  try {
    await request(1, 'translate', { direction: 'ja-zh', quality: 'quality', text: '本日休業' })
    await request(2, 'init')
    const caption = new PLaMo3Translator()
    const translate = vi.spyOn(caption, 'translate')
    shared = caption
    pipeline.running = pipeline.active = true
    const page = { direction: 'en-zh', pagePrompt: true, pageRun: 'f3d00ca4-4804-4109-8deb-8b89c45bd6ae:1' }
    let cleanup: Promise<unknown> | undefined
    const timers = queuedExpiry ? vi.spyOn(globalThis, 'setTimeout') : undefined
    try {
      await request(3, 'translate', { ...page, text: 'A quiet morning.' })
      if (timers) {
        const index = timers.mock.calls.findIndex(([, delay]) => delay === idleMs)
        const expire = timers.mock.calls[index]?.[0]
        const handle = timers.mock.results[index]
        if (typeof expire !== 'function' || handle?.type !== 'return') throw new Error('Missing draft idle timer')
        clearTimeout(handle.value)
        pipeline.stop.mockImplementationOnce(async () => {
          // Stop owns the scheduler. The old cleanup must wait behind the handoff.
          const enqueue = vi.spyOn(CompanionScheduler.prototype, 'run')
          try {
            expire()
            const job = enqueue.mock.results[0]
            if (job?.type === 'return') cleanup = job.value
          } finally { enqueue.mockRestore() }
          return caption
        })
      }
    } finally { timers?.mockRestore() }
    await request(4, 'stop')
    if (queuedExpiry) {
      // A new page would invalidate the stale timer even without the handoff fix.
      expect(cleanup).toBeDefined()
      await cleanup
      expect(disposeTextModel.mock.calls.some(([model]) => model === caption)).toBe(false)
    }
    shared = null
    pipeline.running = pipeline.active = false
    expect(releaseDraft).toHaveBeenCalledOnce()
    expect(clearTextHistory.mock.calls.some(([model]) => model === caption)).toBe(true)
    const created = loadTextModel.mock.calls.length
    await request(5, 'translate', { ...page, text: 'A sunny afternoon.' })
    expect(loadTextModel.mock.calls).toHaveLength(created)
    expect(translate).toHaveBeenCalledTimes(2)
    expect(disposeTextModel.mock.calls.some(([model]) => model === caption)).toBe(false)
  } finally {
    releaseDraft.mockRestore()
    Reflect.deleteProperty(store, 'store')
    vi.mocked(store.get).mockReset()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('uses the draft model only while no caption session is running', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-draft-model-'))
  const pipeline = Object.assign(new EventEmitter(), {
    active: false, running: false, stop: vi.fn(async () => {}),
    canOverlapFinalTranslation: false, prepareFinalStreaming: vi.fn(),
    processStreaming: vi.fn(async () => ({ sourceText: '声', translatedText: '聲音' })),
    finalizeStreaming: vi.fn(async () => ({ sourceText: '声', translatedText: '聲音', timestamp: 4 }))
  })
  vi.mocked(store.get).mockImplementation(key =>
    (key === 'draftTranslationEngine' ? 'offline-hymt2' : 'offline-hymt15') as never)
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory)
  const socket = connect(companionEndpoint(directory))
  const messages: Array<Record<string, unknown>> = []
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', data => {
    buffer += data
    let newline: number
    while ((newline = buffer.indexOf('\n')) >= 0) {
      messages.push(JSON.parse(buffer.slice(0, newline))); buffer = buffer.slice(newline + 1)
    }
  })
  const send = (message: object): void => { socket.write(JSON.stringify(message) + '\n') }
  try {
    // Fast requests avoid loading the saved large draft model on first use.
    send({ id: 0, op: 'translate', direction: 'zh-ja', text: '謝謝你', quality: 'fast' })
    await vi.waitFor(() => expect(messages.some(m => m.id === 0 && m.ok)).toBe(true))
    expect((messages.find(m => m.id === 0)?.result as { text: string }).text).toBe('こんにちは')

    // No caption session yet: the draft model is allowed.
    send({ id: 1, op: 'translate', direction: 'zh-ja', text: '謝謝你', quality: 'quality' })
    await vi.waitFor(() => expect(messages.some(m => m.id === 1 && m.ok)).toBe(true))
    expect((messages.find(m => m.id === 1)?.result as { text: string }).text).toBe('新しいモデル')
    send({ id: 4, op: 'translate', direction: 'ja-zh', text: '本日休業', quality: 'quality' })
    await vi.waitFor(() => expect(messages.find(m => m.id === 4)).toMatchObject({
      ok: true, result: { text: '今天公休。', quality: 'quality' }
    }))

    // While captions run, a draft must not swap the shared worker's model.
    pipeline.running = true
    send({ id: 2, op: 'translate', direction: 'zh-ja', text: '謝謝你', quality: 'quality' })
    await vi.waitFor(() => expect(messages.some(m => m.id === 2 && m.ok)).toBe(true))
    expect((messages.find(m => m.id === 2)?.result as { text: string }).text).toBe('こんにちは')
    textInference.mockResolvedValueOnce('今天休息。')
    send({ id: 5, op: 'translate', direction: 'ja-zh', text: '本日休業', quality: 'quality' })
    await vi.waitFor(() => expect(messages.find(m => m.id === 5)).toMatchObject({
      ok: true, result: { text: '今天休息。', quality: 'fast' }
    }))
  } finally {
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    vi.mocked(store.get).mockReset()
    rmSync(directory, { recursive: true, force: true })
  }
})

const hyText = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => '今天不開台。'))
vi.mock('../engines/translator/HunyuanMT3Translator', () => ({
  HunyuanMT3Translator: class {
    async initialize() {}
    async dispose() {}
    translate = hyText
  }
}))
it('uses the saved Hy-MT3 engine for browser reads and borrows active Hy-MT3 for captions', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'vl-hy-browser-'))
  const live = { id: 'hunyuan-mt-3', translate: vi.fn(async () => '明天不開台。') }
  const pipeline = Object.assign(new EventEmitter(), { running: false, active: false,
    getTranslatorForBackgroundText: () => pipeline.active ? live : null })
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory)
  const socket = connect(companionEndpoint(directory))
  socket.setEncoding('utf8')
  vi.mocked(store.get).mockImplementation(((key: string) => key === 'translationEngine' ? 'offline-hymt3' : undefined) as typeof store.get)
  const request = (id: number, text: string) => new Promise(resolve => {
    socket.once('data', chunk => resolve(JSON.parse(String(chunk).split('\n')[0])))
    socket.write(JSON.stringify({ id, op: 'translate', direction: 'ja-zh', text }) + '\n')
  })
  try {
    expect(await request(1, '今日は配信しません。')).toMatchObject({ ok: true, result: { text: '今天不開台。' } })
    pipeline.running = pipeline.active = true
    expect(await request(2, '明日は配信しません。')).toMatchObject({ ok: true, result: { text: '明天不開台。' } })
    expect(hyText).toHaveBeenCalledOnce()
    expect(live.translate).toHaveBeenCalledOnce()
  } finally {
    vi.mocked(store.get).mockReset()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('asks for extra looks only where captions follow the words, and tells a busy recognizer from a silent one', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'vl-looks-'))
  const pipeline = Object.assign(new EventEmitter(), {
    running: true, active: false, stop: vi.fn(async () => {}), setTranslationSuspended: vi.fn(), guidesCaptions: true, canOverlapFinalTranslation: false,
    currentConfig: { sttEngineId: 'haas-ja-fast', translatorEngineId: 'plamo-3' }, transcribe: vi.fn(async () => ({ sourceText: '原文' })),
    processStreaming: vi.fn(async (): Promise<object | null> => null)
  })
  vi.mocked(store.get).mockImplementation(key => ({ sourceLanguage: 'ja', targetLanguage: 'zh', sttEngine: 'haas-ja-fast', translationEngine: 'offline-plamo3' } as Record<string, unknown>)[key] as never)
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory)
  const socket = connect(companionEndpoint(directory))
  socket.setEncoding('utf8')
  const messages = new Map<number, { ok: boolean; result: Record<string, unknown> }>()
  let buffer = '', id = 0
  socket.on('data', chunk => {
    buffer += chunk
    let end: number
    while ((end = buffer.indexOf('\n')) >= 0) {
      const reply = JSON.parse(buffer.slice(0, end))
      if (reply.id !== undefined) messages.set(reply.id, reply)
      buffer = buffer.slice(end + 1)
    }
  })
  const request = async (op: string, fields = {}) => {
    const n = ++id
    socket.write(JSON.stringify({ id: n, op, ...fields }) + '\n')
    await vi.waitFor(() => expect(messages.has(n)).toBe(true), { interval: 5 })
    return messages.get(n)!
  }
  const heard = { audio: Buffer.alloc(64000).toString('base64'), segment: 's:1', final: false, guided: true, speechSeconds: .5,
    speechEndSample: 9000, captureStartSample: 0, captureEndSample: 16000 }
  const wire = observeWireAudio()
  try {
    expect((await request('init')).result.glances).toBe(true)
    expect((await request('init', { translationEnabled: false })).result).not.toHaveProperty('glances')
    pipeline.guidesCaptions = false
    expect((await request('init')).result).not.toHaveProperty('glances')

    expect((await request('decode', { ...heard, glance: true })).result).toMatchObject({ text: '', translated: '' })
    expect(pipeline.processStreaming.mock.lastCall).toMatchObject([expect.any(Float32Array), 16000, { guided: true, glance: true }])
    expect((await request('decode', heard)).result).not.toHaveProperty('busy')
    pipeline.processStreaming.mockResolvedValueOnce({ sourceText: '', translatedText: '', targetLanguage: 'zh', isInterim: true, busy: true })
    expect((await request('decode', heard)).result).toMatchObject({ text: '', busy: true })

    // Translation was switched off after the capture began: a look must not cost a recognition.
    expect((await request('decode', { ...heard, glance: true, translationEnabled: false })).result).toMatchObject({ text: '', transcriptionOnly: true })
    expect(pipeline.transcribe).not.toHaveBeenCalled()
    expect((await request('decode', { ...heard, translationEnabled: false })).result).toMatchObject({ text: '原文' })
    expect(pipeline.transcribe).toHaveBeenCalledWith(expect.any(Float32Array), 16000, true,
      expect.objectContaining({ segment: 's:1', speechSeconds: .5, speechEndSample: 9000 }), expect.any(AbortSignal))
    // Extra look, ordinary preview, busy, disabled extra look and transcription only.
    expect(wire.retained).toEqual([false, false, false, false, false])
  } finally {
    wire.restore()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('lets the browser open its capture while installed models load, and never while one must be downloaded', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'vl-early-'))
  const pipeline = Object.assign(new EventEmitter(), {
    running: false, active: false, stop: vi.fn(async () => {}), setTranslationSuspended: vi.fn(), setSpeechToneMode: vi.fn(), guidesCaptions: true,
    process: vi.fn(async () => ({ sourceText: '原文', translatedText: '譯文' })), finalizeStreaming: vi.fn(async () => null),
    processStreaming: vi.fn(async () => ({ sourceText: '暫定', translatedText: '' })),
    currentConfig: { sttEngineId: 'haas-ja-fast', translatorEngineId: 'plamo-3' }
  })
  const settings: Record<string, unknown> = { sourceLanguage: 'ja', targetLanguage: 'zh', sttEngine: 'haas-ja-fast', translationEngine: 'offline-plamo3' }
  const weights = vi.spyOn(haas, 'haasPaths').mockReturnValue({ ready: true, binary: 'speech', model: 'q8', directory })
  vi.mocked(store.get).mockImplementation(key => settings[key] as never)
  Object.defineProperty(store, 'store', { value: settings, configurable: true })
  vi.mocked(store.set).mockImplementation(((key: string, value: unknown) => { settings[key] = value }) as typeof store.set)
  const loads: Array<(result: { success: true } | { error: string }) => void> = []
  vi.mocked(startPipeline).mockImplementation((() => new Promise(resolve => loads.push(value => {
    pipeline.active = pipeline.running = 'success' in value
    resolve(value)
  }))) as unknown as typeof startPipeline)
  const installed = vi.spyOn(models, 'isGGUFDownloaded').mockReturnValue(true)
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory)
  const socket = connect(companionEndpoint(directory))
  socket.setEncoding('utf8')
  const replies: Array<{ id: number; ok: boolean; error?: string; result: Record<string, unknown> }> = []
  const notices: unknown[] = []
  let buffer = ''
  socket.on('data', chunk => {
    buffer += chunk
    let end: number
    while ((end = buffer.indexOf('\n')) >= 0) {
      const reply = JSON.parse(buffer.slice(0, end))
      if (reply.id !== undefined) replies.push(reply)
      if (reply.event === 'recognizer-failed') notices.push(reply)
      buffer = buffer.slice(end + 1)
    }
  })
  const send = (id: number, op: string, fields = {}) => socket.write(JSON.stringify({ id, op, ...fields }) + '\n')
  const of = (id: number) => replies.filter(reply => reply.id === id)
  const until = (check: () => void) => vi.waitFor(check, { interval: 5 })
  const quiet = () => new Promise(resolve => setTimeout(resolve, 40))
  try {
    // A rejected browser startup must not replace the desktop language pair.
    // The second attempt races a newer desktop edit while models are loading.
    const initial = { ...settings }
    for (const id of [210, 211]) {
      Object.assign(settings, initial, { sttEngine: 'mlx-whisper', speechToneMode: 'natural' })
      send(id, 'init', { sourceLanguage: 'en', targetLanguage: 'yue', speechToneMode: 'off' })
      await until(() => expect(loads).toHaveLength(1))
      expect(settings).toMatchObject({ sourceLanguage: 'en', targetLanguage: 'yue', speechToneMode: 'off' })
      if (id === 211) Object.assign(settings, { targetLanguage: 'ko', speechToneMode: 'ww' })
      loads[0]({ error: 'Model unavailable' })
      await until(() => expect(of(id)[0]).toMatchObject({ ok: false, error: 'Model unavailable' }))
      expect(settings).toMatchObject({ sourceLanguage: 'ja', targetLanguage: id === 211 ? 'ko' : 'zh',
        sttEngine: 'mlx-whisper', speechToneMode: id === 211 ? 'ww' : 'natural' })
      loads.length = 0
    }
    Object.assign(settings, initial)

    // A background failure can precede the successful startPipeline reply.
    // Releasing the browser owner alone leaves an active but unusable pipeline.
    pipeline.stop.mockImplementation(async () => { pipeline.active = pipeline.running = false })
    for (const early of [false, true]) {
      const id = early ? 204 : 200
      const stops = pipeline.stop.mock.calls.length
      send(id, 'init', { early, subscription: 'tab_a', sourceLanguage: 'ja', targetLanguage: 'en' })
      await until(() => expect(loads).toHaveLength(1))
      if (early) await until(() => expect(of(id)[0]).toMatchObject({ ok:true, result:{ loading:true } }))
      pipeline.emit('recognizer-failed', new Error('private host path'))
      loads[0]({ success:true })
      await until(() => expect(pipeline.stop).toHaveBeenCalledTimes(stops + 1))
      expect(pipeline.active).toBe(false)
      await until(() => expect(settings.targetLanguage).toBe('zh'))
      if (!early) await until(() => expect(of(id)[0]).toMatchObject({
        ok:false, error:expect.stringContaining('recognizer stopped')
      }))
      send(id + 1, 'init', { subscription:'tab_a', translationEnabled:false })
      await until(() => expect(loads).toHaveLength(2))
      loads[1]({ success:true })
      await until(() => expect(of(id + 1)[0]).toMatchObject({
        ok:true, result:{ role:'desktop', translationEnabled:false }
      }))
      expect(of(id)).toHaveLength(1)
      send(id + 2, 'stop')
      await until(() => expect(of(id + 2)[0]).toMatchObject({ ok:true }))
      loads.length = 0
    }

    // Early loading can fail after the browser opens the graph. The worker
    // must restore this attempt's settings without acquiring a subscription.
    notices.length = 0
    settings.speechToneMode = 'natural'
    const pair = { sourceLanguage: 'ja', targetLanguage: 'en' }
    send(220, 'init', { ...pair, early: true, subscription: 'tab_retry', speechToneMode: '草' })
    await until(() => expect(of(220)[0]).toMatchObject({ ok: true, result: { loading: true } }))
    await until(() => expect(loads).toHaveLength(1))
    loads[0]({ error: 'Model unavailable' })
    await until(() => expect(settings).toMatchObject({ targetLanguage: 'zh', speechToneMode: 'natural' }))
    send(221, 'init', { ...pair, failureOwner: 'tab_retry', retrySpeechToneMode: '草' })
    await until(() => expect(loads).toHaveLength(2))
    loads[1]({ success: true })
    await until(() => expect(of(221)[0]).toMatchObject({ ok: true, result: { role: 'desktop' } }))
    expect(settings).toMatchObject({ ...pair, speechToneMode: '草' })
    expect(pipeline.setSpeechToneMode).toHaveBeenLastCalledWith('草')
    send(222, 'release-capture', { subscription: 'tab_retry' })
    await until(() => expect(of(222)[0]).toMatchObject({ ok: true }))
    expect(pipeline.active).toBe(true)
    settings.speechToneMode = 'ww'
    Object.assign(pipeline, { captionPair: { source: 'ja', target: 'en' } })
    Object.assign(settings, { sourceLanguage: 'auto', targetLanguage: 'zh' })
    send(223, 'init', { ...pair, failureOwner: 'retired', retrySpeechToneMode: '草' })
    await until(() => expect(of(223)[0]).toMatchObject({ ok: true }))
    expect(settings.speechToneMode).toBe('ww')
    expect(settings).toMatchObject({ sourceLanguage: 'auto', targetLanguage: 'zh' })
    Object.assign(settings, pair)
    Object.assign(pipeline, { captionPair: undefined })
    pipeline.emit('recognizer-failed', new Error('private host path'))
    pipeline.emit('recognizer-failed', new Error('duplicate'))
    send(224, 'stop')
    await until(() => expect(of(224)[0]).toMatchObject({ ok: true }))
    expect(notices).toEqual([{ event: 'recognizer-failed', subscription: 'tab_retry' }])
    expect(of(220)).toHaveLength(1)

    // A translation resume can arrive before the worker, using its own existing subscription.
    send(225, 'init', { ...pair, subscription: 'tab_resume', translationEnabled: true, retrySpeechToneMode: 'natural' })
    await until(() => expect(loads).toHaveLength(3))
    loads[2]({ success: true })
    await until(() => expect(of(225)[0]).toMatchObject({ ok: true }))
    expect(settings.speechToneMode).toBe('natural')
    send(226, 'release-capture', { subscription: 'tab_resume' })
    await until(() => expect(of(226)[0]).toMatchObject({ ok: true }))
    expect(pipeline.active).toBe(false)
    loads.length = 0
    Object.assign(settings, initial)

    // The capture opens at once. Its recognizer start waits for the models.
    send(1, 'init', { early: true })
    send(2, 'init')
    await until(() => expect(of(1)).toHaveLength(1))
    expect(of(1)[0]).toMatchObject({ ok: true, result: { role: 'desktop', loading: true, translationEnabled: true } })
    await until(() => expect(loads).toHaveLength(1))
    await quiet()
    expect(of(2)).toHaveLength(0)
    loads[0]({ success: true })
    await until(() => expect(of(2)[0]).toMatchObject({ ok: true, result: { role: 'desktop', glances: true } }))
    expect(of(2)[0].result).not.toHaveProperty('loading')
    expect(of(1)).toHaveLength(1)
    expect(loads).toHaveLength(1)

    // A load that fails after the first answer is reported by the second one.
    send(3, 'stop')
    await until(() => expect(of(3)[0]).toMatchObject({ ok: true }))
    pipeline.active = pipeline.running = false
    send(4, 'init', { early: true })
    send(5, 'init')
    await until(() => expect(loads).toHaveLength(2))
    loads[1]({ error: 'Recognizer missing' })
    await until(() => expect(loads).toHaveLength(3))
    loads[2]({ error: 'Recognizer missing' })
    await until(() => expect(of(5)[0]).toMatchObject({ ok: false, error: 'Recognizer missing' }))
    expect(of(4)).toHaveLength(1)

    // A translator that could not load while captions ran ends them with its reason.
    // Starting again loads it again.
    send(11, 'init')
    await until(() => expect(loads).toHaveLength(4))
    loads[3]({ success: true })
    await until(() => expect(of(11)[0]).toMatchObject({ ok: true }))
    const audio = Buffer.from(new Float32Array(1600).buffer).toString('base64')
    pipeline.emit('translator-failed', new Error('Model file is damaged'))
    send(12, 'decode', { audio })
    await until(() => expect(of(12)[0]).toMatchObject({ ok: false, error: expect.stringContaining('Model file is damaged') }))
    send(13, 'init')
    await until(() => expect(loads).toHaveLength(5))
    loads[4]({ success: true })
    await until(() => expect(of(13)[0]).toMatchObject({ ok: true }))
    send(14, 'decode', { audio })
    await until(() => expect(of(14)[0]).toMatchObject({ ok: true, result: { text: '原文' } }))
    send(140, 'decode', { audio, segment:'before:1', final:false })
    await until(() => expect(of(140)[0]).toMatchObject({ ok:true, result:{ text:'暫定' } }))
    // A failed background recognizer is not silence. A fresh init must rebuild it exactly once.
    pipeline.emit('recognizer-failed', new Error('private host path'))
    send(141, 'decode', { audio })
    await until(() => expect(of(141)[0]).toMatchObject({ ok:false, error:expect.stringContaining('recognizer stopped') }))
    expect(of(141)[0]?.error).not.toContain('private host path')
    send(142, 'init')
    await until(() => expect(loads).toHaveLength(6))
    loads[5]({ success:true })
    await until(() => expect(of(142)[0]).toMatchObject({ ok:true }))
    send(144, 'decode', { audio, segment:'after:1', final:false })
    await until(() => expect(of(144)[0]).toMatchObject({ ok:true, result:{ text:'暫定' } }))
    expect(pipeline.finalizeStreaming).not.toHaveBeenCalled()
    send(145, 'decode', { audio, segment:'after:2', final:false })
    await until(() => expect(of(145)[0]).toMatchObject({ ok:true }))
    expect(pipeline.finalizeStreaming).toHaveBeenCalledOnce()
    send(143, 'decode', { audio })
    await until(() => expect(of(143)[0]).toMatchObject({ ok:true, result:{ text:'原文' } }))
    send(146, 'decode', { audio, segment:'after:3', final:false })
    await until(() => expect(of(146)[0]).toMatchObject({ ok:true }))
    const calls = pipeline.finalizeStreaming.mock.calls.length
    pipeline.emit('recognizer-failed', new Error('recognizer stopped'))
    send(15, 'stop')
    await until(() => expect(of(15)[0]).toMatchObject({ ok: true }))
    expect(notices).toHaveLength(1) // A later legacy init has no notification owner.
    expect(pipeline.finalizeStreaming).toHaveBeenCalledTimes(calls)
    pipeline.active = pipeline.running = false
    loads.splice(3)

    // A first download, another recognizer or an older browser: answer when ready, as before.
    installed.mockReturnValue(false)
    send(6, 'init', { early: true })
    await until(() => expect(loads).toHaveLength(4))
    await quiet()
    expect(of(6)).toHaveLength(0)
    loads[3]({ error: 'Download failed' })
    await until(() => expect(of(6)[0]).toMatchObject({ ok: false, error: 'Download failed' }))
    installed.mockReturnValue(true)
    settings.sttEngine = 'whisper-local'
    send(7, 'init', { early: true })
    await until(() => expect(loads).toHaveLength(5))
    await quiet()
    expect(of(7)).toHaveLength(0)
    loads[4]({ success: true })
    await until(() => expect(of(7)[0]).toMatchObject({ ok: true, result: { role: 'desktop' } }))
  } finally {
    installed.mockRestore()
    weights.mockRestore()
    vi.mocked(store.set).mockReset()
    Reflect.deleteProperty(store, 'store')
    vi.mocked(startPipeline).mockReset().mockImplementation(async () => ({ success: true }) as never)
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('honours either translation switch, reports capability and resumes legacy decodes on fresh audio', async () => {
  const { power } = await import('./translation-power')
  const directory = mkdtempSync(join(tmpdir(), 'vl-power-'))
  const pipeline = Object.assign(new EventEmitter(), {
    running: true, active: false, stop: vi.fn(), setTranslationSuspended: vi.fn(),
    captureTranslatorFailed: false, currentConfig: { translatorEngineId: 'transcription-only' },
    transcribe: vi.fn(async () => ({ sourceText: '原文' })),
    process: vi.fn(async () => ({ sourceText: '新規', translatedText: '新譯文' }))
  })
  const settings: Record<string, unknown> = {
    sourceLanguage: 'ja', targetLanguage: 'zh', sttEngine: 'whisper-local', translationEngine: 'offline-plamo3'
  }
  vi.mocked(store.get).mockImplementation(key => settings[key] as never)
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory, 80)
  const socket = connect(companionEndpoint(directory))
  socket.setEncoding('utf8')
  const messages = new Map<number, unknown>()
  let buffer = '', id = 0
  socket.on('data', chunk => {
    buffer += chunk
    let end: number
    while ((end = buffer.indexOf('\n')) >= 0) {
      const reply = JSON.parse(buffer.slice(0, end))
      messages.set(reply.id, reply)
      buffer = buffer.slice(end + 1)
    }
  })
  const request = async (op: string, fields = {}) => {
    const n = ++id
    socket.write(JSON.stringify({ id: n, op, ...fields }) + '\n')
    await vi.waitFor(() => expect(messages.has(n)).toBe(true), { interval: 5 })
    return messages.get(n)
  }
  const audio = Buffer.alloc(640).toString('base64')
  const disabled = { ok: false, code: 'TRANSLATION_DISABLED', error: 'TRANSLATION_DISABLED' }
  const source = { ok: true, result: { text: '原文', translated: '', transcriptionOnly: true } }
  const prior = loadTextModel.mock.calls.length
  try {
    power.set(false)
    expect(await request('status')).toMatchObject({ result: { translationEnabled: false, supportsTranscriptionOnly: true } })
    expect(await request('prepare-text')).toMatchObject(disabled)
    expect(await request('translate', { text: 'テスト' })).toMatchObject(disabled)
    expect(await request('init')).toMatchObject({ ok: true, result: { translationEnabled: false } })
    expect(vi.mocked(startPipeline).mock.calls.at(-1)?.[1]).toEqual({
      sttEngineId: 'whisper-local', translatorEngineId: 'transcription-only', mode: 'cascade'
    })
    expect(await request('decode', { audio })).toMatchObject(source)
    power.set(true)
    expect(await request('decode', { audio, translationEnabled: false })).toMatchObject(source)
    expect(loadTextModel.mock.calls).toHaveLength(prior)
    expect(pipeline.process).not.toHaveBeenCalled()
    expect(await request('translate', { translationEnabled: false, text: 'テスト' })).toMatchObject(disabled)
    // The App can save a different source or target while the tab only transcribes.
    const beforeRebuild = vi.mocked(startPipeline).mock.calls.length
    Object.assign(pipeline, { captionPair: { source: 'ja', target: 'zh' } })
    for (const [sourceLanguage, targetLanguage] of [['yue', 'zh'], ['ja', 'en']]) {
      Object.assign(settings, { sourceLanguage, targetLanguage })
      expect(await request('decode', { audio })).toMatchObject({ ok: false, error: expect.stringContaining('語言已變更') })
      expect(startPipeline).toHaveBeenCalledTimes(beforeRebuild)
      expect(pipeline.process).not.toHaveBeenCalled()
    }
    Object.assign(settings, { sourceLanguage: 'ja', targetLanguage: 'zh' })
    expect(await request('decode', { audio })).toMatchObject({ result: { translated: '新譯文' } })
    expect(pipeline.transcribe).toHaveBeenCalledTimes(2)
    expect(pipeline.process).toHaveBeenCalledOnce()
    Object.assign(pipeline, { captionPair: undefined })

    pipeline.active = true
    pipeline.currentConfig = { translatorEngineId: 'plamo-3' }
    let suspended = false
    pipeline.setTranslationSuspended.mockImplementation((value: boolean) => { suspended = value })
    Object.defineProperty(pipeline, 'transcriptionOnly', { get: () => suspended })
    expect(await request('cancel-translation')).toMatchObject({ ok: true })
    expect(suspended).toBe(true)
    expect(await request('init', { translationEnabled: true })).toMatchObject({ result: { translationEnabled: true } })
    expect(suspended).toBe(false)
    expect(pipeline.process).toHaveBeenCalledOnce()

    // Neither re-init nor a legacy audio-only resume may send the next cue to
    // an old provider after a local selection, even after an unsuccessful init.
    const restart = { ok: false, error: expect.stringContaining('restart browser captions') }
    pipeline.currentConfig = { translatorEngineId: 'google-translate' }
    await request('cancel-translation')
    settings.translationEngine = 'offline-hymt3'
    expect(await request('decode', { audio, translationEnabled: false })).toMatchObject(source)
    expect(await request('decode', { audio })).toMatchObject(restart)
    expect(await request('init', { translationEnabled: true })).toMatchObject(restart)
    expect(await request('decode', { audio })).toMatchObject(restart)
    expect(suspended).toBe(true)
    expect(pipeline.process).toHaveBeenCalledOnce()
    expect(settings.translationEngine).toBe('offline-hymt3')

    // A matching policy or dedicated Cantonese route may resume unchanged.
    const beforeResume = vi.mocked(startPipeline).mock.calls.length
    policy.lockedEngine = 'plamo-3'
    pipeline.currentConfig = { translatorEngineId: 'plamo-3' }
    expect(await request('init')).toMatchObject({ ok: true })
    policy.lockedEngine = null
    await request('cancel-translation')
    expect(await request('init')).toMatchObject(restart)
    settings.targetLanguage = 'yue'
    pipeline.currentConfig = { translatorEngineId: 'hunyuan-mt-3-cantonese' }
    expect(await request('init')).toMatchObject({ ok: true })
    expect(startPipeline).toHaveBeenCalledTimes(beforeResume)
    settings.targetLanguage = 'zh'
    settings.translationEngine = 'offline-plamo3'
    pipeline.currentConfig = { translatorEngineId: 'plamo-3' }

    // A saved Apple preference can start PLaMo on a Mac without the helper.
    // Both worker re-init and legacy audio resume must compare the effective route.
    const apple = await import('../engines/translator/AppleTranslator')
    const helper = vi.spyOn(apple, 'findAppleTranslateBinary').mockReturnValue(null)
    vi.stubGlobal('process', Object.create(process, {
      platform: { value: 'darwin' }, getSystemVersion: { value: () => '26.0' }
    }))
    try {
      settings.translationEngine = 'offline-apple'
      expect(await request('init')).toMatchObject({ ok: true })
      await request('cancel-translation')
      // A later desktop switch to Japanese must not bypass the live Cantonese source check.
      Object.assign(pipeline, { captionPair: { source: 'yue', target: 'zh' } })
      expect(await request('decode', { audio })).toMatchObject({ ok: false, error: expect.stringContaining('廣東話') })
      Object.assign(pipeline, { captionPair: undefined })
      expect(await request('decode', { audio })).toMatchObject({ result: { translated: '新譯文' } })
      expect(settings.translationEngine).toBe('offline-apple')
      policy.lockedEngine = 'apple-translate'
      expect(await request('init')).toMatchObject(restart)
      policy.lockedEngine = null
      helper.mockReturnValue(process.execPath)
      expect(await request('init')).toMatchObject(restart)
      expect(suspended).toBe(true)
      expect(startPipeline).toHaveBeenCalledTimes(beforeResume)
    } finally {
      settings.translationEngine = 'offline-plamo3'
      policy.lockedEngine = null
      vi.unstubAllGlobals()
      helper.mockRestore()
    }

    // A cancelled startup may still own a failed model. Keep transcription
    // available and rebuild once when translation is actually requested.
    for (const resume of ['init', 'decode']) {
      const starts = vi.mocked(startPipeline).mock.calls.length
      expect(await request('cancel-translation')).toMatchObject({ ok: true })
      pipeline.captureTranslatorFailed = true
      expect(await request('decode', { audio, translationEnabled:false })).toMatchObject(source)
      expect(startPipeline).toHaveBeenCalledTimes(starts)
      vi.mocked(startPipeline).mockImplementationOnce(async () => {
        pipeline.captureTranslatorFailed = false
        pipeline.setTranslationSuspended(false)
        return { success: true, guidedCaptions: false, prepareTranslation: true }
      })
      expect(await request(resume, resume === 'decode' ? { audio } : {})).toMatchObject({ ok: true })
      expect(startPipeline).toHaveBeenCalledTimes(starts + 1)
      expect(await request('decode', { audio })).toMatchObject({ result: { translated: '新譯文' } })
      expect(startPipeline).toHaveBeenCalledTimes(starts + 1)
    }
    pipeline.active = false

    // A non-cooperative provider can complete after cancellation. Neither a
    // queued operation, a duplicate nor the late result may survive the turn.
    for (const via of ['browser', 'desktop']) {
      const before = textInference.mock.calls.length
      let release: ((s: string) => void) | undefined
      textInference.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
      const first = request('translate', { text: '画面を開く' })
      await vi.waitFor(() => expect(release).toBeTypeOf('function'), { interval: 5 })
      const queued = request('translate', { text: '入力を待っています' })
      const duplicate = request('translate', { text: '入力を待っています' })
      try {
        if (via === 'browser') {
          expect(await request('cancel-translation')).toMatchObject({ ok: true, result: { cancelled: true } })
          expect(power.enabled).toBe(true)
        } else {
          // A socket data event has to reach the scheduler before toggling.
          await new Promise(resolve => setTimeout(resolve, 20))
          power.set(false)
          power.set(true)
        }
      } finally {
        release?.('過期的譯文')
      }
      for (const reply of await Promise.all([first, queued, duplicate])) expect(reply).toMatchObject(disabled)
      expect(textInference.mock.calls).toHaveLength(before + 1)
      expect(await request('status')).toMatchObject({ result: { translationEnabled: true } })
      expect(await request('translate', { text: '新しい文章' })).toMatchObject({ ok: true })
      expect(textInference.mock.calls).toHaveLength(before + 2)
    }
  } finally {
    policy.lockedEngine = null
    power.set(true)
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})


it('returns read-only status without using a model slot, even at capacity or during cancellation', async () => {
  const { power } = await import('./translation-power')
  const directory = mkdtempSync(join(tmpdir(), 'vl-status-'))
  const pipeline = Object.assign(new EventEmitter(), { active: false, running: true, stop: vi.fn() })
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory)
  const socket = connect(companionEndpoint(directory))
  socket.setEncoding('utf8')
  const messages = new Map<number, unknown>()
  let buffer = ''
  socket.on('data', chunk => {
    buffer += chunk
    let end: number
    while ((end = buffer.indexOf('\n')) >= 0) {
      const reply = JSON.parse(buffer.slice(0, end))
      messages.set(reply.id, reply)
      buffer = buffer.slice(end + 1)
    }
  })
  const send = (id: number, op: string, text?: string): void => {
    socket.write(JSON.stringify({ id, op, text }) + '\n')
  }
  const reply = async (id: number): Promise<unknown> => {
    await vi.waitFor(() => expect(messages.has(id)).toBe(true), { interval: 5 })
    return messages.get(id)
  }
  const prior = loadTextModel.mock.calls.length
  let release: ((value: string) => void) | undefined
  try {
    power.set(false)
    send(0, 'status')
    expect(await reply(0)).toMatchObject({ ok: true, result: { translationEnabled: false, captureActive: false } })
    expect(loadTextModel.mock.calls).toHaveLength(prior)
    power.set(true)
    textInference.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    send(1, 'translate', '最初の文')
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    for (let id = 2; id <= 12; id++) send(id, 'status')
    send(13, 'translate', '二番目の文')
    // Eleven polls do not occupy the eleven remaining translation slots.
    for (let id = 14; id <= 23; id++) send(id, 'translate', '別の文' + id)
    send(24, 'translate', '超過')
    send(25, 'status')
    expect(await reply(24)).toMatchObject({ ok: false, error: 'Desktop queue is full; please retry' })
    for (const id of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 25]) {
      expect(await reply(id)).toMatchObject({ ok: true, result: { translationEnabled: true, supportsTranscriptionOnly: true } })
    }
    for (let id = 13; id <= 23; id++) expect(messages.has(id)).toBe(false)
    send(26, 'cancel-translation')
    expect(await reply(26)).toMatchObject({ ok: true, result: { cancelled: true } })
    power.set(false)
    send(27, 'status')
    send(28, 'translate', '翻訳しない')
    expect(await reply(27)).toMatchObject({ ok: true, result: { translationEnabled: false } })
    expect(await reply(28)).toMatchObject({ ok: false, code: 'TRANSLATION_DISABLED' })
    release?.('遅れた文')
    for (const id of [1, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]) {
      expect(await reply(id)).toMatchObject({ ok: false, code: 'TRANSLATION_DISABLED' })
    }
    expect(socket.destroyed).toBe(false)
  } finally {
    release?.('遅れた文')
    power.set(true)
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('tells one App, model and set of terms from another without naming them, and says when they change', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-companion-'))
  const settings: Record<string, unknown> = { translationEngine: 'offline-plamo3', glossaryTerms: [] }
  const listeners = new Map<string, () => void>()
  const read = vi.fn(() => ({ ...settings }))
  Object.defineProperty(store, 'store', { get: read, configurable: true })
  vi.mocked(store.get).mockImplementation(key => settings[key] as never)
  Object.assign(store, { onDidChange: (key: string, changed: () => void) => { listeners.set(key, changed); return () => listeners.delete(key) } })
  const pipeline = Object.assign(new EventEmitter(), { active: false, running: true, stop: vi.fn(async () => {}) })
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory)
  const messages: Array<{ id?: number; event?: string; result?: { texts?: string } }> = []
  const open = () => {
    const socket = connect(companionEndpoint(directory))
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('data', data => {
      buffer += data
      let newline: number
      while ((newline = buffer.indexOf('\n')) >= 0) { messages.push(JSON.parse(buffer.slice(0, newline))); buffer = buffer.slice(newline + 1) }
    })
    return socket
  }
  let id = 0
  const texts = async (socket: ReturnType<typeof open>): Promise<string | undefined> => {
    const mine = ++id
    read.mockClear()
    vi.mocked(store.get).mockClear()
    socket.write(JSON.stringify({ id: mine, op: 'prepare-text', launch: false }) + '\n')
    await vi.waitFor(() => expect(messages.some(m => m.id === mine)).toBe(true))
    expect(read).toHaveBeenCalledOnce()
    expect(vi.mocked(store.get).mock.calls.filter(([key]) => ['translationEngine', 'slmKvCacheQuant',
      'draftTranslationEngine', 'glossaryTerms', 'orgGlossaryTerms'].includes(String(key)))).toHaveLength(0)
    return messages.find(m => m.id === mine)?.result?.texts
  }
  let socket = open()
  try {
    const first = await texts(socket)
    expect(first).toMatch(/^[0-9a-f]{16}$/)
    settings.glossaryTerms = [{ source: 'Lumen', target: '流明' }]
    listeners.get('glossaryTerms')?.()
    await vi.waitFor(() => expect(messages.some(m => m.event === 'translator-changed')).toBe(true))
    const second = await texts(socket)
    expect(second).toMatch(/^[0-9a-f]{16}$/)
    expect(second).not.toBe(first)
    socket.destroy()
    await vi.waitFor(() => expect(listeners.size).toBe(0))
    // The next connection recognizes the same settings again.
    socket = open()
    expect(await texts(socket)).toBe(second)
    settings.glossaryTerms = []
    expect(await texts(socket)).toBe(first)
    for (const [key, value] of Object.entries({ slmKvCacheQuant: false, draftTranslationEngine: 'offline-hymt3',
      orgGlossaryTerms: [{ source: 'audio', target: '聲音' }], translationEngine: 'offline-hymt2' })) {
      const saved = settings[key]
      settings[key] = value
      expect(await texts(socket)).not.toBe(first)
      settings[key] = saved
      expect(await texts(socket)).toBe(first)
    }
  } finally {
    Reflect.deleteProperty(store, 'store')
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    vi.mocked(store.get).mockReset()
    delete (store as { onDidChange?: unknown }).onDidChange
    rmSync(directory, { recursive: true, force: true })
  }
})
