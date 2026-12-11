import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'events'
import { connect } from 'net'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { captureInput } from './capture-input'
import { companionEndpoint, sameUtterance, startExtensionCompanion } from './extension-companion'
import type { AppContext } from './app-context'
import { createTranslationSwitch } from './translation-switch'
import { ExtensionSystemCapture } from './extension-system-capture'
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

it('starts App system audio for the extension, shares its captions, and stops only that capture', async () => {
  // Arrange
  const directory = mkdtempSync(join(tmpdir(), 'jtl-system-'))
  const pipeline = Object.assign(new EventEmitter(), { active: false, running: false, sessionStartTime: null as number | null,
    stop: vi.fn(async () => {}), process: vi.fn() })
  const contents = Object.assign(new EventEmitter(), {
    isLoading: () => false, isDestroyed: () => false, setBackgroundThrottling: vi.fn(),
    send: vi.fn((channel: string, action: string) => {
      if (channel !== 'shortcut-action') return
      // The App renderer starts and stops its own system capture.
      pipeline.active = pipeline.running = action === 'toggle-capture-start'
      pipeline.sessionStartTime = pipeline.active ? 100 : null
      if (!pipeline.active) pipeline.emit('state-change', 'idle')
    })
  })
  const window = { webContents: contents, isDestroyed: () => false }
  const overlay = { visible: true, isDestroyed: () => false, isVisible: () => overlay.visible,
    hide: vi.fn(() => { overlay.visible = false }), showInactive: vi.fn(() => { overlay.visible = true }) }
  const ctx = { pipeline, mainWindow: null, subtitleWindow: overlay, pipelineInputOwner: 'app' } as unknown as AppContext
  ctx.openDesktopRenderer = vi.fn(() => { ctx.mainWindow = window as never; return window as never })
  const preferences: Record<string, string> = { audioSource: 'microphone', sourceLanguage: 'ja', targetLanguage: 'zh' }
  vi.mocked(store.get).mockImplementation(key => preferences[String(key)] as never)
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
  const fields = { subscription: 'yt-tab', sourceLanguage: 'ja', targetLanguage: 'zh' }
  try {
    // Act + Assert: the App must be set to system audio first.
    request({ id: 1, op: 'system-capture', action: 'start', ...fields })
    await vi.waitFor(() => expect(messages[0]).toMatchObject({ id: 1, ok: true, result: { role: 'incompatible', reason: 'audio-source' } }))
    expect(contents.send).not.toHaveBeenCalled()
    preferences.audioSource = 'system'
    request({ id: 2, op: 'system-capture', action: 'start', ...fields, targetLanguage: 'en' })
    await vi.waitFor(() => expect(messages[1]).toMatchObject({ id: 2, result: { role: 'incompatible', reason: 'language' } }))
    request({ id: 3, op: 'system-capture', action: 'start', ...fields })
    await vi.waitFor(() => expect(messages[2]).toMatchObject({ id: 3, ok: true, result: { role: 'system', started: true } }))
    expect(contents.send).toHaveBeenCalledWith('shortcut-action', 'toggle-capture-start')
    expect(overlay.visible).toBe(false)
    expect(ctx.extensionSystemCapture).toBe(true)
    // The extension then joins through the existing shared-caption path.
    request({ id: 4, op: 'browser-claim', ...fields })
    await vi.waitFor(() => expect(messages[3]).toMatchObject({ id: 4, result: { role: 'shared', subscription: 'yt-tab' } }))
    pipeline.emit('result', { sourceText: 'こんにちは', translatedText: '你好。', sourceLanguage: 'ja', targetLanguage: 'zh', timestamp: 5 })
    await vi.waitFor(() => expect(messages[4]).toMatchObject({ event: 'shared-caption', subscription: 'yt-tab', result: { translated: '你好。' } }))
    request({ id: 5, op: 'release-capture', subscription: 'yt-tab' })
    request({ id: 6, op: 'system-capture', action: 'stop', subscription: 'yt-tab' })
    await vi.waitFor(() => expect(messages.find(m => m.id === 6)).toMatchObject({ ok: true, result: { stopped: true } }))
    expect(contents.send).toHaveBeenLastCalledWith('shortcut-action', 'toggle-capture-stop')
    expect(overlay.visible).toBe(false)  // Nothing captures any more: translation is off.
    expect(ctx.extensionSystemCapture).toBe(false)
    // A capture the user started in the App is shared but never stopped by the extension.
    contents.send('shortcut-action', 'toggle-capture-start')
    contents.send.mockClear()
    request({ id: 7, op: 'system-capture', action: 'start', ...fields })
    await vi.waitFor(() => expect(messages.find(m => m.id === 7)).toMatchObject({ result: { role: 'system', started: false } }))
    request({ id: 8, op: 'system-capture', action: 'stop', subscription: 'yt-tab' })
    await vi.waitFor(() => expect(messages.find(m => m.id === 8)).toMatchObject({ result: { stopped: false } }))
    expect(contents.send).not.toHaveBeenCalled()
    expect(pipeline.active).toBe(true)
    expect(pipeline.stop).not.toHaveBeenCalled()
  } finally {
    vi.mocked(store.get).mockReset()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('stops App system audio it started when the browser disconnects', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-system-close-'))
  const pipeline = Object.assign(new EventEmitter(), { active: false, running: false, stop: vi.fn(async () => {}) })
  const contents = Object.assign(new EventEmitter(), {
    isLoading: () => false, isDestroyed: () => false, setBackgroundThrottling: vi.fn(),
    send: vi.fn((channel: string, action: string) => {
      if (channel !== 'shortcut-action') return
      pipeline.active = action === 'toggle-capture-start'
    })
  })
  const window = { webContents: contents, isDestroyed: () => false }
  const ctx = { pipeline, mainWindow: null, subtitleWindow: null } as unknown as AppContext
  ctx.openDesktopRenderer = vi.fn(() => { ctx.mainWindow = window as never; return window as never })
  vi.mocked(store.get).mockImplementation(key => ({ audioSource: 'system', sourceLanguage: 'ja', targetLanguage: 'zh' } as Record<string, string>)[String(key)] as never)
  const server = await startExtensionCompanion(ctx, directory)
  const socket = connect(companionEndpoint(directory))
  socket.setEncoding('utf8')
  let replies = ''
  socket.on('data', data => { replies += data })
  try {
    socket.write(JSON.stringify({ id: 1, op: 'system-capture', action: 'start', subscription: 'yt-tab', sourceLanguage: 'ja', targetLanguage: 'zh' }) + '\n')
    await vi.waitFor(() => expect(replies).toContain('"started":true'))
    socket.destroy()
    await vi.waitFor(() => expect(contents.send).toHaveBeenLastCalledWith('shortcut-action', 'toggle-capture-stop'))
    expect(pipeline.active).toBe(false)
  } finally {
    vi.mocked(store.get).mockReset()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('applies stream names only to the browser\'s live session and clears them on release, stop and disconnect', async () => {
  // Arrange: the extension shares App system audio, as in fullscreen mode.
  const directory = mkdtempSync(join(tmpdir(), 'jtl-stream-terms-'))
  const sessionGlossary = vi.fn()
  const pipeline = Object.assign(new EventEmitter(), { active: false, running: false, sessionStartTime: null as number | null,
    stop: vi.fn(async () => {}), process: vi.fn(), setSessionGlossary: sessionGlossary })
  const contents = Object.assign(new EventEmitter(), {
    isLoading: () => false, isDestroyed: () => false, setBackgroundThrottling: vi.fn(),
    send: vi.fn((channel: string, action: string) => {
      if (channel !== 'shortcut-action') return
      pipeline.active = pipeline.running = action === 'toggle-capture-start'
      pipeline.sessionStartTime = pipeline.active ? 100 : null
      if (!pipeline.active) pipeline.emit('state-change', 'idle')
    })
  })
  const window = { webContents: contents, isDestroyed: () => false }
  const ctx = { pipeline, mainWindow: null, subtitleWindow: null, pipelineInputOwner: 'app' } as unknown as AppContext
  ctx.openDesktopRenderer = vi.fn(() => { ctx.mainWindow = window as never; return window as never })
  vi.mocked(store.get).mockImplementation(key => ({ audioSource: 'system', sourceLanguage: 'ja', targetLanguage: 'zh' } as Record<string, string>)[String(key)] as never)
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
  const reply = async (id: number): Promise<Record<string, unknown>> => {
    await vi.waitFor(() => expect(messages.find(m => m.id === id)).toBeDefined())
    return messages.find(m => m.id === id)!
  }
  const fields = { subscription: 'yt-tab', sourceLanguage: 'ja', targetLanguage: 'zh' }
  const yuno = [{ source: '千石ユノ', target: '千石ユノ' }, { source: 'ネオポルテ', target: 'ネオポルテ' }]
  try {
    // Act + Assert: names before the browser joins a session are ignored.
    request({ id: 1, op: 'stream-terms', subscription: 'yt-tab', terms: yuno })
    expect(await reply(1)).toMatchObject({ ok: true, result: { applied: 0 } })
    expect(sessionGlossary).not.toHaveBeenCalled()
    request({ id: 2, op: 'system-capture', action: 'start', ...fields })
    await reply(2)
    request({ id: 3, op: 'browser-claim', ...fields })
    expect(await reply(3)).toMatchObject({ result: { role: 'shared' } })
    request({ id: 4, op: 'stream-terms', subscription: 'other-tab', terms: yuno })
    expect(await reply(4)).toMatchObject({ result: { applied: 0 } })
    request({ id: 5, op: 'stream-terms', subscription: 'yt-tab', terms: [...yuno, { source: 'bad\nname', target: 'x' }] })
    expect(await reply(5)).toMatchObject({ result: { applied: 2 } })
    expect(sessionGlossary).toHaveBeenLastCalledWith(yuno)
    // Releasing the session clears them.
    request({ id: 6, op: 'release-capture', subscription: 'yt-tab' })
    await reply(6)
    expect(sessionGlossary).toHaveBeenLastCalledWith([])
    // A new stream in a new session, then system audio stops.
    request({ id: 7, op: 'browser-claim', ...fields })
    await reply(7)
    request({ id: 8, op: 'stream-terms', subscription: 'yt-tab', terms: [{ source: '宝鐘マリン', target: '宝鐘マリン' }] })
    await reply(8)
    expect(sessionGlossary).toHaveBeenLastCalledWith([{ source: '宝鐘マリン', target: '宝鐘マリン' }])
    request({ id: 9, op: 'system-capture', action: 'stop', subscription: 'yt-tab' })
    await reply(9)
    expect(sessionGlossary).toHaveBeenLastCalledWith([])
    // Names applied, then Chrome disconnects.
    request({ id: 10, op: 'system-capture', action: 'start', ...fields })
    await reply(10)
    request({ id: 11, op: 'browser-claim', ...fields })
    await reply(11)
    request({ id: 12, op: 'stream-terms', subscription: 'yt-tab', terms: yuno })
    await reply(12)
    const calls = sessionGlossary.mock.calls.length
    socket.destroy()
    await vi.waitFor(() => expect(sessionGlossary.mock.calls.length).toBe(calls + 1))
    expect(sessionGlossary).toHaveBeenLastCalledWith([])
  } finally {
    vi.mocked(store.get).mockReset()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it('recognizes a live caption and its final as one utterance', () => {
  expect(sameUtterance('今日はね、みんなと', '今日はね、みんなとゲームします。')).toBe(true)
  expect(sameUtterance('次はマリオカート', '今日はゲームします。')).toBe(false)
  expect(sameUtterance('', '今日は')).toBe(false)
})

it('forwards the App\'s live captions to a browser sharing system audio, newest only, and drops one its final finished', async () => {
  // Arrange
  const directory = mkdtempSync(join(tmpdir(), 'jtl-shared-interim-'))
  const pipeline = Object.assign(new EventEmitter(), { active: false, running: false, sessionStartTime: null as number | null,
    stop: vi.fn(async () => {}), process: vi.fn(), setSessionGlossary: vi.fn() })
  const contents = Object.assign(new EventEmitter(), {
    isLoading: () => false, isDestroyed: () => false, setBackgroundThrottling: vi.fn(),
    send: vi.fn((channel: string, action: string) => {
      if (channel !== 'shortcut-action') return
      pipeline.active = pipeline.running = action === 'toggle-capture-start'
      pipeline.sessionStartTime = pipeline.active ? 100 : null
    })
  })
  const window = { webContents: contents, isDestroyed: () => false }
  const ctx = { pipeline, mainWindow: null, subtitleWindow: null, pipelineInputOwner: 'app' } as unknown as AppContext
  ctx.openDesktopRenderer = vi.fn(() => { ctx.mainWindow = window as never; return window as never })
  vi.mocked(store.get).mockImplementation(key => ({ audioSource: 'system', sourceLanguage: 'ja', targetLanguage: 'zh' } as Record<string, string>)[String(key)] as never)
  const server = await startExtensionCompanion(ctx, directory)
  const socket = connect(companionEndpoint(directory))
  let buffer = ''
  const messages: Array<Record<string, any>> = []
  socket.setEncoding('utf8')
  socket.on('data', data => {
    buffer += data
    let end: number
    while ((end = buffer.indexOf('\n')) >= 0) { messages.push(JSON.parse(buffer.slice(0, end))); buffer = buffer.slice(end + 1) }
  })
  const request = (message: object): void => { socket.write(JSON.stringify(message) + '\n') }
  const fields = { subscription: 'yt-tab', sourceLanguage: 'ja', targetLanguage: 'zh' }
  const interim = (sourceText: string, translatedText: string): void => {
    pipeline.emit('interim-result', { sourceText, translatedText, sourceLanguage: 'ja', targetLanguage: 'zh', timestamp: Date.now(), isInterim: true })
  }
  const live = (): Array<Record<string, any>> => messages.filter(m => m.event === 'shared-caption' && m.result.interim)
  try {
    request({ id: 1, op: 'system-capture', action: 'start', ...fields })
    request({ id: 2, op: 'browser-claim', ...fields })
    await vi.waitFor(() => expect(messages.find(m => m.id === 2)).toMatchObject({ result: { role: 'shared' } }))
    // Act: three quick updates become one message with the newest text.
    interim('今日は', '')
    interim('今日はね', '今天')
    interim('今日はね、みんなと', '今天和大家')
    await vi.waitFor(() => expect(live()).toHaveLength(1))
    expect(live()[0]).toMatchObject({ subscription: 'yt-tab', result: { text: '今日はね、みんなと', translated: '今天和大家', interim: true } })
    // A pending live caption of a sentence that just finished is not sent after its final.
    interim('今日はね、みんなとゲーム', '今天和大家玩')
    pipeline.emit('result', { sourceText: '今日はね、みんなとゲームします。', translatedText: '今天要和大家玩遊戲。', sourceLanguage: 'ja', targetLanguage: 'zh', timestamp: 5 })
    await vi.waitFor(() => expect(messages.some(m => m.event === 'shared-caption' && !m.result.interim)).toBe(true))
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(live()).toHaveLength(1)
    // The next sentence's live caption still goes through.
    interim('次はマリオカート', '接下來是瑪利歐賽車')
    await vi.waitFor(() => expect(live()).toHaveLength(2))
  } finally {
    vi.mocked(store.get).mockReset()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

it.each(['plamo-3', 'hunyuan-mt-2', 'hunyuan-mt-15'])('sends a shared browser each recognized sentence before its translation, with any translator (%s)', async translatorEngineId => {
  // Arrange: system audio shared with a browser; the translator only matters for the App.
  const directory = mkdtempSync(join(tmpdir(), 'jtl-shared-source-'))
  const pipeline = Object.assign(new EventEmitter(), { active: false, running: false, sessionStartTime: null as number | null,
    stop: vi.fn(async () => {}), process: vi.fn(), setSessionGlossary: vi.fn() })
  const contents = Object.assign(new EventEmitter(), {
    isLoading: () => false, isDestroyed: () => false, setBackgroundThrottling: vi.fn(),
    send: vi.fn((channel: string, action: string) => {
      if (channel !== 'shortcut-action') return
      pipeline.active = pipeline.running = action === 'toggle-capture-start'
      pipeline.sessionStartTime = pipeline.active ? 100 : null
    })
  })
  const window = { webContents: contents, isDestroyed: () => false }
  const ctx = { pipeline, mainWindow: null, subtitleWindow: null, pipelineInputOwner: 'app' } as unknown as AppContext
  ctx.openDesktopRenderer = vi.fn(() => { ctx.mainWindow = window as never; return window as never })
  vi.mocked(store.get).mockImplementation(key => ({ audioSource: 'system', sourceLanguage: 'ja', targetLanguage: 'zh', translatorEngineId } as Record<string, string>)[String(key)] as never)
  const server = await startExtensionCompanion(ctx, directory)
  const socket = connect(companionEndpoint(directory))
  let buffer = ''
  const messages: Array<Record<string, any>> = []
  socket.setEncoding('utf8')
  socket.on('data', data => {
    buffer += data
    let end: number
    while ((end = buffer.indexOf('\n')) >= 0) { messages.push(JSON.parse(buffer.slice(0, end))); buffer = buffer.slice(end + 1) }
  })
  const request = (message: object): void => { socket.write(JSON.stringify(message) + '\n') }
  const fields = { subscription: 'yt-tab', sourceLanguage: 'ja', targetLanguage: 'zh' }
  const live = (): Array<Record<string, any>> => messages.filter(m => m.event === 'shared-caption' && m.result.interim)
  try {
    request({ id: 1, op: 'system-capture', action: 'start', ...fields })
    request({ id: 2, op: 'browser-claim', ...fields })
    await vi.waitFor(() => expect(messages.find(m => m.id === 2)).toMatchObject({ result: { role: 'shared' } }))
    // Act: a slow local model is still translating the recognized sentence.
    pipeline.emit('source-result', '今日はみんなとゲームします。')
    // Assert: the browser hears the source at once, in the session's languages.
    await vi.waitFor(() => expect(live()).toHaveLength(1))
    expect(live()[0]).toMatchObject({ subscription: 'yt-tab',
      result: { text: '今日はみんなとゲームします。', translated: '', interim: true, sourceLanguage: 'ja', targetLanguage: 'zh' } })
    // A fast translator's final arrives first: the source line is not sent after it.
    pipeline.emit('source-result', '次はマリオカート。')
    pipeline.emit('result', { sourceText: '次はマリオカート。', translatedText: '接下來是瑪利歐賽車。', sourceLanguage: 'ja', targetLanguage: 'zh', timestamp: 5 })
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(live()).toHaveLength(1)
  } finally {
    vi.mocked(store.get).mockReset()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})

async function companionWithBrowser(appStarted: boolean, browserGoneGraceMs?: number) {
  const directory = mkdtempSync(join(tmpdir(), 'jtl-floating-'))
  const pipeline = Object.assign(new EventEmitter(), { active: appStarted, running: appStarted, sessionStartTime: appStarted ? 100 as number | null : null,
    stop: vi.fn(async () => {}), process: vi.fn(), setSessionGlossary: vi.fn() })
  const rendererSent: Array<[string, unknown]> = []
  const actions: string[] = []
  const contents = Object.assign(new EventEmitter(), {
    isLoading: () => false, isDestroyed: () => false, setBackgroundThrottling: vi.fn(),
    send: vi.fn((channel: string, action: string) => {
      if (channel !== 'shortcut-action') { rendererSent.push([channel, action]); return }
      actions.push(action)
      pipeline.active = pipeline.running = action === 'toggle-capture-start'
      pipeline.sessionStartTime = pipeline.active ? 100 : null
      pipeline.emit('state-change', pipeline.active ? 'running' : 'idle')
    })
  })
  const window = { webContents: contents, isDestroyed: () => false }
  const overlay = { visible: true, isVisible: () => overlay.visible, isDestroyed: () => false,
    hide: vi.fn(() => { overlay.visible = false }), showInactive: vi.fn(() => { overlay.visible = true }) }
  const ctx = { pipeline, mainWindow: appStarted ? window : null, subtitleWindow: overlay, pipelineInputOwner: 'app' } as unknown as AppContext
  ctx.openDesktopRenderer = vi.fn(() => { ctx.mainWindow = window as never; return window as never })
  ctx.setTranslation = createTranslationSwitch(ctx, new ExtensionSystemCapture(ctx, async () => {}, () => 0))
  vi.mocked(store.get).mockImplementation(key => ({ audioSource: 'system', sourceLanguage: 'ja', targetLanguage: 'zh' } as Record<string, string>)[String(key)] as never)
  const server = await startExtensionCompanion(ctx, directory, undefined, browserGoneGraceMs)
  const socket = connect(companionEndpoint(directory))
  let buffer = ''
  const messages: Array<Record<string, any>> = []
  socket.setEncoding('utf8')
  socket.on('data', data => {
    buffer += data
    let end: number
    while ((end = buffer.indexOf('\n')) >= 0) { messages.push(JSON.parse(buffer.slice(0, end))); buffer = buffer.slice(end + 1) }
  })
  const request = (message: object): void => { socket.write(JSON.stringify(message) + '\n') }
  const speak = (sourceText: string, translatedText: string): void => {
    pipeline.emit('source-result', sourceText)
    pipeline.emit('interim-result', { sourceText, translatedText: '', sourceLanguage: 'ja', targetLanguage: 'zh', timestamp: Date.now(), isInterim: true })
    pipeline.emit('result', { sourceText, translatedText, sourceLanguage: 'ja', targetLanguage: 'zh', timestamp: Date.now() })
  }
  const close = async (): Promise<void> => {
    vi.mocked(store.get).mockReset()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
  return { ctx, pipeline, overlay, actions, messages, rendererSent, request, speak, close, socketDestroy: (): void => { socket.destroy() },
    shared: () => messages.filter(m => m.event === 'shared-caption') }
}

it('keeps a capture started in the App on its floating window while Chrome with YouTube is merely connected', async () => {
  // Arrange: radio captions started in the App; the extension on a YouTube page talks to the App but never claims captions.
  const app = await companionWithBrowser(true)
  try {
    app.request({ id: 1, op: 'status', launch: false })
    app.request({ id: 2, op: 'stream-terms', subscription: 'yt-tab', terms: [{ source: '千石ユノ', target: '千石ユノ' }], launch: false })
    await vi.waitFor(() => expect(app.messages.find(m => m.id === 2)).toBeTruthy())
    // Act
    app.speak('今日はいい天気ですね。', '今天天氣真好。')
    await new Promise(resolve => setTimeout(resolve, 300))
    // Assert: nothing reaches the browser; the floating window keeps the captions.
    expect(app.shared()).toEqual([])
    expect(app.messages.find(m => m.id === 2)?.result).toEqual({ applied: 0 })
    expect(app.pipeline.setSessionGlossary).not.toHaveBeenCalled()
    expect(app.ctx.extensionConnected).toBeFalsy()
    expect(app.overlay.hide).not.toHaveBeenCalled()
    expect(app.ctx.showDesktopCaptions?.()).toBe(false)
    expect(app.actions).toEqual([])
  } finally { await app.close() }
})

it('shows captions in Chrome only for capture started there, and hands them back to the floating window on request', async () => {
  // Arrange: Desktop System Audio started from the YouTube gear.
  const app = await companionWithBrowser(false)
  const fields = { subscription: 'yt-tab', sourceLanguage: 'ja', targetLanguage: 'zh' }
  try {
    app.request({ id: 1, op: 'system-capture', action: 'start', ...fields })
    app.request({ id: 2, op: 'browser-claim', ...fields })
    await vi.waitFor(() => expect(app.messages.find(m => m.id === 2)).toMatchObject({ result: { role: 'shared' } }))
    expect(app.overlay.visible).toBe(false)
    app.speak('一つ目です。', '第一句。')
    await vi.waitFor(() => expect(app.shared().some(m => !m.result.interim)).toBe(true))
    // Act: the viewer switches to the App's floating window.
    expect(app.ctx.showDesktopCaptions?.()).toBe(true)
    // Assert: Chrome is told why its share ended, and no longer receives captions.
    await vi.waitFor(() => expect(app.messages.find(m => m.event === 'shared-ended')).toMatchObject({ subscription: 'yt-tab', reason: 'desktop-window' }))
    const forwarded = app.shared().length
    app.speak('二つ目です。', '第二句。')
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(app.shared()).toHaveLength(forwarded)
    expect(app.overlay.visible).toBe(true)
    // Chrome's own stop afterwards leaves the App capturing.
    app.request({ id: 3, op: 'system-capture', action: 'stop', subscription: 'yt-tab' })
    await vi.waitFor(() => expect(app.messages.find(m => m.id === 3)?.result).toEqual({ stopped: false }))
    expect(app.pipeline.active).toBe(true)
    expect(app.actions).toEqual(['toggle-capture-start'])
  } finally { await app.close() }
})

it.each(['shortcut', 'chrome-stop', 'disconnect'] as const)('hides the floating window while Chrome shows an App-started capture, and brings it back (%s)', async ending => {
  // Arrange: radio captions in the App's floating window, then Start pressed on YouTube.
  const app = await companionWithBrowser(true)
  const fields = { subscription: 'yt-tab', sourceLanguage: 'ja', targetLanguage: 'zh' }
  try {
    app.request({ id: 1, op: 'system-capture', action: 'start', ...fields })
    app.request({ id: 2, op: 'browser-claim', ...fields })
    await vi.waitFor(() => expect(app.messages.find(m => m.id === 2)).toMatchObject({ result: { role: 'shared' } }))
    // Assert: one overlay on screen, Chrome's.
    expect(app.messages.find(m => m.id === 1)?.result).toEqual({ role: 'system', started: false })
    expect(app.overlay.visible).toBe(false)
    expect(app.ctx.browserShowsCaptions).toBe(true)
    // Act
    if (ending === 'shortcut') expect(app.ctx.showDesktopCaptions?.()).toBe(true)
    else if (ending === 'chrome-stop') app.request({ id: 3, op: 'release-capture', subscription: 'yt-tab', launch: false })
    else app.socketDestroy()
    // Assert: the floating window is back and capture never stopped.
    await vi.waitFor(() => expect(app.overlay.visible).toBe(true))
    expect(app.ctx.browserShowsCaptions).toBe(false)
    expect(app.pipeline.active).toBe(true)
    expect(app.actions).toEqual([])
    if (ending === 'shortcut') await vi.waitFor(() => expect(app.messages.find(m => m.event === 'shared-ended')).toMatchObject({ reason: 'desktop-window' }))
  } finally { await app.close() }
})

it('shows the floating window when Chrome stops showing captions while the App keeps capturing', async () => {
  // Arrange: translation on, floating window not shown yet, YouTube CC showing.
  const app = await companionWithBrowser(true)
  app.overlay.visible = false
  const fields = { subscription: 'yt-tab', sourceLanguage: 'ja', targetLanguage: 'zh' }
  try {
    app.request({ id: 1, op: 'browser-claim', ...fields })
    await vi.waitFor(() => expect(app.messages.find(m => m.id === 1)).toMatchObject({ result: { role: 'shared' } }))
    expect(app.overlay.visible).toBe(false)
    // Act: the viewer leaves YouTube.
    app.request({ id: 2, op: 'release-capture', subscription: 'yt-tab', launch: false })
    // Assert
    await vi.waitFor(() => expect(app.messages.find(m => m.id === 2)).toBeTruthy())
    expect(app.overlay.visible).toBe(true)
    expect(app.ctx.browserShowsCaptions).toBe(false)
    expect(app.actions).toEqual([])
  } finally { await app.close() }
})
it('a radio capture started in the App survives the YouTube video closing, and returns to its floating window', async () => {
  // Arrange: radio in the App; YouTube CC joins it on a video.
  const app = await companionWithBrowser(true)
  const fields = { subscription: 'yt-tab', sourceLanguage: 'ja', targetLanguage: 'zh' }
  try {
    app.request({ id: 1, op: 'system-capture', action: 'start', ...fields })
    app.request({ id: 2, op: 'browser-claim', ...fields })
    await vi.waitFor(() => expect(app.messages.find(m => m.id === 2)).toMatchObject({ result: { role: 'shared' } }))
    expect(app.overlay.visible).toBe(false)
    // Act: the video tab closes, so Chrome releases and asks to stop.
    app.request({ id: 3, op: 'release-capture', subscription: 'yt-tab', launch: false })
    app.request({ id: 4, op: 'system-capture', action: 'stop', subscription: 'yt-tab' })
    // Assert: the App keeps capturing in its floating window.
    await vi.waitFor(() => expect(app.messages.find(m => m.id === 4)?.result).toEqual({ stopped: false }))
    expect(app.pipeline.active).toBe(true)
    expect(app.overlay.visible).toBe(true)
    expect(app.actions).toEqual([])
  } finally { await app.close() }
})

it('a capture started for YouTube CC stops when its video closes, without popping up the floating window', async () => {
  const app = await companionWithBrowser(false)
  const fields = { subscription: 'yt-tab', sourceLanguage: 'ja', targetLanguage: 'zh' }
  try {
    app.request({ id: 1, op: 'system-capture', action: 'start', ...fields })
    app.request({ id: 2, op: 'browser-claim', ...fields })
    await vi.waitFor(() => expect(app.messages.find(m => m.id === 2)).toMatchObject({ result: { role: 'shared' } }))
    app.request({ id: 3, op: 'release-capture', subscription: 'yt-tab', launch: false })
    app.request({ id: 4, op: 'system-capture', action: 'stop', subscription: 'yt-tab' })
    await vi.waitFor(() => expect(app.messages.find(m => m.id === 4)?.result).toEqual({ stopped: true }))
    expect(app.pipeline.active).toBe(false)
    expect(app.actions).toEqual(['toggle-capture-start', 'toggle-capture-stop'])
    expect(app.overlay.visible).toBe(false)
  } finally { await app.close() }
})

describe('subtitle translation and YouTube CC', () => {
  const fields = { subscription: 'yt-tab', sourceLanguage: 'ja', targetLanguage: 'zh' }

  it('translation on + YouTube CC on a video: Chrome shows captions and the floating window stays closed; CC off or leaving YouTube reopens it with no audio restart', async () => {
    const app = await companionWithBrowser(false)
    try {
      // Translation on from the toolbar: the App captures, the floating window shows.
      app.request({ id: 1, op: 'translation', action: 'on' })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 1)?.result).toEqual({ on: true }))
      expect(app.overlay.visible).toBe(true)
      expect(app.messages.find(m => m.event === 'translation-state')).toMatchObject({ on: true })
      // YouTube CC on a video: Chrome joins and claims, the floating window closes.
      app.request({ id: 2, op: 'system-capture', action: 'start', ...fields })
      app.request({ id: 3, op: 'browser-claim', ...fields })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 3)).toMatchObject({ result: { role: 'shared' } }))
      expect(app.messages.find(m => m.id === 2)?.result).toEqual({ role: 'system', started: false })
      expect(app.overlay.visible).toBe(false)
      app.speak('一つ目です。', '第一句。')
      await vi.waitFor(() => expect(app.shared().length).toBeGreaterThan(0))
      // CC off, a radio tab, or the YouTube tab closed: Chrome releases, the window returns.
      app.request({ id: 4, op: 'release-capture', subscription: 'yt-tab', launch: false })
      app.request({ id: 5, op: 'system-capture', action: 'stop', subscription: 'yt-tab' })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 5)?.result).toEqual({ stopped: false }))
      expect(app.overlay.visible).toBe(true)
      expect(app.pipeline.active).toBe(true)
      // CC on again: the floating window hides once more.
      app.request({ id: 6, op: 'browser-claim', ...fields })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 6)).toMatchObject({ result: { role: 'shared' } }))
      expect(app.overlay.visible).toBe(false)
      expect(app.actions).toEqual(['toggle-capture-start'])
    } finally { await app.close() }
  })

  it('Chrome turned translation on and then went away (VocaLume off, disabled, or Chrome quit): the App stops listening', async () => {
    const app = await companionWithBrowser(false, 20)
    try {
      app.request({ id: 1, op: 'translation', action: 'on' })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 1)?.result).toEqual({ on: true }))
      app.request({ id: 2, op: 'browser-claim', ...fields })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 2)).toMatchObject({ result: { role: 'shared' } }))
      app.socketDestroy()
      await vi.waitFor(() => expect(app.pipeline.active).toBe(false))
      expect(app.overlay.visible).toBe(false)
    } finally { await app.close() }
  })

  it('translation on from a YouTube video with CC on: the floating window never flashes up before Chrome claims the captions', async () => {
    const app = await companionWithBrowser(false)
    try {
      app.request({ id: 1, op: 'translation', action: 'on', browser: true })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 1)?.result).toEqual({ on: true }))
      expect(app.overlay.showInactive).not.toHaveBeenCalled()
      app.request({ id: 2, op: 'browser-claim', ...fields })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 2)).toMatchObject({ result: { role: 'shared' } }))
      expect(app.overlay.showInactive).not.toHaveBeenCalled()
      expect(app.overlay.visible).toBe(false)
    } finally { await app.close() }
  })

  it('a browser that said it would show the captions but never claims them: the floating window shows after a short wait', async () => {
    const app = await companionWithBrowser(false)
    try {
      app.request({ id: 1, op: 'translation', action: 'on', browser: true })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 1)?.result).toEqual({ on: true }))
      expect(app.overlay.visible).toBe(false)
      await vi.waitFor(() => expect(app.overlay.visible).toBe(true), { timeout: 4500 })
    } finally { await app.close() }
  }, 8000)

  it('YouTube CC in the player: the App hears only that video\'s sound, from the first moment until the player stops showing the captions', async () => {
    const app = await companionWithBrowser(false)
    const sound = Buffer.from(new Float32Array([0.1, -0.1]).buffer).toString('base64')
    const inputs = (): unknown[] => app.rendererSent.filter(([channel]) => channel === 'capture-input').map(([, input]) => input)
    try {
      // Translation on from a video: the player is selected before capture starts.
      app.request({ id: 1, op: 'translation', action: 'on', browser: true, playerAudio: true })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 1)?.result).toEqual({ on: true }))
      // What the starting capture asks for.
      expect(captureInput(app.ctx)).toBe('player')
      app.request({ id: 2, op: 'browser-claim', ...fields, playerAudio: true })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 2)).toMatchObject({ result: { role: 'shared' } }))
      expect(inputs()).toEqual(['player'])
      expect(inputs()).not.toContain('system')
      // The player's sound reaches the capture.
      app.request({ id: 3, op: 'player-audio', subscription: 'yt-tab', audio: sound })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 3)?.result).toEqual({ used: true }))
      expect(app.rendererSent.filter(([channel]) => channel === 'player-audio')).toHaveLength(1)
      // Another page's sound, or nonsense, is refused.
      app.request({ id: 4, op: 'player-audio', subscription: 'other-tab', audio: sound })
      app.request({ id: 5, op: 'player-audio', subscription: 'yt-tab', audio: 'AAAA' + '!' })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 5)).toBeDefined())
      expect(app.messages.find(m => m.id === 4)?.error).toBeTruthy()
      expect(app.messages.find(m => m.id === 5)?.error).toBeTruthy()
      // YouTube CC off: the floating window takes over and hears the whole Mac again.
      app.request({ id: 6, op: 'release-capture', subscription: 'yt-tab', launch: false })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 6)).toBeDefined())
      expect(inputs()).toEqual(['player', 'system'])
      expect(app.pipeline.active).toBe(true)
      expect(app.actions).toEqual(['toggle-capture-start'])
    } finally { await app.close() }
  })

  it('a page that cannot reach its player\'s sound falls back to the whole Mac', async () => {
    const app = await companionWithBrowser(false)
    try {
      app.request({ id: 1, op: 'translation', action: 'on', browser: true, playerAudio: true })
      app.request({ id: 2, op: 'browser-claim', ...fields, playerAudio: true })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 2)).toMatchObject({ result: { role: 'shared' } }))
      app.request({ id: 3, op: 'player-audio', subscription: 'yt-tab', unavailable: true })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 3)?.result).toEqual({ used: false }))
      expect(app.rendererSent.filter(([channel]) => channel === 'capture-input').at(-1)).toEqual(['capture-input', 'system'])
      expect(app.overlay.visible).toBe(false)
    } finally { await app.close() }
  })

  it('an older extension that does not send its player\'s sound keeps the whole Mac', async () => {
    const app = await companionWithBrowser(false)
    try {
      app.request({ id: 1, op: 'translation', action: 'on', browser: true })
      app.request({ id: 2, op: 'browser-claim', ...fields })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 2)).toMatchObject({ result: { role: 'shared' } }))
      expect(app.rendererSent.filter(([channel]) => channel === 'capture-input').map(([, input]) => input)).not.toContain('player')
    } finally { await app.close() }
  })

  it('capture started in the App itself keeps running when Chrome goes away', async () => {
    const app = await companionWithBrowser(true, 20)
    try {
      app.request({ id: 1, op: 'translation', action: 'status' })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 1)?.result).toEqual({ on: true }))
      app.socketDestroy()
      await new Promise(resolve => setTimeout(resolve, 100))
      expect(app.pipeline.active).toBe(true)
    } finally { await app.close() }
  })

  it('translation off (toolbar or the floating window close button): capture stops, Chrome is told, neither shows', async () => {
    const app = await companionWithBrowser(false)
    try {
      app.request({ id: 1, op: 'translation', action: 'on' })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 1)?.result).toEqual({ on: true }))
      app.request({ id: 2, op: 'browser-claim', ...fields })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 2)).toMatchObject({ result: { role: 'shared' } }))
      // The close button calls the same switch.
      expect(await app.ctx.setTranslation?.(false)).toBe(false)
      await vi.waitFor(() => expect(app.messages.find(m => m.event === 'shared-ended')).toMatchObject({ subscription: 'yt-tab' }))
      expect(app.messages.filter(m => m.event === 'translation-state').map(m => m.on)).toEqual([true, false])
      expect(app.overlay.visible).toBe(false)
      expect(app.pipeline.active).toBe(false)
      expect(app.actions).toEqual(['toggle-capture-start', 'toggle-capture-stop'])
      app.request({ id: 3, op: 'translation', action: 'status' })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 3)?.result).toEqual({ on: false }))
    } finally { await app.close() }
  })

  it('a capture started in the App itself counts as translation on and shows in the floating window by default', async () => {
    const app = await companionWithBrowser(true)
    try {
      app.request({ id: 1, op: 'translation', action: 'status' })
      await vi.waitFor(() => expect(app.messages.find(m => m.id === 1)?.result).toEqual({ on: true }))
      expect(app.overlay.visible).toBe(true)
      expect(app.shared()).toEqual([])
    } finally { await app.close() }
  })
})
