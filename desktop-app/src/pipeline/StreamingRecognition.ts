import { PreviewBudget } from '../../../extension/preview-budget.mjs'
import type { Language, SpeechEvidence, STTEngine, STTResult } from '../engines/types'
import { ContinuousRecognition } from './ContinuousRecognition'
import { RecognitionBoundary } from './RecognitionBoundary'
import { isDetachedJapaneseParticle } from '../engines/stt/transcript-guard'

type WindowObservation = { text: string; start: number; end: number }

/** Repair a dropped digit in a numeric month only when two shorter windows
 * from that same cue independently support both sides of the date. */
export function corroboratedJapaneseMonth(text: string, early: string, recent: string): string {
  const month = /(?<![0-9０-９])[1１]月/u.exec(text)
  if (!month || [...text.normalize('NFKC').matchAll(/(?:\d+|[〇一二三四五六七八九十]+)月/gu)].length !== 1) return text
  const left = text.slice(0, month.index).trimEnd().slice(-12)
  const right = text.slice(month.index + month[0].length).slice(0, 6)
  if (left.length < 4 || right.length < 6) return text
  // SenseVoice sometimes mixes the kanji ten and a redundant zero in the
  // shorter window. No valid Japanese month is written 十0月.
  const recentMonthEvidence = recent.replace(/十[0０]月/gu, '十月')
  for (const numeral of ['十二', '十一', '十']) {
    if (recentMonthEvidence.includes(numeral + '月' + right) &&
        [left + numeral, left + numeral + 'が', left + numeral + '月'].some(suffix => early.trim().endsWith(suffix))) {
      return text.slice(0, month.index) + numeral + '月' + text.slice(month.index + month[0].length)
    }
  }
  return text
}

export class StreamingRecognition {
  readonly budget = new PreviewBudget()
  readonly boundary = new RecognitionBoundary()
  private continuous = new ContinuousRecognition()
  private finals = new AbortController()
  private previews?: { segment: string; first: WindowObservation; latest: WindowObservation }

  constructor(private readonly sourceLanguage: () => Language | 'auto') {}

  clearPreviews(): void { this.previews = undefined }

  clearContext(): void {
    this.boundary.clear()
    this.finals.abort()
    this.finals = new AbortController()
    // An engine ignoring cancellation must still write only to its old history.
    this.continuous = new ContinuousRecognition()
    this.clearPreviews()
  }

  /** Whether results for this capture come with a guide that ends its captions. */
  guides(engine: STTEngine, evidence?: SpeechEvidence): boolean {
    return this.continuous.canRead(engine, this.sourceLanguage(), evidence)
  }

  /** Words of a new caption already heard with the one before it. Costs no recognition. */
  recall(engine: STTEngine, sampleRate: number, evidence?: SpeechEvidence): string {
    return this.continuous.canRead(engine, this.sourceLanguage(), evidence) ? this.continuous.recall(sampleRate, evidence) : ''
  }

  /** Identical audio saves a decode, but a preview still needs the final text rules. */
  confirm(result: STTResult, sampleRate: number, evidence?: SpeechEvidence): STTResult | null {
    if (result.language !== 'ja' || !evidence?.segment) return result
    if (!evidence.continuationExpected && isDetachedJapaneseParticle(result.text)) return null
    const { segment, captureStartSample: start, captureEndSample: end } = evidence
    const previous = this.previews?.segment === segment ? this.previews : undefined
    if (start !== undefined && end !== undefined && previous &&
        previous.first.start >= start && previous.first.start <= start + sampleRate * .2 &&
        previous.latest.start >= start && previous.first.end < previous.latest.end && previous.latest.end <= end) {
      const text = corroboratedJapaneseMonth(result.text, previous.first.text, previous.latest.text)
      if (text !== result.text) return { ...result, text }
    }
    return result
  }

  async process(engine: STTEngine, audio: Float32Array, sampleRate: number, evidence?: SpeechEvidence, final = false, signal?: AbortSignal) {
    // Work between two regular previews is not part of their budget.
    if (evidence?.glance && !final) {
      return this.continuous.canRead(engine, this.sourceLanguage(), evidence)
        ? this.continuous.glance(engine, audio, sampleRate, evidence, signal) : null
    }
    const started = performance.now()
    try {
      // A settings change retires queued and active finals on every recognizer.
      if (final) signal = signal ? AbortSignal.any([signal, this.finals.signal]) : this.finals.signal
      if (this.continuous.canRead(engine, this.sourceLanguage(), evidence)) {
        if (!final) return await this.continuous.preview(engine, audio, sampleRate, evidence, signal)
        const result = await this.continuous.final(engine, audio, sampleRate, evidence, signal)
        return result && !evidence.continuationExpected && isDetachedJapaneseParticle(result.text) ? null : result
      }
      const boundary = final ? this.boundary.prepare(audio, sampleRate, evidence, this.sourceLanguage()) : undefined
      const result = await engine.processAudio(boundary ? boundary.audio : audio, sampleRate, boundary ? boundary.evidence : evidence, signal)
      if (!result || signal?.aborted) return null
      if (boundary) return { ...result, text: boundary.restore(result.text) }
      if (final) return this.confirm(result, sampleRate, evidence)
      if (result.language === 'ja' && evidence?.segment &&
          evidence.captureStartSample !== undefined && evidence.captureEndSample !== undefined) {
        const { segment, captureStartSample: start, captureEndSample: end } = evidence
        const latest = { text: result.text, start, end }
        const first = this.previews?.segment === segment ? this.previews.first : latest
        this.previews = { segment, first, latest }
      }
      return result
    } finally {
      if (!signal?.aborted) {
        const finished = performance.now()
        this.budget.complete(finished - started, finished)
      }
    }
  }
}
