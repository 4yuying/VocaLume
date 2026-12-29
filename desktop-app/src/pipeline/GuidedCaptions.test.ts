import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import type { TimedWord } from '../engines/types'
import { ContextBuffer } from './ContextBuffer'
import { LocalAgreement } from './LocalAgreement'
import { StreamingProcessor, type StreamingDeps } from './StreamingProcessor'

const RATE = 16000
const words = (...said: Array<[string, number, number]>): TimedWord[] => said.map(([text, start, end]) => ({ text, start, end }))
const FINISHED = words(['今日は', 0.2, 0.7], ['買い物に', 0.7, 1.3], ['行きました', 1.3, 2])
const CONTINUED = [...FINISHED, ...words(['それから', 2.3, 2.8], ['映画も', 2.8, 3.3], ['見ました', 3.3, 3.9])]

/** A PLaMo pipeline on a capture that ends its captions where results say. */
function fixture(serial = false) {
  const spoken = { words: FINISHED }
  const recognizeWords = vi.fn(async (_audio: Float32Array, _rate: number, _signal?: AbortSignal) => spoken.words)
  const translate = vi.fn(async (_text: string) => '今天去買東西了')
  const translateFinal = vi.fn(async (_text: string) => '重新翻譯')
  const translator = { id: 'plamo-3', translate, ...(serial && { translateSimulMt: translate }) }
  const emitter = new EventEmitter()
  const shown = vi.fn()
  emitter.on('interim-result', shown)
  const processor = new StreamingProcessor({
    emitter, agreement: new LocalAgreement(), contextBuffer: new ContextBuffer(),
    getSTTEngine: () => ({ processAudio: vi.fn(), recognizeWords }), getTranslator: () => translator,
    getGlossary: () => [], translateFinal, getSimulMtConfig: () => ({ enabled: serial, waitK: 3 }),
    getSourceLanguage: () => 'ja', resolveTargetLanguage: () => 'zh', incrementProcessing() {}, decrementProcessing() {}, getGeneration: () => 1
  } as unknown as StreamingDeps)
  const evidence = (id: number, end: number, speechEnd: number) => ({
    guided: true as const, segment: `1:${id}`, speechSeconds: 1, speechEndSample: speechEnd * RATE, captureStartSample: 0, captureEndSample: end
  })
  const preview = (seconds: number, speechEnd = seconds) =>
    processor.processStreaming(new Float32Array(seconds * RATE), RATE, evidence(1, seconds * RATE, speechEnd))
  const final = (end: number) => processor.finalizeStreaming(new Float32Array(end), RATE, evidence(1, end, end / RATE))
  return { spoken, recognizeWords, translate, translateFinal, shown, processor, preview, final }
}

let f: ReturnType<typeof fixture>
beforeEach(() => { f = fixture() })
afterEach(() => f.processor.reset())

it('tells the capture how long to wait before the words are sure enough to show', async () => {
  f.spoken.words = words(['はい', 0.3, 0.6])
  const result = await f.preview(1)
  expect(result).toMatchObject({ sourceText: '', translatedText: '', isInterim: true, guide: { pauseSamples: expect.any(Number) } })
  expect(f.shown).not.toHaveBeenCalled()
})

it('translates a caption as soon as its end is known and shows that result', async () => {
  f.spoken.words = CONTINUED
  const result = await f.preview(3.9)
  expect(result).toMatchObject({ sourceText: '今日は買い物に行きました', guide: { endSample: expect.any(Number) } })
  expect(f.translate).toHaveBeenCalledOnce()

  const final = await f.final(result!.guide!.endSample!)
  expect(final).toMatchObject({ sourceText: '今日は買い物に行きました', translatedText: '今天去買東西了' })
  expect(f.recognizeWords).toHaveBeenCalledOnce()
  expect(f.translateFinal).not.toHaveBeenCalled()
})

it('translates during a pause, but not while the speaker goes on', async () => {
  await f.preview(2)
  expect(f.translate).not.toHaveBeenCalled()
  await f.preview(2.25, 2)
  expect(f.translate).toHaveBeenCalledOnce()
})

it('reads a pause again, since it may end the caption', async () => {
  const before = await f.preview(2.25, 2)
  const after = await f.preview(2.75, 2)
  expect(f.recognizeWords).toHaveBeenCalledTimes(2)
  expect(before!.guide!.endSample).toBeUndefined()
  expect(after!.guide!.endSample).toBeGreaterThan(2 * RATE)
})

it.each([false, true])('cancels a guided final on a source reset before short-speech retries (serial %s)', async serial => {
  const run = fixture(serial)
  let finish!: (value: TimedWord[]) => void
  run.recognizeWords.mockReturnValueOnce(new Promise<TimedWord[]>(resolve => { finish = resolve }))
  const pending = run.final(RATE)
  expect(run.recognizeWords).toHaveBeenCalledOnce()
  const signal = run.recognizeWords.mock.calls[0][2]
  run.processor.resetSourceContext()
  finish(words(['はい', .1, .4]))
  expect(await pending).toBeNull()
  expect(signal?.aborted).toBe(true)
  expect(run.recognizeWords).toHaveBeenCalledOnce()
  expect(run.translateFinal).not.toHaveBeenCalled()
  expect(run.translate).not.toHaveBeenCalled()
  await run.preview(2)
  expect(run.recognizeWords).toHaveBeenCalledTimes(2)
  expect(run.recognizeWords.mock.calls[1][2]?.aborted).toBe(false)
  run.processor.reset()
})
