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

  function watchDisplayPrefix(flow: ContinuousRecognition) {
    const steady = vi.fn(flow['steady'].bind(flow))
    flow['steady'] = steady
    return steady
  }

  it('keeps the latest display reading when agreement already covers the whole prefix', () => {
    const flow = new ContinuousRecognition()
    const steady = flow['steady'].bind(flow)
    const cue = caption(1, 0, 1.1).evidence
    const first = [said('東京から', .1, .7)]
    const join = vi.spyOn(first, 'map')
    expect(steady(first, cue, RATE)).toBe('')
    expect(join).not.toHaveBeenCalled()
    join.mockRestore()

    const shorter = [said('東京。', .1, .4)]
    const search = vi.spyOn(shorter, 'findLastIndex')
    expect(steady(shorter, cue, RATE)).toBe('東京。')
    expect(search).not.toHaveBeenCalled()
    search.mockRestore()

    // The shorter reading replaced the first one. Only the first word has settled.
    expect(steady([said('東京', .1, .4), said('から', .8, 1)], cue, RATE)).toBe('東京')
    const reply = caption(2, 1.3, 2.1).evidence
    const repeated = [said('東京', 1.4, 1.9)]
    expect(steady(repeated, reply, RATE)).toBe('')
    expect(steady(repeated, reply, RATE)).toBe('東京')
  })

  it('skips the display prefix at a cut but still remembers the words after it', async () => {
    const flow = new ContinuousRecognition()
    const steady = watchDisplayPrefix(flow)
    const { engine, recognizeWords } = listener(conversation)
    const first = caption(1, 0, 2)
    expect((await flow.preview(engine, first.audio, RATE, first.evidence))?.shown).toBe('今日は買い物に行きました')
    expect(steady).toHaveBeenCalledOnce()

    const open = caption(1, 0, 3.9)
    const preview = await flow.preview(engine, open.audio, RATE, open.evidence)
    expect(preview?.text).toBe('今日は買い物に行きました')
    expect(preview).not.toHaveProperty('shown')
    expect(steady).toHaveBeenCalledOnce()
    const end = preview!.guide!.endSample! / RATE
    const closed = caption(1, 0, end)
    expect(await flow.final(engine, closed.audio, RATE, closed.evidence))
      .toMatchObject({ text: '今日は買い物に行きました', isFinal: true })
    expect(flow.recall(RATE, caption(2, end, 4).evidence)).toBe('それから映画も')
    expect(recognizeWords).toHaveBeenCalledTimes(2)
  })

  it('keeps an uncertain reading for the next look without building a hidden prefix', async () => {
    const flow = new ContinuousRecognition()
    const steady = watchDisplayPrefix(flow)
    const { engine, recognizeWords } = listener([said('東京', .064, .352)])
    const weak = caption(2, 0, 1.216)
    const preview = await flow.preview(engine, weak.audio, RATE,
      { ...weak.evidence, speechSeconds: .224, fragmentedOnset: true })
    expect(preview?.text).toBe('')
    expect(preview?.guide?.endSample).toBeUndefined()
    expect(preview).not.toHaveProperty('shown')
    expect(steady).not.toHaveBeenCalled()

    const next = caption(2, 0, 1.536)
    expect(await flow.glance(engine, next.audio, RATE, { ...next.evidence, glance: true }))
      .toMatchObject({ text: '', shown: '東京' })
    expect(steady).toHaveBeenCalledOnce()
    expect(recognizeWords).toHaveBeenCalledTimes(2)
  })

  it.each([
    { settled: false, from: 0, finalFrom: 1 },
    { settled: false, from: 1, finalFrom: 0 },
    { settled: true, from: 0, finalFrom: 1 },
    { settled: false, from: 0, finalFrom: 0 },
    { settled: true, from: 0, finalFrom: 0 }
  ])('reuses an ending only when the caption still starts at the same sample %j', async ({ settled, from, finalFrom }) => {
    const flow = new ContinuousRecognition()
    const prefix = '午前中は', body = '北の公園で写真を撮りました。'
    const { engine, recognizeWords } = listener([said(prefix, .2, .85), said(body, 1.125, 1.9375)])
    const open = caption(1, from, settled ? 3 : 2, 2)
    const preview = await flow.preview(engine, open.audio, RATE, open.evidence)
    // Isolate the guide path by changing the last speech sample only in that case.
    const end = settled ? preview!.guide!.endSample! / RATE : 2
    if (settled) expect(end).toBeGreaterThan(2)
    const closed = caption(1, finalFrom, end, settled ? 1.9375 : 2)
    const result = await flow.final(engine, closed.audio, RATE, closed.evidence)
    expect(result?.text).toBe(finalFrom === 0 ? prefix + body : body)
    expect(recognizeWords).toHaveBeenCalledTimes(from === finalFrom ? 1 : 2)
  })

  const earlier = [said(' 了解 ', .1, .7), said('。', .98, 1.02)]
  const replies = [said('　', 1.1, 1.2), said(' 了解', 1.23, 1.48), said('了解 ', 1.55, 1.91)]
  it.each([
    { name: 'blank reading', lead: false, words: [said('  ', .1, .2)], first: 0 },
    { name: 'no lead', lead: false, words: [...earlier, ...replies], first: 0 },
    { name: 'unheard lead', lead: true, words: [...replies], first: 0 },
    { name: 'repeated reply after a pause', lead: true, words: [...earlier, ...replies], first: 2 },
    { name: 'only the lead', lead: true, words: [...earlier], first: 2 }
  ])('preserves original word spans and capture times for $name', async ({ lead, words, first }) => {
    const flow = new ContinuousRecognition()
    const { audio, evidence } = caption(2, 4, 6)
    if (lead) flow['previous'] = { end: evidence.captureStartSample, audio: sound(3, 4), text: '了解' }
    words.forEach(word => Object.freeze(word))
    Object.freeze(words)
    const { engine, recognizeWords } = listener(() => words)
    const actual = await flow['read'](engine, audio, RATE, evidence)
    // Reference the original filter/map/slice logic with the expected cut fixed.
    const origin = lead ? 3 : 4
    const timed = words.filter(word => word.text.trim())
      .map(({ text, start, end }) => ({ text, start: start + origin, end: end + origin }))
    expect(actual).toEqual({
      words: timed.slice(first),
      before: timed.slice(0, first).map(word => word.text).join('')
    })
    expect(recognizeWords).toHaveBeenCalledOnce()
    for (const word of actual!.words) expect(words).not.toContain(word)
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

  it('prepares one lead across previews, a glance and the final without changing the guide or text', async () => {
    const baseline = new ContinuousRecognition(), optimized = new ContinuousRecognition()
    const reference = listener(conversation), current = listener(conversation)
    const windows: Float32Array[] = []
    const prepare = vi.fn((lead: Float32Array) => async (audio: Float32Array) => {
      windows.push(audio)
      const joined = new Float32Array(lead.length + audio.length)
      joined.set(lead)
      joined.set(audio, lead.length)
      return current.recognizeWords(joined)
    })
    current.engine.prepareWordLead = prepare
    const steps = [
      ['final', caption(1, 0, 2.1)], ['preview', caption(2, 2.1, 3)],
      ['glance', caption(2, 2.1, 3.2)], ['preview', caption(2, 2.1, 3.5)],
      ['final', caption(2, 2.1, 4)]
    ] as const
    for (const [method, { audio, evidence }] of steps) {
      const cue = method === 'glance' ? { ...evidence, glance: true as const } : evidence
      const expected = await baseline[method](reference.engine, audio, RATE, cue)
      const actual = await optimized[method](current.engine, audio, RATE, cue)
      expect(actual && { ...actual, timestamp: 0 }).toEqual(expected && { ...expected, timestamp: 0 })
      if (method === 'final' && cue.segment === 'tab:2') expect(actual?.text).toBe('それから映画も見ました')
    }
    expect(prepare).toHaveBeenCalledOnce()
    expect(windows).toHaveLength(4)
    windows.forEach((audio, i) => expect(audio).toBe(steps[i + 1][1].audio))
    const next = caption(3, 4, 5)
    await optimized.preview(current.engine, next.audio, RATE, next.evidence)
    expect(prepare).toHaveBeenCalledTimes(2)
    const other = listener(conversation)
    await optimized.preview(other.engine, next.audio, RATE, next.evidence)
    expect(other.recognizeWords.mock.calls[0][0].length).toBe(5 * RATE)
    optimized.clear()
    await optimized.preview(current.engine, next.audio, RATE, next.evidence)
    expect(current.recognizeWords.mock.calls.at(-1)![0]).toBe(next.audio)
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

  it('matches the last candidate across a ten-word span and skips only the following punctuation', () => {
    const tokens = [...'昨日は友達と東京で会いました。今日も'].map((text, i) => said(text, i / 20, (i + 1) / 20))
    const shown = tokens.slice(4, 14).map(word => word.text).join('')
    // The midpoint suggests index 8. The matching prefix ends six words later.
    expect(firstNewWord(Object.freeze(tokens), .4, shown)).toBe(15)
  })
})

it('cuts a corrected text where the words before the caption end', () => {
  expect(matchingEnd('嬉しいです。鹿乃まほろさんの配信', '嬉しいです', '狩野真穂さんの配信')).toBe('鹿乃まほろさんの配信')
  expect(matchingEnd('鹿乃まほろさんの配信です', '狩野真穂さんの', '配信です')).toBe('配信です')
  expect(matchingEnd('同じ文', '', '同じ文')).toBe('同じ文')
})

it('keeps a reply repeated after a real silence', () => {
  expect(firstNewWord([said('別の声', 0, .8), said('了解', 1.23, 1.55)], 1, '了解')).toBe(1)
  const lead = [said('別の声', 0, .8), said('。', .99, 1.03)]
  expect(firstNewWord([...lead, said('了解', 1.23, 1.55)], 1, '了解')).toBe(2)
  expect(firstNewWord([...lead, said('」', 1.04, 1.05), said('了解', 1.23, 1.55)], 1, '了解')).toBe(3)
  // A re-timed overlap without the pause must still be trimmed.
  expect(firstNewWord([...lead, said('了解', 1.04, 1.29)], 1, '了解')).toBe(3)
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

it('lets a voiced Japanese opening reach the display while keeping final agreement', async () => {
  const live = new ContinuousRecognition()
  const {engine}=listener([said('お',0,.18),said('待たせ',.18,.4),said('した',.4,.6)])
  const view=caption(1,0,.64)
  expect((await live.preview(engine,view.audio,RATE,view.evidence))?.text).toBe('お待たせした')
  const next=caption(1,0,.9)
  const alternatives = ['時計', '新聞']
  const {engine:changed}=listener(()=>[said(alternatives.shift()!, .1, .5)])
  expect(await live.final(changed,next.audio,RATE,next.evidence)).toBeNull()
})

it('marks a measured spoken turn only with a reliable ending and acoustic support', async () => {
  for (const [ending, elapsed, dialogue, ok] of [
    ['決まったからね', 2.9, false, true], ['決まったから', 2.9, false, false],
    ['決まったからね', 2.9, true, false], ['「決まったからね', 2.9, false, false],
    ['決まったからね', 3.48, false, false], ['決まったからね。', 2.9, false, true],
    ['決まったからね？', 2.9, false, false], ['決まったから。', 2.9, false, false]
  ] as const) {
    const recognition = new ContinuousRecognition()
    const {engine}=listener([said('ついに',0,.55),said('今日の',.55,1.0),said('予定が',1.0,1.7),said(ending,1.7,2.9)])
    const job=caption(1,0,elapsed)
    const value=await recognition.preview(engine,job.audio,RATE,{...job.evidence,...(dialogue?{liveDialogue:true as const}:{})})
    expect(!!value?.guide?.closedTurn).toBe(ok)
  }
})

it('requires two stable timed readings before ending a negative explanation over background voice', async () => {
  const base=[said('明日の',0,.4),said('会議には',.4,1.1),said('参加',1.1,1.5)]
  for (const [phrase,dialogue,ok] of [['できないから',false,true],['できないから',true,false],
    ['できないからと',false,false],['できるから',false,false],['「できないから',false,false]] as const) {
    const rec=new ContinuousRecognition()
    const {engine}=listener([...base,said(phrase,1.5,2)])
    const read=(end:number)=>{
      const c=caption(1,0,end)
      return rec.preview(engine,c.audio,RATE,{...c.evidence,...(dialogue?{liveDialogue:true as const}:{})})
    }
    expect((await read(2.05))?.guide?.endSample).toBeUndefined()
    const guided=(await read(2.66))?.guide?.endSample
    expect(!!guided).toBe(ok)
    if(ok)expect(guided).toBe(Math.round(RATE*2.12))
  }
})

it('shows a reliable opening when a trailing guess is timestamped beyond captured audio', async () => {
  const rec=new ContinuousRecognition()
  const {engine}=listener(audio=>[
    said('皆さん',.1,.4),said('元気',.4,.8),said('です',.8,.96),said('ね',.96,1.03),
    ...(audio.length>RATE*1.5?[said('来週も',1.2,1.55),said('会いましょう',1.6,2.1)]:[said('来年',1.16,1.45)])
  ])
  const a=caption(1,0,1.15), b=caption(1,0,2.1)
  expect((await rec.preview(engine,a.audio,RATE,a.evidence))?.text).toBe('皆さん元気ですね')
  expect((await rec.final(engine,b.audio,RATE,b.evidence))?.text).toBe('皆さん元気ですね来週も会いましょう')
})

it('keeps a repeated verb with aligned reported speech and never invents a correction from one reading', async () => {
  async function probe(early: boolean, offset: number, name = false, other = false, tail = 'マイスター') {
    const flow = new ContinuousRecognition()
    const prefix = [said('写真を',.12,.55),said('撮',.55,.8)]
    const polite = [...prefix,said('りました',.8,1.1)]
    const anchor = [said('って',1.3,1.44),said('メール',1.44,1.9)]
    const {engine} = listener(a => {
      if(a.length <= RATE*1.2) return polite
      if(a.length <= RATE*2) return [...polite,said('って',1.3+offset,1.44+offset),said('メール',1.44,1.9)]
      return [...prefix,said('り',.8,.88),said(tail,.88,1.3),...anchor,said('来た',1.9,2.4)]
    },{ correctsNames:name, processAudio:async () => null })
    for (const end of early ? [1.2,2] : [2]) {
      const c=caption(other?2:1,0,end)
      await flow.preview(engine,c.audio,RATE,c.evidence)
    }
    const last=caption(1,0,2.6)
    const partial=await flow.preview(engine,last.audio,RATE,last.evidence)
    const final=await flow.final(engine,last.audio,RATE,last.evidence)
    return [partial?.text,final?.text]
  }
  expect(await probe(true,0)).toEqual(Array(2).fill('写真を撮りましたってメール来た'))
  expect(await probe(true,0,false,false,'もノアした')).toEqual(Array(2).fill('写真を撮りましたってメール来た'))
  expect(await probe(true,0,false,false,'もノアしない')).toEqual(Array(2).fill('写真を撮りもノアしないってメール来た'))
  expect(await probe(false,0,false,false,'もノアした')).toEqual(Array(2).fill('写真を撮りもノアしたってメール来た'))
  for (const check of [probe(false,0),probe(true,-.4),probe(true,0,true),probe(true,0,false,true)]) {
    expect(await check).toEqual(Array(2).fill('写真を撮りマイスターってメール来た'))
  }
})

it('can display a voiced opening after a truncated first attempt only on matching stems',async()=>{
  for(const first of ['明日','昨日']){
    const flow=new ContinuousRecognition()
    const {engine}=listener(a=>a.length<RATE?[said(first,.1,.4)]:[said('明日は',.1,.5),said('どこに',.5,.9)])
    const early=caption(1,0,.6)
    const now=caption(1,0,1.1)
    expect((await flow.preview(engine,early.audio,RATE,early.evidence))?.text).toBe('')
    expect((await flow.preview(engine,now.audio,RATE,now.evidence))?.text).toBe(first==='明日'?'明日はどこに':'')
  }
})

it('sends a word time only after two aligned, matching readings of a detached reply', async()=>{
 for(const mode of ['stable','other','overlap','game','normal-speech']){
  const flow = new ContinuousRecognition()
  const {engine}=listener(a=>{
   const end=a.length/RATE
   const prev=[said('今度の旅行はどうする',0,1.8)]
   if(end<=2)return prev
   return [...prev,said(end<3.5&&mode==='other'?'明日':mode==='normal-speech'?'本当に':'本当',mode==='overlap'?2.05:2.64,3.18)]
  })
  const begin=caption(1,0,2)
  await flow.final(engine,begin.audio,RATE,begin.evidence)
  for(const t of [3.28,3.8]){
   const next=caption(2,2,t,3.24)
   const hint=await flow.preview(engine,next.audio,RATE,{...next.evidence,liveDialogue: mode==='game' ? true : undefined})
   expect(hint?.guide?.replyEndSample).toBe(t>3.5&&mode==='stable'?Math.round(3.18*RATE):undefined)
  }
 }
})

it('uses the shorter reported-speech pause only after a stable self-contained delivery and acoustic gap',async()=>{
  for(const key of ['stable','changed','speech','ambiguous','live','single','name','late']){
    const flow=new ContinuousRecognition()
    const {engine}=listener(a=>[
      said(key==='ambiguous'?'それが届きました':'荷物が届きました',.1,1.1),said('って',1.1,1.22),
      said('メールが',1.22,1.55),said(key==='changed'&&a.length<RATE*2.2?'来ない':'来る',1.55,key==='late'?2.2:1.88)
    ],{correctsNames:key==='name'})
    for(const end of key==='single'?[2.4]:[2.08,2.4]){
      const row=caption(1,0,end,key==='speech'||end===2.08?end:2.2)
      const result=await flow.preview(engine,row.audio,RATE,{...row.evidence,liveDialogue: key==='live' ? true : undefined})
      expect(result?.guide?.pauseSamples===Math.round(.32*RATE)).toBe(key==='stable'&&end>2.2)
      expect(result?.guide?.endSample).toBeUndefined()
    }
  }
})

describe('first rolling reading', () => {
  const phrase = [said('海の', 0, .14), said('向こ', .14, .27), said('うへ', .27, .392)]
  const first = (seconds: number, overrides: Partial<SpeechEvidence> = {}) => {
    const view = caption(1, 0, seconds)
    return { audio: view.audio, evidence: { ...view.evidence, ...overrides } as typeof view.evidence }
  }

  it('renders a measured fragment without admitting a weak, late or punctuated guess', async () => {
    const check = async (words: TimedWord[], seconds: number, game = false, names = false) => {
      const { engine } = listener(() => words, names ? { correctsNames: true } : {})
      const view = first(seconds, game ? { liveDialogue: true } : {})
      return (await new ContinuousRecognition().preview(engine, view.audio, RATE, view.evidence))?.text
    }
    expect(await check(phrase, .416)).toBe('海の向こうへ')
    expect(await check([said('あさ', .02, .17), said('って', .17, .255), said('は', .255, .36)], .416)).toBe('あさっては')
    expect(await check(phrase, .384)).toBe('')
    expect(await check(phrase, .416, true)).toBe('')
    expect(await check(phrase, .416, false, true)).toBe('')
    expect(await check([...phrase, said('。', .40, .41)], .416)).toBe('')
    expect(await check([...phrase.slice(0, 2), said('うへ', .27, .62)], .416)).toBe('')
    expect(await check([said('海の向こうへ', 0, .38)], .416)).toBe('')
  })

  it('uses the rejected reading only to withhold a conflicting early suffix in the same segment', async () => {
    for (const fresh of [false, true]) {
      const live = new ContinuousRecognition()
      const a = first(.416), b = caption(1, 0, .512, .512, fresh ? 'other' : 'tab')
      const start = listener([said('夏', .04, .16), said('かも', .16, .35)])
      expect((await live.preview(start.engine, a.audio, RATE, a.evidence))?.text).toBe('')
      const rest = listener(phrase)
      expect((await live.preview(rest.engine, b.audio, RATE, b.evidence))?.text).toBe(fresh ? '海の向こうへ' : '')
    }
  })

  it('keeps only a stable topic before a guessed assertion', async () => {
    const live = new ContinuousRecognition(), a = first(.416), b = first(.512)
    const subject = [said('あし', .02, .17), said('た', .17, .255), said('は', .255, .36)]
    const spoken = listener([...subject, said('晴れ', .38, .50)])
    expect((await live.preview(spoken.engine, a.audio, RATE, a.evidence))?.text).toBe('')
    expect((await live.preview(spoken.engine, b.audio, RATE, b.evidence))?.text).toBe('あしたは')
  })
})
describe('verifying an unstable verb at a quote boundary', () => {
  async function quoteCheck(tail: string, verify: string | null, offset = 0, earlier = true, stream = 'news', shift = 0) {
    const flow = new ContinuousRecognition()
    const prev = [said('昨日の連絡を読み上げます',.12,1.9)]
    const start = [...prev,said('資料を',2.1,2.6),said('送',2.6,2.7)]
    const spoken = [...start,said('りました',2.7,3.17),said('って',3.3+offset,3.46+offset)]
    const garbled = [...start,said(tail,2.7,3.19),said('って',3.3,3.46),said('連絡があった',3.46,4.55)]
    let checks = 0
    const { engine } = listener(a => {
      if (a[0] >= 2 * RATE) return garbled.slice(1).map(w => said(w.text,w.start-2,w.end-2))
      if(a.length <= 2*RATE) return prev
      if(a.length < 3.5*RATE) {
        checks++
        if (verify === null) return null
        return [...prev,said('資料を',2.1+shift,2.6),said('送',2.6,2.7),said(verify,2.7,3.2)]
      }
      return a.length < 4*RATE ? spoken : garbled
    })
    const lead = caption(1,0,2)
    await flow.final(engine,lead.audio,RATE,lead.evidence)
    const hint = caption(2,2,3.84)
    if(earlier) await flow.preview(engine,hint.audio,RATE,hint.evidence)
    const last = caption(2,2,4.64,4.56,stream === 'news' ? 'tab' : stream)
    await flow.preview(engine,last.audio,RATE,last.evidence)
    const final = await flow.final(engine,last.audio,RATE,last.evidence)
    return {text:final?.text, checks}
  }
  it('requires both independent readings and preserves everything after the quote', async () => {
    const best = await quoteCheck('りディスク','りました')
    expect(best).toEqual({text:'資料を送りましたって連絡があった', checks:1})
    for (const check of ['りましたね','りませんでした',null]) {
      expect(await quoteCheck('りディスク',check)).toEqual({text:'資料を送りディスクって連絡があった',checks:1})
    }
    expect((await quoteCheck('りディスク','りました',0,true,'news',.35)).text).toBe('資料を送りディスクって連絡があった')
  })
  it('has no second pass for steady speech, negatives, missing, stale or unaligned quotes', async () => {
    for (const pending of [quoteCheck('りました','りました'),quoteCheck('れませんでした','りました'),
      quoteCheck('りディスク','りました',0,false),quoteCheck('りディスク','りました',0,true,'changed'),
      quoteCheck('りディスク','りました',-.4)]) expect((await pending).checks).toBe(0)
  })
  it('does not turn possibility into certainty unless the isolated verb agrees at the same position', async () => {
    expect(await quoteCheck('れました','りました')).toEqual({text:'資料を送りましたって連絡があった',checks:1})
    for(const ending of ['れました', 'り', 'って', null]) {
      expect(await quoteCheck('れました',ending)).toEqual({text:'資料を送れましたって連絡があった',checks:1})
    }
    expect(await quoteCheck('れました','りました',-.4)).toEqual({text:'資料を送れましたって連絡があった',checks:0})
  })
})

describe('checking a sparse reported clause', () => {
  async function sparse(options: {
    verb?: string; first?: string; second?: string; gap?: number; hint?: string; number?: boolean;
    shift?: number; changed?: boolean; named?: boolean; problem?: boolean; gaming?: boolean; priorGap?: number
  } = {}) {
    const r = new ContinuousRecognition()
    const before = [said('先週の仕事の話に戻りましょう', .05, 1.94)]
    const subject = options.number ? '本を2冊' : options.named ? '岡本さんが本を' : '本を'
    const header = [said(subject, 2.1, 2.44), said('読', 2.44, 2.64)]
    const end = 3.44, checks: number[] = []
    const word = options.verb ?? 'めました'
    const { engine } = listener(a => {
      if (a.length <= 2*RATE) return before
      if (a.length <= (end + .2)*RATE) {
        checks.push(a.length)
        if (options.problem) throw new Error('unavailable')
        if (options.changed) r.clear()
        const other = checks.length === 1 ? options.first : options.second
        const head = [...header]
        head[0] = {...head[0], start: 2.1 + (options.shift || 0)}
        return [...before, ...head, said(other ?? 'みました', 2.64, 3.32), ...(
          checks.length === 2 ? [said('って', end, end+.16)] : []
        )]
      }
      const partial = a.length < RATE * 4
      const stamp = end - (partial ? options.priorGap ?? 0 : 0)
      return [...before, ...header, said(partial ? options.hint! : word, 2.64, stamp - (options.gap ?? .32)),
        said('って',stamp,stamp+.16), said('聞いた',stamp+.16,partial?3.82:4.35)]
    })
    const previous = caption(1,0,2)
    await r.final(engine, previous.audio, RATE, previous.evidence)
    if (options.hint) {
      const p = caption(2,2,3.9)
      await r.preview(engine, p.audio, RATE, p.evidence)
    }
    const full = caption(2,2,4.45,4.4)
    const evidence = options.gaming ? {...full.evidence,liveDialogue:true as const} : full.evidence
    await r.preview(engine, full.audio, RATE, evidence)
    const result = await r.final(engine, full.audio, RATE, evidence)
    return { text: result?.text, checks }
  }
  it('accepts only two agreeing readings of a quoted verb and keeps the reporting words', async () => {
    const a = await sparse()
    expect(a.text).toBe('本を読みましたって聞いた')
    expect(a.checks).toEqual([55040,57600])
    const b = await sparse({verb:'みました',first:'めました',second:'めました'})
    expect(b.text).toBe('本を読めましたって聞いた')
    expect(b.checks).toHaveLength(2)
  })
  it('keeps the original when the cuts disagree or cannot be verified', async () => {
    for (const param of [{second:'めました'},{first:'まなかった'},{first:'んだ'},{shift:.4},{changed:true},{problem:true}]) {
      expect((await sparse(param)).text).toBe('本を読めましたって聞いた')
    }
  })
  it('avoids another pass for steady readings, other contexts, and unreliable word times', async () => {
    for(const param of [{gap:.05},{number:true},{named:true},{gaming:true},{hint:'めました'},
        {hint:'みました',priorGap:.45},{verb:'みませんでした'}]) {
      expect((await sparse(param)).checks).toEqual([])
    }
  })
})


describe('finishing a guided spoken statement', () => {
  for (const mode of ['same', 'split', 'negative', 'extra', 'changed', 'question', 'quote', 'late', 'shift', 'reset', 'other', 'named', 'without']) {
    it('retains only an observed, aligned final period, ' + mode, async () => {
      const live = new ContinuousRecognition()
      const before = 'みんなで公園まで歩いたんだよ'
      const after = mode === 'negative' ? 'みんなで公園まで歩かなかったんだよ'
        : mode === 'changed' ? 'みんなで図書館まで歩いたんだよ'
          : mode === 'extra' ? 'みんなで公園まで歩いたんだよね'
            : mode === 'question' ? before + '？' : before
      const {engine} = listener(a => {
        const first = a.length <= RATE * 2.1
        const shift = mode === 'shift' && !first ? .32 : 0
        const phrase = first ? before : after
        const words = [said(phrase.slice(0,4), .12, .55), said(phrase.slice(4,7), .55, .9),
          said(phrase.slice(7,9), .9, 1.35), said(phrase.slice(9), 1.35, 1.94 - shift)]
        if (first && mode==='quote') words[0].text='「'+words[0].text
        if (first && mode==='split') words.push(said('。',1.94,1.94))
        else if (first && mode!=='without') words[3].text+='。'
        return words
      },{correctsNames:mode==='named',processAudio:async () => null})
      const a=caption(1,0,2,1.94)
      await live.preview(engine,a.audio,RATE,a.evidence)
      if(mode==='reset')live.clear()
      const b=caption(mode==='other'?2:1,0,mode==='late'?3.3:2.66,1.98)
      const ret=await live.preview(engine,b.audio,RATE,b.evidence)
      const stop=mode==='same'||mode==='split'
      const expected=after+(stop?'。':'')
      expect(ret?.guide?.endSample).toBeDefined()
      expect(ret?.text).toBe(expected)
      const cut=caption(mode==='other'?2:1,0,ret!.guide!.endSample!/RATE,1.95)
      const final=await live.final(engine,cut.audio,RATE,cut.evidence)
      expect(final?.text).toBe(expected)
    })
  }
})

describe('spoken context at a short sentence boundary', () => {
  for (const mode of ['aligned','disjoint','live','late','offset','quoted','continuation','quiet','new','cleared']) {
    it('anchors only the preceding speech, ' + mode, async () => {
      const live = new ContinuousRecognition()
      const words = [
        said(mode === 'quoted' ? '「こんな' : 'こんな', .22,.95),
        said('素敵な', 1.1,1.94), said('写真を', 2.1,3.1),
        said(mode === 'continuation' ? '撮りたくて' : '撮ったんだよ。', 3.18, mode==='offset' ? 4.4 : 4.6)
      ]
      const {engine,recognizeWords} = listener(words)
      const gap = mode==='quiet' ? .16 : .128
      const end = 4.8 + gap
      const a = caption(1,0,mode==='late'?4.832:4.896,4.8)
      const special = mode==='live'? {liveDialogue:true as const} : {}
      await live.preview(engine, a.audio, RATE, {...a.evidence, ...special})
      const b = caption(mode==='new'?2:1,0,end,4.8)
      await live.final(engine,b.audio,RATE,{...b.evidence,...special})
      if (mode==='cleared') live.clear()
      const next = mode==='disjoint'?end+.5:end
      const c = caption(3,next,next+1)
      await live.preview(engine,c.audio,RATE,c.evidence)
      const last = recognizeWords.mock.calls.at(-1)![0]
      const retained = mode==='cleared'||mode==='disjoint'?0:mode==='aligned'?4.208:4
      expect(last[0]).toBe(Math.round((next-retained)*RATE))
      expect(last.at(-1)).toBe(Math.round((next+1)*RATE)-1)
      expect(last.length).toBe(Math.round((retained+1)*RATE))
    })
  }
})

describe('a lost request ending in continuous Japanese', () => {
  async function replay(a = '撮っ', b = '撮っ', later = '写真を選ぶから', shift = 0, two = true) {
    const flow = new ContinuousRecognition()
    const {engine} = listener(audio => {
      const second = audio.length > RATE * 1.5
      const last = audio.length > RATE * 2.5
      return [said('これ', .08, .35), said(last ? 'と' : (second ? b : a)+'と', .38,.62),
        said('いて', .67, .9 + (last ? shift : 0)),
        ...(second ? [said('、', .94,.94), said(last ? '写真を選ぶから' : later, 1.1,1.9)] : [said('。', .9,.9)])]
    })
    for (const end of (two ? [1.1,2.1] : [2.1])) {
      const x = caption(1,0,end)
      await flow.preview(engine,x.audio,RATE,x.evidence)
    }
    const f = caption(1,0,2.8,2.5)
    return (await flow.final(engine,f.audio,RATE,f.evidence))?.text
  }
  it('keeps the same object and uses the verb heard twice', async () => {
    expect(await replay()).toBe('これ撮っといて、写真を選ぶから')
    expect(await replay('取っ','取っ')).toBe('これ取っといて、写真を選ぶから')
  })
  it('rejects competing verbs, a different continuation, timing drift or one guess', async () => {
    const value = 'これといて、写真を選ぶから'
    expect(await replay('撮っ','取っ')).toBe(value)
    expect(await replay('撮っ','撮っ','写真を選ばない')).toBe(value)
    expect(await replay('撮っ','撮っ',undefined,.35)).toBe(value)
    expect(await replay('撮っ','撮っ',undefined,0,false)).toBe(value)
    expect(await replay('とっ','とっ')).toBe(value)
  })
})

describe('an unprompted recheck of a subject in a single caption', () => {
  async function attempt(first = 'ホゲータ', echo = first, change = '', delta = 0) {
    const flow = new ContinuousRecognition()
    const later = [said('保険',.52,.98), said('は',1.04,1.28), said(change === 'quote' ? 'まだ眠っていません。' : 'まだ起きていません。',1.35,2.35)]
    let calls = 0
    const {engine} = listener(a => {
      if (a[0] > 0) {
        calls++
        if (change === 'error') throw Error('stopped')
        if (change === 'unavailable') return null
        return [said(echo,.24+delta,.68),said('は',.72,.82),said('、',.82,.82)]
      }
      if (a.length < RATE*1.5) return [said(first,.48,.91),said('は',.96,1.05),said('、',1.05,1.05)]
      if (a.length < RATE*2.9 && change==='uncertain') return [later[0], later[1],said('もう眠っています。',1.35,2.35)]
      return later
    }, {warming:change==='warming',recognizeWithHints:vi.fn()})
    if (change==='gap' || change==='near' || change==='newer') {
      const to = change==='gap' ? -.75 : change==='near' ? -.26 : .1
      const f = caption(0,to-3,to)
      await flow.final(engine, f.audio, RATE, f.evidence)
      calls = 0
    }
    for (const end of [1.32,2.5]) {
      const a = caption(1,0,end)
      await flow.preview(engine,a.audio,RATE,a.evidence)
    }
    const fin = caption(change==='new' ? 2 : 1,0,3,2.75)
    const fixed = await flow.final(engine,fin.audio,RATE,{...fin.evidence,liveDialogue:change==='live' ? true : undefined})
    return {text:fixed?.text,calls}
  }
  it('changes only an independently heard name and keeps the exact full negation', async ()=>{
    for(const name of ['ホゲータ','カビゴン','ルカリオ']){
      expect(await attempt(name)).toEqual({text:name+'はまだ起きていません。',calls:1})
    }
  })
  it('does not supply a spelling when recognition disagrees or a context changed',async()=>{
    for(const change of ['uncertain','warming','live','new','quote','near','newer']){
      expect(await attempt('ホゲータ','ホゲータ',change)).toMatchObject({calls:0})
    }
    expect(await attempt('ナニカナ')).toEqual({text:'保険はまだ起きていません。',calls:0})
    expect(await attempt('ホゲータ','カビゴン')).toEqual({text:'保険はまだ起きていません。',calls:1})
    expect(await attempt('ホゲータ','ホゲータ','',.4)).toEqual({text:'保険はまだ起きていません。',calls:1})
    for(const change of ['error','unavailable'])expect(await attempt('ホゲータ','ホゲータ',change)).toEqual({text:'保険はまだ起きていません。',calls:1})
  })
})

describe('captions with common-noun readings', () => {
  it('requires a separate earlier recording, a real particle and a new unprompted result', async () => {
    // Covered in the same detector as ordinary captions, including long
    // gaps, so a stale prior turn neither licenses nor vetoes a new name.
    const f = new ContinuousRecognition()
    const prior = caption(1,0,2)
    const {engine} = listener([said('もう帰る時間ですね。',.3,1.96)])
    await f.final(engine,prior.audio,RATE,prior.evidence)
    for (const [name, noun] of [['カビゴン','花瓶'],['ルカリオ','留守'],['ホゲータ','捕鯨']]) {
      for (const agrees of [true,false]) {
        let calls=0
        const recheck = listener(a => {
          const position = a[0]/RATE
          if (position>3) {
            calls++
            return [said(agrees?name:noun,.20,.56),said('は',.72,.82)]
          }
          if (a.length < RATE*1.6) return [said(name,.48,.88),said('は',.96,1.05)]
          return [said(noun,.48,.95),said('は',1.03,1.20),said('まだ見つかりません。',1.28,2.2)]
        },{recognizeWithHints:vi.fn()})
        for (const to of [4.3,5.55]) {
          const part=caption(2,3,to)
          await f.preview(recheck.engine,part.audio,RATE,part.evidence)
        }
        const final=caption(2,3,6,5.75)
        const result=await f.final(recheck.engine,final.audio,RATE,final.evidence)
        expect(result?.text).toBe((agrees?name:noun)+'はまだ見つかりません。')
        expect(calls).toBe(1)
        f.clear()
        await f.final(engine,prior.audio,RATE,prior.evidence)
      }
    }
  })
})

describe('a dropped doubled consonant with only an early phonetic reading', () => {
  async function probe(mode: string) {
    const r = new ContinuousRecognition(), counts: number[] = []
    const {engine} = listener(a => {
      if (a.length < RATE*1.6) {
        counts.push(a.length)
        if (mode==='error') throw Error('unavailable')
        if (mode==='empty') return null
        return [said('これ',.12,.38),said(mode==='ambiguous'&&counts.length===2?'録っ':'撮っ',.47,.7),
          said('といて',.73,mode==='late'?1.28:.91),said('。',.92,.92)]
      }
      if (a.length <= RATE*1.8)
        return [said('これ',.12,.38),said(mode==='absent'?'と':'とっと',.44,.70),
          said('いて',.72,.92),said(mode==='changed'?'明日は':'今は別の',1.1,1.65)]
      return [said('これ',.11,.38),said('と',.49,.68),said('いて',.72,.92),
        said('、',.92,.92),said('今は',mode==='nogap'?.97:1.16,1.58),said('公開しないから。',1.6,2.26)]
    },{processAudio:async()=>null,correctsNames:mode==='glossary',warming:mode==='warming',recognizeWithHints:vi.fn()})
    for (const n of (mode==='once'?[1.8,2.9]:[1.8,2.4,2.9])) {
      const p = caption(1,0,n,n>2.3?2.3:n)
      await r.preview(engine,p.audio,RATE,p.evidence)
    }
    const f=caption(1,0,3.4,2.3)
    const result=await r.final(engine,f.audio,RATE,f.evidence)
    return {text:result?.text,counts}
  }
  it('checks distinct sound windows and keeps the whole negative',async()=>{
    expect(await probe('ok')).toEqual({text:'これ撮っといて、今は公開しないから。',counts:[18560,21120]})
  })
  it('accepts no substitute when the reads conflict or the phrase is ambiguous',async()=>{
    for(const mode of ['error','empty','ambiguous','late','once','absent','changed','nogap','glossary','warming']) {
      const got=await probe(mode)
      expect(got.text,mode).toBe('これといて、今は公開しないから。')
      if (['once','absent','changed','nogap','glossary','warming'].includes(mode)) expect(got.counts,mode).toHaveLength(0)
    }
  })
})

it('settles a complete report at the usual acoustic cut, with both endpoints independently confirmed', async () => {
  for (const mode of ['match','changed','open','name','stream','single','onset','short-gap','shifted','live','quote']) {
    const flow = new ContinuousRecognition()
    const {engine,recognizeWords} = listener(audio => [
      said(mode === 'quote' ? 'この件は終わりました' : '作業が終わりました', mode === 'onset' && audio.length < 2.2 * RATE ? .34 : .1, 1.1),
      said('って',1.1,1.22), said('通知が',1.22,1.55),
      said(mode === 'changed' && audio.length < 2.2 * RATE ? '来ない' : mode === 'open' ? '来るなら' : '来る',
        1.55,mode === 'shifted' && audio.length < 2.2 * RATE ? 1.56 : 1.8)
    ], {correctsNames:mode==='name'})
    if (mode !== 'single') {
      const initial = caption(1,0,2.08,2.08,mode==='stream'?'other':'tab')
      await flow.preview(engine,initial.audio,RATE,initial.evidence)
    }
    const row = caption(1,0,2.4,mode==='live'?2.4:mode==='short-gap'?2.24:2.2)
    const result = await flow.preview(engine,row.audio,RATE,{...row.evidence,liveDialogue:mode==='live'?true:undefined})
    if (mode!=='match') {
      expect(result?.guide?.endSample,mode).toBeUndefined()
    } else {
      const stop = Math.round(2.328 * RATE)
      expect(result?.guide?.endSample).toBe(stop)
      const final = caption(1,0,stop/RATE,2.2)
      expect((await flow.final(engine,final.audio,RATE,final.evidence))?.text).toBe('作業が終わりましたって通知が来る')
      expect(recognizeWords).toHaveBeenCalledTimes(2)
    }
  }
})

describe('a closed report whose verb vowel shifts in the last silence', () => {
  async function take(stem: string, early: string, late: string, mode = 'agree') {
    const flow = new ContinuousRecognition()
    const prefix = [said('何か届いたよ', .25, 1.9)]
    const old = stem + early + 'ました', changed = stem + late + 'ました'
    const {engine,recognizeWords} = listener(a => {
      const t = a.length / RATE
      if (t <= 2) return prefix
      const quote = t < 3.7
      if (mode.startsWith('jump') && t < 3.3) {
        return [...prefix, said(mode === 'jump-unrelated' ? '違う仕事をしました' : old, 2.13, 3.06)]
      }
      const spoken = t >= 5.0 ? changed : mode === 'conflict' && quote ? changed :
        mode === 'different' && quote ? '別の話を聞きました' : old
      const offset = mode === 'drift' && quote ? .4 : mode === 'invalid' && quote ? NaN : 0
      const value = [...prefix,said(spoken,2.13,3.1),said('って',3.12 + offset,3.35 + offset)]
      if (mode.startsWith('jump')) {
        if (quote) return [...value, said('メ', 3.37, 3.48)]
        if (t < 4.5) return [...value, said(mode === 'jump-changed' ? '通知が' : 'メールが', 3.44, 3.88),said('きた',3.9,4.24)]
      }
      if (quote) return value
      return [...value,said((mode === 'tail' && t < 5 ? '通知' : 'メール') + 'が',3.44,3.88),
        said('来た',3.9,4.24)]
    }, {correctsNames:mode === 'names',processAudio:async () => null})
    const open = caption(1,0,2,1.9)
    await flow.final(engine,open.audio,RATE,open.evidence)
    async function preview(to: number) {
      const c=caption(2,2,to,Math.min(4.38,to))
      return flow.preview(engine,c.audio,RATE,{...c.evidence,liveDialogue:mode==='live' ? true : undefined,
        speakerRegion:mode==='region'?[0,1]:null})
    }
    if (mode.startsWith('jump') && mode !== 'jump-no-prefix') await preview(3.1)
    if (mode !== 'missing') await preview(3.55)
    if (mode.startsWith('jump') && mode !== 'jump-once') await preview(4.28)
    if (mode === 'cleared') flow.clear()
    await preview(4.59)
    const last = await preview(5.12)
    const done = caption(2,2,(last?.guide?.endSample ?? 5.12 * RATE)/RATE,4.38)
    const count = recognizeWords.mock.calls.length
    const final = await flow.final(engine,done.audio,RATE,{...done.evidence,liveDialogue:mode==='live' ? true : undefined,
      speakerRegion:mode==='region'?[0,1]:null})
    return {preview:last?.text, final:final?.text, cut:last?.guide?.endSample,
      extra:recognizeWords.mock.calls.length - count, prior:old+'ってメールが来た', current:changed+'ってメールが来た'}
  }
  for (const [stem,a,b] of [['海まで泳','ぎ','げ'],['野菜を切','り','れ'],['パンを焼','き','け'],
      ['小説を読','み','め'],['講演で話','し','せ'],['電車に乗','り','れ']]) {
    it('retains either two independently timed readings of ' + stem + ' without a new pass', async () => {
      for (const [first,last] of [[a,b],[b,a]]) {
        const v = await take(stem,first,last)
        expect(v.cut).toBeDefined()
        expect(v.preview).toBe(v.prior)
        expect(v.final).toBe(v.prior)
        expect(v.extra).toBe(0)
      }
    })
  }
  it('requires a pre-particle verb and two matching reports when the particle was never isolated', async () => {
    for (const [a,b] of [['ぎ','げ'],['げ','ぎ']]) {
      const v = await take('浜辺で泳',a,b,'jump')
      expect(v.preview).toBe(v.prior)
      expect(v.final).toBe(v.prior)
      expect(v.extra).toBe(0)
      for (const mode of ['jump-unrelated','jump-changed','jump-no-prefix','jump-once']) {
        const weak = await take('浜辺で泳',a,b,mode)
        expect(weak.preview,mode).not.toBe(weak.prior)
      }
    }
  })
  it('keeps conflicting, unattributed and shifted readings unchanged',async() => {
    for (const mode of ['drift','invalid','different','conflict','tail','names','live','region','missing','cleared']) {
      const v = await take('資料を送','り','れ',mode)
      expect(v.preview,mode).not.toBe(v.prior)
      expect(v.final,mode).not.toBe(v.prior)
    }
  })
  it('does not infer unrelated syllables, names, numbers or reported negatives',async() => {
    for (const [stem,a,b] of [['海まで泳','ぎ','れ'],['切符を2枚買','い','え'],
      ['妹さんが走','り','れ'],['誰もいないので帰','り','れ']]) {
      const v = await take(stem,a,b)
      expect(v.preview).toBe(v.current)
      expect(v.final).toBe(v.current)
    }
  })
})

describe('an independent acoustic check on longer sequences of conflicting report readings', () => {
  async function report(early: string, late: string, mode = '') {
    const flow = new ContinuousRecognition(), controller = new AbortController()
    const before = [said('連絡が届きました', .3, 1.8)]
    let checking = false, calls = 0
    const root = mode === 'numbers' ? '三人で' : '子供と'
    const {engine} = listener(a => {
      const t = a.length / RATE
      if (t <= 2) return before
      const stem = said(root, 2.13, 2.49)
      const prior = said('遊' + early + 'ました', 2.54, 2.96)
      if (checking) {
        calls++
        if (mode === 'abort') controller.abort()
        if (mode === 'clear') flow.clear()
        if (mode === 'failed') throw Error('unavailable')
        if (mode === 'empty') return []
        const verified = { ...prior }
        if (mode === 'drift') verified.end -= .35
        if (mode === 'invalid') verified.end = Number.NaN
        if (mode === 'different') verified.text = '忘れました'
        if (mode === 'disagree' || mode === 'silentDisagree') verified.text = '遊' + late + 'ました'
        if (mode === 'truncated') verified.text = '遊' + early
        if (mode === 'extra') verified.text += 'けど'
        if (mode === 'period') verified.text += '。'
        return [...before, stem, verified]
      }
      const quote = said('って',3.12,3.35)
      if (t < 3.7) return mode === 'pre' ? [...before,stem,prior] : [...before,stem,prior,quote]
      const stemType = mode === 'changedWord' ? '直した' : mode === 'noise' ? 'ととした' :
        mode === 'compound' ? 'なおした' :
        mode === 'mixed' ? (t < 5 ? 'アサした' : 'あさした') : 'ました'
      const current = said('遊' + late + stemType, 2.54,3.02)
      const tokens = [...before,stem,current,quote,said('メールが',3.44,3.88)]
      if (t >= 4.3) tokens.push(said('来た',3.9,4.24))
      return tokens
    }, {correctsNames:mode==='names',processAudio:async () => null})
    const open=caption(1,0,2,1.9)
    await flow.final(engine,open.audio,RATE,open.evidence)
    let cut
    const delayed = mode.startsWith('silent')
    const finalTime = delayed ? 4.96 : mode === 'manual' ? 4.72 : 5.12
    for (const end of [mode==='pre'?3.08:3.55,4.1,4.59,finalTime]) {
      const c=caption(2,2,end,Math.min(delayed ? 4.96 : 4.38,end))
      const r=await flow.preview(engine,c.audio,RATE,c.evidence)
      cut=r?.guide?.endSample
    }
    checking=true
    const after = mode === 'silentShort' ? 5.088 : mode === 'silentMissing' ? 5.02 : 5.632
    const done=caption(2,2,(cut|| (delayed ? after : finalTime)*RATE)/RATE,
      delayed ? mode === 'silentOnset' ? 5.28 : 4.96 : mode==='manual'?4.38:4.34)
    const v=await flow.final(engine,done.audio,RATE,{...done.evidence,liveDialogue:mode==='live' ? true : undefined,
      speakerRegion:mode==='region'?[0,1]:null},controller.signal)
    return {text:v?.text,cut,calls}
  }
  it('requires the same voiced verb on a separate endpoint and accepts either direction', async() => {
    for(const [a,b] of [['び','べ'],['べ','び']]) {
      for(const mode of ['','pre','period','noise']) {
        const v = await report(a,b,mode)
        expect(v.cut,mode).toBeDefined()
        expect(v.calls,mode).toBe(1)
        expect(v.text,mode).toBe('子供と遊'+a+'ましたってメールが来た')
      }
    }
  })
  it('accepts only the same speech followed by silence, with a separate acoustic check',async() => {
    for (const kind of ['silentLong','silentShort']) {
      for (const [a,b] of [['べ','び'],['び','べ']]) {
        const v = await report(a,b,kind)
        expect(v.cut).toBeUndefined()
        expect(v.calls).toBe(1)
        expect(v.text).toBe('子供と遊'+a+'ましたってメールが来た')
      }
    }
    expect((await report('べ','び','silentDisagree')).text).toBe('子供と遊びましたってメールが来た')
    expect((await report('び','べ','silentMissing')).calls).toBe(0)
    expect((await report('び','び','silentLong')).calls).toBe(0)
  })
  it('requires new acoustic agreement for a mixed script fragment or a final user stop',async() => {
    const combined=await report('び','び','mixed')
    expect(combined.calls).toBe(1)
    expect(combined.text).toBe('子供と遊びましたってメールが来た')
    const manual=await report('べ','び','manual')
    expect(manual.cut).toBeUndefined()
    expect(manual.calls).toBe(1)
    expect(manual.text).toBe('子供と遊べましたってメールが来た')
  })
  it('retains the unverified reading on a mismatch, unavailability or unreliable boundary',async() => {
    for(const mode of ['empty','invalid','drift','failed','extra','different','truncated','disagree']) {
      const v = await report('び','べ',mode)
      expect(v.calls,mode).toBe(1)
      expect(v.text,mode).toBe('子供と遊べましたってメールが来た')
    }
  })
  it('does not retry a stable reading, unrelated changes, names, numbers or live dialogue',async() => {
    for (const mode of ['names','numbers','region','live','changedWord','compound','stable']) {
      const v = await report(mode==='stable'?'べ':'び','べ',mode)
      expect(v.calls,mode).toBe(0)
    }
  })
  it('discards results invalidated during the independent check',async() => {
    for(const mode of ['clear','abort']) {
      const v = await report('び','べ',mode)
      expect(v.calls).toBe(1)
      expect(v.text).toBeUndefined()
    }
  })
})


describe('complete delivery report before a VAD pause', () => {
  async function hint(mode = '') {
    const flow = new ContinuousRecognition()
    const before = [said('連絡が届きました', .3, 1.8)]
    const {engine} = listener(a => {
      const t = a.length / RATE
      if (t <= 2) return before
      const stem = mode === 'changed' && t < 4.6 ? '買い物を' : '片付けを'
      return [...before, said(stem,2.2,2.51),said('終えました',2.54,3.02),said('って',3.12,3.35),
        said('メールが',3.44,3.88),said(mode === 'unfinished' ? '来たけど' : '来た',3.9,4.24)]
    }, {correctsNames:mode==='names',processAudio:async () => null})
    const open=caption(1,0,2,1.9)
    await flow.final(engine,open.audio,RATE,open.evidence)
    let result
    for (const end of [4.52,mode === 'near' ? 4.63 : 4.744]) {
      const c=caption(2,2,end,end)
      result=await flow.preview(engine,c.audio,RATE,{ ...c.evidence,
        liveDialogue: mode === 'live' ? true : undefined, speakerRegion:mode === 'region' ? [0,1] : null })
    }
    return result?.guide
  }
  it('asks for ten actual quiet frames, never issues an end without the silence',async () => {
    const guide = await hint()
    expect(guide?.endSample).toBeUndefined()
    expect(guide?.pauseSamples).toBe(5120)
  })
  it('keeps the usual timing on any weak, incomplete or mixed-speaker cue',async () => {
    for (const mode of ['near','changed','names','unfinished','live','region']) {
      expect((await hint(mode))?.pauseSamples,mode).not.toBe(5120)
    }
  })
})

describe('verification of a misplaced short caption over two separate weak bursts', () => {
  for (const mode of ['split', 'cut', 'following', 'word', 'different', 'longer', 'missing', 'error', 'shared', 'strong', 'aligned', 'name', 'long', 'live', 'reset']) {
    it('preserves the ordinary result except for independently confirmed noise: ' + mode, async () => {
      const reader = new ContinuousRecognition()
      const row = caption(2, 5, 7.5, mode === 'following' ? 6.95 : 6.7)
      const evidence = { ...row.evidence,
        continuationExpected: mode === 'cut' || mode === 'following' ? true as const : undefined,
        speechSeconds: mode === 'long' ? .54 : .24,
        fragmentedOnset: mode === 'strong' ? undefined : true as const, liveDialogue: mode === 'live' ? true as const : undefined }
      let tries = 0
      const { engine } = listener(a => {
        if (a.length === row.audio.length) return [said('マリン', .32, mode === 'aligned' ? 1.66 : .68)]
        tries++
        if (mode === 'error') throw new Error('engine busy')
        if (mode === 'reset') reader.clear()
        if (mode === 'missing') return null
        return [said(mode === 'word' ? 'まりん。' : mode === 'different' && tries === 2 ? 'い'
          : mode === 'longer' ? 'あれ' : mode === 'shared' ? 'リ' : 'あ', .4, .58)]
      }, { correctsNames: mode === 'name' })
      if (mode === 'name') engine.processAudio = vi.fn(async () => null)
      const final = await reader.final(engine, row.audio, RATE, evidence)
      if (mode === 'split' || mode === 'cut' || mode === 'reset') expect(final).toBeNull()
      else expect(final?.text).toBe('マリン')
      if (['strong', 'following', 'aligned', 'name', 'long', 'live'].includes(mode)) expect(tries).toBe(0)
      if (mode === 'split' || mode === 'cut') expect(tries).toBe(2)
    })
  }
})

describe('independent checks for an isolated weak tail before a long pause', () => {
  for (const mode of ['silent', 'one', 'agreed', 'similar', 'fail', 'timeout', 'ambiguous', 'return',
    'live', 'name', 'speaker', 'continuing', 'long', 'interjection', 'other']) {
    it('preserves supported words, short replies and ambiguous reads: ' + mode, async () => {
      const reader = new ContinuousRecognition()
      const row = caption(2, 5, 7.5, mode === 'continuing' ? 6.9 : 6.25)
      const evidence = { ...row.evidence, faintTail: mode === 'other' ? undefined : true as const,
        speechSeconds: mode === 'long' ? .4 : .16, continuationExpected: true,
        liveDialogue: mode === 'live' ? true as const : undefined,
        speakerRegion: mode === 'speaker' ? [1, 2] as [number, number] : undefined }
      let tries = 0
      const word = mode === 'interjection' ? 'え' : 'カナ'
      const { engine } = listener(a => {
        if (a.length === row.audio.length) return [said(word, .95, 1.26)]
        ++tries
        if (mode === 'timeout') throw new Error('unavailable')
        if (mode === 'fail') return null
        if (mode === 'return' && tries === 2) return [said(word, .94, 1.2)]
        if (mode === 'agreed') return [said('かな。', .8, 1)]
        if (mode === 'similar') return [said('カ', .8, 1)]
        if (mode === 'ambiguous' || (mode === 'one' && tries === 1)) return [said('の', .8, 1)]
        return []
      }, { correctsNames: mode === 'name' })
      if (mode === 'name') engine.processAudio = vi.fn(async () => null)
      const final = await reader.final(engine, row.audio, RATE, evidence)
      if (mode === 'silent' || mode === 'one') {
        expect(tries).toBe(2)
        expect(final).toBeNull()
      } else expect(final?.text).toBe(word)
      if (['live', 'name', 'speaker', 'continuing', 'long', 'interjection', 'other'].includes(mode)) expect(tries).toBe(0)
    })
  }
})

it('does not recall pending words from a different timeline at a matching cut', async () => {
  const flow = new ContinuousRecognition()
  const { engine, recognizeWords } = listener(conversation)
  const open = caption(1, 0, 3.9)
  const preview = await flow.preview(engine, open.audio, RATE, open.evidence)
  const end = preview!.guide!.endSample! / RATE
  const closed = caption(1, 0, end)
  await flow.final(engine, closed.audio, RATE, closed.evidence)
  const next = caption(2, end, 4)
  expect(flow.recall(RATE, { ...next.evidence, segment: 'seek:2' })).toBe('')
  expect(flow.recall(8000, next.evidence)).toBe('')
  expect(flow.recall(RATE, next.evidence)).toContain('それから')
  expect(recognizeWords).toHaveBeenCalledOnce()
})

it('skips verification only for sounds that would be discarded even after confirmation', async () => {
  const row = caption(1, 0, 2, 1.25)
  const evidence = { ...row.evidence, speakerRegion: null, speechSeconds: .24 }
  for (const fragmentedOnset of [undefined, true] as const) {
    const { engine, recognizeWords } = listener([said('ぐっ！', .1, .3)])
    expect(await new ContinuousRecognition().final(engine, row.audio, RATE, { ...evidence, fragmentedOnset })).toBeNull()
    expect(recognizeWords).toHaveBeenCalledOnce()
  }
  const { engine, recognizeWords } = listener([said('はい', .1, .3)])
  expect(await new ContinuousRecognition().final(engine, row.audio, RATE, evidence)).toMatchObject({ text: 'はい' })
  expect(recognizeWords).toHaveBeenCalledTimes(2)
})

describe('verify an unstable opening using all the final sound', () => {
  async function replay(mode: string) {
    const flow = new ContinuousRecognition()
    const cancel = new AbortController()
    const proposed = mode === 'number' ? '２ひき' : mode === 'repeat' ? 'ことりことり' : 'ことり'
    const current = mode === 'number' ? '３ひき' : mode === 'repeat' ? 'カエルカエル' : 'カエル'
    const tail = mode === 'negative' ? '歌いません' : '歌います'
    const { engine, recognizeWords } = listener(audio => {
      const t = audio.length / RATE
      if (audio[0] === 0) return [said('最初の説明を終えました。', .08, 1)]
      if (t < 1.5) return [said((mode === 'conflict' ? current : proposed) + 'が森で', .12, .92)]
      const verify = t > 2.5
      if (verify) {
        if (mode === 'failed') throw new Error('offline')
        if (mode === 'empty') return null
        if (mode === 'reset') flow.clear()
        if (mode === 'abort') cancel.abort()
      }
      const head = t < 2 || (verify && mode !== 'disagree') ? proposed : current
      const end = verify && mode === 'short' ? 1.32 : t < 2 ? 1.88 : 2.02
      const last = verify && mode === 'changed' ? tail + 'よ' : tail
      return [said(head, verify && mode === 'drift' ? .4 : .12, .52), said('が森で', .53, .93),
        said(last + (t < 2 || verify ? '。' : ''), .94, end)]
    }, { id: mode === 'other' ? 'other' : 'haas-ja-fast', isOffline: mode !== 'online',
      warming: mode === 'warming', correctsNames: mode === 'names', processAudio: async () => null })
    if (mode !== 'first') {
      const previous = caption(1, 0, 1.2, 1.1)
      await flow.final(engine, previous.audio, RATE, previous.evidence)
    }
    for (const length of [1.28, 1.92, 2.24]) {
      const input = caption(2, 2, 2 + length, 2 + Math.min(2.048, length))
      await flow.preview(engine, input.audio, RATE, input.evidence)
    }
    const final = caption(2, 2, mode === 'close' ? 4.32 : 4.72, 4.048)
    const count = recognizeWords.mock.calls.length
    const retained = flow['readings'].at(-1)
    const identity = typeof retained?.reviewEngine
    let stopped = false
    if (mode === 'timeout' || mode === 'cancel' || mode === 'next') {
      recognizeWords.mockImplementationOnce(async (...args) => {
        const signal = (args as unknown[])[2] as AbortSignal
        signal.addEventListener('abort', () => { stopped = true }, { once: true })
        if (mode === 'cancel') cancel.abort()
        if (mode === 'next') {
          const next = caption(3, 5, 6.28)
          await flow.preview(engine, next.audio, RATE, next.evidence)
        }
        return new Promise<never>(() => {})
      })
    }
    const result = await flow.final(mode === 'engine' ? { ...engine } as STTEngine : engine,
      final.audio, RATE, {
        ...final.evidence, liveDialogue: mode === 'player' ? true : undefined,
        continuationExpected: mode === 'continue', speakerRegion: mode === 'region' ? [0, 1] : mode === 'mixed' ? null : undefined,
        faintTail: mode === 'weak' ? true : undefined
      }, cancel.signal)
    return { extra: recognizeWords.mock.calls.length - count, text: result?.text,
      identity, stopped, remaining: flow['readings'].map(r => r.segment),
      fallback: current + 'が森で' + tail, full: recognizeWords.mock.calls.at(-1)?.[0] === final.audio }
  }

  it('requires an independent matching read of the untouched final buffer', async () => {
    expect(await replay('match')).toMatchObject({ extra: 1, full: true, identity: 'symbol',
      remaining: [], text: 'ことりが森で歌います。' })
  })

  it('bounds a stalled verification even when the reader ignores cancellation', async () => {
    vi.useFakeTimers()
    try {
      const task = replay('timeout')
      await vi.advanceTimersByTimeAsync(220)
      const result = await task
      expect(result).toMatchObject({ extra: 1, stopped: true, remaining: [], text: result.fallback })
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancels a stalled read and keeps a subsequent cue isolated', async () => {
    expect(await replay('cancel')).toMatchObject({ stopped: true, text: undefined })
    expect(await replay('next')).toMatchObject({ stopped: true, text: undefined, remaining: ['tab:3'] })
  })

  it('never fills a final from a preview after a failed or conflicting reading', async () => {
    for (const mode of ['failed', 'empty', 'disagree', 'drift', 'short', 'changed']) {
      const r = await replay(mode)
      expect(r).toMatchObject({ extra: 1, full: true, text: r.fallback })
    }
    for (const mode of ['abort', 'reset']) {
      expect(await replay(mode)).toMatchObject({ extra: 1, text: undefined })
    }
  })

  it('skips fragile cues, repeated words, numeric changes and non-local engines', async () => {
    for (const mode of ['first', 'close', 'conflict', 'continue', 'weak', 'region',
      'repeat', 'number', 'negative', 'engine', 'other', 'online', 'player', 'mixed', 'names', 'warming']) {
      const r = await replay(mode)
      expect(r).toMatchObject({ extra: 0, text: r.fallback })
    }
  })
})
