import { beforeEach, expect, it, vi } from 'vitest'
import type { AppContext } from '../app-context'
import { power } from '../translation-power'
import { getMacEngineAvailability } from '../mac-engine-availability'
import { store } from '../store'
import { startPipeline, type PipelineStartConfig } from './pipeline-ipc'

const { policy, google, disposeProvider, save } = vi.hoisted(() => ({
  policy: vi.fn(), google: vi.fn(), disposeProvider: vi.fn(async () => {}), save: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: {} }))
vi.mock('../mdm-config', () => ({ getMdmConfig: policy }))
vi.mock('../store', () => {
  const settings: Record<string, unknown> = { sourceLanguage: 'en', targetLanguage: 'ko', sttEngine: 'whisper-local' }
  return { store: { get store() { return { ...settings } }, get: (key: string) => settings[key], set: save } }
})
vi.mock('../mac-engine-availability', async importOriginal => ({
  ...await importOriginal<typeof import('../mac-engine-availability')>(),
  getMacEngineAvailability: vi.fn(async () => null)
}))
vi.mock('../local-models', () => ({ requireSpeechChoice: () => undefined }))
vi.mock('../live-capture-claim', () => ({}))
vi.mock('../stream-recognizer', () => ({ cancelStandby: vi.fn() }))
vi.mock('../../engines/stt/HaasJaEngine', () => ({ isHaasAvailable: async () => true }))
vi.mock('../../engines/stt/haas-library', () => ({ haasPaths: () => ({ ready: false }) }))
vi.mock('../../engines/stt/qwen-speech-library', () => ({}))
vi.mock('../../engines/stt/SenseVoiceSherpaEngine', () => ({}))
vi.mock('../../engines/model-downloader', () => ({
  isGGUFDownloaded: () => false, PLAMO_3_VARIANTS: { Q4_K_M: { filename: 'plamo' } }
}))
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

function useSettings(settings: Record<string, unknown>) {
  const get = vi.spyOn(store, 'get').mockImplementation(key => settings[key] as never)
  const snapshot = vi.spyOn(store, 'store', 'get').mockImplementation(() => ({ ...settings }) as never)
  return { get, snapshot, restore() { snapshot.mockRestore(); get.mockRestore() } }
}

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
  const start = (translatorEngineId: string, owner: 'app' | 'extension' = 'app') => startPipeline(ctx, {
    mode: 'cascade', sttEngineId: 'whisper-local', translatorEngineId
  }, owner)
  return { pipeline, start }
}

it.each([
  ['yue', 'en', 'zh', 'en'],
  ['ja', 'zh', 'ja', 'yue'],
  ['zh', 'ja', 'auto', 'ja'],
  ['en', 'ko', 'en', 'ko']
])('keeps the tab pair %s→%s while stopping the prior pipeline, desktop now %s→%s',
  async (source, target, nextSource, nextTarget) => {
    const settings: Record<string, unknown> = {
      sourceLanguage: source, targetLanguage: target, sttEngine: 'whisper-local'
    }
    const prefs = useSettings(settings)
    try {
      const { pipeline, start } = session()
      const stop = vi.fn(async () => { Object.assign(pipeline, { active: false }) })
      Object.assign(pipeline, { active: true, stop })
      const pending = start('plamo-3', 'extension')
      expect(stop).toHaveBeenCalledTimes(1)
      // The awaited stop has yielded, but model selection has not started.
      Object.assign(settings, { sourceLanguage: nextSource, targetLanguage: nextTarget })
      const result = await pending
      if (source === nextSource && target === nextTarget) {
        expect(result).toMatchObject({ success: true })
        expect(pipeline.setLanguageConfig).toHaveBeenCalledWith(source, target)
        expect(pipeline.start).toHaveBeenCalledTimes(1)
      } else {
        expect(result).toMatchObject({ error: expect.stringContaining('語言已變更') })
        expect(pipeline.setLanguageConfig).not.toHaveBeenCalled()
        expect(pipeline.switchEngine).not.toHaveBeenCalled()
        expect(pipeline.start).not.toHaveBeenCalled()
      }
    } finally {
      prefs.restore()
    }
  })

it('uses the current options after model lookup, without rereading each field', async () => {
  const settings = {
    sourceLanguage: 'ja', targetLanguage: 'zh', speechToneMode: 'auto', sttEngine: 'whisper-local',
    gerEnabled: true, simulMtEnabled: true, simulMtWaitK: 4, draftSttEnabled: false,
    speakerDiarizationEnabled: true, adaptiveRoutingEnabled: true, adaptiveRoutingQualityEngine: 'hunyuan-mt-3',
    adaptiveRoutingShortThreshold: 8, adaptiveRoutingLongThreshold: 42
  }
  const prefs = useSettings(settings)
  try {
    const { pipeline, start } = session()
    vi.mocked(getMacEngineAvailability).mockImplementationOnce(async () => {
      settings.simulMtWaitK = 6
      settings.draftSttEnabled = true
      return null
    })
    await expect(start('plamo-3', 'extension')).resolves.toMatchObject({ success: true, prepareTranslation: true })
    expect(pipeline.setSimulMt).toHaveBeenCalledWith(true, 6)
    expect(pipeline.setDraftSttEnabled).toHaveBeenCalledWith(true)
    expect(pipeline.setGEREnabled).toHaveBeenCalledWith(true)
    expect(pipeline.setDiarizationEnabled).toHaveBeenCalledWith(true)
    expect(pipeline.setAdaptiveRouting).toHaveBeenCalledWith({ enabled: true, shortThreshold: 8, longThreshold: 42 }, 'hunyuan-mt-3')
    expect(prefs.get.mock.calls.map(([key]) => key)).not.toContain('simulMtWaitK')
    expect(prefs.get.mock.calls.map(([key]) => key)).not.toContain('adaptiveRoutingShortThreshold')
    // Snapshot count includes the before/after language and model checks.
    expect(prefs.snapshot).toHaveBeenCalledTimes(6)
  } finally { prefs.restore() }
})

it('rejects a language edit during engine discovery before switching the engine', async () => {
  const settings = { sourceLanguage: 'ja', targetLanguage: 'zh', sttEngine: 'whisper-local' }
  const prefs = useSettings(settings)
  try {
    const { pipeline, start } = session()
    vi.mocked(getMacEngineAvailability).mockImplementationOnce(async () => {
      settings.targetLanguage = 'yue'
      return null
    })
    await expect(start('plamo-3', 'extension')).resolves.toMatchObject({ error: expect.stringContaining('語言已變更') })
    expect(pipeline.switchEngine).not.toHaveBeenCalled()
    expect(pipeline.start).not.toHaveBeenCalled()
  } finally { prefs.restore() }
})

const mac = {
  appleSilicon: true, haasJa: true, qwenAsr: false, appleSpeech: false, appleTranslate: false, speakerIdentification: true
}

it.each([
  { enabled: false, quality: 'hunyuan-mt', lock: null, routed: false },
  { enabled: true, quality: 'hunyuan-mt-3', lock: null, routed: false },
  { enabled: true, quality: 'hunyuan-mt-3', lock: 'hunyuan-mt-3', routed: false },
  { enabled: true, quality: 'hunyuan-mt', lock: null, routed: true }
])('gates Twitch terms and separation on distinct translators ($enabled, $quality, $lock)', async ({ enabled, quality, lock, routed }) => {
  const settings: Record<string, unknown> = {
    sourceLanguage: 'ja', targetLanguage: 'zh', audioSource: 'stream', liveStreamUrl: 'https://www.twitch.tv/zerost_s',
    speakerDiarizationEnabled: true, adaptiveRoutingEnabled: enabled, adaptiveRoutingQualityEngine: quality
  }
  const prefs = useSettings(settings)
  try {
    for (const owner of ['app', 'extension'] as const) {
      vi.mocked(getMacEngineAvailability).mockResolvedValueOnce(mac)
      const { pipeline, start } = session(lock)
      await expect(start(lock ? 'plamo-3' : 'hunyuan-mt-3', owner)).resolves.toMatchObject({ success: true })
      const live = owner === 'app' && !routed
      expect(pipeline.setGlossary).toHaveBeenCalledWith(live ? [{ source: 'ゼロスト', target: 'Zerost' }] : [])
      expect(pipeline.setAdaptiveRouting).toHaveBeenCalledWith(expect.objectContaining({ enabled: routed }), quality)
      expect(pipeline.switchEngine.mock.calls[0][0]).toMatchObject({
        sttEngineId: 'haas-ja-fast', translatorEngineId: 'hunyuan-mt-3', overlapLocalStream: !routed, separateLiveVoices: live,
        tabCapture: owner === 'extension'
      })
    }
  } finally { prefs.restore() }
})

it.each([
  { available: false, lock: null, expected: 'plamo-3' },
  { available: true, lock: null, expected: 'apple-translate' },
  { available: false, lock: 'apple-translate', expected: 'apple-translate' }
])('resolves Apple translation at startup ($available, lock $lock)', async ({ available, lock, expected }) => {
  vi.mocked(getMacEngineAvailability).mockResolvedValueOnce({ ...mac, appleTranslate: available })
  const { pipeline, start } = session(lock)
  await expect(start('apple-translate', 'extension')).resolves.toMatchObject({ success: true })
  expect(pipeline.switchEngine.mock.calls[0][0].translatorEngineId).toBe(expected)
})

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
