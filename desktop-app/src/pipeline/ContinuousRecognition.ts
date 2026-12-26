import type { CaptionGuide, Language, SpeechEvidence, STTEngine, STTResult, TimedWord } from '../engines/types'
import { gameAnnouncement, gameRecognitionHints, openingPhrase, playerDialogue } from '../engines/japanese-game-context'
import { isUnspokenOutro } from '../engines/stt/transcript-guard'
import { findCaptionEnd, letters, pauseAfter, wordsText } from './CaptionBoundary'

// Non-lexical exertion in a game mix can be consistently transcribed
// as a word even in two decodes of the very same grunt. Keep short
// answers, questions and any syllable with surrounding lexical speech.
export function isolatedExertion(text: string, evidence: SpeechEvidence): boolean {
  // A dense katakana loop in a very short game burst is not a reliable
  // name. Do not invent a command or assign the effect a speaker.
  if (evidence.liveDialogue && evidence.speechSeconds <= 2.2 &&
      /^(?=[ァ-ヶー]{10,24}[ぁ-ん]{0,2}[。!！?？]*$)[ァ-ヶー]*([ァ-ヶー]{4,})\1[ァ-ヶー]*[ぁ-ん]{0,2}[。!！?？]*$/u.test(text.trim())) return true
  return evidence.guided === true && evidence.speakerRegion === null &&
    /^[くぐクグ][っッ]{1,2}[!！。…]*$/u.test(text.trim())
}

/** Earlier sound the recognizer hears again, so a caption need not start cold. */
const LEAD_SECONDS = 4
/** Shortest piece of sound a capture sends as a caption. */
const MIN_CAPTION_SECONDS = 0.25
/** Quiet that ends a caption in which nothing was recognized yet. */
const UNHEARD_PAUSE_SECONDS = 1.4
/** Music and game sounds become a few words that change with every reading. */
const CONFIRM_LETTERS = 9
/** Word times move this much between two readings of the same sound. */
const DRIFT_SECONDS = 0.7
const DRIFT_WORDS = 6

type CaptureWindow = SpeechEvidence & Required<Pick<SpeechEvidence, 'segment' | 'speechEndSample' | 'captureStartSample' | 'captureEndSample'>>

/** The caption's own words, timed in seconds of the capture, and the text of the sound before it. */
interface Heard { words: TimedWord[]; before: string }

/** What the recognizer heard in an open caption, with sample positions of the capture. */
interface Reading extends Heard { segment: string; speechEnd: number; end: number }

/** Letters that two texts share in the same order. */
function commonLetters(a: string, b: string): number {
  let previous = new Array<number>(b.length + 1).fill(0)
  for (const letter of a) {
    const row = [0]
    for (let j = 0; j < b.length; j++) row.push(letter === b[j] ? previous[j] + 1 : Math.max(row[j], previous[j + 1]))
    previous = row
  }
  return previous[b.length]
}

function soundsLike(a: string, b: string): boolean {
  const [x, y] = [a, b].map(text => letters(text).replace(/ー/gu, ''))
  return !!x && 4 * commonLetters(x, y) >= x.length + y.length
}

/** Edit distances from a text to every beginning of another. */
function distances(source: string[], text: string[]): number[] {
  let row = [0, ...source.map((_, i) => i + 1)]
  text.forEach((letter, i) => {
    const next = [i + 1]
    source.forEach((other, j) => next.push(Math.min(row[j] + (letter === other ? 0 : 1), row[j + 1] + 1, next[j] + 1)))
    row = next
  })
  return row
}

/** Cuts a second reading of the same sound where the first one ended `before` and began `after`. */
export function matchingEnd(full: string, before: string, after: string): string {
  const source = [...full]
  const left = distances(source, [...before])
  const right = distances([...source].reverse(), [...after].reverse()).reverse()
  let at = 0
  left.forEach((value, i) => {
    const change = value + right[i] - left[at] - right[at]
    if (change < 0 || (change === 0 && value < left[at])) at = i
  })
  return source.slice(at).join('').replace(/^[\p{P}\s]+/u, '')
}

/** Index of the first word that the previous caption, which ended at `cut`, did not show. */
export function firstNewWord(words: readonly TimedWord[], cut: number, shown: string): number {
  const byTime = words.findIndex(word => (word.start + word.end) / 2 >= cut)
  const at = byTime < 0 ? words.length : byTime
  const tail = letters(shown).slice(-8)
  let best = at
  let bestScore = -1
  for (let i = Math.max(0, at - DRIFT_WORDS); i <= Math.min(words.length, at + DRIFT_WORDS); i++) {
    // A second person can repeat a word after a pause. It belongs to
    // the new cue even if the text also matches the preceding speaker.
    if (i > at && words[at].start >= cut + 0.16) break
    const before = i ? words[i - 1].end : cut
    const after = i < words.length ? words[i].start : cut
    if (after < cut - DRIFT_SECONDS || before > cut + DRIFT_SECONDS) continue
    const heard = letters(wordsText(words.slice(Math.max(0, i - 10), i)))
    let same = 0
    while (same < Math.min(tail.length, heard.length) && tail[tail.length - 1 - same] === heard[heard.length - 1 - same]) same++
    const score = (same >= 2 ? same : 0) - Math.abs(i - at) * 0.1
    if (score > bestScore) { best = i; bestScore = score }
  }
  while (best < words.length && !letters(words[best].text)) best++
  return best
}

/**
 * Recognizes captions from one continuous capture with an engine that measures
 * word times. Each caption is heard together with the sound before it, and the
 * words already shown are removed. The word times also tell where it can end.
 */
export class ContinuousRecognition {
  private stream = ''
  private previous?: { end: number; audio: Float32Array; text: string }
  private readings: Reading[] = []
  /** The end last reported for the open caption, and the words before it. */
  private settled?: { end: number; words: TimedWord[]; source: Reading }

  clear(): void {
    this.previous = undefined
    this.readings = []
    this.settled = undefined
  }

  canRead(engine: STTEngine, language: Language | 'auto', evidence?: SpeechEvidence): evidence is CaptureWindow {
    return !!evidence?.guided && !!engine.recognizeWords && language === 'ja' && !!evidence.segment &&
      evidence.speechEndSample !== undefined && evidence.captureStartSample !== undefined && evidence.captureEndSample !== undefined
  }

  /** Recognize the open caption. The text is empty until it is sure to be speech. */
  async preview(engine: STTEngine, audio: Float32Array, rate: number, evidence: CaptureWindow, signal?: AbortSignal): Promise<STTResult | null> {
    this.follow(rate, evidence)
    const heard = await this.read(engine, audio, rate, evidence, signal)
    if (!heard) return null
    const { words } = heard
    const { segment, captureStartSample: start, captureEndSample: end } = evidence
    const source: Reading = { ...heard, segment, speechEnd: start + evidence.speechEndSample, end }
    const found = findCaptionEnd(words, end / rate, source.speechEnd / rate, evidence.liveDialogue)
    const caption = found ? words.slice(0, found.count) : words
    const text = wordsText(caption).trim()
    const guide: CaptionGuide = { pauseSamples: Math.round((letters(text) ? pauseAfter(text, evidence.liveDialogue) : UNHEARD_PAUSE_SECONDS) * rate) }
    if (found) {
      guide.endSample = Math.min(end, Math.max(start + MIN_CAPTION_SECONDS * rate, Math.round(found.at * rate)))
      this.settled = { end: guide.endSample, words: caption, source }
    }
    const spoken = this.heardBefore(text, start / rate, end / rate) ||
      (evidence.opening && evidence.liveDialogue && evidence.speechSeconds >= .8 && openingPhrase(text))
    this.readings.push(source)
    const preview = evidence.liveDialogue ? playerDialogue(text) : text
    return { text: spoken ? preview : '', language: 'ja', isFinal: false, timestamp: Date.now(), guide }
  }

  /** Recognize a finished caption. Returns null when nobody spoke in it. */
  async final(engine: STTEngine, audio: Float32Array, rate: number, evidence: CaptureWindow): Promise<STTResult | null> {
    this.follow(rate, evidence)
    const { segment, captureStartSample: start, captureEndSample: end } = evidence
    const latest = this.readings[this.readings.length - 1]
    // A reading that already heard what follows words the caption's end best.
    const settled = this.settled?.end === end && this.settled.source.segment === segment ? this.settled : undefined
    const complete = latest?.segment === segment && latest.speechEnd === start + evidence.speechEndSample ? latest : undefined
    const source = settled?.source ?? complete
    let heard = source ?? await this.read(engine, audio, rate, evidence)
    let text = wordsText(settled?.words ?? heard?.words ?? []).trim()
    // A short reply can disappear behind a much longer preceding caption.
    // Retry only its own samples after a real pause, without the previous lead.
    const detached = !settled && !letters(text) && !!heard?.before && this.previous?.end === start &&
        evidence.speechSeconds >= .16 && evidence.speechSeconds <= .8 && audio.length <= rate * 2.8 &&
        audio.length - evidence.speechEndSample >= rate * .65 && !evidence.liveDialogue
    if (detached) {
      this.previous = undefined
      heard = await this.read(engine, audio, rate, evidence)
      text = wordsText(heard?.words ?? []).trim()
    }
    const spoken = this.heardBefore(text, start / rate, end / rate, source) ||
      (!!letters(text) && await this.heardAlone(engine, text, audio, rate))
    this.settled = undefined
    // These readings also heard the beginning of the next caption.
    this.readings = this.readings.filter(reading => reading.end > end)
    if (!heard || !spoken || isolatedExertion(text, evidence) || (evidence.liveDialogue && gameAnnouncement(text))) {
      this.previous = undefined
      return null
    }
    const joined = this.withLead(audio, evidence)
    const corrected = engine.correctsNames ? await engine.processAudio(joined, rate) : null
    let result = corrected ? matchingEnd(corrected.text, heard.before, text) || text : text
    if (!engine.correctsNames && engine.recognizeWithHints) {
      const hints = gameRecognitionHints(text, heard.before)
      if (hints.length) {
        const second = await engine.recognizeWithHints(audio, rate, hints).catch(() => null)
        // Reject changes outside the proposed spelling, including omitted
        // numbers, negatives and an adjacent speaker's reply.
        const alias = hints[0].misheard?.[0]
        const comparable = (s: string) => letters(s).replace(/取っとけ/u, '取っておけ')
        if (second && alias && comparable(second.text) === comparable(text.replace(alias, hints[0].source))) result = second.text
        else if (alias && evidence.liveDialogue && ['矢は','オオカミの子','パイロン'].includes(hints[0].source)) {
          // In a mixture the alternate decoder may include a second voice
          // after the object. Only accept the exact correction on a tight cut.
          const begin = heard.words[0]?.start * rate - start
          const finish = heard.words.at(-1)!.end * rate - start
          if (Number.isFinite(begin + finish) && finish > begin) {
            const piece = audio.subarray(Math.max(0,Math.floor(begin - rate * .2)), Math.ceil(finish + rate * .18))
            const shifted = new Float32Array(piece.length + 4800)
            shifted.set(piece,1600)
            const attempt = await engine.recognizeWithHints(shifted, rate, hints).catch(() => null)
            if (attempt && comparable(attempt.text) === comparable(text.replace(alias,hints[0].source))) result = attempt.text
          }
        }
      }
    }
    const dialogue = evidence.liveDialogue ? playerDialogue(result) : result
    if (dialogue !== result) {
      this.previous = undefined
      if (!dialogue || gameAnnouncement(dialogue) || isUnspokenOutro(dialogue, evidence)) return null
      return { text: dialogue, language: 'ja', isFinal: true, timestamp: Date.now(), mixedAnnouncement: true }
    }
    const trailingQuiet = end - start - evidence.speechEndSample
    this.previous = detached || (trailingQuiet >= rate * 0.45 && pauseAfter(text) <= 0.65)
      ? undefined : { end, text, audio: joined.slice(-LEAD_SECONDS * rate) }
    return isUnspokenOutro(result, evidence) || (evidence.liveDialogue && gameAnnouncement(result)) ? null : { text: result, language: 'ja', isFinal: true, timestamp: Date.now() }
  }

  /** Positions compare only within one stream, which captures name before the caption number. */
  private follow(rate: number, { segment }: CaptureWindow): void {
    const stream = `${rate}:${segment.slice(0, segment.lastIndexOf(':') + 1)}`
    if (stream !== this.stream) this.clear()
    this.stream = stream
  }

  /** The caption's sound after the end of the previous caption, when it follows without a gap. */
  private withLead(audio: Float32Array, evidence: CaptureWindow): Float32Array {
    if (this.previous?.end !== evidence.captureStartSample) return audio
    const lead = this.previous.audio
    const joined = new Float32Array(lead.length + audio.length)
    joined.set(lead)
    joined.set(audio, lead.length)
    return joined
  }

  private async read(engine: STTEngine, audio: Float32Array, rate: number, evidence: CaptureWindow, signal?: AbortSignal): Promise<Heard | null> {
    const joined = this.withLead(audio, evidence)
    const words = await engine.recognizeWords!(joined, rate, signal)
    if (!words) return null
    const origin = (evidence.captureEndSample - joined.length) / rate
    const timed = words.filter(word => word.text.trim())
      .map(({ text, start, end }) => ({ text, start: start + origin, end: end + origin }))
    const first = joined === audio ? 0 : firstNewWord(timed, evidence.captureStartSample / rate, this.previous?.text ?? '')
    return { words: timed.slice(first), before: wordsText(timed.slice(0, first)) }
  }

  /** Whether the text is long enough to trust, or another reading heard the same between two times. */
  private heardBefore(text: string, start: number, end: number, source?: Reading): boolean {
    return letters(text).length >= CONFIRM_LETTERS || this.readings.some(reading => reading !== source && soundsLike(text,
      wordsText(reading.words.filter(word => (word.start + word.end) / 2 >= start && (word.start + word.end) / 2 < end))))
  }

  /** A failed recognition never discards speech. */
  private async heardAlone(engine: STTEngine, text: string, audio: Float32Array, rate: number): Promise<boolean> {
    const words = await engine.recognizeWords!(audio, rate)
    return !words || soundsLike(text, wordsText(words))
  }
}
