import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { STTEngine, TranslatorEngine } from '../engines/types'
import { EngineManager } from './EngineManager'

it('lazily starts the optional engine and retires it only after an active use finishes', async () => {
  const manager = new EngineManager()
  const makeDraft = vi.fn((): STTEngine => ({
    id: 'draft', name: 'draft', isOffline: true, initialize: vi.fn(async () => {}),
    processAudio: vi.fn(async () => null), dispose: vi.fn(async () => {})
  }))
  manager.registerSTT('draft', makeDraft)
  expect(makeDraft).not.toHaveBeenCalled()
  expect(manager.getDraftStt('draft')).toBeNull()
  expect(manager.getDraftStt('draft')).toBeNull()
  await vi.waitFor(() => expect(manager.getDraftStt('draft')).not.toBeNull())
  const draft = manager.getDraftStt('draft')!
  expect(makeDraft).toHaveBeenCalledOnce()

  let finishUse!: () => void
  const inUse = new Promise<void>(resolve => { finishUse = resolve })
  const retiring = manager.releaseOptionalEngines(inUse)
  expect(manager.getDraftStt('draft')).toBeNull()
  expect(draft.dispose).not.toHaveBeenCalled()
  finishUse()
  await retiring
  expect(draft.dispose).toHaveBeenCalledOnce()

  expect(manager.getDraftStt('draft')).toBeNull()
  await vi.waitFor(() => expect(manager.getDraftStt('draft')).not.toBeNull())
  expect(manager.getDraftStt('draft')).not.toBe(draft)
  expect(makeDraft).toHaveBeenCalledTimes(2)
  await manager.disposeEngines()
})

it('does not publish an optional engine that finishes loading after retirement', async () => {
  const manager = new EngineManager()
  let finishInitialization!: () => void
  const initialize = vi.fn(() => new Promise<void>(resolve => { finishInitialization = resolve }))
  const dispose = vi.fn(async () => { finishInitialization() })
  manager.registerSTT('draft', () => ({
    id: 'draft', name: 'draft', isOffline: true, initialize,
    processAudio: vi.fn(async () => null), dispose
  }))
  expect(manager.getDraftStt('draft')).toBeNull()
  await vi.waitFor(() => expect(initialize).toHaveBeenCalledOnce())
  await manager.releaseOptionalEngines()
  expect(dispose).toHaveBeenCalledOnce()
  expect(manager.getDraftStt('draft')).toBeNull()
  await vi.waitFor(() => expect(initialize).toHaveBeenCalledTimes(2))
  await manager.disposeEngines()
})

it('rejects a saved network quality engine before initialization for offline captions', async () => {
  const manager = new EngineManager()
  const local = { id: 'plamo-3', name: 'PLaMo', isOffline: true, initialize: async () => {},
    translate: async () => '', dispose: async () => {} }
  const cloud = { ...local, id: 'google-public-translate', isOffline: false, initialize: vi.fn(async () => {}) }
  manager.translator = local
  manager.registerTranslator(cloud.id, () => cloud)
  try {
    await expect(manager.initQualityTranslator(cloud.id, new EventEmitter())).rejects.toThrow(/offline quality/)
    expect(cloud.initialize).not.toHaveBeenCalled()
    expect(manager.qualityTranslator).toBeNull()
    expect(manager.translator).toBe(local)
  } finally { await manager.disposeEngines() }
})

it('hands a matching translator to its next owner without disposing it', async () => {
  const manager = new EngineManager()
  const dispose = vi.fn(async () => {})
  manager.translator = { id: 'plamo-3', name: 'PLaMo 3', isOffline: true, initialize: vi.fn(async () => {}), translate: vi.fn(async () => ''), dispose } as unknown as TranslatorEngine
  expect(manager.detachTranslator('hunyuan-mt-2')).toBeNull()
  const kept = manager.detachTranslator('plamo-3')
  expect(kept?.id).toBe('plamo-3')
  await manager.disposeEngines()
  expect(dispose).not.toHaveBeenCalled()
})

it.each(['live', 'cancel', 'retire', 'transcription-only', 'ordinary', 'unsupported'])(
  'limits parallel recognition to a current local live session (%s)', async mode => {
    const manager = new EngineManager()
    const emitter = new EventEmitter()
    const error = vi.fn()
    const turn = new AbortController()
    emitter.on('error', error)
    const start = vi.fn((_failed: (err: unknown) => void) => mode !== 'unsupported')
    const init = vi.fn(async () => {})
    manager.registerSTT('haas-ja-fast', () => ({
      id: 'haas-ja-fast', name: 'Fast', isOffline: true, startDuringCapture: start,
      processAudio: async () => null, initialize: init, dispose: async () => {}
    }))
    const translator = vi.fn(() => ({
      id: 'plamo-3', name: 'Local', isOffline: true, translate: async () => '',
      initialize: async () => {}, dispose: async () => {}
    }))
    manager.registerTranslator('plamo-3', translator)
    await manager.initializeEngines({
      mode: 'cascade', sttEngineId: 'haas-ja-fast', parallelHaasStartup: true,
      overlapLocalStream: mode !== 'ordinary',
      translatorEngineId: mode === 'transcription-only' ? mode : 'plamo-3'
    }, emitter, 'ja', turn.signal)
    const parallel = mode !== 'ordinary' && mode !== 'transcription-only'
    expect(start).toHaveBeenCalledTimes(parallel ? 1 : 0)
    expect(init).toHaveBeenCalledTimes(!parallel || mode === 'unsupported' ? 1 : 0)
    expect(translator).toHaveBeenCalledTimes(mode === 'transcription-only' ? 0 : 1)
    if (mode === 'cancel') turn.abort()
    if (mode === 'retire') await manager.disposeEngines()
    if (parallel && mode !== 'unsupported') start.mock.calls[0][0](new Error('load failed'))
    expect(error).toHaveBeenCalledTimes(mode === 'live' ? 1 : 0)
    await manager.disposeEngines()
  }
)

it.each(['live', 'cancel', 'retire'])('tells the captions that their translator could not load (%s)', async mode => {
  const manager = new EngineManager()
  const emitter = new EventEmitter()
  const failed = vi.fn()
  const turn = new AbortController()
  emitter.on('error', () => {})
  emitter.on('translator-failed', failed)
  const start = vi.fn((_failed: (err: unknown) => void) => true)
  const recognizer = vi.fn(async () => {})
  manager.registerSTT('haas-ja-fast', () => ({
    id: 'haas-ja-fast', name: 'Fast', isOffline: true, processAudio: async () => null, initialize: recognizer, dispose: async () => {}
  }))
  manager.registerTranslator('plamo-3', () => ({
    id: 'plamo-3', name: 'Local', isOffline: true, translate: async () => '', startDuringCapture: start,
    initialize: async () => {}, dispose: async () => {}
  }))
  await manager.initializeEngines({
    mode: 'cascade', sttEngineId: 'haas-ja-fast', overlapLocalStream: true, translatorEngineId: 'plamo-3'
  }, emitter, 'ja', turn.signal)
  // The recognizer alone is waited for.
  expect(recognizer).toHaveBeenCalledTimes(1)
  expect(start).toHaveBeenCalledTimes(1)
  if (mode === 'cancel') turn.abort()
  if (mode === 'retire') await manager.disposeEngines()
  const reason = new Error('load failed')
  start.mock.calls[0][0](reason)
  expect(failed.mock.calls).toEqual(mode === 'live' ? [[reason]] : [])
  expect(manager.captureTranslatorFailed).toBe(mode !== 'retire')
  expect(manager.detachTranslator('plamo-3')).toBeNull()
  await manager.disposeEngines()
  expect(manager.captureTranslatorFailed).toBe(false)
})

it('preserves the regular tab model and rejects old recognizer failures once retired', async () => {
  const manager = new EngineManager()
  const emitter = new EventEmitter()
  const turn = new AbortController()
  const warn = vi.fn()
  const fail = vi.fn()
  const start = vi.fn((_handler: (error: unknown) => void, _preserve?: boolean) => true)
  emitter.on('error', warn)
  emitter.on('recognizer-failed', fail)
  manager.registerSTT('haas-ja-fast', () => ({
    id:'haas-ja-fast', name:'tab', isOffline:true, initialize:async()=>{}, dispose:async()=>{},
    startDuringCapture:start, processAudio:async()=>null
  }))
  manager.registerTranslator('plamo-3', () => ({
    id:'plamo-3', name:'local', isOffline:true, initialize:async()=>{}, dispose:async()=>{}, translate:async()=>''
  }))
  await manager.initializeEngines({
    mode:'cascade', sttEngineId:'haas-ja-fast', translatorEngineId:'plamo-3',
    browserHaasStartup:true, overlapLocalStream:true
  },emitter,'ja',turn.signal)
  expect(start).toHaveBeenCalledWith(expect.any(Function),true)
  const failed = start.mock.calls[0]![0]
  turn.abort()
  failed(new Error('disconnected while transcribing'))
  expect(fail).toHaveBeenCalledOnce()
  expect(warn).not.toHaveBeenCalled()
  await manager.disposeEngines()
  failed(new Error('retired'))
  expect(fail).toHaveBeenCalledOnce()
})

it('keeps the runtime failure handler through translation suspension on serial speech', async () => {
  const manager = new EngineManager(), emitter = new EventEmitter(), turn = new AbortController()
  const watch = vi.fn((_handler: (error: unknown) => void) => {})
  const failed = vi.fn(), warning = vi.fn()
  emitter.on('recognizer-failed', failed)
  emitter.on('error', warning)
  manager.registerSTT('haas-ja-fast', () => ({
    id:'haas-ja-fast', name:'tab', isOffline:true, initialize:async()=>{}, dispose:async()=>{},
    processAudio:async()=>null, watchRuntimeFailure:watch
  }))
  await manager.initializeEngines({
    mode:'cascade', sttEngineId:'haas-ja-fast', translatorEngineId:'transcription-only'
  }, emitter, 'ja', turn.signal)
  expect(watch).toHaveBeenCalledOnce()
  turn.abort()
  const report = watch.mock.calls[0]![0]
  report(new Error('speech exited'))
  expect(failed).toHaveBeenCalledOnce()
  expect(warning).not.toHaveBeenCalled()
  await manager.disposeEngines()
  report(new Error('old speech exited'))
  expect(failed).toHaveBeenCalledOnce()
})

it('cancels the selected Qwen worker during blocking startup without waiting for the timeout', async () => {
  const manager = new EngineManager()
  const turn = new AbortController()
  const entered = Promise.withResolvers<AbortSignal | undefined>()
  const dispose = vi.fn(async () => {})
  manager.registerSTT('speech-qwen3', () => ({
    id: 'speech-qwen3', name: 'Qwen', isOffline: true, processAudio: async () => null, dispose,
    initialize(signal) {
      entered.resolve(signal)
      return new Promise<void>((_resolve, reject) => {
        if (!signal) reject(new Error('missing signal'))
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    }
  }))
  const pending = manager.initializeEngines({
    mode: 'cascade', selectedSpeech: 'qasr', sttEngineId: 'speech-qwen3', translatorEngineId: 'transcription-only'
  }, new EventEmitter(), 'ko', turn.signal)
  const signal = await entered.promise
  turn.abort()
  await expect(pending).rejects.toBe(turn.signal.reason)
  expect(signal).toBe(turn.signal)
  expect(dispose).toHaveBeenCalledOnce()
  expect(manager.sttEngine).toBeNull()
})

it.each([
  ['ja', true, 'haas-ja-fast', true],
  ['ja', false, 'haas-ja-fast', false],
  ['ja', true, 'haas-ja-recommended', false],
  ['en', true, 'haas-ja-fast', false]
] as const)('keeps serial initialization for %s tab=%s engine=%s', async (lang, tab, id, tabInit) => {
  const manager = new EngineManager()
  const turn = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  const initialize = vi.fn(async () => { entered.resolve(); await turn.promise })
  const initializeForTab = vi.fn(async () => { entered.resolve(); await turn.promise })
  const watch = vi.fn()
  const overlap = vi.fn(() => true)
  manager.registerSTT(id, () => ({
    id, name: 'tab', isOffline: true, initialize, initializeForTab, watchRuntimeFailure: watch,
    startDuringCapture: overlap, processAudio: async () => null, dispose: async () => {}
  }))
  const job = manager.initializeEngines({
    mode: 'cascade', sttEngineId: id, translatorEngineId: 'transcription-only',
    tabCapture: tab, browserHaasStartup: false, overlapLocalStream: false
  }, new EventEmitter(), lang)
  await entered.promise
  expect(overlap).not.toHaveBeenCalled()
  expect(watch).not.toHaveBeenCalled()
  expect(initialize).toHaveBeenCalledTimes(tabInit ? 0 : 1)
  expect(initializeForTab).toHaveBeenCalledTimes(tabInit ? 1 : 0)
  turn.resolve()
  await job
  expect(watch).toHaveBeenCalledOnce()
  await manager.disposeEngines()
})
