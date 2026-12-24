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
