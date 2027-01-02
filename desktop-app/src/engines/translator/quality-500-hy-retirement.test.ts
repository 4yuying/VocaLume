import { beforeEach, expect, it, vi } from 'vitest'
import { localHyQuality } from './local-hy-quality'

const probe = vi.hoisted(() => ({
  started: Promise.withResolvers<void>(), release: Promise.withResolvers<void>(),
  created: 0, disposed: 0, pools: 0, pressure: 'nominal'
}))
vi.mock('node:os', () => ({totalmem: () => 16 * 1024 ** 3}))
vi.mock('../../main/performance-state', () => ({
  performanceState: () => ({memoryPressure: probe.pressure, auxiliaryWorkPaused: false, lowPowerMode: false})
}))
vi.mock('../../main/worker-pool', () => ({WorkerPool: class {constructor() { probe.pools++ }}}))
vi.mock('../model-downloader', () => ({
  installedGGUFPath: () => 'synthetic/synthetic.gguf',
  HY_MT3_VARIANTS: { Q4_K_M: {filename: 'synthetic.gguf'} }
}))
vi.mock('./HunyuanMT3Translator', () => ({
  HunyuanMT3Translator: class {
    id = ++probe.created
    constructor(private options: {onProgress: (text: string) => void}) {}
    async initialize() {
      this.options.onProgress('start ' + this.id)
      if (this.id === 1) {
        probe.started.resolve()
        await probe.release.promise
      }
      // Once acquire starts it can complete despite cancellation.
      this.options.onProgress('loaded ' + this.id)
    }
    cancelPendingLoad() {}
    async translate() { return 'result ' + this.id }
    async dispose() { probe.disposed++ }
  }
}))

beforeEach(() => {
  probe.started = Promise.withResolvers<void>()
  probe.release = Promise.withResolvers<void>()
  probe.created = probe.disposed = probe.pools = 0
  probe.pressure = 'nominal'
})

it('suspending a live acquire hides its late status and waits for release before restart', async () => {
  const messages: string[] = []
  const quality = localHyQuality(true, value => messages.push(value))
  const old = quality.translate('First', 'en', 'zh')
  await probe.started.promise
  quality.releaseOptionalModel!('suspended')
  const fresh = quality.translate('Second', 'en', 'zh')
  await Promise.resolve()
  expect(probe.created).toBe(1)
  probe.release.resolve()
  await expect(old).rejects.toMatchObject({name: 'AbortError'})
  await expect(fresh).resolves.toBe('result 2')
  expect(messages).toEqual(['start 1','start 2','loaded 2'])
  expect(probe.disposed).toBe(1)
  await quality.dispose()
  expect(probe.disposed).toBe(2)
})

it('memory retirement finishes the current cue, then reuses one new instance under pressure', async () => {
  const messages: string[] = []
  const quality = localHyQuality(true, value => messages.push(value))
  const cue = quality.translate('First', 'en', 'zh')
  await probe.started.promise
  probe.pressure = 'warning'
  quality.releaseOptionalModel!('memory')
  probe.release.resolve()
  await expect(cue).resolves.toBe('result 1')
  expect(messages).toEqual(['start 1','loaded 1'])
  await expect(quality.translate('Second', 'en', 'zh')).resolves.toBe('result 2')
  await expect(quality.translate('Third', 'en', 'zh')).resolves.toBe('result 2')
  expect(probe.created).toBe(2)
  expect(probe.pools).toBe(1)
  await quality.dispose()
  expect(probe.disposed).toBe(2)
})
