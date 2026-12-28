import { it, expect, vi } from 'vitest'
import { EventEmitter } from 'events'
import { connect } from 'net'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { companionEndpoint, startExtensionCompanion } from './extension-companion'
import type { AppContext } from './app-context'
import { store } from './store'
import { startPipeline } from './ipc/pipeline-ipc'

vi.mock('./store', () => ({ store: { get: vi.fn() } }))
vi.mock('./ipc/pipeline-ipc', () => ({ startPipeline: vi.fn(async () => ({ success: true })) }))
const textInference = vi.hoisted(() => vi.fn(async () => 'こんにちは'))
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
  const openSettings = vi.fn()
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
  } finally {
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('shares App system captions with matching languages and leaves App ownership on detach', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-mirror-'))
  const pipeline = Object.assign(new EventEmitter(), { active: true, running: true,
    sessionStartTime: 100, stop: vi.fn(async () => {}), process: vi.fn() })
  const ctx = { pipeline, pipelineInputOwner: 'app', pipelineStarting: true } as unknown as AppContext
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
    const preferences: Record<string, string> = { audioSource: 'microphone', sourceLanguage: 'ja', targetLanguage: 'zh' }
    vi.mocked(store.get).mockImplementation(key => preferences[String(key)] as never)
    request({ id: 2, ...selection })
    await vi.waitFor(() => expect(messages[1]).toMatchObject({ id: 2, result: { role: 'incompatible', reason: 'audio-source' } }))
    preferences.audioSource = 'system'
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
    expect(pipeline.stop).not.toHaveBeenCalled()
    expect(pipeline.process).not.toHaveBeenCalled()
  } finally {
    vi.mocked(store.get).mockReset()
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
  try {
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
  } finally {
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

it('honours either translation switch, reports capability and resumes legacy decodes on fresh audio', async () => {
  const { power } = await import('./translation-power')
  const directory = mkdtempSync(join(tmpdir(), 'vl-power-'))
  const pipeline = Object.assign(new EventEmitter(), {
    running: true, active: false, stop: vi.fn(), setTranslationSuspended: vi.fn(),
    currentConfig: { translatorEngineId: 'transcription-only' },
    transcribe: vi.fn(async () => ({ sourceText: '原文' })),
    process: vi.fn(async () => ({ sourceText: '新規', translatedText: '新譯文' }))
  })
  vi.mocked(store.get).mockImplementation(key => ({
    sttEngine: 'whisper-local', translationEngine: 'offline-plamo3'
  } as Record<string, unknown>)[key] as never)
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
    expect(await request('decode', { audio })).toMatchObject({ result: { translated: '新譯文' } })
    expect(pipeline.transcribe).toHaveBeenCalledTimes(2)
    expect(pipeline.process).toHaveBeenCalledOnce()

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
