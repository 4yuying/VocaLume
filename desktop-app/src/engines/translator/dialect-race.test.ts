import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkerPool } from '../../main/worker-pool'
import type { TranslateContext } from '../types'
import { AdaptiveRouter, type FinalRoutingAttempt } from '../../pipeline/AdaptiveRouter'
import { recoverFinalTranslation } from '../../pipeline/FinalTranslationRecovery'
import * as monitor from '../../main/performance-state'
import { PLaMo3Translator } from './PLaMo3Translator'
import { HunyuanMT3Translator } from './HunyuanMT3Translator'

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() } }))
const prepared = vi.hoisted(() => vi.fn(async () => ''))
vi.mock('../model-downloader', () => ({
  getGGUFDir: () => '/models', isGGUFDownloaded: () => true,
  downloadGGUF: prepared,
  HY_MT3_VARIANTS: { Q4_K_M: { filename: 'hy-mt3.gguf', url: '' } },
  PLAMO_3_VARIANTS: { Q4_K_M: { filename: 'plamo-3.gguf', url: '' } }
}))
const log = vi.hoisted(() => vi.fn())
vi.mock('../../main/logger', () => ({
  createLogger: () => ({ info: log, warn: vi.fn(), error: vi.fn(), debug: vi.fn() })
}))

type Message = { from: string; to: string; context: TranslateContext }
const prior = [{ source: '今日出發。', translated: 'We leave today.' }]
const good = 'A boat will arrive tomorrow.'
const bad = '🎉'

function pool() {
  return {
    acquire: vi.fn(async () => {}), release: vi.fn(async () => {}), idleFor: vi.fn(() => true),
    sendRequest: vi.fn(async (_req: Message, _kind: string, _options: unknown, _signal: AbortSignal) => good),
    sendResidentTranslation: vi.fn(async (_req: Message, _options: unknown, _signal: AbortSignal) => good)
  }
}

function pending() {
  let finish!: (value: string) => void, fail!: (error: Error) => void
  const promise = new Promise<string>((resolve, reject) => { finish = resolve; fail = reject })
  return { promise, finish, fail }
}

describe('dialect handoff race', () => {
  let p: ReturnType<typeof pool>, h: ReturnType<typeof pool>
  let fast: PLaMo3Translator, quality: HunyuanMT3Translator, router: AdaptiveRouter
  let pressure: boolean

  beforeEach(async () => {
    log.mockClear()
    prepared.mockClear()
    pressure = false
    const state = monitor.performanceState()
    vi.spyOn(monitor, 'performanceState').mockImplementation(() => ({
      ...state, memoryPressure: pressure ? 'warning' : 'nominal', auxiliaryWorkPaused: false, lowPowerMode: false
    }))
    vi.spyOn(performance, 'now').mockReturnValue(100)
    p = pool()
    h = pool()
    fast = new PLaMo3Translator({ pool: p as unknown as WorkerPool })
    quality = new HunyuanMT3Translator({ pool: h as unknown as WorkerPool })
    await fast.initialize()
    await quality.initialize()
    router = new AdaptiveRouter({ enabled: true })
    router.setFastEngine(fast)
    router.setQualityEngine(quality)
  })

  afterEach(async () => {
    try {
      expect(prepared).toHaveBeenCalledTimes(2)
      expect(p.acquire).toHaveBeenCalledOnce()
      expect(h.acquire).toHaveBeenCalledOnce()
      await fast.dispose()
      await quality.dispose()
    } finally { vi.restoreAllMocks() }
  })

  function listener() {
    const stop = new AbortController()
    const attempt: FinalRoutingAttempt = {}
    const ctx: TranslateContext = { previousSegments: prior, captionSource: 'yue', signal: stop.signal, onPartial: vi.fn() }
    const run = () => router.translate('明天有船到。', 'zh', 'en', ctx, undefined, attempt)
    return { stop, attempt, ctx, run }
  }

  it('spends the handed-off retry once without history when quality turns busy', async () => {
    const a = listener()
    p.sendRequest.mockResolvedValueOnce(bad)
    let calls = 0
    const result = await recoverFinalTranslation(async () => {
      if (++calls === 2) h.idleFor.mockReturnValue(false)
      return (await a.run()).translated
    }, () => true)
    expect(result).toBe(good)
    expect(calls).toBe(2)
    expect(p.sendRequest).toHaveBeenCalledOnce()
    expect(p.sendResidentTranslation).toHaveBeenCalledOnce()
    expect(p.sendRequest.mock.calls[0]![0].context).toEqual({ previousSegments: prior })
    expect(p.sendResidentTranslation.mock.calls[0]![0]).toMatchObject({ from: 'zh', to: 'en' })
    expect(p.sendResidentTranslation.mock.calls[0]![0].context).toEqual({ previousSegments: [] })
    expect(a.ctx.previousSegments).toBe(prior)
    expect(a.ctx.onPartial).not.toHaveBeenCalled()
    expect(h.sendResidentTranslation).not.toHaveBeenCalled()
    expect(h.sendRequest).not.toHaveBeenCalled()
    expect(log.mock.calls.flat().join(' ')).not.toContain('recovery=resident')
    expect(router.getTelemetry().map(x => x.engineId)).toEqual(['plamo-3'])
  })

  it('does not revive a rejected history-free recovery or install a third attempt', async () => {
    const a = listener()
    p.sendRequest.mockResolvedValueOnce(bad)
    await expect(a.run()).rejects.toMatchObject({ name: 'TranslationValidationError' })
    h.idleFor.mockReturnValue(false)
    p.sendResidentTranslation.mockResolvedValueOnce(bad)
    await expect(a.run()).rejects.toMatchObject({ name: 'TranslationValidationError' })
    await expect(a.run()).rejects.toBe(a.attempt.rejected!.error)
    expect(p.sendRequest).toHaveBeenCalledOnce()
    expect(p.sendResidentTranslation).toHaveBeenCalledOnce()
    expect(router.getTelemetry()).toHaveLength(0)
  })

  it('keeps the original ordinary rejection even after a positive availability probe', async () => {
    const a = listener(), waiting = pending()
    const invalid = Object.assign(new Error('rejected'), { name: 'TranslationValidationError' })
    const translate = vi.spyOn(fast, 'translate')
    p.sendRequest.mockReturnValueOnce(waiting.promise)
    const first = a.run()
    expect(translate.mock.calls[0]![3]!.canRetryDialect?.()).toBe(true)
    waiting.fail(invalid)
    await expect(first).rejects.toBe(invalid)
    expect(a.attempt.rejected!.error).toBe(invalid)
    h.idleFor.mockReturnValue(false)
    expect((await a.run()).translated).toBe(good)
    expect(p.sendRequest).toHaveBeenCalledTimes(2)
    expect(p.sendRequest.mock.calls[1]![0].context.previousSegments).toEqual(prior)
    expect(p.sendResidentTranslation).not.toHaveBeenCalled()
  })

  it('leaves the existing inner retry alone if there was never an idle alternate', async () => {
    const a = listener()
    h.idleFor.mockReturnValue(false)
    p.sendRequest.mockResolvedValueOnce(bad)
    expect((await a.run()).translated).toBe(good)
    expect(p.sendRequest.mock.calls.map(c => c[0].context.previousSegments)).toEqual([prior, []])
    expect(p.sendResidentTranslation).not.toHaveBeenCalled()
    expect(a.attempt.rejected).toBeUndefined()
  })

  it.each(['pressure', 'primary-busy', 'revision', 'cancel'])('does not send again after %s', async change => {
    const a = listener()
    p.sendRequest.mockResolvedValueOnce(bad)
    await expect(a.run()).rejects.toMatchObject({ name: 'TranslationValidationError' })
    h.idleFor.mockReturnValue(false)
    if (change === 'pressure') pressure = true
    if (change === 'primary-busy') p.idleFor.mockReturnValue(false)
    if (change === 'revision') router.setGlossary([])
    const error = new Error('stopped')
    if (change === 'cancel') a.stop.abort(error)
    await expect(a.run()).rejects.toBe(change === 'cancel' ? error : a.attempt.rejected!.error)
    expect(p.sendRequest).toHaveBeenCalledOnce()
    expect(h.sendRequest).not.toHaveBeenCalled()
    expect(p.sendResidentTranslation).not.toHaveBeenCalled()
    expect(h.sendResidentTranslation).not.toHaveBeenCalled()
  })

  it('keeps the surviving listener eligible if the initial owner leaves', async () => {
    const a = listener(), b = listener(), waiting = pending()
    p.sendRequest.mockReturnValueOnce(waiting.promise)
    const one = a.run(), two = b.run()
    a.stop.abort(new Error('left'))
    await expect(one).rejects.toThrow('left')
    expect(p.sendRequest.mock.calls[0]![3].aborted).toBe(false)
    waiting.finish(bad)
    await expect(two).rejects.toMatchObject({ name: 'TranslationValidationError' })
    expect(a.attempt.rejected).toBeUndefined()
    h.idleFor.mockReturnValue(false)
    expect((await b.run()).translated).toBe(good)
    expect(p.sendRequest).toHaveBeenCalledOnce()
    expect(p.sendResidentTranslation).toHaveBeenCalledOnce()
  })

  it.each(['all-cancel', 'revision', 'pressure', 'both-busy'])('checks %s again at actual dispatch', async mode => {
    const a = listener(), b = listener(), waiting = pending()
    p.sendRequest.mockReturnValueOnce(waiting.promise)
    const first = Promise.allSettled([a.run(), b.run()])
    waiting.finish(bad)
    expect((await first).map(x => x.status)).toEqual(['rejected', 'rejected'])
    const next = Promise.allSettled([a.run(), b.run()])
    if (mode === 'all-cancel') { a.stop.abort(); b.stop.abort() }
    if (mode === 'revision') router.setGlossary([])
    if (mode === 'pressure') pressure = true
    if (mode === 'both-busy') { h.idleFor.mockReturnValue(false); p.idleFor.mockReturnValue(false) }
    expect((await next).map(x => x.status)).toEqual(['rejected', 'rejected'])
    expect(p.sendRequest).toHaveBeenCalledOnce()
    expect(h.sendRequest).not.toHaveBeenCalled()
    expect(p.sendResidentTranslation).not.toHaveBeenCalled()
    expect(h.sendResidentTranslation).not.toHaveBeenCalled()
    expect(router.getTelemetry()).toHaveLength(0)
  })

  it('keeps the second final when the first cancels inside resident dispatch', async () => {
    const a = listener(), b = listener(), waiting = pending()
    const left = new Error('first listener left at dispatch')
    const final = (who: ReturnType<typeof listener>) => recoverFinalTranslation(
      async () => (await who.run()).translated, () => !who.stop.signal.aborted
    )
    p.sendRequest.mockReturnValueOnce(waiting.promise)
    h.sendResidentTranslation.mockImplementationOnce(async (_request, _options, signal) => {
      h.idleFor.mockReturnValue(false)
      a.stop.abort(left)
      signal.throwIfAborted()
      return good
    })
    const outcomes = Promise.allSettled([final(a), final(b)])
    waiting.finish(bad)
    const [first, second] = await outcomes
    expect(p.sendRequest).toHaveBeenCalledOnce()
    expect(h.sendRequest).not.toHaveBeenCalled()
    expect(p.sendResidentTranslation).not.toHaveBeenCalled()
    expect(h.sendResidentTranslation).toHaveBeenCalledOnce()
    expect(first).toEqual({ status: 'rejected', reason: left })
    expect(second).toEqual({ status: 'fulfilled', value: good })
    expect(h.sendResidentTranslation.mock.calls[0]![2].aborted).toBe(false)
    expect(router.getTelemetry().map(x => x.engineId)).toEqual([quality.id])
  })

  it.each(['quality', 'primary', 'all-cancel'])('shares one recovery with independent cancellation (%s)', async mode => {
    const a = listener(), b = listener(), waiting = pending(), retry = pending()
    p.sendRequest.mockReturnValueOnce(waiting.promise)
    const rejected = Promise.allSettled([a.run(), b.run()])
    waiting.finish(bad)
    expect((await rejected).map(x => x.status)).toEqual(['rejected', 'rejected'])
    expect(a.attempt.rejected!.error).toBe(b.attempt.rejected!.error)
    expect(a.attempt.rejected).not.toBe(b.attempt.rejected)
    const selected = mode === 'quality' ? h : p
    if (selected === p) h.idleFor.mockReturnValue(false)
    const sent = pending()
    selected.sendResidentTranslation.mockImplementationOnce(() => {
      sent.finish("sent")
      selected.idleFor.mockReturnValue(false)
      return retry.promise
    })
    const one = a.run(), two = b.run()
    const outcomes = Promise.allSettled([one, two])
    // This case specifically covers cancellation after a worker has started.
    await sent.promise
    a.stop.abort(new Error('left'))
    expect(selected.sendResidentTranslation).toHaveBeenCalledOnce()
    const [request, , signal] = selected.sendResidentTranslation.mock.calls[0]!
    expect(request.context).toEqual({ previousSegments: [] })
    expect(request.from).toBe(selected === p ? 'zh' : 'yue')
    expect(signal.aborted).toBe(false)
    if (mode === 'all-cancel') {
      b.stop.abort(new Error('also left'))
      expect(signal.aborted).toBe(true)
    }
    retry.finish(good)
    const [first, second] = await outcomes
    expect(first.status).toBe('rejected')
    if (mode === 'all-cancel') {
      expect(second.status).toBe('rejected')
      expect(router.getTelemetry()).toHaveLength(0)
    } else {
      expect(second).toMatchObject({status: 'fulfilled', value: { translated: good, engineId: selected === p ? fast.id : quality.id }})
      expect(router.getTelemetry()).toHaveLength(1)
    }
    expect(p.sendRequest).toHaveBeenCalledOnce()
    expect(h.sendRequest).not.toHaveBeenCalled()
    expect(h.sendResidentTranslation.mock.calls.length + p.sendResidentTranslation.mock.calls.length).toBe(1)
  })
})
