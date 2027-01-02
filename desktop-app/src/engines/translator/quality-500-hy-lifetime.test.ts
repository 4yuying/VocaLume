import { beforeEach, expect, it, vi } from 'vitest'
import { LocalHyQuality, localHyQuality } from './local-hy-quality'

const state = vi.hoisted(() => ({
  gib: 16, pressure: 'nominal', paused: false, low: false, installed: true,
  pools: 0, leases: 0, downloads: 0, instances: 0, dedicated: false
}))
vi.mock('node:os', () => ({ totalmem: () => state.gib * 1024 ** 3 }))
vi.mock('../../main/performance-state', () => ({
  performanceState: () => ({ memoryPressure: state.pressure, auxiliaryWorkPaused: state.paused, lowPowerMode: state.low })
}))
vi.mock('../../main/worker-pool', () => ({
  WorkerPool: class { constructor() { state.pools++ } }
}))
vi.mock('../model-downloader', () => ({
  installedGGUFPath: () => state.installed ? 'synthetic/synthetic.gguf' : undefined,
  HY_MT3_VARIANTS: { Q4_K_M: {filename: 'synthetic.gguf'} }
}))
// Mirror only the acquire -> status notification -> initialized ordering, without any model or process.
vi.mock('./HunyuanMT3Translator', () => ({
  HunyuanMT3Translator: class {
    private ready = false
    constructor(private options: {pool?: unknown; onProgress: (value: string) => void}) {
      state.instances++
      state.dedicated = !!options.pool
    }
    async downloadModel() { state.downloads++; throw new Error('unexpected download') }
    async initialize() {
      await this.downloadModel()
      state.leases++
      this.options.onProgress('loaded')
      this.ready = true
    }
    async translate() { return '譯文' }
    async dispose() { if (this.ready) state.leases-- }
  }
}))

beforeEach(() => {
  Object.assign(state, {gib: 16, pressure: 'nominal', paused: false, low: false, installed: true,
    pools: 0, leases: 0, downloads: 0, instances: 0, dedicated: false})
})

it.each([
  [15, 'nominal', false, false, true],
  [14, 'nominal', false, false, false],
  [32, 'unknown', false, false, false],
  [32, 'warning', false, false, false],
  [32, 'nominal', true, false, false],
  [32, 'nominal', false, true, false]
] as const)('chooses a pool only on first use: %i %s %s %s', async (gib, pressure, paused, low, separate) => {
  const engine = localHyQuality(true, () => {})
  await engine.initialize()
  expect(state.instances).toBe(0)
  Object.assign(state, {gib, pressure, paused, low})
  await Promise.all([engine.translate('First', 'en', 'zh'), engine.translate('次', 'ja', 'zh')])
  expect(state.instances).toBe(1)
  expect(state.dedicated).toBe(separate)
  expect(state.pools).toBe(Number(separate))
  expect(state.downloads).toBe(0)
  await Promise.all([engine.dispose(), engine.dispose()])
  expect(state.leases).toBe(0)
})

it('does not download a model removed between startup and the first routed cue', async () => {
  const engine = localHyQuality(true, () => {})
  await engine.initialize()
  state.installed = false
  await expect(engine.translate('First', 'en', 'zh')).rejects.toThrow('Install Hy-MT3')
  expect(state.instances).toBe(0)
  expect(state.downloads).toBe(0)
  await engine.dispose()
})

it('still releases the lease if a status observer throws after acquisition', async () => {
  const engine = localHyQuality(true, () => { throw new Error('renderer gone') })
  try {
    await expect(engine.translate('First', 'en', 'zh')).resolves.toBe('譯文')
  } finally { await engine.dispose() }
  expect(state.leases).toBe(0)
})

it.each(['caller', 'dispose'])('drops a late successful completion after %s cancellation', async reason => {
  const started = Promise.withResolvers<void>()
  const result = Promise.withResolvers<string>()
  const dispose = vi.fn(async () => {})
  const engine = new LocalHyQuality(() => 'synthetic', () => ({
    id: 'synthetic', name: 'synthetic', isOffline: true, initialize: async () => {}, dispose,
    translate: async () => { started.resolve(); return result.promise }
  }))
  const controller = new AbortController()
  const pending = engine.translate('First', 'en', 'zh', {previousSegments: [], signal: controller.signal})
  await started.promise
  if (reason === 'caller') controller.abort()
  else await engine.dispose()
  result.resolve('過期')
  await expect(pending).rejects.toMatchObject({name:'AbortError'})
  await engine.dispose()
  expect(dispose).toHaveBeenCalledTimes(1)
})
