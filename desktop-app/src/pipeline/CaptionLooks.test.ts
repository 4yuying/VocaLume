import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import type { STTEngine, TimedWord } from '../engines/types'
import { findCaptionEnd } from './CaptionBoundary'
import { ContextBuffer } from './ContextBuffer'
import { ContinuousRecognition } from './ContinuousRecognition'
import { LocalAgreement } from './LocalAgreement'
import { StreamingProcessor, type StreamingDeps } from './StreamingProcessor'

const RATE = 16000
const words = (...said: Array<[string, number, number]>): TimedWord[] => said.map(([text, start, end]) => ({ text, start, end }))
const evidence = (id: number, from: number, to: number, speechEnd = to) => ({
  guided: true as const, segment: `1:${id}`, speechSeconds: speechEnd - from, speechEndSample: Math.round((speechEnd - from) * RATE),
  captureStartSample: Math.round(from * RATE), captureEndSample: Math.round(to * RATE)
})

const PAUSED = words(['今日は', .2, .7], ['買い物に', .7, 1.3], ['行きました', 1.3, 2], ['それから', 2.5, 3], ['映画も', 3, 3.5], ['見ました', 3.5, 4.1])

/** A recognizer that answers with the next reading. */
function reader(...readings: TimedWord[][]) {
  return { processAudio: async () => null, recognizeWords: async () => readings.length > 1 ? readings.shift()! : readings[0] } as unknown as STTEngine
}
/** A recognizer that hears the words inside audio that starts at `from`. */
function listener(said: TimedWord[], from = 0) {
  return { processAudio: async () => null, recognizeWords: async (audio: Float32Array) => said.filter(word => word.start >= from - .05 && word.end <= from + audio.length / RATE)
    .map(word => ({ ...word, start: word.start - from, end: word.end - from })) } as unknown as STTEngine
}

describe('extra looks at an open caption', () => {
  const audio = (seconds: number) => new Float32Array(Math.round(seconds * RATE))

  it('shows only what two readings agree on, without claiming it as text', async () => {
    const flow = new ContinuousRecognition()
    const engine = reader(words(['明日', .1, .3]), words(['明日', .1, .4], ['は', .4, .5], ['雨', .5, .6]), words(['昨日', .1, .4], ['は', .4, .5]))
    expect(await flow.glance(engine, audio(.35), RATE, evidence(1, 0, .35))).toMatchObject({ text: '', shown: '' })
    expect(await flow.glance(engine, audio(.6), RATE, evidence(1, 0, .6))).toMatchObject({ text: '', shown: '明日' })
    const other = await flow.glance(engine, audio(.7), RATE, evidence(1, 0, .7))
    expect(other?.guide).toBeUndefined()
  })

  it('never changes the final text or the guide of the regular readings', async () => {
    const run = async (looks: boolean) => {
      const flow = new ContinuousRecognition(), out: unknown[] = [], engine = listener(PAUSED)
      for (const end of [.5, 1, 1.5, 2]) {
        if (looks) await flow.glance(engine, audio(end - .25), RATE, evidence(1, 0, end - .25))
        const { text, guide } = (await flow.preview(engine, audio(end), RATE, evidence(1, 0, end)))!
        out.push({ text, guide })
      }
      out.push((await flow.final(engine, audio(2.4), RATE, evidence(1, 0, 2.4, 2)))?.text)
      return out
    }
    expect(await run(true)).toEqual(await run(false))
  })

  describe('while music or game sound never lets the voice detector hear a pause', () => {
    const missing = (stop = '。') => words(['素材は', .1, .6], ['あと四つ', .6, 1.2], ['足りない' + stop, 1.2, 1.9])
    const listen = async (...reads: Array<[number, TimedWord[]]>) => {
      const flow = new ContinuousRecognition(), ends: Array<number | undefined> = []
      for (const [end, heard] of reads) {
        const result = await flow.glance(reader(heard), audio(end), RATE, evidence(1, 0, end))
        ends.push(result?.guide?.endSample && result.guide.endSample / RATE)
      }
      return ends
    }

    it('ends a complete sentence that three readings in a row agree on', async () => {
      const ends = await listen([2.1, missing()], [2.35, missing()], [2.6, missing()])
      expect(ends.slice(0, 2)).toEqual([undefined, undefined])
      expect(ends[2]).toBeGreaterThan(1.9)
      expect(ends[2]).toBeLessThan(2.4)
      // One or two readings are not enough: the next word may only be late.
      expect(await listen([2.6, missing()])).toEqual([undefined])
      expect(await listen([2.35, missing()], [2.6, missing()])).toEqual([undefined, undefined])
    })

    it('waits as before for an unfinished phrase', async () => {
      const topic = words(['その素材は', .1, .9], ['あと四つで', .9, 1.9])
      expect(await listen([2.1, topic], [2.35, topic], [2.6, topic], [2.85, topic], [3.1, topic])).toEqual(Array(5).fill(undefined))
    })

    it('remembers a period that later readings drop', async () => {
      const ends = await listen([2.1, missing()], [2.35, missing()], [2.6, missing('')])
      expect(ends[2]).toBeGreaterThan(1.9)
      expect(await listen([2.1, missing('')], [2.35, missing('')], [2.6, missing('')])).toEqual(Array(3).fill(undefined))
      // The next sentence may already have begun.
      const next = [...missing(''), ...words(['洞窟の', 2.45, 2.75], ['奥に', 2.75, 3.1])]
      const [, cut] = await listen([2.1, missing()], [3.2, next])
      expect(cut).toBeGreaterThan(1.9)
      expect(cut).toBeLessThan(2.45)
      expect(await listen([3.2, next])).toEqual([undefined])
      // A changed spelling still ends at the same time.
      const respelled = [...words(['そざいは', .1, .6], ['あと4つ', .6, 1.2], ['足りない', 1.2, 1.96]), ...next.slice(3)]
      expect((await listen([2.1, missing()], [3.2, respelled]))[1]).toBeCloseTo(cut!, 0)
    })

    it('does not take a period for the end when the words go on', async () => {
      const going = (...more: Array<[string, number, number]>) => [...words(['明日は', .1, .6], ['仕事が', .6, 1.2], ['あります', 1.2, 1.9]), ...words(...more)]
      const stop = words(['明日は', .1, .6], ['仕事が', .6, 1.2], ['あります。', 1.2, 1.9])
      // Without a gap, with a word that leans on the sentence, and with a clause that asks for more.
      expect((await listen([2.1, stop], [3, going(['から', 1.9, 2.2], ['行けない', 2.2, 2.9])]))[1]).toBeUndefined()
      expect((await listen([2.1, stop], [3, going(['けど', 2.1, 2.4], ['行きたい', 2.4, 2.9])]))[1]).toBeUndefined()
      const because = [...words(['明日は', .1, .6], ['仕事が', .6, 1.2], ['あるから', 1.2, 1.95])]
      expect((await listen([2.1, stop], [2.35, because]))[1]).toBeUndefined()
    })

    it('ends a complete sentence when the voice paused and went on without a new word', async () => {
      const listenTo = async (heard: TimedWord[], ...sound: Array<[number, number]>) => {
        const flow = new ContinuousRecognition(), ends: Array<number | undefined> = []
        for (const [end, speechEnd] of sound) {
          const result = await flow.glance(reader(heard), audio(end), RATE, evidence(1, 0, end, speechEnd))
          ends.push(result?.guide?.endSample && result.guide.endSample / RATE)
        }
        return ends
      }
      const ends = await listenTo(missing(), [2.14, 1.92], [2.4, 2.4])
      expect(ends[0]).toBeUndefined()
      expect(ends[1]).toBeCloseTo(2.02, 1)
      // The voice went on without a pause, only clicked, or the sentence is not complete.
      expect(await listenTo(missing(), [2.14, 2.14], [2.4, 2.4])).toEqual([undefined, undefined])
      expect(await listenTo(missing(), [2.14, 1.92], [2.25, 2.0])).toEqual([undefined, undefined])
      const topic = words(['その素材は', .1, .9], ['あと四つで', .9, 1.9])
      expect(await listenTo(topic, [2.14, 1.92], [2.4, 2.4])).toEqual([undefined, undefined])
    })
  })

  it('ends a caption at a clear pause only', async () => {
    const result = await new ContinuousRecognition().glance(listener(PAUSED), audio(4.2), RATE, evidence(1, 0, 4.2))
    expect(result?.guide?.endSample).toBeGreaterThan(2 * RATE)
    expect(result?.guide?.endSample).toBeLessThan(2.5 * RATE)
    // The regular reading may end this caption after its topic. A look leaves that to it.
    const topic = words(['まほろちゃんは', .1, 1.05], ['今日は', 1.1, 1.5], ['配信しません', 1.85, 2.9])
    expect(findCaptionEnd(topic, 3, 3)?.count).toBe(2)
    const look = await new ContinuousRecognition().glance(listener(topic), audio(3), RATE, evidence(1, 0, 3))
    expect(look?.guide).toBeUndefined()
  })

  it('keeps a shown number still until two readings agree on another one', async () => {
    const flow = new ContinuousRecognition()
    const read = (first: string, more: number): TimedWord[] => words(['敵は', .1, .5], [first, .5, .8], ['奥に', .8, 1.1], ['もう一体', 1.1, 1.6], ['います', 1.6, 2], ['から', 2, 2.2]).slice(0, more)
    const engine = reader(read('三体', 4), read('三体', 5), read('3体', 5), read('三体', 6), read('3体', 6), read('3体', 6))
    const shown: Array<string | undefined> = []
    for (const end of [1.7, 2.1, 2.2, 2.5, 2.6, 2.7]) shown.push((await flow.glance(engine, audio(end), RATE, evidence(1, 0, end)))?.shown)
    // The words at the edge of the sound follow as soon as they are settled.
    expect(shown.slice(1)).toEqual(['敵は三体奥にもう一体', '敵は三体奥にもう一体', '敵は三体奥にもう一体います', '敵は三体奥にもう一体いますから', '敵は3体奥にもう一体いますから'])
  })

  it('takes the punctuation between kept and new words from the newest reading', async () => {
    const flow = new ContinuousRecognition(), shown: Array<string | undefined> = []
    const read = (number: string, stop: string, ...more: Array<[string, number, number]>) => words(['敵は', .1, .5], [number, .5, .8], ['奥に', .8, 1.1], ['いるよ' + stop, 1.1, 1.6], ...more)
    const engine = reader(read('三体', '。'), read('三体', '。'), read('3体', '。'), read('3体', '', ['ね', 1.6, 1.9]))
    for (const end of [2, 2.1, 2.2, 2.3]) shown.push((await flow.preview(engine, audio(end), RATE, evidence(1, 0, end)))?.shown)
    expect(shown.slice(1, 3)).toEqual(['敵は三体奥にいるよ。', '敵は三体奥にいるよ。'])
    expect(shown[3]).not.toMatch(/。ね|。。/u)
  })

  it('keeps a short caption that a second reading writes in the other kana', async () => {
    const short = words(['ほら', .1, .4], ['とぶよ。', .5, 1])
    const final = (second: TimedWord[]) => new ContinuousRecognition().final(reader(short, second), audio(1.6), RATE, evidence(1, 0, 1.6, 1.05))
    expect((await final(words(['ホラ', .1, .4], ['トブヨ', .5, 1])))?.text).toBe('ほらとぶよ。')
    // Music and effects become other words every time.
    expect(await final(words(['くき', .1, .4], ['さめた', .5, 1]))).toBeNull()
  })

  it('shows a negation at once', async () => {
    const flow = new ContinuousRecognition()
    const read = (verb: string): TimedWord[] => words(['右の道は', .1, .6], ['今日', .6, .9], [verb, .9, 1.5], ['と聞いた', 1.5, 2])
    const engine = reader(read('通れます'), read('通れます'), read('通れません'))
    const at = async (end: number) => (await flow.preview(engine, audio(end), RATE, evidence(1, 0, end)))
    await at(2.1); expect((await at(2.4))?.shown).toBe('右の道は今日通れますと聞いた')
    expect((await at(2.7))?.shown).toBe('右の道は今日通れませんと聞いた')
  })

  it('recalls the words after a caption that just ended, once and only there', async () => {
    const flow = new ContinuousRecognition(), engine = listener(PAUSED)
    const end = (await flow.preview(engine, audio(4.2), RATE, evidence(1, 0, 4.2)))!.guide!.endSample! / RATE
    expect(flow.recall(RATE, evidence(2, end, 4.4))).toBe('')
    await flow.final(engine, audio(end), RATE, evidence(1, 0, end, 2))
    expect(flow.recall(RATE, evidence(2, end + 1, 4.4))).toBe('')
    // The last word was still at the edge of the sound.
    expect(flow.recall(RATE, evidence(2, end, 4.4))).toBe('それから映画も')
    expect(flow.recall(RATE, evidence(2, end, 4.5))).toBe('')
  })
})

it('does not take the first half of a set phrase for a reply', () => {
  const thanks = (gap: number): TimedWord[] => words(['ありがとう', .2, .8], ['ございます', .8 + gap, 1.5 + gap])
  for (const clear of [false, true]) expect(findCaptionEnd(thanks(.24), 1.8, 1.7, false, clear)?.count).not.toBe(1)
  expect(findCaptionEnd(words(['ありがとう', .2, .8], ['次は', 1.3, 1.6], ['右です', 1.6, 2.2]), 2.3, 2.2)?.count).toBe(1)
})

describe('looks in the streaming pipeline', () => {
  function fixture(timed = true) {
    const spoken = { words: words(['明日', .1, .4]) }
    const recognizeWords = vi.fn(async () => spoken.words)
    let finish: (text: string) => void = () => {}
    const translateFinal = vi.fn(() => new Promise<string>(resolve => { finish = resolve }))
    const emitter = new EventEmitter(), shown = vi.fn()
    emitter.on('interim-result', result => shown(result.sourceText))
    const agreement = new LocalAgreement()
    const processAudio = vi.fn(async () => null)
    const processor = new StreamingProcessor({
      emitter, agreement, contextBuffer: new ContextBuffer(),
      getSTTEngine: () => timed ? { processAudio, recognizeWords } : { processAudio }, getTranslator: () => ({ id: 'plamo-3', translate: vi.fn(async () => '') }),
      getGlossary: () => [], translateFinal, getSimulMtConfig: () => ({ enabled: false, waitK: 3 }),
      getSourceLanguage: () => 'ja', resolveTargetLanguage: () => 'zh', incrementProcessing() {}, decrementProcessing() {}, getGeneration: () => 1
    } as unknown as StreamingDeps)
    const listen = (id: number, from: number, to: number, extra = {}) =>
      processor.processStreaming(new Float32Array(Math.round((to - from) * RATE)), RATE, { ...evidence(id, from, to), ...extra })
    return { spoken, recognizeWords, processAudio, translateFinal, shown, agreement, processor, listen, finish: (text: string) => finish(text) }
  }
  let f: ReturnType<typeof fixture>
  beforeEach(() => { f = fixture() })
  afterEach(() => f.processor.reset())

  it('puts agreed words on screen and nothing else', async () => {
    const update = vi.spyOn(f.agreement, 'update'), reset = vi.spyOn(f.agreement, 'reset')
    expect(await f.listen(1, 0, .4, { glance: true })).toBeNull()
    expect(f.shown).not.toHaveBeenCalled()
    f.spoken.words = words(['明日', .1, .4], ['は', .4, .5])
    expect(await f.listen(1, 0, .65, { glance: true })).toBeNull()
    expect(f.shown.mock.calls).toEqual([['明日']])
    expect(update).not.toHaveBeenCalled(); expect(reset).not.toHaveBeenCalled(); expect(f.translateFinal).not.toHaveBeenCalled()
    // The regular preview is not late because of a look.
    expect(f.processor.previewDelayMs()).toBe(0)
  })

  it('distinguishes a decoded look without a guide from a skipped or busy look', async () => {
    const ack = vi.fn()
    const audio = new Float32Array(RATE / 2), look = { ...evidence(1, 0, .5), glance: true as const }
    const plain = fixture(false)
    try {
      expect(await plain.processor.processStreaming(audio, RATE, look, ack)).toBeNull()
      expect(ack).not.toHaveBeenCalled()
    } finally { plain.processor.reset() }
    const decoding = f.processor.processStreaming(audio, RATE, look, ack)
    const skipped = f.processor.processStreaming(audio, RATE, look, ack)
    expect(await skipped).toBeNull()
    expect(await decoding).toBeNull()
    expect(f.recognizeWords).toHaveBeenCalledTimes(1)
    expect(ack).toHaveBeenCalledTimes(1)
  })

  it('does not credit an abandoned look or a normal preview', async () => {
    const ack = vi.fn()
    const audio = new Float32Array(RATE / 2), window = evidence(1, 0, .5)
    const abandoned = f.processor.processStreaming(audio, RATE, { ...window, glance: true }, ack)
    f.processor.reset()
    await abandoned
    expect(ack).not.toHaveBeenCalled()
    await f.processor.processStreaming(audio, RATE, window, ack)
    expect(ack).not.toHaveBeenCalled()
  })

  it('does nothing on a recognizer without word times', async () => {
    const plain = fixture(false)
    expect(await plain.listen(1, 0, .6, { glance: true })).toBeNull()
    expect(plain.processAudio).not.toHaveBeenCalled(); expect(plain.shown).not.toHaveBeenCalled()
    plain.processor.reset()
  })

  it('says that it was busy with the caption before, and shows what it knows of the next one', async () => {
    f.spoken.words = PAUSED
    const end = (await f.listen(1, 0, 4.2))!.guide!.endSample! / RATE
    f.spoken.words = PAUSED.slice(0, 3)
    f.recognizeWords.mockClear()
    const final = f.processor.finalizeStreaming(new Float32Array(Math.round(end * RATE)), RATE, evidence(1, 0, end, 2))
    await vi.waitFor(() => expect(f.translateFinal).toHaveBeenCalled(), { interval: 2 })
    f.shown.mockClear(); const reads = f.recognizeWords.mock.calls.length
    expect(await f.listen(2, end, 4.4)).toMatchObject({ sourceText: '', translatedText: '', busy: true, isInterim: true })
    expect(await f.listen(2, end, 4.5)).toMatchObject({ busy: true })
    expect(f.shown.mock.calls).toEqual([['それから映画も']])
    expect(f.recognizeWords).toHaveBeenCalledTimes(reads)
    f.finish('去了'); await final
    f.spoken.words = PAUSED.slice(3).map(word => ({ ...word, start: word.start - end, end: word.end - end }))
    const heard = await f.listen(2, end, 4.7)
    expect(heard?.busy).toBeUndefined(); expect(heard?.guide).toBeDefined()
  })
})
