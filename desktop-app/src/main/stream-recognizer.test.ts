import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cancelStandby, prepareRecognizer, takeRecognizer } from './stream-recognizer'
import { power } from './translation-power'
import type { AppContext } from './app-context'

const f = vi.hoisted(() => ({
  paths: vi.fn(), verified: vi.fn(), prepare: vi.fn(), dispose: vi.fn(),
  pressure: vi.fn(), unsubscribe: vi.fn()
}))
vi.mock('../engines/stt/haas-library', () => ({
  haasModels: { haas8: { bytes: 3, sha: 'digest' } }, haasPaths: f.paths
}))
vi.mock('../engines/speech-files', () => ({ verified: f.verified }))
vi.mock('../engines/stt/HaasJaEngine', () => ({ HaasJaEngine: class {
  prepareLive = f.prepare
  dispose = f.dispose
} }))
vi.mock('./performance-state', () => ({
  performanceState: f.pressure, subscribePerformanceState: () => f.unsubscribe
}))
vi.mock('./store', () => ({ store: { get: (key: string) => ({
  hasCompletedSetup: true, sourceLanguage: 'ja', audioSource: 'stream', translationEngine: 'offline-plamo3',
  liveStreamUrl: 'https://www.twitch.tv/fixture', sttEngine: 'haas-ja-fast', speechSelections: { ja: 'haas8' }
} as Record<string, unknown>)[key] } }))

const platform = process.platform, arch = process.arch
const prepare = (visible = true) => prepareRecognizer({} as AppContext, () => visible)
beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  Object.defineProperty(process, 'arch', { value: 'arm64' })
  vi.resetAllMocks()
  f.paths.mockReturnValue({ ready: true, model: 'selected.gguf' })
  f.verified.mockReturnValue(true)
  f.prepare.mockResolvedValue(undefined)
  f.pressure.mockReturnValue({})
})
afterEach(() => {
  cancelStandby()
  power.set(true)
  Object.defineProperty(process, 'platform', { value: platform })
  Object.defineProperty(process, 'arch', { value: arch })
})

it('keeps hidden, disabled and pressured standby away from the weights', () => {
  prepare(false)
  power.set(false)
  prepare()
  power.set(true)
  f.pressure.mockReturnValueOnce({ speculativeTranslationPaused: true })
  prepare()
  expect(f.paths).not.toHaveBeenCalled()
  expect(f.prepare).not.toHaveBeenCalled()
  f.verified.mockReturnValueOnce(false)
  prepare()
  expect(f.paths).toHaveBeenCalledOnce()
  expect(f.verified).toHaveBeenCalledWith('selected.gguf', 3, 'digest')
  expect(f.prepare).not.toHaveBeenCalled()
})

it('retires only standby on disable and hands an explicit capture exclusive ownership', async () => {
  prepare()
  prepare()
  expect(f.paths).toHaveBeenCalledOnce()
  expect(f.prepare).toHaveBeenCalledOnce()
  power.set(false)
  expect(f.dispose).toHaveBeenCalledOnce()
  expect(f.unsubscribe).toHaveBeenCalledOnce()
  power.set(true)
  prepare()
  expect(f.prepare).toHaveBeenCalledTimes(2)
  const active = takeRecognizer()
  expect(f.unsubscribe).toHaveBeenCalledTimes(2)
  power.set(false)
  expect(f.dispose).toHaveBeenCalledOnce()
  await active.dispose()
  expect(f.dispose).toHaveBeenCalledTimes(2)
})
