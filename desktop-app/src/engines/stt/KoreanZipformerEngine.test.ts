import { beforeEach, expect, it, vi } from 'vitest'
import type { STTEngine, STTResult } from '../types'

vi.mock('electron', () => ({ app: { getPath: () => '/test' } }))
vi.mock('./SenseVoiceSherpaEngine', () => ({ SenseVoiceSherpaEngine: class {} }))

import { KoreanZipformerEngine, koreanZipformerUrl } from './KoreanZipformerEngine'
import { koreanZipformerConfig } from './korean-zipformer-model'

function fallbackEngine() {
  const initialize = vi.fn(async () => {})
  const processAudio = vi.fn(async (): Promise<STTResult | null> => ({
    text: '대체 결과', language: 'ko', isFinal: true, timestamp: 1
  }))
  const dispose = vi.fn(async () => {})
  const setLanguage = vi.fn()
  return {
    engine: { id: 'fallback', name: 'fallback', isOffline: true, initialize, processAudio, dispose, setLanguage } as STTEngine,
    initialize, processAudio, dispose, setLanguage
  }
}

beforeEach(() => vi.clearAllMocks())

it('downloads root-level files from the pinned publisher revision', () => {
  expect(koreanZipformerUrl('tokens.txt')).toBe(
    'https://huggingface.co/kangkyu/icefall-asr-ko-streaming-zipformer-174m/resolve/f0e73b1653c3ea75898c6d949dd71c690c9121da/tokens.txt'
  )
  expect(koreanZipformerUrl('tokens.txt')).not.toContain('174m_streaming')
})

it('matches the benchmarked chunk-32 streaming recognizer configuration', () => {
  expect(koreanZipformerConfig('/models')).toMatchObject({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: expect.stringContaining('chunk-32-left-128.int8.onnx'),
        decoder: expect.stringContaining('chunk-32-left-128.int8.onnx'),
        joiner: expect.stringContaining('chunk-32-left-128.int8.onnx')
      },
      numThreads: 2,
      provider: 'cpu',
      modelType: 'zipformer2'
    },
    decodingMethod: 'modified_beam_search',
    maxActivePaths: 8,
    enableEndpoint: 0
  })
})

it('warms one isolated worker and forwards Korean audio', async () => {
  const fallback = fallbackEngine()
  const initialize = vi.fn(async () => {})
  const transcribe = vi.fn(async (): Promise<STTResult | null> => ({
    text: '안녕하세요', language: 'ko', isFinal: true, timestamp: 2
  }))
  const dispose = vi.fn()
  const workerFactory = vi.fn(() => ({ initialize, transcribe, dispose }))
  const engine = new KoreanZipformerEngine({
    fallback: fallback.engine,
    prepareModel: async () => '/models/korean',
    workerFactory
  })

  await Promise.all([engine.initialize(), engine.initialize()])
  expect(workerFactory).toHaveBeenCalledOnce()
  expect(workerFactory).toHaveBeenCalledWith('/models/korean')
  expect(initialize).toHaveBeenCalledOnce()
  const samples = new Float32Array(16000)
  await expect(engine.processAudio(samples, 16000, { speechSeconds: 0.8 })).resolves.toMatchObject({ text: '안녕하세요', language: 'ko' })
  expect(transcribe).toHaveBeenCalledWith({ samples, sampleRate: 16000, evidence: { speechSeconds: 0.8 } })
  expect(fallback.initialize).not.toHaveBeenCalled()
  await engine.dispose()
  expect(dispose).toHaveBeenCalledOnce()
})

it('falls back to fixed Korean SenseVoice when model preparation fails', async () => {
  const fallback = fallbackEngine()
  const engine = new KoreanZipformerEngine({
    fallback: fallback.engine,
    prepareModel: async () => { throw new Error('offline') },
    workerFactory: vi.fn()
  })

  await expect(engine.initialize()).resolves.toBeUndefined()
  expect(fallback.setLanguage).toHaveBeenCalledWith('ko')
  expect(fallback.initialize).toHaveBeenCalledOnce()
  const samples = new Float32Array(8000)
  await expect(engine.processAudio(samples, 16000)).resolves.toMatchObject({ text: '대체 결과', language: 'ko' })
  expect(fallback.processAudio).toHaveBeenCalledWith(samples, 16000, undefined)
  await engine.dispose()
})

it('switches to fallback and retries the same audio after a worker failure', async () => {
  const fallback = fallbackEngine()
  const dispose = vi.fn()
  const engine = new KoreanZipformerEngine({
    fallback: fallback.engine,
    prepareModel: async () => '/models/korean',
    workerFactory: () => ({ initialize: async () => {}, transcribe: async () => { throw new Error('native crash') }, dispose })
  })
  await engine.initialize()
  const samples = new Float32Array(16000)
  await expect(engine.processAudio(samples, 16000)).resolves.toMatchObject({ text: '대체 결과' })
  expect(dispose).toHaveBeenCalledOnce()
  expect(fallback.initialize).toHaveBeenCalledOnce()
  expect(fallback.processAudio).toHaveBeenCalledWith(samples, 16000, undefined)
  await engine.dispose()
})

it('waits for one concurrent fallback initialization before decoding', async () => {
  const fallback = fallbackEngine()
  let release!: () => void
  fallback.initialize.mockImplementation(() => new Promise<void>(resolve => { release = resolve }))
  const engine = new KoreanZipformerEngine({
    fallback: fallback.engine,
    prepareModel: async () => { throw new Error('offline') }
  })
  const initializing = engine.initialize()
  await vi.waitFor(() => expect(fallback.initialize).toHaveBeenCalledOnce())
  const decoding = engine.processAudio(new Float32Array(1600), 16000)
  await Promise.resolve()
  expect(fallback.processAudio).not.toHaveBeenCalled()
  release()
  await expect(Promise.all([initializing, decoding])).resolves.toHaveLength(2)
  expect(fallback.processAudio).toHaveBeenCalledOnce()
  await engine.dispose()
})

it('returns null instead of leaking a fallback decode failure', async () => {
  const fallback = fallbackEngine()
  fallback.processAudio.mockRejectedValue(new Error('fallback decode failed'))
  const engine = new KoreanZipformerEngine({
    fallback: fallback.engine,
    prepareModel: async () => { throw new Error('offline') }
  })
  await engine.initialize()
  await expect(engine.processAudio(new Float32Array(1600), 16000)).resolves.toBeNull()
  expect(fallback.processAudio).toHaveBeenCalledOnce()
  await engine.dispose()
})

it('returns to a working primary after both initializers failed', async () => {
  const fallback = fallbackEngine()
  fallback.initialize.mockRejectedValueOnce(new Error('no fallback'))
  const prepareModel = vi.fn(async () => '/models/korean').mockRejectedValueOnce(new Error('offline'))
  const transcribe = vi.fn(async () => null)
  const engine = new KoreanZipformerEngine({
    fallback: fallback.engine, prepareModel,
    workerFactory: () => ({ initialize: async () => {}, transcribe, dispose: vi.fn() })
  })
  await expect(engine.initialize()).rejects.toThrow('no fallback')
  await engine.initialize()
  await engine.processAudio(new Float32Array(1600), 16000)
  expect(transcribe).toHaveBeenCalledOnce()
  expect(fallback.processAudio).not.toHaveBeenCalled()
  await engine.dispose()
})

it('drops a fallback result completed after disposal', async () => {
  const fallback = fallbackEngine()
  const engine = new KoreanZipformerEngine({
    fallback: fallback.engine, prepareModel: async () => { throw new Error('offline') }
  })
  await engine.initialize()
  fallback.processAudio.mockImplementationOnce(async () => {
    await engine.dispose()
    return { text: 'old session', language: 'ko', isFinal: true, timestamp: 1 }
  })
  expect(await engine.processAudio(new Float32Array(1600), 16000)).toBeNull()
  expect(fallback.processAudio).toHaveBeenCalledOnce()
})
