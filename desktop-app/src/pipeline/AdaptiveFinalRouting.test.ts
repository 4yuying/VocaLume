import { afterEach, expect, it, vi } from 'vitest'
import type { STTResult, TranslatorEngine } from '../engines/types'
import { GERProcessor } from './GERProcessor'
import { TranslationPipeline } from './TranslationPipeline'

vi.mock('../main/worker-pool', () => ({ workerPool: { isAlive: false, sendRequest: vi.fn() } }))

const audio = new Float32Array(16000).fill(.1)
const short = 'We can finish the work by tomorrow'
const long = Array(8).fill(short).join(' ')
let pipeline: TranslationPipeline

async function start(text: string, options: {
  simulMt?: boolean; qualityId?: string; confidence?: number; language?: 'en' | 'ja'
} = {}) {
  const { simulMt = true, qualityId = 'hunyuan-mt-3', confidence = .95, language = 'en' } = options
  const common = { isOffline: true, initialize: async () => {}, dispose: async () => {} }
  const recognize = vi.fn(async (): Promise<STTResult> => ({ text, language, confidence, isFinal: true, timestamp: 1 }))
  const fast = vi.fn<TranslatorEngine['translate']>().mockResolvedValue('快速')
  const quality = vi.fn<TranslatorEngine['translate']>().mockResolvedValue('定稿')
  const simul = vi.fn<NonNullable<TranslatorEngine['translateSimulMt']>>().mockResolvedValue('串流')
  const reset = vi.fn()
  pipeline = new TranslationPipeline()
  pipeline.registerSTT('speech', () => ({ ...common, id: 'speech', name: 'speech', processAudio: recognize }))
  pipeline.registerTranslator('plamo-3', () => ({
    ...common, id: 'plamo-3', name: 'primary', translate: fast, translateSimulMt: simul, resetSimulMtSession: reset
  }))
  pipeline.registerTranslator('hunyuan-mt-3', () => ({
    ...common, id: 'hunyuan-mt-3', name: 'quality', translate: quality
  }))
  pipeline.setLanguageConfig(language, 'zh')
  pipeline.setSimulMt(simulMt, 3)
  pipeline.setAdaptiveRouting({ enabled: true }, qualityId)
  await pipeline.switchEngine({ mode: 'cascade', sttEngineId: 'speech', translatorEngineId: 'plamo-3' })
  pipeline.start()
  return { recognize, fast, quality, simul, reset }
}

afterEach(async () => { await pipeline.dispose() })

it.each([false, true])('routes a long English final exactly once (SimulMT=%s)', async simulMt => {
  const { fast, quality, simul, reset } = await start(long, { simulMt })
  const result = await pipeline.finalizeStreaming(audio, 16000)
  expect(result?.translatedText).toBe('定稿')
  expect(result?.translationStage).toBeUndefined()
  expect(quality).toHaveBeenCalledOnce()
  expect(fast).not.toHaveBeenCalled()
  expect(simul).not.toHaveBeenCalled()
  if (simulMt) expect(reset).toHaveBeenCalledOnce()
})

it('keeps the short SimulMT preview and routes the low-confidence final', async () => {
  const { fast, quality, simul } = await start(short, { confidence: .5 })
  const preview = vi.fn()
  pipeline.on('interim-result', preview)
  await pipeline.processStreaming(audio, 16000)
  expect(preview).toHaveBeenCalledWith(expect.objectContaining({ translationStage: 'simulmt-partial', translatedText: '串流' }))
  expect(quality).not.toHaveBeenCalled()
  expect((await pipeline.finalizeStreaming(audio, 16000))?.translatedText).toBe('定稿')
  expect(simul).toHaveBeenCalledOnce()
  expect(simul.mock.calls[0]![4]).toBe(false)
  expect(quality).toHaveBeenCalledOnce()
  expect(fast).not.toHaveBeenCalled()
})

it('finishes the full source when SimulMT is disabled after an incremental preview', async () => {
  const { fast, quality, simul } = await start('Hello', { qualityId: 'plamo-3' })
  pipeline.setSimulMt(true, 1)
  const preview = vi.fn()
  pipeline.on('interim-result', preview)
  await pipeline.processStreaming(audio, 16000)
  expect(simul.mock.calls[0]![0]).toBe('Hello')
  expect(preview).toHaveBeenCalledWith(expect.objectContaining({ translationStage: 'simulmt-partial', translatedText: '串流' }))
  pipeline.setSimulMt(false, 1)
  expect(await pipeline.finalizeStreaming(audio, 16000)).toMatchObject({ sourceText: 'Hello', translatedText: '快速' })
  expect(simul).toHaveBeenCalledOnce()
  expect(fast).toHaveBeenCalledOnce()
  expect(quality).not.toHaveBeenCalled()
})

it.each(['plamo-3', 'missing'])('keeps SimulMT revision without a distinct ready engine (%s)', async qualityId => {
  const { fast, quality, simul, reset } = await start(long, { qualityId })
  expect((await pipeline.finalizeStreaming(audio, 16000))?.translationStage).toBe('simulmt-revised')
  expect(simul).toHaveBeenCalledOnce()
  expect(reset).toHaveBeenCalledOnce()
  expect(simul.mock.calls[0]![4]).toBe(true)
  expect(fast).not.toHaveBeenCalled()
  expect(quality).not.toHaveBeenCalled()
})

it.each([false, true])('does not restart GER after a result listener retires the caption (SimulMT=%s)', async simulMt => {
  const { quality } = await start(short, { confidence: .5, simulMt })
  pipeline.setGEREnabled(true)
  const correct = vi.spyOn(GERProcessor.prototype, 'maybeCorrect')
  try {
    pipeline.once('result', () => pipeline.setTranslationSuspended(true))
    expect((await pipeline.finalizeStreaming(audio, 16000))?.translatedText).toBe('定稿')
    expect(correct).not.toHaveBeenCalled()
    pipeline.setTranslationSuspended(false)
    await pipeline.finalizeStreaming(audio, 16000)
    expect(correct).toHaveBeenCalledOnce()
    let stopping: Promise<unknown> | undefined
    pipeline.once('result', () => { stopping = pipeline.stop() })
    expect((await pipeline.finalizeStreaming(audio, 16000))?.translatedText).toBe('定稿')
    expect(stopping).toBeDefined()
    await stopping
    expect(quality).toHaveBeenCalledTimes(3)
    expect(correct).toHaveBeenCalledOnce()
  } finally { correct.mockRestore() }
})

it.each([false, true])('retires a busy SimulMT preview and its pending source on disable (resume=%s)', async resume => {
  const { recognize, simul, fast } = await start('Sun', { qualityId: 'plamo-3' })
  pipeline.setSimulMt(true, 1)
  const held = Promise.withResolvers<string>()
  simul.mockReturnValueOnce(held.promise)
  const published: string[] = []
  pipeline.on('interim-result', result => {
    if (result.translationStage === 'simulmt-partial') published.push(result.sourceText)
  })
  vi.useFakeTimers()
  try {
    await pipeline.processStreaming(audio, 16000)
    expect(simul).toHaveBeenCalledOnce()
    const grow = async (text: string) => {
      await vi.advanceTimersByTimeAsync(5001)
      recognize.mockResolvedValue({ text, language: 'en', confidence: .95, isFinal: true, timestamp: 2 })
      await pipeline.processStreaming(audio, 16000)
    }
    await grow('Sunset')
    expect(recognize).toHaveBeenCalledTimes(2)
    pipeline.setSimulMt(false, 1)
    if (resume) {
      pipeline.setSimulMt(true, 1)
      await grow('Sunsets')
    }
    expect(simul).toHaveBeenCalledOnce()
    held.resolve('舊試譯')
    await vi.advanceTimersByTimeAsync(0)
    expect(published).toEqual(resume ? ['Sunsets'] : [])
    expect(simul.mock.calls.map(call => call[0])).toEqual(resume ? ['Sun', 'Sunsets'] : ['Sun'])
    const result = await pipeline.finalizeStreaming(audio, 16000)
    expect(result?.translatedText).toBe(resume ? '串流' : '快速')
    expect(simul.mock.calls.filter(call => call[4])).toHaveLength(resume ? 1 : 0)
    expect(fast).toHaveBeenCalledTimes(resume ? 0 : 1)
  } finally {
    held.resolve('舊試譯')
    vi.useRealTimers()
  }
})

it('keeps Japanese to Chinese on the complete sentence path', async () => {
  const { quality, simul } = await start('明日の予定を確認します。', { language: 'ja', confidence: .5 })
  expect((await pipeline.finalizeStreaming(audio, 16000))?.translatedText).toBe('定稿')
  expect(quality).toHaveBeenCalledOnce()
  expect(simul).not.toHaveBeenCalled()
})

it('retries only the routed translation once and releases the serial lock after failure', async () => {
  const { recognize, fast, quality, simul } = await start(long)
  const failure = new Error('Worker process exited')
  quality.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure)
  pipeline.on('error', vi.fn())
  expect(await pipeline.finalizeStreaming(audio, 16000)).toBeNull()
  expect(quality).toHaveBeenCalledTimes(2)
  expect(recognize).toHaveBeenCalledOnce()
  expect((await pipeline.finalizeStreaming(audio, 16000))?.translatedText).toBe('定稿')
  expect(quality).toHaveBeenCalledTimes(3)
  expect(fast).not.toHaveBeenCalled()
  expect(simul).not.toHaveBeenCalled()
})

it('aborts a routed serial final on suspension without publishing or retrying it', async () => {
  const { quality } = await start(long)
  const gate = Promise.withResolvers<string>(), published = vi.fn()
  quality.mockReturnValueOnce(gate.promise)
  pipeline.on('result', published)
  const pending = pipeline.finalizeStreaming(audio, 16000)
  try {
    await vi.waitFor(() => expect(quality).toHaveBeenCalledOnce())
    pipeline.setTranslationSuspended(true)
  } finally { gate.resolve('過期') }
  expect(await pending).toBeNull()
  expect(quality.mock.calls[0]![3]?.signal?.aborted).toBe(true)
  expect(quality).toHaveBeenCalledOnce()
  expect(published).not.toHaveBeenCalled()
})

it.each([.5, .95])('uses confidence %s only for live unsegmented speech and retains the file signal', async confidence => {
  const { fast, quality } = await start(short, { confidence })
  const review = confidence === .5
  expect((await pipeline.process(audio, 16000))?.translatedText).toBe(review ? '定稿' : '快速')
  expect(quality).toHaveBeenCalledTimes(review ? 1 : 0)
  expect(fast).toHaveBeenCalledTimes(review ? 0 : 1)
  fast.mockClear()
  quality.mockClear()
  const { signal } = new AbortController()
  const file = await pipeline.process(audio, 16000, {
    prepareSource: heard => heard.text, publish: () => true, onTranslationFailure: vi.fn(), signal
  })
  expect(file?.translatedText).toBe('快速')
  expect(fast.mock.calls[0]![3]?.signal).toBe(signal)
  expect(fast).toHaveBeenCalledOnce()
  expect(quality).not.toHaveBeenCalled()
})
