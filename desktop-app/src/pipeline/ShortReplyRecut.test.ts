import { describe, expect, it } from 'vitest'
import { SpeechWindows, type SpeechWindow } from '../../../extension/streaming.mjs'
import type { STTEngine, TimedWord } from '../engines/types'
import { ContinuousRecognition } from './ContinuousRecognition'

const rate = 16000
const frame = 512
const previousEnd = 64 * frame
const cutEnd = previousEnd + (15 + 14 + 4) * frame
const question = '休憩中は何を飲みますか'
const answer = '緑茶'
const token = (text: string, start: number, end: number): TimedWord =>
  ({ text, start: start / rate, end: end / rate })

function evidence(job: SpeechWindow) {
  return {
    guided: true as const, segment: `studio:${job.id}`, speechSeconds: job.speechSeconds,
    captureStartSample: job.startSample, captureEndSample: job.endSample,
    speechEndSample: job.lastSpeechSample - job.startSample,
    continuationExpected: job.final && !job.utteranceEnd
  }
}

const cases = [
  'match', 'prepared lead', 'empty', 'other', 'partial', 'later word',
  'failed isolated read', 'cancel isolated read', 'old segment', 'no lead words', 'failed joined read',
  'spill', 'reverse', 'lost time', 'clear', 'different engine', 'no onset', 'silent', 'wrong lead', 'throw'
] as const

describe('A short answer cut back after the next onset', () => {
  for (const mode of cases) it(mode, async () => {
    const windows = new SpeechWindows({ shortCues: true })
    const flow = new ContinuousRecognition()
    const stop = new AbortController()
    const isolated: Float32Array[] = []
    let joinedFinals = 0
    const recognizeWords = async (pcm: Float32Array): Promise<TimedWord[] | null> => {
      if (pcm[0] === .125) {
        const lead = token(mode === 'wrong lead' && pcm.length === cutEnd ? '明日の予定です' : question, 3 * frame, previousEnd - 2 * frame)
        if (pcm.length === previousEnd) return [lead]
        if (pcm.length === cutEnd) {
          joinedFinals++
          if (mode === 'failed joined read') return null
          if (mode === 'no lead words') return []
          // Successful inference heard the old utterance but no NEW words.
          return [lead]
        }
        if (mode === 'spill') return [lead, token('新', previousEnd + 16 * frame, previousEnd + 27 * frame),
          token('入社員', previousEnd + 16768, previousEnd + 17152)]
        return [lead, token(answer, previousEnd + 16 * frame, previousEnd + 30 * frame)]
      }
      isolated.push(pcm.slice())
      if (mode === 'cancel isolated read') stop.abort()
      if (mode === 'failed isolated read') return null
      if (mode === 'empty') return []
      if (mode === 'throw') throw new Error('worker stopped')
      if (mode === 'clear') flow.clear()
      if (mode === 'lost time') return [token(answer, NaN, 30 * frame)]
      if (mode === 'reverse') return [token('緑', 16 * frame, 29 * frame), token('茶', 18 * frame, 30 * frame)]
      if (mode === 'spill') return [token('新入社員', 16 * frame, 32.5 * frame)]
      if (mode === 'later word') return [token(answer, 35 * frame, 40 * frame)]
      // Both alternatives share a character. Loose substring agreement is insufficient.
      const word = mode === 'other' ? '紅茶' : mode === 'partial' ? '茶' : answer
      return [token(word, 16 * frame, 30 * frame)]
    }
    const engine = { recognizeWords } as unknown as STTEngine
    if (mode === 'prepared lead') engine.prepareWordLead = lead => async pcm => {
      const whole = new Float32Array(lead.length + pcm.length)
      whole.set(lead)
      whole.set(pcm, lead.length)
      return recognizeWords(whole)
    }

    // Mark the question, answer and following speaker with different PCM.
    // Only the VAD probabilities and the recognizer's words are simulated.
    const push = (sample: number, preview = false) =>
      windows.push(new Float32Array(frame).fill(sample), sample ? .96 : .01, .5, preview)
    for (let i = 0; i < 64; i++) push(.125)
    const lead = windows.hint(question, 1, 1, previousEnd, { endSample: previousEnd, pauseSamples: 4800 })!
    expect((await flow.final(engine, lead.audio, rate, evidence(lead)))?.text).toBe(question)
    for (let i = 0; i < 15; i++) push(0)

    let cut: SpeechWindow | undefined
    const ends: number[] = []
    // 448 ms answer, 416 ms real pause, then 160 ms of someone else.
    // The ordinary previews must produce their own aligned word-time hint.
    for (let i = 0; i < 32; i++) {
      const job = push(i < 14 ? .25 : i < 27 ? 0 : .5, true)
      if (!job) continue
      expect(job.final).toBe(false)
      ends.push(job.endSample)
      const preview = await flow.preview(engine, job.audio, rate, evidence(job))
      if (ends.length === 2) {
        expect(preview?.text).toBe(mode === 'spill' ? '新入社員' : answer)
        expect(preview?.guide?.endSample).toBeUndefined()
        expect(preview?.guide?.replyEndSample).toBe(previousEnd + (mode === 'spill' ? 17152 : 30 * frame))
      }
      cut = windows.hint(preview!.text, job.utteranceId, job.id, job.sampleCount, preview!.guide)
    }
    expect(ends).toEqual([previousEnd + 31 * frame, previousEnd + 47 * frame])
    if (!cut) throw new Error('Expected the capture to cut back across the pause')
    expect(cut).toMatchObject({ startSample: previousEnd, endSample: cutEnd, final: true, utteranceEnd: false })
    expect(cut.lastSpeechSample).toBe(cutEnd - 4 * frame)
    expect(cut.speechSeconds).toBe(14 * frame / rate)
    const expected = new Float32Array(cutEnd - previousEnd)
    expected.fill(.25, 15 * frame, 29 * frame)
    expect(cut.audio.every((v, i) => v === expected[i]) && cut.audio.length === expected.length).toBe(true)

    const cue = evidence(cut)
    if (mode === 'old segment') cue.segment = 'studio:99'
    if (mode === 'no onset') cue.continuationExpected = false
    if (mode === 'silent') cue.speechSeconds = 0
    const active = mode === 'different engine' ? { ...engine } : engine
    const result = await flow.final(active, cut.audio, rate, cue, stop.signal)
    expect(joinedFinals).toBe(1)
    const shouldProbe = !['old segment', 'no lead words', 'failed joined read',
      'wrong lead', 'spill', 'no onset', 'silent', 'different engine'].includes(mode)
    expect(isolated).toHaveLength(shouldProbe ? 1 : 0)
    if (shouldProbe) {
      expect(isolated[0].length).toBe(expected.length)
      expect(isolated[0].every((v, i) => v === expected[i])).toBe(true)
    }
    if (mode === 'match' || mode === 'prepared lead') {
      expect(result).toMatchObject({ text: answer, language: 'ja', isFinal: true })
    } else {
      expect(result).toBeNull()
    }
    if (mode === 'cancel isolated read') expect(stop.signal.aborted).toBe(true)

    // The five already buffered frames must still precede three fresh frames.
    for (let i = 0; i < 3; i++) push(.5)
    const next = windows.finish()!
    expect(next.id).toBe(cut.id + 1)
    expect(next.startSample).toBe(cutEnd)
    expect(next.audio.length).toBe((9 + 8) * frame)
    expect(next.audio.every((v, i) => v === (i < 9 * frame ? 0 : .5))).toBe(true)
  })
})
