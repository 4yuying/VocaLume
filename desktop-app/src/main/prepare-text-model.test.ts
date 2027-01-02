import { it, expect, beforeEach, vi } from 'vitest'
import { workerPool } from './worker-pool'
import { join } from 'path'
import { prepareStreamModel, prepareTextModel } from './prepare-text-model'
import type { AppContext } from './app-context'

const mocks = vi.hoisted(() => ({ get: vi.fn(), warm: vi.fn(), pressure: vi.fn(), installed: vi.fn() }))
vi.mock('./store', () => ({store:{get:mocks.get}}))
vi.mock('./worker-pool', () => ({workerPool:{isAlive:false,warmIfIdle:mocks.warm}}))
vi.mock('./performance-state', () => ({performanceState:mocks.pressure}))
vi.mock('../engines/model-downloader', () => ({
  HY_MT3_VARIANTS:{Q4_K_M:{filename:'hy.gguf'}},
  PLAMO_3_VARIANTS:{Q4_K_M:{filename:'test.gguf'}},
  installedGGUFPath:(name: string) => mocks.installed(name) ? join('/local', name) : undefined
}))
beforeEach(() => {
  vi.resetAllMocks()
  mocks.installed.mockReturnValue(true)
  mocks.warm.mockResolvedValue(undefined)
  mocks.pressure.mockReturnValue({thermalState:'fair',auxiliaryWorkPaused:true,speculativeTranslationPaused:false})
})
it('permits an explicit panel at fair temperatures and checks eligibility again inside the queue', async () => {
  const ctx = {pipelineStarting:false} as AppContext
  await prepareTextModel(ctx,()=>true)
  expect(mocks.warm).toHaveBeenCalledOnce()
  const [options, eligible] = mocks.warm.mock.calls[0]
  expect(options.modelType).toBe('plamo-3')
  expect(eligible()).toBe(true)
  ctx.pipelineStarting = true
  expect(eligible()).toBe(false)
})
it('skips inactive panels, missing weights, low power, cooldown and OS pressure', async () => {
  const ctx = {} as AppContext
  await prepareTextModel(ctx,()=>false)
  expect(mocks.installed).not.toHaveBeenCalled()
  mocks.installed.mockReturnValueOnce(false)
  await prepareTextModel(ctx,()=>true)
  for (const policy of [{lowPowerMode:true},{coolingDown:true},{speculativeTranslationPaused:true}]) {
    mocks.pressure.mockReturnValue(policy)
    await prepareTextModel(ctx,()=>true)
  }
  expect(mocks.warm).not.toHaveBeenCalled()
  expect(mocks.installed).toHaveBeenCalledOnce()
})

it('acknowledges only the requested loaded model, never a skipped or failed load', async () => {
  const ctx = {} as AppContext
  mocks.warm.mockRejectedValueOnce(new Error('unavailable'))
  expect(await prepareTextModel(ctx, () => true)).toBe(false)
  Object.assign(workerPool, { isAlive: true, loadedModelPath: '/other/model' })
  try {
    expect(await prepareTextModel(ctx, () => true)).toBe(false)
    Object.assign(workerPool, { loadedModelPath: join('/local','test.gguf') })
    expect(await prepareTextModel(ctx, () => true)).toBe(true)
    expect(mocks.warm).toHaveBeenCalledOnce()
  } finally {
    Object.assign(workerPool, { isAlive: false, loadedModelPath: null })
  }
})

it('only overlaps a selected local stream with a visible launch or foreground check', () => {
  const settings: Record<string, unknown> = {
    hasCompletedSetup: true, audioSource: 'stream', translationEngine: 'offline-plamo3',
    liveStreamUrl: 'https://example.org/live'
  }
  mocks.get.mockImplementation((key: string) => settings[key])
  const ctx = {} as AppContext
  prepareStreamModel(ctx, () => false)
  for (const [key, value] of Object.entries({ audioSource: 'system', liveStreamUrl: ' ', hasCompletedSetup: false,
    translationEngine: 'auto', cloudRealtimeEnabled: true, geminiLiveEnabled: true })) {
    const saved = settings[key]
    settings[key] = value
    prepareStreamModel(ctx, () => true)
    settings[key] = saved
  }
  expect(mocks.warm).not.toHaveBeenCalled()
  prepareStreamModel(ctx, () => true)
  expect(mocks.warm).toHaveBeenCalledOnce()
  settings.audioSource = 'microphone'
  expect(mocks.warm.mock.calls[0][1]()).toBe(false)
})

it('warms the selected Hy-MT3 file only while the saved choice still matches', async () => {
  let mode = 'offline-hymt3'
  mocks.get.mockImplementation(key => key === 'translationEngine' ? mode : undefined)
  mocks.installed.mockReturnValue(false)
  await prepareTextModel({} as AppContext, () => true)
  expect(mocks.warm).not.toHaveBeenCalled()
  mocks.installed.mockReturnValue(true)
  await prepareTextModel({} as AppContext, () => true)
  const [options, eligible] = mocks.warm.mock.calls[0]
  expect(options).toMatchObject({ modelType: 'hunyuan-mt-3', modelPath: join('/local', 'hy.gguf') })
  expect(eligible()).toBe(true)
  mode = 'offline-plamo3'
  expect(eligible()).toBe(false)
})

it('blocks text and livestream warmup while off and invalidates an older lease on a quick restart', async () => {
  const { power } = await import('./translation-power')
  const settings: Record<string, unknown> = {
    hasCompletedSetup: true, audioSource: 'stream', translationEngine: 'offline-plamo3',
    liveStreamUrl: 'https://example.org/stream'
  }
  mocks.get.mockImplementation((key: string) => settings[key])
  const ctx = {} as AppContext
  prepareStreamModel(ctx, () => true)
  expect(mocks.warm).toHaveBeenCalledOnce()
  const previous = mocks.warm.mock.calls[0][1]
  expect(previous()).toBe(true)
  try {
    power.set(false)
    prepareStreamModel(ctx, () => true)
    expect(await prepareTextModel(ctx, () => true)).toBe(false)
    expect(mocks.warm).toHaveBeenCalledOnce()
    expect(previous()).toBe(false)
  } finally { power.set(true) }
  expect(previous()).toBe(false)
  prepareStreamModel(ctx, () => true)
  expect(mocks.warm).toHaveBeenCalledTimes(2)
})

it('tracks the Cantonese caption worker independently of the text model', async () => {
  const settings: Record<string, unknown> = {
    hasCompletedSetup: true, audioSource: 'stream', translationEngine: 'offline-plamo3',
    liveStreamUrl: 'https://example.org/live', targetLanguage: 'yue', slmKvCacheQuant: false
  }
  mocks.get.mockImplementation((key: string) => settings[key])
  const ctx = {} as AppContext
  prepareStreamModel(ctx, () => true)
  expect(mocks.warm).toHaveBeenCalledOnce()
  const [options, eligible] = mocks.warm.mock.calls[0]
  expect(options).toMatchObject({ modelType: 'hunyuan-mt-3', modelPath: join('/local', 'hy.gguf'), kvCacheQuant: true })
  expect(eligible()).toBe(true)
  await prepareTextModel(ctx, () => true)
  expect(mocks.warm.mock.calls[1][0]).toMatchObject({ modelType: 'plamo-3', kvCacheQuant: false })
  settings.targetLanguage = 'zh'
  expect(eligible()).toBe(false)
  prepareStreamModel(ctx, () => true)
  expect(mocks.warm.mock.calls[2][0].modelType).toBe('plamo-3')
  settings.targetLanguage = 'yue'
  expect(mocks.warm.mock.calls[2][1]()).toBe(false)
})

it('revokes a queued warmup if the installed model disappears before the worker starts', async () => {
  await prepareTextModel({} as AppContext, () => true)
  const [, eligible] = mocks.warm.mock.calls[0]
  expect(eligible()).toBe(true)
  mocks.installed.mockReturnValue(false)
  expect(eligible()).toBe(false)
})
