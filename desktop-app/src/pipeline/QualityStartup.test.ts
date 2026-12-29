import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { TranslatorEngine } from '../engines/types'
import { EngineManager } from './EngineManager'
import { TranslationPipeline } from './TranslationPipeline'

vi.mock('../main/worker-pool', () => ({ workerPool: { isAlive: false, sendRequest: vi.fn() } }))

function engine(id = 'quality') {
  return {
    id, name: id, isOffline: true, initialize: vi.fn(async () => {}),
    dispose: vi.fn(async () => {}), translate: vi.fn(async () => 'ok'),
    cancelPendingLoad: vi.fn(), interrupt: vi.fn()
  }
}

it('shares one attempt, publishes only after readiness and releases a successful owner once', async () => {
  const manager = new EngineManager(), events = new EventEmitter(), candidate = engine()
  const gate = Promise.withResolvers<void>()
  candidate.initialize.mockReturnValue(gate.promise)
  const create = vi.fn(() => candidate)
  manager.registerTranslator('quality', create)
  const first = manager.initQualityTranslator('quality', events)
  const again = manager.initQualityTranslator('quality', events)
  await vi.waitFor(() => expect(candidate.initialize).toHaveBeenCalledOnce())
  expect(manager.qualityTranslator).toBeNull()
  gate.resolve()
  await Promise.all([first, again])
  expect(manager.qualityTranslator).toBe(candidate)
  await manager.initQualityTranslator('quality', events)
  expect(create).toHaveBeenCalledOnce()
  expect(candidate.dispose).not.toHaveBeenCalled()
  await manager.disposeEngines()
  expect(candidate.dispose).toHaveBeenCalledOnce()
})

it('retires a rejected candidate and permits a clean retry', async () => {
  const manager = new EngineManager(), events = new EventEmitter(), bad = engine(), good = engine()
  bad.initialize.mockRejectedValue(new Error('load failed'))
  manager.registerTranslator('quality', () => bad)
  await expect(manager.initQualityTranslator('quality', events)).rejects.toThrow('load failed')
  expect(manager.qualityTranslator).toBeNull()
  expect(bad.dispose).toHaveBeenCalledOnce()
  manager.registerTranslator('quality', () => good)
  await manager.initQualityTranslator('quality', events)
  expect(manager.qualityTranslator).toBe(good)
  await manager.disposeEngines()
  expect(bad.dispose).toHaveBeenCalledOnce()
})

it.each(['abort', 'timeout', 'dispose'])('retires a late acquire after %s without interrupting the shared worker', async mode => {
  vi.useFakeTimers()
  const manager = new EngineManager(), events = new EventEmitter(), old = engine(), next = engine()
  const turn = new AbortController(), acquired = Promise.withResolvers<void>()
  old.initialize.mockReturnValue(acquired.promise)
  manager.registerTranslator('quality', () => old)
  try {
    const rejected = expect(manager.initQualityTranslator('quality', events, turn.signal)).rejects.toThrow(
      mode === 'timeout' ? /timed out after 300s/ : /abort/i
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(old.initialize).toHaveBeenCalledOnce()
    if (mode === 'timeout') await vi.advanceTimersByTimeAsync(300000)
    else if (mode === 'dispose') await manager.disposeEngines()
    else turn.abort()
    await rejected
    expect(manager.qualityTranslator).toBeNull()
    expect(old.cancelPendingLoad).toHaveBeenCalledOnce()
    expect(old.interrupt).not.toHaveBeenCalled()
    expect(old.dispose).not.toHaveBeenCalled()
    manager.registerTranslator('quality', () => next)
    await manager.initQualityTranslator('quality', events)
    acquired.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(old.dispose).toHaveBeenCalledOnce()
    expect(manager.qualityTranslator).toBe(next)
    expect(next.dispose).not.toHaveBeenCalled()
    await manager.disposeEngines()
    expect(next.dispose).toHaveBeenCalledOnce()
  } finally { vi.useRealTimers() }
})

it('does not initialize an async plugin that arrived after stop', async () => {
  const manager = new EngineManager(), events = new EventEmitter(), late = engine()
  const plugin = Promise.withResolvers<TranslatorEngine>()
  const create = vi.fn(() => plugin.promise)
  manager.registerTranslator('quality', create as unknown as () => TranslatorEngine)
  const rejected = expect(manager.initQualityTranslator('quality', events)).rejects.toThrow(/abort/i)
  await vi.waitFor(() => expect(create).toHaveBeenCalledOnce())
  await manager.disposeEngines()
  await rejected
  plugin.resolve(late)
  await vi.waitFor(() => expect(late.dispose).toHaveBeenCalledOnce())
  expect(late.initialize).not.toHaveBeenCalled()
  expect(manager.qualityTranslator).toBeNull()
})

it('does not signal ready or fallback when stop wins during quality setup', async () => {
  const p = new TranslationPipeline(), fast = engine('fast'), slow = engine()
  const gate = Promise.withResolvers<void>()
  slow.initialize.mockReturnValue(gate.promise)
  p.registerSTT('speech', () => ({
    id:'speech', name:'speech', isOffline:true, processAudio:async()=>null,
    initialize:async()=>{}, dispose:async()=>{}
  }))
  p.registerTranslator('fast', () => fast)
  p.registerTranslator('quality', () => slow)
  p.setAdaptiveRouting({ enabled:true }, 'quality')
  const ready = vi.fn(), loading = vi.fn()
  p.on('engine-ready', ready)
  p.on('engine-loading', loading)
  const rejected = expect(p.switchEngine({
    mode:'cascade', sttEngineId:'speech', translatorEngineId:'fast'
  })).rejects.toThrow(/abort|stopped/i)
  await vi.waitFor(() => expect(slow.initialize).toHaveBeenCalledOnce())
  await p.stop()
  await rejected
  gate.resolve()
  await vi.waitFor(() => expect(slow.dispose).toHaveBeenCalledOnce())
  expect(fast.dispose).toHaveBeenCalledOnce()
  expect(ready).not.toHaveBeenCalled()
  expect(loading).not.toHaveBeenCalledWith(expect.stringContaining('single engine'))
  expect(p.running).toBe(false)
})

it('detaches both routes before a failed hot swap and preserves routing on retry', async () => {
  const p = new TranslationPipeline(), fast = engine('fast'), quality = engine()
  const config = { mode: 'cascade', sttEngineId: 'speech', translatorEngineId: 'fast' } as const
  p.on('error', vi.fn())
  p.registerSTT('speech', () => ({
    id: 'speech', name: 'speech', isOffline: true, processAudio: async () => null,
    initialize: async () => {}, dispose: async () => {}
  }))
  p.registerTranslator('fast', () => fast)
  p.registerTranslator('quality', () => quality)
  p.setAdaptiveRouting({ enabled: true }, 'quality')
  try {
    await p.switchEngine(config)
    p.start()
    expect(p['canRouteQuality']).toBe(true)
    await expect(p.switchEngine({ ...config, sttEngineId: 'missing' })).rejects.toThrow(/not found/)
    expect(p['adaptiveRouter']).toMatchObject({ fastEngine: null, qualityEngine: null })
    expect(fast.dispose).toHaveBeenCalledOnce()
    expect(quality.dispose).toHaveBeenCalledOnce()
    await p.switchEngine(config)
    expect(p['canRouteQuality']).toBe(true)
  } finally { await p.dispose() }
})

it.each(['fast','missing','quality'])('keeps local reuse unless there is a real secondary route (%s)', async id => {
  const p = new TranslationPipeline()
  const primary = engine('fast'), secondary = {...engine(), releaseOptionalModel:vi.fn()}
  p.registerSTT('speech', () => ({
    id:'speech', name:'speech', isOffline:true, processAudio:async()=>null,
    initialize:async()=>{}, dispose:async()=>{}
  }))
  p.registerTranslator('fast', () => primary)
  p.registerTranslator('quality', () => secondary)
  p.setAdaptiveRouting({enabled:true}, id)
  await p.switchEngine({mode:'cascade',sttEngineId:'speech',translatorEngineId:'fast'})
  expect(p['canRouteQuality']).toBe(id === 'quality')
  p.setTranslationSuspended(true)
  p.setTranslationSuspended(true)
  expect(secondary.releaseOptionalModel).toHaveBeenCalledTimes(id === 'quality' ? 1 : 0)
  p.setTranslationSuspended(false)
  expect(p['canRouteQuality']).toBe(id === 'quality')
  await p.stop()
})
