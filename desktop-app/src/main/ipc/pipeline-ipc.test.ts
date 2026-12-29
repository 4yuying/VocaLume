import { beforeEach, expect, it, vi } from 'vitest'
import type { AppContext } from '../app-context'
import { power } from '../translation-power'
import { startPipeline, type PipelineStartConfig } from './pipeline-ipc'

const { policy, google, disposeProvider, save } = vi.hoisted(() => ({
  policy: vi.fn(), google: vi.fn(), disposeProvider: vi.fn(async () => {}), save: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: {} }))
vi.mock('../mdm-config', () => ({ getMdmConfig: policy }))
vi.mock('../store', () => {
  const settings: Record<string, unknown> = { sourceLanguage: 'en', targetLanguage: 'ko', sttEngine: 'whisper-local' }
  return { store: { store: settings, get: (key: string) => settings[key], set: save } }
})
vi.mock('../mac-engine-availability', () => ({ getMacEngineAvailability: async () => null }))
vi.mock('../local-models', () => ({ requireSpeechChoice: () => undefined }))
vi.mock('../live-capture-claim', () => ({}))
vi.mock('../stream-recognizer', () => ({ cancelStandby: vi.fn() }))
vi.mock('../../engines/stt/HaasJaEngine', () => ({}))
vi.mock('../../engines/stt/haas-library', () => ({}))
vi.mock('../../engines/stt/qwen-speech-library', () => ({}))
vi.mock('../../engines/stt/SenseVoiceSherpaEngine', () => ({}))
vi.mock('../../engines/model-downloader', () => ({}))
vi.mock('../../engines/translator/PLaMo3Translator', () => ({ PLaMo3Translator: class {} }))
vi.mock('../../engines/translator/GoogleTranslator', () => ({
  GoogleTranslator: class {
    readonly id = 'google-translate'
    dispose = disposeProvider
    constructor() { google() }
  }
}))
vi.mock('../../logger/TranscriptLogger', () => ({ TranscriptLogger: class { startSession() {} } }))
vi.mock('../../logger/UsageAnalytics', () => ({}))

beforeEach(() => {
  vi.clearAllMocks()
  power.set(true)
})

function session(lockedEngine: string | null = null) {
  policy.mockReturnValue({ lockedEngine, managedApiKey: 'test-only' })
  // Registration is lazy. Count construction when the pipeline actually switches.
  const factories = new Map<string, () => unknown>()
  const pipeline = {
    on: vi.fn(), start: vi.fn(), setGlossary: vi.fn(), setLanguageConfig: vi.fn(), setSpeechToneMode: vi.fn(),
    setGEREnabled: vi.fn(), setSimulMt: vi.fn(), setAdaptiveRouting: vi.fn(), setDraftSttEnabled: vi.fn(),
    setDiarizationEnabled: vi.fn(), setTranslationSuspended: vi.fn(),
    registerTranslator: (id: string, create: () => unknown) => factories.set(id, create),
    switchEngine: vi.fn(async (config: PipelineStartConfig) => {
      if (config.translatorEngineId) factories.get(config.translatorEngineId)?.()
    })
  }
  const ctx = { pipeline } as unknown as AppContext
  const start = (translatorEngineId: string) => startPipeline(ctx, {
    mode: 'cascade', sttEngineId: 'whisper-local', translatorEngineId
  })
  return { pipeline, start }
}

it.each([
  { selected: 'hunyuan-mt-2', lock: null },
  { selected: 'hunyuan-mt', lock: null },
  { selected: 'google-translate', lock: 'hunyuan-mt-2' }
])('does not retry a failed local route on Google ($selected, lock $lock)', async ({ selected, lock }) => {
  const { pipeline, start } = session(lock)
  pipeline.switchEngine.mockRejectedValueOnce(new Error('Local initialization failed'))
  await expect(start(selected)).resolves.toEqual({ error: 'Error: Local initialization failed' })
  expect(pipeline.switchEngine.mock.calls.map(([config]) => config.translatorEngineId)).toEqual([lock ?? selected])
  expect(google).not.toHaveBeenCalled()
  expect(pipeline.start).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})

it.each([
  { selected: 'google-translate', lock: null },
  { selected: 'rotation-controller', lock: null },
  { selected: 'hunyuan-mt-2', lock: 'google-translate' }
])('honors an explicit cloud route ($selected, lock $lock)', async ({ selected, lock }) => {
  const { pipeline, start } = session(lock)
  await expect(start(selected)).resolves.toMatchObject({ success: true })
  expect(pipeline.switchEngine.mock.calls.map(([config]) => config.translatorEngineId)).toEqual([lock ?? selected])
  expect(google).toHaveBeenCalledOnce()
})

it('releases rotation providers on failure without retrying a different route', async () => {
  const { pipeline, start } = session()
  pipeline.switchEngine.mockRejectedValueOnce(new Error('Rotation failed'))
  await expect(start('rotation-controller')).resolves.toEqual({ error: 'Error: Rotation failed' })
  expect(pipeline.switchEngine).toHaveBeenCalledOnce()
  expect(disposeProvider).toHaveBeenCalledOnce()
})

it('keeps transcription only when translation is disabled under a managed lock', async () => {
  const { pipeline, start } = session('google-translate')
  power.set(false)
  try {
    await expect(start('hunyuan-mt-2')).resolves.toMatchObject({ success: true })
    expect(pipeline.switchEngine.mock.calls.map(([config]) => config.translatorEngineId)).toEqual(['transcription-only'])
    expect(google).not.toHaveBeenCalled()
  } finally { power.set(true) }
})
