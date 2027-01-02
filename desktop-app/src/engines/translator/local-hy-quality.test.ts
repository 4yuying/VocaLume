import { describe, expect, it, vi } from 'vitest'

vi.mock('../../main/worker-pool', () => ({ WorkerPool: class {} }))
vi.mock('../../main/performance-state', () => ({performanceState: () => ({memoryPressure: 'nominal'})}))
vi.mock('../model-downloader', () => ({}))
vi.mock('./HunyuanMT3Translator', () => ({HunyuanMT3Translator: class {}}))

import { LocalHyQuality } from './local-hy-quality'
import type { TranslateContext } from '../types'

function fixtures() {
  const engine = {id: 'hunyuan-mt-3', name: 'Hy', isOffline: true, initialize: vi.fn(async () => {}),
    cancelPendingLoad: vi.fn(), dispose: vi.fn(async () => {}),
    translate: vi.fn(async (t: string, _from: string, _to: string, _c?: TranslateContext) => t + '!')}
  const check = vi.fn(() => 'local')
  const create = vi.fn(() => engine)
  return {check, create, engine, model: new LocalHyQuality(check, create)}
}
describe('installed quality route', () => {
  it('does not load for start, blank sessions or cancelled jobs', async () => {
    const {model, create} = fixtures()
    await model.initialize()
    await expect(model.translate('x','ja','zh',{signal:AbortSignal.abort(), previousSegments:[]})).rejects.toThrow()
    await model.dispose()
    expect(create).not.toHaveBeenCalled()
  })
  it('does not implicitly reacquire a missing file', async () => {
    const {model, create, check} = fixtures()
    check.mockImplementationOnce(() => {throw Error('unavailable')})
    await expect(model.initialize()).rejects.toThrow('unavailable')
    expect(create).not.toHaveBeenCalled()
  })
  it('shares the local load but keeps different inputs and histories intact', async () => {
    const {model, create, engine} = fixtures()
    const history = [{source:'a',translated:'b'}]
    expect(await Promise.all([model.translate('A','en','zh',{previousSegments:history}),
        model.translate('B','en','zh')])).toEqual(['A!','B!'])
    expect(engine.translate.mock.calls[0]![3]!.previousSegments).toEqual(history)
    expect(engine.translate.mock.calls[1]![3]!.previousSegments).toEqual([])
    expect(create).toHaveBeenCalledTimes(1)
    await Promise.all([model.dispose(),model.dispose()])
    expect(engine.dispose).toHaveBeenCalledTimes(1)
    expect(engine.translate.mock.calls[0]![3]!.signal?.aborted).toBe(true)
  })
  it('retains no failed instance and starts a new request independently', async () => {
    const {model, engine} = fixtures()
    engine.initialize.mockRejectedValueOnce(new Error('load failure'))
    await expect(model.translate('A','en','zh')).rejects.toThrow('load failure')
    expect(engine.dispose).toHaveBeenCalledTimes(1)
    expect(await model.translate('B','en','zh')).toBe('B!')
    await model.dispose()
    expect(engine.dispose).toHaveBeenCalledTimes(2)
  })
  it('retiring a load does not deliver an old request', async () => {
    const {model, engine} = fixtures()
    const ready = Promise.withResolvers<void>()
    engine.initialize.mockImplementationOnce(() => ready.promise)
    const job = model.translate('A','ja','zh')
    await Promise.resolve()
    const stop = model.dispose()
    ready.resolve()
    await expect(job).rejects.toThrow()
    await stop
    expect(engine.translate).not.toHaveBeenCalled()
    expect(engine.cancelPendingLoad).toHaveBeenCalledTimes(1)
    expect(engine.dispose).toHaveBeenCalledTimes(1)
  })
})

it('lets the current quality cue finish, then releases and lazily reacquires once', async () => {
  const {model, engine, create} = fixtures()
  const ready = Promise.withResolvers<string>()
  engine.translate.mockReturnValueOnce(ready.promise)
  const first = model.translate('one','en','zh')
  await vi.waitFor(() => expect(engine.translate).toHaveBeenCalledTimes(1))
  model.releaseOptionalModel('memory')
  model.releaseOptionalModel('memory')
  expect(engine.dispose).not.toHaveBeenCalled()
  ready.resolve('一')
  await expect(first).resolves.toBe('一')
  await vi.waitFor(() => expect(engine.dispose).toHaveBeenCalledTimes(1))
  expect(create).toHaveBeenCalledTimes(1)
  await expect(model.translate('two','en','zh')).resolves.toBe('two!')
  expect(create).toHaveBeenCalledTimes(2)
  await model.dispose()
  expect(engine.dispose).toHaveBeenCalledTimes(2)
})

it('suspends during a load, ignores stale output and waits for release on resume', async () => {
  const {model, engine, create} = fixtures()
  const loading = Promise.withResolvers<void>(), releasing = Promise.withResolvers<void>()
  engine.initialize.mockReturnValueOnce(loading.promise)
  engine.dispose.mockReturnValueOnce(releasing.promise)
  const previous = expect(model.translate('one','en','zh')).rejects.toThrow()
  await vi.waitFor(() => expect(create).toHaveBeenCalledOnce())
  model.releaseOptionalModel('suspended')
  const newer = model.translate('two','en','zh')
  loading.resolve()
  await previous
  await vi.waitFor(() => expect(engine.dispose).toHaveBeenCalledOnce())
  expect(engine.translate).not.toHaveBeenCalled()
  expect(create).toHaveBeenCalledOnce()
  releasing.resolve()
  await expect(newer).resolves.toBe('two!')
  await model.dispose()
  expect(engine.translate).toHaveBeenCalledTimes(1)
  expect(engine.dispose).toHaveBeenCalledTimes(2)
})

it('does not launch a quality worker for a retry or resurrect one after pressure', async () => {
  const { model, engine, create, check } = fixtures()
  const context = { previousSegments: [], residentRetry: true as const }
  Object.assign(engine, { canRetryFromMemory: () => true })
  await model.initialize()
  expect(model.canRetryFromMemory()).toBe(false)
  await expect(model.translate('short','en','zh',context)).rejects.toThrow('no longer available')
  expect(create).not.toHaveBeenCalled()
  await model.translate('long','en','zh')
  expect(model.canRetryFromMemory()).toBe(true)
  const work = model.translate('short','en','zh',context)
  expect(model.canRetryFromMemory()).toBe(false)
  await expect(model.translate('busy','en','zh',context)).rejects.toThrow('no longer available')
  expect(await work).toBe('short!')
  model.releaseOptionalModel('memory')
  expect(model.canRetryFromMemory()).toBe(false)
  await expect(model.translate('gone','en','zh',context)).rejects.toThrow('no longer available')
  expect(create).toHaveBeenCalledOnce()
  expect(check).toHaveBeenCalledTimes(2)
  await model.dispose()
  expect(model.canRetryFromMemory()).toBe(false)
})
