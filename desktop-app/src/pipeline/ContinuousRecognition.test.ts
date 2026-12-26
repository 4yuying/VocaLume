import { describe, expect, it, vi } from 'vitest'
import type { SpeechEvidence, STTEngine, TimedWord } from '../engines/types'
import { ContinuousRecognition, firstNewWord, matchingEnd } from './ContinuousRecognition'

const RATE = 16000

/** Sound whose samples tell their own position in the capture. */
const sound = (from: number, to: number): Float32Array =>
  Float32Array.from({ length: Math.round((to - from) * RATE) }, (_, i) => Math.round(from * RATE) + i)

const said = (text: string, start: number, end: number): TimedWord => ({ text, start, end })

/** Hears the given words wherever their sound is included. */
function listener(spoken: TimedWord[] | ((audio: Float32Array) => TimedWord[] | null), extra: Partial<STTEngine> = {}) {
  const recognizeWords = vi.fn(async (audio: Float32Array) => {
    if (typeof spoken === 'function') return spoken(audio)
    const from = audio[0] / RATE, to = from + audio.length / RATE
    return spoken.filter(word => word.start >= from && word.end <= to).map(word => said(word.text, word.start - from, word.end - from))
  })
  return { recognizeWords, engine: { recognizeWords, ...extra } as unknown as STTEngine }
}

function caption(id: number, from: number, to: number, speechEnd = to, stream = 'tab') {
  const evidence = {
    guided: true as const, segment: `${stream}:${id}`, speechSeconds: speechEnd - from, speechEndSample: Math.round((speechEnd - from) * RATE),
    captureStartSample: Math.round(from * RATE), captureEndSample: Math.round(to * RATE)
  }
  return { audio: sound(from, to), evidence }
}

const conversation = [
  said('今日は', 0.2, 0.7), said('買い物に', 0.7, 1.3), said('行きました', 1.3, 2),
  said('それから', 2.3, 2.8), said('映画も', 2.8, 3.3), said('見ました', 3.3, 3.9)
]

describe('ContinuousRecognition', () => {
  it('guides only Japanese captures that follow the guide, on engines with word times', () => {
    const recognition = new ContinuousRecognition()
    const { engine } = listener([])
    const { evidence } = caption(1, 0, 1)
    expect(recognition.canRead(engine, 'ja', evidence)).toBe(true)
    expect(recognition.canRead(engine, 'auto', evidence)).toBe(false)
    expect(recognition.canRead({} as STTEngine, 'ja', evidence)).toBe(false)
    expect(recognition.canRead(engine, 'ja', { ...evidence, guided: undefined })).toBe(false)
    expect(recognition.canRead(engine, 'ja', { ...evidence, captureEndSample: undefined })).toBe(false)
    expect(recognition.canRead(engine, 'ja')).toBe(false)
  })

  it('shows the open caption and tells the capture how long to wait', async () => {
    const { engine } = listener(conversation)
    const { audio, evidence } = caption(1, 0, 2)
    const result = await new ContinuousRecognition().preview(engine, audio, RATE, evidence)
    expect(result).toMatchObject({ text: '今日は買い物に行きました', isFinal: false })
    expect(result!.guide!.endSample).toBeUndefined()
    expect(result!.guide!.pauseSamples).toBeGreaterThan(0)
  })

  it('ends a caption where the next sentence begins and keeps the wording that heard it', async () => {
    const recognition = new ContinuousRecognition()
    const { engine, recognizeWords } = listener(conversation)
    const open = caption(1, 0, 3.9)
    const preview = await recognition.preview(engine, open.audio, RATE, open.evidence)
    const end = preview!.guide!.endSample! / RATE
    expect(preview!.text).toBe('今日は買い物に行きました')
    expect(end).toBeGreaterThanOrEqual(2)
    expect(end).toBeLessThanOrEqual(2.3)

    const ended = caption(1, 0, end)
    expect(await recognition.final(engine, ended.audio, RATE, ended.evidence)).toMatchObject({ text: '今日は買い物に行きました', isFinal: true })
    expect(recognizeWords).toHaveBeenCalledTimes(1)
  })

  it('hears the previous caption again without repeating its words', async () => {
    const recognition = new ContinuousRecognition()
    const { engine, recognizeWords } = listener(conversation)
    const first = caption(1, 0, 2.1)
    await recognition.final(engine, first.audio, RATE, first.evidence)
    const second = caption(2, 2.1, 4)
    expect(await recognition.final(engine, second.audio, RATE, second.evidence)).toMatchObject({ text: 'それから映画も見ました' })
    expect(recognizeWords.mock.calls[1][0].length).toBe(4 * RATE)
  })

  it.each([
    ['after a gap', caption(2, 2.2, 4)],
    ['in another stream', caption(2, 2.1, 4, 4, 'other')]
  ])('does not carry sound over %s', async (_case, next) => {
    const recognition = new ContinuousRecognition()
    const { engine, recognizeWords } = listener(conversation)
    const first = caption(1, 0, 2.1)
    await recognition.final(engine, first.audio, RATE, first.evidence)
    await recognition.final(engine, next.audio, RATE, next.evidence)
    expect(recognizeWords.mock.calls[1][0].length).toBe(next.audio.length)
  })

  it('does not recognize again when only silence followed', async () => {
    const recognition = new ContinuousRecognition()
    const { engine, recognizeWords } = listener(conversation.slice(0, 3))
    const open = caption(1, 0, 2.2, 2)
    await recognition.preview(engine, open.audio, RATE, open.evidence)
    const ended = caption(1, 0, 2.6, 2)
    expect(await recognition.final(engine, ended.audio, RATE, ended.evidence)).toMatchObject({ text: '今日は買い物に行きました' })
    expect(recognizeWords).toHaveBeenCalledTimes(1)
  })

  it('shows a short reply once it has been heard twice', async () => {
    const recognition = new ContinuousRecognition()
    const { engine } = listener([said('はい', 0.2, 0.6)])
    const early = caption(1, 0, 0.7), later = caption(1, 0, 0.9, 0.7), ended = caption(1, 0, 1.2, 0.7)
    expect(await recognition.preview(engine, early.audio, RATE, early.evidence)).toMatchObject({ text: '', guide: {} })
    expect(await recognition.preview(engine, later.audio, RATE, later.evidence)).toMatchObject({ text: 'はい' })
    expect(await recognition.final(engine, ended.audio, RATE, ended.evidence)).toMatchObject({ text: 'はい' })
  })

  it('drops a few words that another reading of the same sound does not repeat', async () => {
    const recognition = new ContinuousRecognition()
    const heard = ['うん', '悪鬼', 'ドン']
    const { engine } = listener(() => [said(heard.shift()!, 0.1, 0.4)])
    const open = caption(1, 0, 0.6), ended = caption(1, 0, 1.4, 1)
    await recognition.preview(engine, open.audio, RATE, open.evidence)
    expect(await recognition.final(engine, ended.audio, RATE, ended.evidence)).toBeNull()
  })

  it('keeps speech when the second reading fails', async () => {
    const replies: Array<TimedWord[] | null> = [[said('はい', 0.1, 0.4)], null]
    const { engine } = listener(() => replies.shift()!)
    const ended = caption(1, 0, 1)
    expect(await new ContinuousRecognition().final(engine, ended.audio, RATE, ended.evidence)).toMatchObject({ text: 'はい' })
  })

  it('returns nothing when recognition fails or hears no words', async () => {
    const ended = caption(1, 0, 1)
    for (const reply of [null, []]) {
      const { engine } = listener(() => reply)
      expect(await new ContinuousRecognition().final(engine, ended.audio, RATE, ended.evidence)).toBeNull()
    }
  })

  it('corrects names in the caption without the sound before it', async () => {
    const recognition = new ContinuousRecognition()
    const { engine } = listener([said('こんばんは今日も', 0.2, 1.4), said('来てくれて嬉しいです', 1.4, 2), said('狩野真穂さんの配信です', 2.3, 3.9)], {
      correctsNames: true,
      processAudio: vi.fn(async (audio: Float32Array) => ({
        text: (audio[0] === 0 ? 'こんばんは今日も来てくれて嬉しいです。' : '') + (audio.length > 2.1 * RATE || audio[0] > 0 ? '鹿乃まほろさんの配信です' : ''),
        language: 'ja' as const, isFinal: true, timestamp: 0
      }))
    })
    const first = caption(1, 0, 2.1), second = caption(2, 2.1, 4)
    expect(await recognition.final(engine, first.audio, RATE, first.evidence)).toMatchObject({ text: 'こんばんは今日も来てくれて嬉しいです。' })
    expect(await recognition.final(engine, second.audio, RATE, second.evidence)).toMatchObject({ text: '鹿乃まほろさんの配信です' })
  })

  it('still drops an outro that nobody spoke', async () => {
    const { engine } = listener([said('ご視聴ありがとうございました', 0.2, 1.8)])
    const { audio, evidence } = caption(1, 0, 2)
    const run = (speechSeconds: number): Promise<unknown> =>
      new ContinuousRecognition().final(engine, audio, RATE, { ...evidence, speechSeconds } satisfies SpeechEvidence as typeof evidence)
    expect(await run(0.3)).toBeNull()
    expect(await run(1.6)).toMatchObject({ text: 'ご視聴ありがとうございました' })
  })
})

describe('firstNewWord', () => {
  const words = [said('行き', 1, 1.4), said('ました', 1.4, 2), said('。', 2, 2), said('それ', 2.2, 2.5), said('から', 2.5, 2.8)]

  it('starts at the cut when the wording gives no better answer', () => {
    expect(firstNewWord(words, 2.1, '別の言葉')).toBe(3)
  })

  it('follows the wording when word times moved between two readings', () => {
    expect(firstNewWord(words, 1.6, '買い物に行きました')).toBe(3)
    expect(firstNewWord(words, 2.4, '買い物に行きました')).toBe(3)
  })

  it('returns the number of words when all of them were shown', () => {
    expect(firstNewWord(words, 3, 'それから')).toBe(words.length)
  })
})

it('cuts a corrected text where the words before the caption end', () => {
  expect(matchingEnd('嬉しいです。鹿乃まほろさんの配信', '嬉しいです', '狩野真穂さんの配信')).toBe('鹿乃まほろさんの配信')
  expect(matchingEnd('鹿乃まほろさんの配信です', '狩野真穂さんの', '配信です')).toBe('配信です')
  expect(matchingEnd('同じ文', '', '同じ文')).toBe('同じ文')
})

it('keeps a reply repeated after a real silence', () => {
  expect(firstNewWord([said('別の声', 0, .8), said('了解', 1.23, 1.55)], 1, '了解')).toBe(1)
})

it('does not prepend the last speaker after a complete sentence and a long pause', async () => {
  const r = new ContinuousRecognition()
  const { engine, recognizeWords } = listener(conversation)
  for (const c of [caption(1, 0, 2.5, 2), caption(2, 2.5, 4)]) await r.final(engine, c.audio, RATE, c.evidence)
  expect(recognizeWords.mock.calls[1][0][0]).toBe(2.5 * RATE)
})

it.each([
  ['ヘリでオイルリグに2回行かない', true],
  ['ヘリでオイルリグに行く', false],
  ['ヘリでオイルリグに2回行く', false]
])('accepts only the requested spelling in a second hearing of %s', async (candidate, valid) => {
  const source = 'ヘリでオイルリーグに2回行かない'
  const recognizeWithHints = vi.fn(async () => ({ text: candidate, language: 'ja' as const, isFinal: true, timestamp: 1 }))
  const { engine } = listener([said(source, .1, 1.8)], { recognizeWithHints })
  const { audio, evidence } = caption(1, 0, 2)
  const result = await new ContinuousRecognition().final(engine, audio, RATE, evidence)
  expect(recognizeWithHints).toHaveBeenCalledOnce()
  expect(result?.text).toBe(valid ? candidate : source)
})

it('excludes the game character from live speech and prevents mixed speaker training', async () => {
  const text = '強化された武器を手に入れたすぐに使えるよまた飛びますか'
  const { audio, evidence } = caption(1, 0, 4)
  for (const liveDialogue of [true, undefined] as const) {
    const { engine } = listener([said(text, .1, 3.8)])
    const recognition = new ContinuousRecognition()
    const cue = { ...evidence, liveDialogue }
    await recognition.preview(engine, audio, RATE, cue)
    const preview = await recognition.preview(engine, audio, RATE, cue)
    const final = await recognition.final(engine, audio, RATE, cue)
    expect(final?.text).toBe(liveDialogue ? 'また飛びますか' : text)
    expect(final?.mixedAnnouncement).toBe(liveDialogue)
    expect(preview?.text).toBe(final?.text)
  }
})

describe('short turn between two longer captions', () => {
  for (const recover of [true, false]) {
    it(recover ? 'keeps an isolated reply and its repetition after silence' : 'does not invent a reply from silence', async () => {
      const recognition = new ContinuousRecognition()
      const { engine } = listener(audio => {
        if (audio[0] === 0) return [said('今度の旅行はどうする', 0, 1.8)]
        if (audio[0] === 2 * RATE) return recover ? [said('本当', .1, .38)] : []
        return [said('本当に楽しみだったんだ', .1, 1.8)]
      })
      const run = (c: ReturnType<typeof caption>) => recognition.final(engine, c.audio, RATE, c.evidence)
      expect((await run(caption(1, 0, 2)))?.text).toBe('今度の旅行はどうする')
      const reply = await run(caption(2, 2, 3.6, 2.4))
      expect(reply?.text).toBe(recover ? '本当' : undefined)
      expect((await run(caption(3, 3.6, 5.6)))?.text).toBe('本当に楽しみだったんだ')
    })
  }
})
