import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioCaptureStartError } from './useAudioCapture'
import { useSettingsState } from './useSettingsState'

const session = vi.hoisted(() => ({
  audio: { start: vi.fn(), stop: vi.fn() },
  noiseSuppression: { enabled: false },
  crashedSession: { config: { mode: 'e2e' } as Record<string, unknown> },
  isStarting: false,
  setIsStarting: vi.fn(),
  setIsRunning: vi.fn(),
  setStatus: vi.fn(),
  setCrashedSession: vi.fn(),
  startSessionTimer: vi.fn(),
  stopSessionTimer: vi.fn()
}))

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useRef: (initial: unknown) => ({ current: initial }),
  useEffect: (effect: () => void) => effect(),
  useState: (initial: unknown) => [initial, vi.fn()]
}))
vi.mock('./useEngineSettings', () => ({ useEngineSettings: () => ({ engineMode: 'offline-hymt3' }) }))
vi.mock('./useDisplaySettings', () => ({ useDisplaySettings: () => ({}) }))
vi.mock('./useSubtitleSettings', () => ({ useSubtitleSettings: () => ({}) }))
vi.mock('./useLanguageSettings', () => ({ useLanguageSettings: () => ({
  sourceLanguage: 'ja', targetLanguage: 'zh', sttEngine: 'haas-ja-fast'
}) }))
vi.mock('./useSessionSettings', () => ({ useSessionSettings: () => session }))

describe('start and resume desktop capture', () => {
  const pipelineStart = vi.fn()
  const pipelineStop = vi.fn()
  const saveSettings = vi.fn().mockResolvedValue(undefined)

  beforeEach(() => {
    vi.clearAllMocks()
    session.crashedSession.config = { mode: 'e2e' }
    pipelineStart.mockResolvedValue({ success: true })
    pipelineStop.mockResolvedValue({})
    session.audio.start.mockResolvedValue(undefined)
    vi.stubGlobal('window', { api: { pipelineStart, pipelineStop, saveSettings } })
  })

  afterEach(() => vi.unstubAllGlobals())

  it('saves Hy-MT3 and allows the initial model download to exceed two minutes', async () => {
    vi.useFakeTimers()
    try {
      pipelineStart.mockImplementationOnce(() => new Promise(resolve => {
        setTimeout(() => resolve({ success: true }), 180_000)
      }))
      const started = useSettingsState().handleStart()
      await vi.advanceTimersByTimeAsync(180_000)
      expect(await started).toBe(true)
      expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ translationEngine: 'offline-hymt3' }))
      expect(pipelineStart).toHaveBeenCalledWith(expect.objectContaining({
        mode: 'cascade', sttEngineId: 'haas-ja-fast', translatorEngineId: 'hunyuan-mt-3'
      }), true)
      expect(session.audio.start).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops the started pipeline when audio capture fails and keeps the session retryable', async () => {
    const error = new AudioCaptureStartError('No system audio was captured.')
    session.audio.start.mockRejectedValueOnce(error)
    await useSettingsState().handleResume()

    expect(session.audio.start).toHaveBeenCalledWith({ captureMode: 'realtime' })
    expect(session.audio.stop).toHaveBeenCalledOnce()
    expect(pipelineStop).toHaveBeenCalledOnce()
    expect(session.setStatus).toHaveBeenLastCalledWith(error.message)
    expect(session.setIsRunning).toHaveBeenLastCalledWith(false)
    expect(session.setIsStarting).toHaveBeenLastCalledWith(false)
    expect(session.setCrashedSession).not.toHaveBeenCalled()
  })

  it('leaves capture and pipeline alone if the pipeline rejects resume', async () => {
    pipelineStart.mockResolvedValueOnce({ error: 'Browser is using the pipeline.' })
    await useSettingsState().handleResume()

    expect(session.audio.start).not.toHaveBeenCalled()
    expect(pipelineStop).not.toHaveBeenCalled()
  })

  it('does not restore a crashed translation or start a file after switching off', async () => {
    const state = useSettingsState(false)
    await state.handleResume()
    expect(await state.handleStart({ captureAudio: false })).toBe(false)
    expect(pipelineStart).not.toHaveBeenCalled()
    expect(session.audio.start).not.toHaveBeenCalled()
  })

  it('runs live transcription without replacing the saved Hy-MT3 preference', async () => {
    expect(await useSettingsState(false).handleStart()).toBe(true)
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ translationEngine: 'offline-hymt3' }))
    expect(pipelineStart).toHaveBeenCalledWith({
      mode: 'cascade', sttEngineId: 'haas-ja-fast', translatorEngineId: 'transcription-only', mediaFileSession: false
    }, true)
    expect(session.audio.start).toHaveBeenCalledWith(expect.objectContaining({ captureMode: 'cascade' }))
    expect(await useSettingsState(true).handleStart()).toBe(true)
    expect(pipelineStart).toHaveBeenLastCalledWith(expect.objectContaining({ translatorEngineId: 'hunyuan-mt-3' }), true)
  })

  it('restores pause-based segmentation for public cloud captions', async () => {
    session.crashedSession.config = { mode: 'cascade', translatorEngineId: 'google-public-translate' }
    await useSettingsState().handleResume()
    expect(session.audio.start).toHaveBeenCalledWith({ captureMode: 'cascade', preferPauseBoundaries: true })
    expect(session.setIsRunning).toHaveBeenLastCalledWith(true)
  })
})
