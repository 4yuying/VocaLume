import { gameTermTranslation, selectGameTerminology } from '../../../extension/game-vocabulary.mjs'
import { performanceState } from '../main/performance-state'
import { independentMessage } from '../engines/translator/spoken-japanese'
import type { CaptionGuide, Language, SpeechEvidence, STTEngine, STTResult, TimedWord } from '../engines/types'
import { gameAnnouncement, gameRecognitionHints, openingPhrase, playerDialogue } from '../engines/japanese-game-context'
import { isUnspokenOutro } from '../engines/stt/transcript-guard'
import { captionStream } from './RecognitionBoundary'
import { captionEnding, findCaptionEnd, letters, pauseAfter, wordsText, type Agreement, type CaptionEnd } from './CaptionBoundary'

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
const MAX_EXTRA_LEAD_SECONDS = .32
/** Shortest piece of sound a capture sends as a caption. */
const MIN_CAPTION_SECONDS = 0.25
/** Quiet that ends a caption in which nothing was recognized yet. */
const UNHEARD_PAUSE_SECONDS = 1.4
/** Music and game sounds become a few words that change with every reading. */
const CONFIRM_LETTERS = 9
/** Fewest letters worth showing before a caption is sure to be speech. */
const GLANCE_LETTERS = 2
/** Words this far from the edge of the sound rarely change as more of it arrives. */
const SETTLED_SECONDS = 0.32
/** Without a voice for this long, the newest word is complete. */
const WORD_DONE_SECONDS = 0.16
/** The end of a shown text is still being heard and may change at any time. */
const NEWEST_LETTERS = 4
/** Quiet that is more than a stop between two syllables, and a voice that is more than a click. */
const REST_SECONDS = 0.16
/** Readings in a row, and the sound they cover, before unchanged words count as agreed. */
const HOLD_READINGS = 3
const HOLD_SECONDS = 0.45
/** Whether something happened or not must never wait for a second reading. */
const NEGATION = /な[いかく]|ませ|ず/u
/** Word times move this much between two readings of the same sound. */
const DRIFT_SECONDS = 0.7
const DRIFT_WORDS = 6

type CaptureWindow = SpeechEvidence & Required<Pick<SpeechEvidence, 'segment' | 'speechEndSample' | 'captureStartSample' | 'captureEndSample'>>

/** The caption's own words, timed in seconds of the capture, and the text of the sound before it. */
interface Heard { words: TimedWord[]; before: string }

/** What the recognizer heard in an open caption, with sample positions of the capture. */
interface Reading extends Heard { segment: string; start: number; speechEnd: number; end: number; periodAtStart?: number; replyEngine?: STTEngine; reviewEngine?: symbol }

/** The newest words heard in the open caption, whether or not they were shown. */
interface Look { segment: string; end: number; words: TimedWord[] }

/** The words that are no longer at the edge of the sound. */
function settledWords(words: TimedWord[], end: number): TimedWord[] {
  return words.slice(0, words.findLastIndex(word => word.end <= end - SETTLED_SECONDS) + 1)
}

/** How many letters two texts share from their start. */
function alike(a: string, b: string): number {
  let same = 0
  while (same < a.length && same < b.length && a[same] === b[same]) same++
  return same
}

/** What `text` says after the words another reading wrote as `before`. */
function following(text: string, before: string): string {
  const row = distances([...letters(text)], [...before])
  let count = 0
  row.forEach((value, i) => { if (value <= row[count]) count = i })
  return text.slice(beginning(text, count).length)
}

/** The beginning of `now` whose first `count` letters are kept, with the punctuation inside it. */
function beginning(now: string, count: number): string {
  let at = 0
  for (const character of now) {
    if (letters(character) && count-- <= 0) break
    at += character.length
  }
  return now.slice(0, at).replace(/[\p{P}\s]+$/u, '')
}

// One VAD block is 32 ms. A guided cut keeps four silent blocks.
// Otherwise the worker may close after 650 ms, rounded up to a block.
function sameSilentTail(reads: readonly Reading[], evidence: CaptureWindow, rate: number): boolean {
  const last = reads.at(-1), prior = reads.at(-2)
  if (!last || !prior || last.segment !== evidence.segment || prior.segment !== last.segment ||
      !last.before || !prior.before || last.end === evidence.captureEndSample ||
      last.speechEnd !== evidence.captureStartSample + evidence.speechEndSample) return false
  const silence = evidence.captureEndSample - last.speechEnd
  return silence >= .128 * rate && silence <= .704 * rate &&
    last.end >= last.speechEnd && last.end - last.speechEnd <= .512 * rate &&
    last.end - prior.end >= .192 * rate && last.end - prior.end <= rate &&
    wordsText(prior.words).trim() === wordsText(last.words).trim()
}

// Compare engine instances without retaining a retiring engine on each reading.
const reviewKeys = new WeakMap<STTEngine, symbol>()

// Two earlier word-time readings can request one verification. They
// never supply commit text. Ignore the display buffer and all glance drafts.
function disputedOpening(reads: readonly Reading[], engine: STTEngine, rate: number, end: number) {
  const latest = reads.at(-1), prior = reads.at(-2), early = reads.at(-3)
  const key = reviewKeys.get(engine)
  if (!key || !latest || !prior || !early || end - latest.end < SETTLED_SECONDS * rate ||
      latest.end - latest.speechEnd < REST_SECONDS * rate ||
      latest.speechEnd - prior.end > SETTLED_SECONDS * rate ||
      latest.end - prior.end < REST_SECONDS * rate || prior.end - early.end < REST_SECONDS * rate ||
      ![early, prior, latest].every(r => r.reviewEngine === key && !r.before &&
        r.segment === latest.segment && r.start === latest.start && r.words.length)) return

  const original = wordsText(latest.words).trim()
  const earlier = wordsText(prior.words).trim()
  const stem = wordsText(early.words).trim()
  // Require a complete earlier sentence and an unchanged predicate. Only
  // reconsider a same-length kana opening before an identical case particle.
  const left = earlier.replace(/。$/u, ''), right = original.replace(/。$/u, '')
  if (left === right || left.length !== right.length || left.length < CONFIRM_LETTERS || left.length > 80 ||
      captionEnding(earlier) !== 'sentence' || !/^[ぁ-んァ-ヶー一-龯々]+。$/u.test(earlier) ||
      !/^[ぁ-んァ-ヶー一-龯々]+。?$/u.test(original) ||
      [left, right].some(s => NEGATION.test(s) || /(.+)\1|[一二三四五六七八九十百千万億零]|って|さん|様|くん|ちゃん/u.test(s))) return
  let pivot = left.length
  while (pivot && left[pivot - 1] === right[pivot - 1]) pivot--
  if (pivot < 2 || pivot >= left.length / 2 || !/^[がはにでをへもと]/u.test(left.slice(pivot)) ||
      !stem.startsWith(left.slice(0, pivot + 1)) || sounds(left) === sounds(right) ||
      ![left, right].every(s => /^[ぁ-んァ-ヶー]+$/u.test(s.slice(0, pivot)))) return

  const onset = latest.words[0].start
  const voice = latest.speechEnd / rate
  const aligned = (reading: Heard, limit: number) => {
    const spoken = reading.words.filter(w => letters(w.text))
    return !!spoken.length && !reading.before &&
      spoken.every(w => w.start >= latest.start / rate && w.end >= w.start && w.end <= limit / rate) &&
      Math.abs(spoken[0].start - onset) <= REST_SECONDS &&
      Math.abs(spoken.at(-1)!.end - voice) <= SETTLED_SECONDS
  }
  if (!aligned(latest, latest.end) || !aligned(prior, prior.end) ||
      !Number.isFinite(early.words[0].start) || Math.abs(early.words[0].start - onset) > REST_SECONDS) return
  return (verified: Heard) => {
    const whole = wordsText(verified.words).trim()
    if (aligned(verified, end) && whole.replace(/。$/u, '') === left) return whole
  }
}

function safeReportStem(stem: string): boolean {
  return /^[ぁ-んァ-ヶー一-龯々]{2,35}\p{Script=Han}$/u.test(stem) &&
    !/[一二三四五六七八九十百千万億零]|ない|ず|ぬ|ません|なかった|様|くん|殿|さん|君|違う|訂正|やっぱり/u.test(stem)
}

function pairedVowel(a: string, b: string): boolean {
  return ['いえ','きけ','ぎげ','しせ','ちて','にね','びべ','みめ','りれ'].some(pair =>
    pair === a + b || pair === b + a)
}

// The last window may contain only more silence after a delivery report.
// A changed vowel before ました can change whether an action was possible.
// Reuse a *whole* earlier reading only when a short read at the quote
// boundary independently confirms it. Never prefer either conjugation.
function corroboratedReport(words: TimedWord[], now: Reading, reads: readonly Reading[], rate: number): string | undefined {
  const previous = reads.at(-1)
  if (!previous || previous.segment !== now.segment || now.end - previous.end < .16 * rate ||
      now.end - previous.end > rate || now.end - now.speechEnd < .12 * rate ||
      words.length < 4 || previous.words.length < 4 || !now.before || !previous.before) return
  const text = wordsText(words).trim()
  const prior = wordsText(previous.words).trim()
  if (text === prior || !independentMessage(text) || !independentMessage(prior)) return
  const current = /^([ぁ-んァ-ヶー一-龯々]{2,35}\p{Script=Han})([ぁ-ん])ました(って.+)$/u.exec(text)
  if (!current || !safeReportStem(current[1])) return
  const [, stem, vowel, suffix] = current
  const alternative = prior[stem.length]
  if (prior !== stem + alternative + 'ました' + suffix || !pairedVowel(vowel, alternative)) return
  const mark = (seq: TimedWord[]) => {
    if (seq.some(w => !Number.isFinite(w.start) || !Number.isFinite(w.end) || w.start < 0 || w.end < w.start)) return
    const token = seq.find(w => w.text.trim() === 'って')
    return token && token.end > token.start && token.end - token.start <= .56 ? token : undefined
  }
  const anchor = mark(words), full = mark(previous.words)
  if (!anchor || !full || !(Math.abs(anchor.start - full.start) <= .24 &&
      Math.abs(previous.words[0].start - words[0].start) <= .24 &&
      Math.abs(previous.words.at(-1)!.end - words.at(-1)!.end) <= .24 &&
      previous.end / rate >= full.end + .16 && now.end / rate - words.at(-1)!.end >= .32)) return
  const phrase = stem + alternative + 'ました'
  // Some capture intervals jump over the short particle. In that case
  // require the complete verb heard *before* it and two full reports at
  // distinct ends. Kana/kanji spelling is compared only for the final
  // delivery verb. Always display a complete, unmodified reading.
  const delivery = (s: string) => s.replace(/来る$/u, 'くる').replace(/来(た|ます|ました)$/u, 'き$1')
  let confirmed = false, bare = false, repeated = false
  for (const read of reads) {
    if (read === previous || read.segment !== now.segment || !read.words.length ||
        read.end >= previous.end || previous.end - read.end > 2 * rate) continue
    const value = wordsText(read.words).trim()
    // Other complete inflections are conflicting evidence. Fragments and
    // recognizer noise are not votes for the previous wording.
    if (value.includes('ましたって') && !value.startsWith(phrase + 'って')) return
    if (read.before && value === phrase && read.end / rate >= anchor.start - .40 &&
        read.end / rate <= anchor.start + .08 && Math.abs(read.words[0].start - words[0].start) <= .24 &&
        read.words.every(w => Number.isFinite(w.start) && w.start >= 0 && w.end >= w.start) &&
        read.words.at(-1)!.end >= anchor.start - .8 && read.words.at(-1)!.end <= anchor.start + .08) bare = true
    const particle = mark(read.words)
    if (!particle || !Number.isFinite(read.end)) continue
    if (bare && read.before && independentMessage(value) && delivery(value) === delivery(prior) &&
        Math.abs(particle.start - anchor.start) <= .24 && Math.abs(read.words[0].start - words[0].start) <= .24 &&
        Math.abs(read.words.at(-1)!.end - words.at(-1)!.end) <= .24 && read.end / rate >= particle.end + .16 &&
        previous.end - read.end >= .28 * rate) repeated = true
    if (value !== phrase + 'って' || !read.before ||
        previous.end - read.end < .28 * rate || read.end / rate < particle.start - .08 ||
        read.end / rate > particle.end + .48 || Math.abs(particle.start - anchor.start) > .24 ||
        Math.abs(read.words[0].start - words[0].start) > .24) continue
    confirmed = true
  }
  return confirmed || repeated ? prior : undefined
}

// A longer decode can turn a previously stable polite verb into a
// katakana fragment just before reported speech. Only accept an ending
// actually heard twice, with the same stem, quote particle and timing.
// Never synthesize an ending or replace numbers, names or negation.
function checkQuote(words: TimedWord[], segment: string, readings: Reading[]):
    { text: string; check?: { phrase: string; expected: string; anchor: number; cut: number } } {
  const text = wordsText(words).trim()
  const match = /^([^「」『』。、!?！？]{2,40}\p{Script=Han})[ぁ-ん]{1,2}(?:[ァ-ヶー]{3,10}|[ァ-ヶー]{2,10}した)(って.+)$/u.exec(text)
  if (!match || /って|(?:ない|ず|ぬ|ません)/u.test(match[1])) return { text }
  const anchor = words.find(w => w.text.trim().startsWith('って'))
  if (!anchor) return { text }
  const seen = new Set<number>()
  let phrase = '', aligned = false
  for (const prior of readings) {
    if (prior.segment !== segment || !prior.words.length ||
        Math.abs(prior.words[0].start - words[0].start) > .24) continue
    const raw = wordsText(prior.words).trim()
    const quote = raw.indexOf('って')
    const stem = quote < 0 ? raw : raw.slice(0,quote)
    if (!stem.startsWith(match[1]) || !/^[ぁ-ん]{0,2}ました$/u.test(stem.slice(match[1].length))) continue
    if (phrase && phrase !== stem) return { text }
    const mark = prior.words.find(w => w.text.trim().startsWith('って'))
    if (quote >= 0) {
      if (!mark || Math.abs(mark.start - anchor.start) > .24 ||
          !match[2].startsWith(raw.slice(quote))) continue
      aligned = true
    } else if (Math.abs(prior.words.at(-1)!.end - anchor.start) > .48) continue
    phrase = stem
    seen.add(prior.end)
  }
  if (!aligned) return { text }
  if (seen.size >= 2) return { text: phrase + match[2] }
  return { text, check: { phrase, expected: phrase + match[2], anchor: anchor.start, cut: anchor.end } }
}

// Before a quotation, a one-kana verb inflection can change the meaning.
// A timed prior reading ending right at the quote marker is reason to
// check the audio, never permission to rewrite the verb on its own.
function unstableQuote(words: TimedWord[], segment: string, readings: Reading[]) {
  const raw = wordsText(words).trim()
  const match = /^([^「」『』。、!?！？0-9０-９]{2,40}\p{Script=Han})([ぁ-ん])ました(って.+)$/u.exec(raw)
  if (!match || /って|(?:ない|ず|ぬ|ません)/u.test(match[1])) return
  const anchor = words.find(w => w.text.trim().startsWith('って'))
  if (!anchor) return
  const observations = readings.filter(r => r.segment === segment && r.words.length &&
    Math.abs(r.words[0].start - words[0].start) <= .24 && wordsText(r.words).includes('って'))
  if (observations.length !== 2 || wordsText(observations[1].words).trim() !== raw) return
  const prior = observations[0], previous = wordsText(prior.words).trim()
  const mark = prior.words.at(-1)!
  if (mark.text.trim() !== 'って' || Math.abs(mark.start - anchor.start) > .24 ||
      !previous.startsWith(match[1]) || !/^[ぁ-ん]ましたって$/u.test(previous.slice(match[1].length)) ||
      previous[match[1].length] === match[2]) return
  const phrase = previous.slice(0, -2)
  return { phrase, expected: phrase + match[3], anchor: anchor.start, cut: anchor.end }
}

// In a short request the last read can drop a doubled consonant and
// collapse the whole verb into a particle. Only restore a verb actually
// heard in two earlier windows: first as a complete request, then with
// the entire same continuation. Do not infer the kanji from the sound.
function agreedRequest(words: TimedWord[], segment: string, readings: Reading[], rate: number, end: number) {
  const value = wordsText(words).trim()
  const match = /^((?:これ|それ|あれ|ここ|そこ|あそこ)[をはにも]?)といて([、。]?)([ぁ-んァ-ヶ一-龯々ー]{4,25}[。！!]?)$/u.exec(value)
  if (!match || /って|という|違う|ちがう|訂正|じゃなく|いや|やっぱり/u.test(match[3])) return
  const near = readings.filter(x => x.segment === segment && x.end <= end && x.words.length &&
    Math.abs(x.words[0].start - words[0].start) <= .16)
  const previous = near.filter(x => x.end < end && wordsText(x.words).trim() !== value)
  const alone = previous.at(-2), together = previous.at(-1)
  if (!alone || !together || together.end - alone.end < rate * .25 || end - together.end < rate * .1 ||
      end - alone.end > rate * 3 || near.some(x => x.end > together.end && x.end < end &&
      wordsText(x.words).trim() !== value)) return
  const request = wordsText(alone.words).trim()
  if (!request.startsWith(match[1]) || !/^\p{Script=Han}[ぁ-ん]{0,2}っといて。$/u.test(request.slice(match[1].length))) return
  const original = request.slice(0,-1)
  const heard = wordsText(together.words).trim()
  if (!heard.startsWith(original) || heard.slice(original.length).replace(/^[、。]/u,'') !== match[3]) return
  const endOfVerb = (xs: TimedWord[]) => xs.find(w => w.text.trim().endsWith('いて'))?.end
  const a = endOfVerb(alone.words), b = endOfVerb(together.words), c = endOfVerb(words)
  if (a == null || b == null || c == null || Math.max(a,b,c) - Math.min(a,b,c) > .20) return
  return original + match[2] + match[3]
}

// The ASR can lose っ as a caption grows. If the only earlier reading
// of the doubled sound is in kana, it cannot establish a spelling by
// itself. Verify two different cuts around an actual word gap, without
// a keyword list. Both must give exactly the same complete request.
// Never replace the clause that follows the gap.
async function hearRequestAgain(engine: STTEngine, words: TimedWord[], audio: Float32Array,
    rate: number, evidence: CaptureWindow, readings: Reading[], signal?: AbortSignal): Promise<string | undefined> {
  const match = /^((?:これ|それ|あれ|ここ|そこ|あそこ)[をはにも]?)といて([、,])([ぁ-んァ-ヶ一-龯々ー]{4,25}[。！!]?)$/u.exec(wordsText(words).trim())
  if (!match || !engine.recognizeWords || !engine.recognizeWithHints || engine.warming ||
      engine.correctsNames || evidence.liveDialogue || evidence.speakerRegion != null ||
      evidence.speechSeconds < 1.2 || audio.length > 5 * rate || performanceState().auxiliaryWorkPaused ||
      /って|という|違う|ちがう|訂正|じゃなく|いや|やっぱり/u.test(match[3])) return
  const {captureStartSample:start, captureEndSample:end, segment} = evidence
  const i = words.findIndex(w => w.text.trim().endsWith('いて'))
  const marker = i >= 0 && i < 5 ? words[i+1] : undefined
  if (!marker || marker.text.trim() !== match[2] || !words[i+2]) return
  const boundary = words[i].end, after = words[i+2].start
  const gap = Math.round((after - boundary) * rate)
  if (!Number.isFinite(gap) || gap < rate * .16 || gap > rate * .40 ||
      words[0].start * rate < start || words[0].start * rate > start + rate * .5) return
  const current = wordsText(words).trim()
  const relevant = readings.filter(r => r.segment === segment && !r.before && r.words.length &&
    r.end <= end && Math.abs(r.words[0].start - words[0].start) <= .16)
  if (relevant.filter(r => wordsText(r.words).trim() === current).length < 2) return
  const kana = match[1] + 'とっといて'
  const early = relevant.filter(r => r.end < relevant.at(-1)!.end - .25 * rate &&
    wordsText(r.words).trim().startsWith(kana))
  if (early.length !== 1 || end - early[0].end > 3 * rate) return
  const inKana = early[0].words.find(w => w.text.trim().endsWith('いて'))
  if (!inKana || Math.abs(inKana.end - boundary) > .16 ||
      !wordsText(early[0].words).trim().slice(kana.length).replace(/^[、,]/u, '').startsWith(match[3].slice(0,2))) return
  if (relevant.some(read => {
    const phrase = wordsText(read.words).trim()
    return read.end >= early[0].end && read !== early[0] && phrase !== current
  })) return
  const cut = Math.round(after * rate) - start
  if (cut < .65 * rate || cut + .16 * rate >= early[0].end - start || cut > rate * 2.8) return
  const deadline = AbortSignal.timeout(240)
  const timeout = signal ? AbortSignal.any([deadline, signal]) : deadline
  let heard: string | undefined
  for (const extra of [0, .16]) {
    if (timeout.aborted || performanceState().auxiliaryWorkPaused) return
    const phrase = await engine.recognizeWords(audio.subarray(0,cut + Math.round(extra * rate)),rate,timeout).catch(() => null)
    if (!phrase?.length || timeout.aborted) return
    const reading = wordsText(phrase).trim().replace(/[、,。]$/u,'')
    const tail = phrase.findLast(w => letters(w.text))
    if (!reading.startsWith(match[1]) || !/^\p{Script=Han}っといて$/u.test(reading.slice(match[1].length)) ||
        !tail || !Number.isFinite(tail.end + phrase[0].start) ||
        Math.abs(tail.end * rate + start - boundary * rate) > .18 * rate ||
        Math.abs(phrase[0].start * rate + start - words[0].start * rate) > .16 * rate ||
        (heard && heard !== reading)) return
    heard = reading
  }
  return heard && heard + match[2] + match[3]
}

// Only review a conflict between a complete early topic and a longer
// kanji reading. A game entry alone cannot introduce a new name.
function topicDisagreement(words: TimedWord[], readings: Reading[], source: Heard, segment: string,
    start: number, end: number, rate: number) {
  const full = wordsText(words).trim()
  const topic = /^(\p{Script=Han}{2,4})(は[ぁ-んァ-ヶー一-龯々]{4,28})([。！!]?)$/u.exec(full)
  if (!topic || /[一二三四五六七八九十百千万]|って|という|ちゃん|さん|くん|様|やっぱり|訂正|違う|ちがう|じゃなく/u.test(full)) return
  const mark = words.find(w => w.text.trim() === 'は')
  if (!mark || !Number.isFinite(mark.start + mark.end) || mark.end <= mark.start ||
      mark.start * rate < start + .32 * rate || mark.end * rate > end || mark.end - mark.start > .48) return
  let ref: { name: string; heard: Reading; particle: TimedWord } | undefined
  let later = false
  for (const read of readings) {
    if (read === source || read.segment !== segment || read.before || !read.words.length ||
        Math.round(Math.abs(read.words[0].start - words[0].start) * rate) > .24 * rate) continue
    const value = wordsText(read.words).trim()
    const first = /^([ァ-ヶー]{4,12})は[、,]?$/u.exec(value)
    if (first) {
      if (ref && ref.name !== first[1]) return
      const particle = read.words.find(w => w.text.trim() === 'は')
      if (!particle || !Number.isFinite(particle.start + particle.end) || particle.end <= particle.start ||
          Math.round(Math.abs(particle.start - mark.start) * rate) > .20 * rate ||
          Math.round((Math.max(particle.start, mark.start) - Math.min(particle.end, mark.end)) * rate) > .08 * rate ||
          particle.end * rate > read.end + .04 * rate || read.end >= end - .24 * rate) continue
      ref = { name: first[1], heard: read, particle }
    } else if (ref && read.end - ref.heard.end > .25 * rate &&
        value.replace(/[。！!]$/u, '') === topic[1] + topic[2]) later = true
  }
  if (!ref || !later || !gameTermTranslation(ref.name, 'ja','zh') ||
      !selectGameTerminology(ref.name, 'ja','zh').some(term => term.source === ref!.name)) return
  // Remove some leading silence and stop in the middle of the particle.
  // This must be a new audio window, with no keyword prompt or substitution.
  const first = ref.heard.words[0].start * rate - start
  const from = Math.round(first - .24 * rate)
  const to = Math.round((mark.start + mark.end) / 2 * rate) - start
  if (!Number.isSafeInteger(from) || from < .08 * rate || to - from < .4 * rate || to > 2.4 * rate ||
      to >= end - start || Math.abs(start + to - ref.heard.end) < .04 * rate) return
  return {from, to, first, at: ref.particle.start * rate - start, name: ref.name, rest: topic[2] + topic[3]}
}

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

/** The letters of a text in one kana script. A second reading often writes the same sound in the other one. */
const sounds = (text: string): string => letters(text).normalize('NFKC').replace(/[ァ-ヶ]/gu, k => String.fromCharCode(k.charCodeAt(0) - 0x60))

function soundsLike(a: string, b: string): boolean {
  const [x, y] = [a, b].map(text => sounds(text).replace(/ー/gu, ''))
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

/** Join a range without copying the words for each candidate cut. */
function wordSpan(words: readonly TimedWord[], from: number, to: number): string {
  let text = ''
  for (let i = from; i < to; i++) text += words[i].text
  return text
}

/** Index of the first word that the previous caption, which ended at `cut`, did not show. */
export function firstNewWord(words: readonly TimedWord[], cut: number, shown: string): number {
  const byTime = words.findIndex(word => (word.start + word.end) / 2 >= cut)
  const at = byTime < 0 ? words.length : byTime
  // A separate punctuation timestamp can straddle the cut. Only a
  // spoken token tells us whether the reply started after a pause.
  let firstSpoken = at
  while (firstSpoken < words.length && !letters(words[firstSpoken].text)) firstSpoken++
  const tail = letters(shown).slice(-8)
  let best = at
  let bestScore = -1
  for (let i = Math.max(0, at - DRIFT_WORDS); i <= Math.min(words.length, at + DRIFT_WORDS); i++) {
    // A second person can repeat a word after a pause. It belongs to
    // the new cue even if the text also matches the preceding speaker.
    if (i > at && firstSpoken < words.length && words[firstSpoken].start >= cut + 0.16) break
    const before = i ? words[i - 1].end : cut
    const after = i < words.length ? words[i].start : cut
    if (after < cut - DRIFT_SECONDS || before > cut + DRIFT_SECONDS) continue
    const heard = letters(wordSpan(words, Math.max(0, i - 10), i))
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
  private previous?: {
    end: number; audio: Float32Array; text: string
    reader?: { engine: STTEngine; read: NonNullable<STTEngine['recognizeWords']> }
  }
  private readings: Reading[] = []
  // The first partial stem only participates in the next display check
  // inside the same segment. It never votes on a final transcript.
  private tentative?: { segment: string; start: number; end: number; stem: string }
  /** Only decides which words are steady enough to show. Never a vote on a final. */
  private look?: Look
  /** The words of the open caption for as long as readings in a row hear the same, and when a reading heard a sentence end. */
  private held?: { segment: string; heard: string; from: number; to: number; readings: number; stops: Array<{ heard: string; at: number }>; rest?: number }
  /** The open caption as it is on screen, and the letters last heard for it. */
  private shown?: { segment: string; text: string; heard: string }
  /** The end last reported for the open caption, and the words before it. */
  private settled?: { end: number; words: TimedWord[]; source: Reading; report?: string }

  private openingReview?: AbortController

  clear(): void {
    this.openingReview?.abort()
    this.previous = undefined
    this.readings = []
    this.tentative = undefined
    this.look = undefined
    this.held = undefined
    this.shown = undefined
    this.settled = undefined
  }

  canRead(engine: STTEngine, language: Language | 'auto', evidence?: SpeechEvidence): evidence is CaptureWindow {
    return !!evidence?.guided && !!engine.recognizeWords && language === 'ja' && !!evidence.segment &&
      evidence.speechEndSample !== undefined && evidence.captureStartSample !== undefined && evidence.captureEndSample !== undefined
  }

  /**
   * Hear the open caption between two regular readings, to show its words
   * sooner and to notice a clear end sooner. Regular readings and the final
   * text learn nothing from it unless the caption ends here.
   */
  async glance(engine: STTEngine, audio: Float32Array, rate: number, evidence: CaptureWindow, signal?: AbortSignal): Promise<STTResult | null> {
    this.follow(rate, evidence)
    const heard = await this.read(engine, audio, rate, evidence, signal)
    if (signal?.aborted || !heard) return null
    const clearEnd = findCaptionEnd(heard.words, evidence.captureEndSample / rate, (evidence.captureStartSample + evidence.speechEndSample) / rate, evidence.liveDialogue, true, this.agreement(heard.words, rate, evidence))
    if (clearEnd) {
      // Only the explicit glance path uses the same clear-only rule in consider.
      return this.consider(engine, heard, rate, evidence, evidence.glance ? clearEnd : undefined)
    }
    return { text: '', shown: this.show(this.steady(heard.words, evidence, rate), evidence), language: 'ja', isFinal: false, timestamp: Date.now() }
  }

  /** The first words of a new caption, when the reading that ended the last one already heard them. */
  recall(rate: number, evidence: CaptureWindow): string {
    if (this.stream !== `${rate}:${captionStream(evidence.segment)}`) return ''
    const { segment, captureStartSample: start } = evidence
    if (!this.look || this.look.segment === segment || this.shown?.segment === segment || this.previous?.end !== start) return ''
    const text = wordsText(settledWords(this.heardFrom(start, rate)!, this.look.end / rate)).trim()
    return letters(text).length < GLANCE_LETTERS ? '' : this.show(text, evidence)
  }

  /** What this reading and the ones just before it have in common. */
  private agreement(words: TimedWord[], rate: number, { segment, captureStartSample: start, speechEndSample, captureEndSample: end }: CaptureWindow): Agreement {
    const text = wordsText(words).trim(), heard = letters(text)
    if (this.held?.segment !== segment) this.held = { segment, heard, from: end, to: 0, readings: 0, stops: [] }
    const held = this.held
    if (held.heard !== heard) { held.heard = heard; held.from = end; held.readings = 0; held.rest = undefined }
    const voice = start + speechEndSample, resumed = held.rest !== undefined && voice - held.rest >= REST_SECONDS * rate
    if (!resumed && heard && end - voice >= REST_SECONDS * rate) held.rest = voice
    if (end > held.to) {
      held.to = end
      held.readings++
      const last = words.findLast(word => letters(word.text))
      if (last && /[。！？!?]$/u.test(text)) held.stops.push({ heard, at: last.end })
    }
    return { unchanged: held.readings >= HOLD_READINGS && end - held.from >= HOLD_SECONDS * rate, stops: held.stops, rest: resumed ? held.rest! / rate + 0.1 : undefined }
  }

  /** The words at the start of the open caption that will most likely stay as they are. */
  private steady(words: TimedWord[], { segment, captureStartSample: start, captureEndSample: end }: CaptureWindow, rate: number): string {
    const before = this.heardFrom(start, rate)
    this.look = { segment, end, words }
    if (!before?.length) return ''
    const text = wordsText(words).trim()
    const now = letters(text)
    const same = alike(now, letters(wordsText(before)))
    // Settled words can only extend the prefix. Keep this reading's punctuation.
    if (same >= GLANCE_LETTERS && same === now.length) return text
    const count = Math.max(same, same && letters(wordsText(settledWords(words, end / rate))).length)
    return count < GLANCE_LETTERS ? '' : count >= now.length ? text : beginning(text, count)
  }

  /** What the newest reading, perhaps of the caption before, heard of the one that starts here. */
  private heardFrom(start: number, rate: number): TimedWord[] | undefined {
    return this.look?.words.filter(word => (word.start + word.end) / 2 >= start / rate)
  }

  /**
   * The words to put on screen for `text`. Words already there change only when
   * two readings in a row agree on the change, so a number or a spelling that
   * flips with every reading stays still while the sentence goes on.
   */
  private show(text: string, evidence: CaptureWindow): string {
    if (evidence.liveDialogue) text = playerDialogue(text)
    const heard = letters(text)
    if (!heard || isUnspokenOutro(text, evidence)) return ''
    const before = this.shown?.segment === evidence.segment ? this.shown : undefined
    if (before && NEGATION.test(heard) === NEGATION.test(before.text)) {
      const old = letters(before.text), same = alike(heard, old)
      if (old.length - same > NEWEST_LETTERS && alike(heard, before.heard) < Math.min(heard.length, same + 2)) {
        // The new reading decides about the punctuation between the two.
        text = before.text.replace(/[\p{P}\s]+$/u, '') + following(text, old)
      }
    }
    this.shown = { segment: evidence.segment, text, heard }
    return text
  }

  /** Recognize the open caption. The text is empty until it is sure to be speech. */
  async preview(engine: STTEngine, audio: Float32Array, rate: number, evidence: CaptureWindow, signal?: AbortSignal): Promise<STTResult | null> {
    this.follow(rate, evidence)
    const heard = await this.read(engine, audio, rate, evidence, signal)
    return signal?.aborted ? null : heard && this.consider(engine, heard, rate, evidence)
  }

  /** What a reading of the open caption means: its text so far, and where it ends. */
  private consider(engine: STTEngine, heard: Heard, rate: number, evidence: CaptureWindow, clearEnd?: CaptionEnd): STTResult {
    const { words } = heard
    const { segment, captureStartSample: start, captureEndSample: end } = evidence
    const source: Reading = { ...heard, segment, start, speechEnd: start + evidence.speechEndSample, end }
    if (engine.id === 'haas-ja-fast' && engine.isOffline && !engine.warming && !engine.correctsNames &&
        !evidence.glance && !evidence.liveDialogue && evidence.speakerRegion === undefined) {
      let key = reviewKeys.get(engine)
      if (!key) reviewKeys.set(engine, key = Symbol())
      source.reviewEngine = key
    }
    let found = clearEnd ?? findCaptionEnd(words, end / rate, source.speechEnd / rate, evidence.liveDialogue, evidence.glance, this.agreement(words, rate, evidence))
    // A spoken explanation can end on a negative predicate plus から / ので.
    // Keep ordinary hanging clauses open. Only use an earlier endpoint when
    // two readings agree on both the complete negative and its position,
    // and there has been no new word despite more than half a second of audio.
    const prior = this.readings.at(-1)
    const last = words.at(-1)
    if (!found && !evidence.liveDialogue && last && prior?.segment === segment &&
        end - prior.end >= .42 * rate && end / rate - last.end >= .60 &&
        Math.abs((prior.words.at(-1)?.end ?? -2) - last.end) <= .20 &&
        evidence.speechSeconds >= 1.3 && words.length >= 4) {
      const phrase = wordsText(words).trim()
      if (letters(phrase).length >= 12 && letters(phrase) === letters(wordsText(prior.words)) &&
          !/[「『“"」』”]|しか|とは限ら|わけでは/u.test(phrase) &&
          /(?:じゃない|ではない|られない|しない|できない|出来ない|ません)(?:から|ので)[。！!]?$/u.test(phrase)) {
        found = { at: last.end + .12, count: words.length }
      }
    }
    // An entire independently reported sentence may already have ended
    // before the next preview. Never infer a pause from the call duration.
    // Require the full word-time tail, six actual silent frames and two
    // matching readings with stable endpoints. Preserve the same audio
    // cut (128 ms past the VAD boundary) as the guided capture would use.
    if (!found && !evidence.liveDialogue && !engine.correctsNames && last &&
        prior?.segment === segment && end - prior.end >= .28 * rate && end - prior.end <= rate &&
        end - source.speechEnd >= .192 * rate && evidence.speechSeconds >= 1.35 &&
        source.speechEnd / rate - last.end >= .35 && source.speechEnd / rate - last.end < .55 &&
        Math.abs(last.end - (prior.words.at(-1)?.end ?? -2)) <= .12 &&
        Math.abs(words[0].start - (prior.words[0]?.start ?? -2)) <= .12 &&
        words.length >= 4 && wordsText(words) === wordsText(prior.words) &&
        independentMessage(wordsText(words).trim())) {
      found = { at: source.speechEnd / rate + .128, count: words.length }
    }
    const caption = found ? words.slice(0, found.count) : words
    // A longer window may drop the final stop as the next voice enters.
    // Keep an actually recognized period only on an independently settled
    // boundary: unchanged speech, same capture and aligned word times.
    // Never shift the cut or reuse a translation against a different text.
    if (found && !engine.correctsNames && !evidence.liveDialogue &&
        prior?.periodAtStart === start && prior.segment === segment && end > prior.end &&
        end - prior.end <= rate && caption.length >= 4 &&
        Math.abs(prior.words[0].start - caption[0].start) <= .2) {
      const full = wordsText(prior.words).trim()
      const tail = caption[caption.length - 1]
      const voiced = prior.words.findLast(word => letters(word.text))
      if (voiced && Math.abs(voiced.end - tail.end) <= .2 && tail.end <= found.at + .08 &&
          full === wordsText(caption).trim() + '。') {
        caption[caption.length - 1] = { ...tail, text: tail.text.trimEnd() + '。' }
      }
    }
    const text = wordsText(caption).trim()
    const guide: CaptionGuide = { pauseSamples: Math.round((letters(text) ? pauseAfter(text, evidence.liveDialogue) : UNHEARD_PAUSE_SECONDS) * rate) }
    // An affirmative final particle is a useful early boundary only after
    // enough speech and a matching, recent word time. Keep the usual floor for
    // quotations, particles, short replies, sustained noise and game audio.
    if (!found && !evidence.liveDialogue && pauseAfter(text.replace(/[。！!]$/u, '')) === .30 &&
        evidence.speechSeconds >= 1.8 && words.length >= 4 && letters(text).length >= 12 &&
        Math.abs(words[words.length - 1].end - source.speechEnd / rate) < .45) {
      guide.pauseSamples = Math.round(.30 * rate)
      guide.closedTurn = true
      if (!engine.correctsNames && /^[^「」『』“”"。、，,.！？!?\r\n]+。$/u.test(text) &&
          !/って|という/u.test(text)) source.periodAtStart = start
    }
    // A complete, self-contained report can be followed by background
    // sound. Treat it as a sentence only after two independent readings
    // agree on the delivery verb AND a real pause has begun. Never trim
    // the audio here: the capture still tests the gap and any later speech.
    if (!found && !evidence.liveDialogue && !engine.correctsNames && last &&
        prior?.segment === segment && end - prior.end >= .28 * rate &&
        evidence.speechSeconds >= 1.35 && end - source.speechEnd >= .16 * rate &&
        end / rate - last.end >= .42 && Math.abs(last.end - source.speechEnd / rate) < .55 &&
        Math.abs(last.end - (prior.words.at(-1)?.end ?? -2)) < .20 &&
        independentMessage(text) && letters(text) === letters(wordsText(prior.words))) {
      guide.pauseSamples = Math.min(guide.pauseSamples, Math.round(.32 * rate))
    }
    // When both complete reports arrive just before silence starts,
    // let the VAD wait for the pause. This is a hint, not a cut. The
    // browser invalidates the hint on new speech and keeps the same
    // 128 ms of trailing audio. Never commit on a transcript alone.
    if (!found && evidence.guided && !evidence.liveDialogue && !engine.correctsNames &&
        !engine.warming && evidence.speakerRegion == null && last && prior?.segment === segment &&
        this.previous?.end === start && end - start <= rate * 4 && evidence.speechSeconds >= 1.35 &&
        end - prior.end >= .192 * rate && end - prior.end <= .80 * rate &&
        end >= source.speechEnd && end - source.speechEnd < .32 * rate &&
        source.speechEnd / rate - last.end >= -.08 && source.speechEnd / rate - last.end <= .55 &&
        words.length >= 4 && Math.abs(last.end - (prior.words.at(-1)?.end ?? -2)) <= .12 &&
        Math.abs(words[0].start - (prior.words[0]?.start ?? -2)) <= .12 &&
        independentMessage(text) && wordsText(prior.words).trim() === text) {
      guide.pauseSamples = Math.min(guide.pauseSamples, Math.round(.32 * rate))
    }
    // Two matching readings of a short reply may already precede a real
    // break. Do not let a new onset attach just because the short, isolated
    // word would ordinarily require 800 ms. Leave dependent words open.
    if (!found && !evidence.liveDialogue && this.previous?.end === start && last &&
        prior?.segment === segment && end - prior.end >= .28 * rate &&
        guide.pauseSamples === Math.round(.8 * rate) && evidence.speechSeconds >= .24 &&
        last.end - words[0].start >= .28 && last.end <= end / rate + .08 &&
        Math.abs(last.end - (prior.words.at(-1)?.end ?? -2)) < .20 &&
        /^[一-龯々]{2,5}[、。！!]?$/u.test(text) && letters(wordsText(prior.words)) === letters(text)) {
      if (Math.abs(last.end - source.speechEnd / rate) < .34) guide.pauseSamples = Math.round(.50 * rate)
      if (words[0].start - start / rate >= .35 && end / rate - last.end <= 1.35 &&
          Math.abs((prior.words[0]?.start ?? -2) - words[0].start) <= .20) {
        guide.replyEndSample = Math.round(last.end * rate)
        if (evidence.guided && !evidence.glance && prior.start === start &&
            !engine.correctsNames && !engine.warming && evidence.speakerRegion == null) source.replyEngine = engine
      }
    }
    const report = found && evidence.guided && !evidence.liveDialogue && !engine.correctsNames &&
      !engine.warming && evidence.speakerRegion == null && evidence.speechSeconds >= 1 &&
      this.previous?.end === start && end - start <= 4 * rate && words.length === caption.length
      ? corroboratedReport(caption, source, this.readings, rate) : undefined
    if (found) {
      guide.endSample = Math.min(end, Math.max(start + MIN_CAPTION_SECONDS * rate, Math.round(found.at * rate)))
      this.settled = { end: guide.endSample, words: caption, source, report }
    }
    // A short clearly voiced opening may already be useful to a reader.
    // This is display-only. The final still requires independent agreement.
    const shortStart = this.readings.length === 1 && prior?.segment === segment
      ? letters(wordsText(prior.words)) : ''
    const expanding = shortStart.length >= 2 && shortStart.length < 5 && letters(text).startsWith(shortStart) &&
      end - start <= rate * 2.5 && !/^[ぁ-ん]っ$/u.test(shortStart)
    // A very short rolling read is useful only as an unpunctuated
    // fragment with several timed tokens. Never relax the final check
    // or use it alone for speculative translation.
    const initialFragment = !this.readings.length && !found && !engine.correctsNames &&
      evidence.speechSeconds >= .416 && words.length >= 3 && /^[一-龯々ぁ-んァ-ヶー]+$/u.test(text) &&
      !!last && last.end <= end / rate && last.end - words[0].start >= .30 &&
      end - source.speechEnd < .08 * rate && end - start < 2 * rate
    const tentative = this.tentative
    this.tentative = undefined
    const stem = sounds(text).replace(/ー/gu, '').slice(0, 12)
    const closeRead = !this.previous && !evidence.liveDialogue && !found && !engine.correctsNames &&
      tentative && tentative.segment === segment && tentative.start === start &&
      end > tentative.end && end - tentative.end < rate * .36
    const conflict = closeRead && (tentative.stem.length < 3 || stem.slice(0, 3) !== tentative.stem.slice(0, 3))
    // Only a stable, complete token prefix can shorten a second preview.
    // Later guesses cannot turn an incomplete start into a confident assertion.
    let heardPrefix = ''
    if (closeRead && !conflict && evidence.speechSeconds >= .48 && !isUnspokenOutro(text, evidence)) {
      for (let i = 0; i < words.length && words[i].end <= end / rate; i++) {
        const value = wordsText(words.slice(0, i + 1)).trim()
        const left = letters(value)
        if (!left || !tentative.stem.startsWith(left)) break
        if (i > 0 && (value.length >= 4 || /[はがを]$/u.test(value)) && /^[一-龯々ぁ-んァ-ヶー]{3,12}$/u.test(value) && /[ぁ-ん]/u.test(value) &&
            !/(.)\1{2}/u.test(value)) heardPrefix = value
      }
    }
    const opening = !conflict && !evidence.liveDialogue && !this.previous && (this.readings.length === 0 || expanding) &&
      (evidence.speechSeconds >= .48 || initialFragment) && words.length >= 2 && !isUnspokenOutro(text, evidence) &&
      /[ぁ-ん]/u.test(text) && /[一-龯ぁ-んァ-ヶ]{5}/u.test(text) && !/(.)\1{3}/u.test(text)
    // Do not display a word located far before the last weak burst until
    // the final check. The guide and audio timeline must keep advancing.
    const uncertain = evidence.fragmentedOnset && !engine.correctsNames && !evidence.liveDialogue &&
      last && source.speechEnd / rate - last.end >= .8 && letters(text).length <= 6
    const spoken = opening || this.heardBefore(text, start / rate, end / rate) ||
      (evidence.opening && evidence.liveDialogue && evidence.speechSeconds >= .8 && openingPhrase(text))
    // A rejected early guess must not count as a vote for any final.
    if (!spoken && !found && !this.previous && !this.readings.length && !evidence.liveDialogue &&
        evidence.speechSeconds >= .416 && evidence.speechSeconds < .48) {
      this.tentative = { segment, start, end, stem }
      return { text: '', shown: uncertain ? '' : this.show(this.steady(words, evidence, rate), evidence), language: 'ja', isFinal: false, timestamp: Date.now(), guide }
    }
    this.readings.push(source)
    let preview = evidence.liveDialogue ? playerDialogue(text)
      : engine.correctsNames ? text : report ?? checkQuote(caption, segment, this.readings).text
    // Some engines timestamp an unfinished trailing guess beyond the PCM
    // they received. Prefer a complete, audible phrase before it when one
    // exists. Keep the original reading for the next agreement and final.
    if (spoken && !found && !this.previous && !evidence.liveDialogue &&
        (caption.at(-1)?.end ?? 0) > end / rate + .08) {
      for (let i = caption.length - 2; i >= 0; --i) {
        if (caption[i].end > end / rate + .04 || !/(?:[。、！？!?]|ね|よ|です|ます)$/u.test(caption[i].text)) continue
        const prefix = wordsText(caption.slice(0, i + 1)).trim()
        if (letters(prefix).length >= 5 && /[ぁ-ん]/u.test(prefix)) {
          preview = prefix
          break
        }
      }
    }
    if (heardPrefix && (!spoken || (opening && /[はがを]$/u.test(heardPrefix) &&
        letters(preview).startsWith(heardPrefix)))) preview = heardPrefix
    const result: STTResult = { text: !uncertain && (spoken || heardPrefix) ? preview : '', language: 'ja', isFinal: false, timestamp: Date.now(), guide }
    if (found || uncertain) {
      // Keep the full reading for the next preview, including words beyond a cut.
      this.look = { segment, end, words }
      return result
    }
    // Until the caption is sure to be speech, show only what two readings agree on.
    // While the speaker goes on, leave out the newest words, which still change,
    // except when they complete a statement.
    const steady = this.steady(words, evidence, rate)
    const ending = captionEnding(result.text)
    const open = end - source.speechEnd < WORD_DONE_SECONDS * rate && ending !== 'sentence' && ending !== 'statement'
    const early = !result.text || (open && steady && letters(result.text).startsWith(letters(steady)))
    result.shown = this.show(early ? steady : result.text, evidence)
    return result
  }

  // A reply can be closed retroactively once the next voice arrives. The
  // paired readings only authorize another listen. Never submit their text.
  private async readCutReply(engine: STTEngine, audio: Float32Array, rate: number,
    evidence: CaptureWindow, hint: Reading, signal?: AbortSignal): Promise<Heard | null> {
    const { captureStartSample: start, captureEndSample: end, speechEndSample: voice } = evidence
    if (signal?.aborted || hint.replyEngine !== engine || !engine.recognizeWords || engine.correctsNames ||
        engine.warming || !evidence.guided || evidence.liveDialogue || evidence.speakerRegion != null ||
        evidence.faintTail || evidence.fragmentedOnset || !evidence.continuationExpected ||
        hint.segment !== evidence.segment || hint.start !== start || hint.speechEnd <= end ||
        !Number.isSafeInteger(voice) || voice <= 0 || !Number.isFinite(evidence.speechSeconds) ||
        evidence.speechSeconds < .24 || evidence.speechSeconds > .8 || audio.length > 2.8 * rate ||
        end - start !== audio.length || audio.length - voice !== Math.round(.128 * rate) ||
        performanceState().auxiliaryWorkPaused) return null
    const first = hint.words[0], last = hint.words.at(-1)!
    // Use the capture's sample-domain bounds. A hinted token in the next
    // window cannot confirm this one, even when their written words match.
    const afterVoice = Math.round(last.end * rate) - start - voice
    if (!Number.isSafeInteger(afterVoice) || afterVoice < -Math.round(.544 * rate) ||
        afterVoice > Math.round(.16 * rate) || !hint.words.every(word => {
          const middle = (word.start + word.end) / 2
          return middle >= start / rate && middle < end / rate && word.end >= word.start
        })) return null
    // The same 240 ms ceiling used by the other bounded word checks.
    const deadline = AbortSignal.timeout(240)
    const stop = signal ? AbortSignal.any([signal, deadline]) : deadline
    let own: TimedWord[] | null
    try { own = await engine.recognizeWords(audio, rate, stop) }
    catch { return null }
    if (stop.aborted || !own?.length || letters(wordsText(own)) !== letters(wordsText(hint.words)) ||
        !/^[一-龯々]{2,5}[、。！!]?$/u.test(wordsText(own).trim())) return null
    let cursor = 0
    for (const w of own) {
      if (!Number.isFinite(w.start + w.end) || w.start < cursor || w.start >= w.end ||
          Math.round(w.end * rate) > audio.length) return null
      cursor = w.end
    }
    if (cursor - own[0].start < .28 || own[0].start * rate >= voice ||
        Math.abs(own[0].start + start / rate - first.start) > .2 ||
        Math.abs(cursor + start / rate - last.end) > .2) return null
    return { before: '', words: own.map(w => ({ text: w.text, start: w.start + start / rate, end: w.end + start / rate })) }
  }

  /** Recognize a finished caption. Returns null when nobody spoke in it. */
  async final(engine: STTEngine, audio: Float32Array, rate: number, evidence: CaptureWindow, signal?: AbortSignal): Promise<STTResult | null> {
    if (signal?.aborted) return null
    this.follow(rate, evidence)
    const { segment, captureStartSample: start, captureEndSample: end } = evidence
    const latest = this.readings[this.readings.length - 1]
    // A reading that already heard what follows words the caption's end best.
    // A final may trim the tail. A different start adds or removes words even at the same endpoint.
    const settled = this.settled?.end === end && this.settled.source.segment === segment &&
      this.settled.source.start === start ? this.settled : undefined
    const complete = latest?.segment === segment && latest.start === start &&
      latest.speechEnd === start + evidence.speechEndSample ? latest : undefined
    const lead = this.previous
    const source = settled?.source ?? complete
    let heard = source ?? await this.read(engine, audio, rate, evidence, signal)
    if (signal?.aborted) return null
    let text = wordsText(settled?.words ?? heard?.words ?? []).trim()
    // A short reply can disappear behind a much longer preceding caption.
    // Retry only its own samples after a real pause, without the previous lead.
    let detached = !settled && !letters(text) && !!heard?.before && this.previous?.end === start &&
        evidence.speechSeconds >= .16 && evidence.speechSeconds <= .8 && audio.length <= rate * 2.8 &&
        audio.length - evidence.speechEndSample >= rate * .65 && !evidence.liveDialogue
    if (detached) {
      this.previous = undefined
      heard = await this.read(engine, audio, rate, evidence, signal)
      if (signal?.aborted) return null
      text = wordsText(heard?.words ?? []).trim()
    }
    // A successful lead-only final can mask a short utterance. A failed
    // recognition, a changed window or a different stream cannot revive it.
    if (!source && heard?.before && !heard.words.length && latest?.replyEngine === engine &&
        lead?.end === start && this.previous === lead && this.readings.at(-1) === latest &&
        letters(lead.text) && letters(heard.before).endsWith(letters(lead.text))) {
      const own = await this.readCutReply(engine, audio, rate, evidence, latest, signal)
      if (signal?.aborted || this.previous !== lead || this.readings.at(-1) !== latest) return null
      if (own) {
        this.previous = undefined
        detached = true
        heard = own
        text = wordsText(own.words).trim()
      }
    }
    if (heard && !engine.correctsNames && !evidence.liveDialogue) {
      const words = settled?.words ?? heard.words
      const review = checkQuote(words, segment, this.readings)
      text = (this.previous?.end === start && evidence.speakerRegion == null && !engine.warming &&
        latest === settled?.source ? settled?.report : undefined) ?? review.text
      if (!settled && !review.check && text === wordsText(words).trim()) {
        const same = this.readings
        const request = agreedRequest(words, segment, same, rate, end)
        if (request) text = request
        else if (!heard.before && (!this.previous || start - this.previous.end >= .45 * rate)) {
          const checked = await hearRequestAgain(engine,words,audio,rate,evidence,same,signal)
          if (signal?.aborted || same !== this.readings) return null
          text = checked ?? text
        }
      }
      const check = review.check ?? (heard.before && source && text.includes('って')
        ? unstableQuote(words, segment, this.readings) : undefined)
      // A long suffix can corrupt a quoted verb. When the final and one
      // aligned earlier reading disagree, verify just the clause before
      // the particle. Require independent audio endpoints and all words.
      if (check && heard.before && this.previous?.end === start &&
          audio.length <= rate * 4 && evidence.speechSeconds >= 1 &&
          check.anchor * rate > start + rate * .65 &&
          check.cut * rate < end - rate * .16) {
        const boundary = Math.round(check.anchor * rate)
        if (this.readings.every(r => Math.abs(r.end - boundary) > .12 * rate)) {
          const short = await this.read(engine, audio.subarray(0, boundary - start), rate,
            { ...evidence, captureEndSample: boundary }, signal).catch(() => null)
          if (signal?.aborted) return null
          const clause = short?.words
          if (clause?.length && wordsText(clause).trim() === check.phrase &&
              Math.abs(clause[0].start - words[0].start) <= .24 &&
              Math.abs(Math.round(clause.at(-1)!.end * rate) - boundary) <= Math.round(.48 * rate)) text = check.expected
        }
      }
      if (!check && source && heard.before && text === wordsText(words).trim() && text.includes('って')) {
        const same = this.readings
        // The browser can close with a little more silence, or retain just
        // 128 ms of that silence. Compare the last *voiced* sample, not
        // just the buffer size. Do not extend eligibility to a new onset.
        const closed = latest === source && latest.words.length === words.length &&
          (!!settled || (latest === complete && ((latest.end === end && end - latest.speechEnd >= .12 * rate) ||
            sameSilentTail(this.readings, evidence, rate))))
        const reviewed = await this.reviewEnding(engine, words, audio, rate, evidence, closed, signal)
        if (signal?.aborted || (closed && same !== this.readings)) return null
        text = reviewed ?? text
      }
    }
    // A previous turn can still be retained across a long gap. withLead()
    // never lends that audio to the new speaker. Apply the same separation
    // here, additionally requiring real time between the two recordings.
    const independent = !this.previous || start - this.previous.end >= .45 * rate
    const named = heard && !heard.before && independent && evidence.speakerRegion == null && engine.recognizeWords && engine.recognizeWithHints &&
      !engine.correctsNames && !engine.warming && !evidence.liveDialogue && evidence.speechSeconds >= 1.2 &&
      audio.length <= rate * 4 && text === wordsText(settled?.words ?? heard.words).trim() &&
      !performanceState().auxiliaryWorkPaused
      ? topicDisagreement(settled?.words ?? heard.words, this.readings, heard, segment, start, end, rate) : undefined
    // Neither a shifted read nor short-reply confirmation can rescue
    // these already rejected sounds. Run the usual history cleanup below.
    let unsupported = isolatedExertion(text, evidence) || (!!evidence.liveDialogue && gameAnnouncement(text))
    const timedEnd = heard?.words.findLast(word => letters(word.text))?.end
    if (!unsupported && evidence.fragmentedOnset && evidence.guided && !engine.correctsNames && !engine.warming &&
        !evidence.liveDialogue && evidence.speakerRegion == null && !settled &&
        evidence.speechSeconds <= .32 && audio.length <= 3 * rate &&
        // A size-limited window may keep its continuation marker after
        // a pause. Only consult the two additional readings if that
        // window itself captured at least 640 ms of trailing silence.
        audio.length - evidence.speechEndSample >= (evidence.continuationExpected ? .64 : .5) * rate &&
        timedEnd != null &&
        start + evidence.speechEndSample - Math.round(timedEnd * rate) >= .8 * rate &&
        letters(text).length > 0 && letters(text).length <= 6 && !performanceState().auxiliaryWorkPaused) {
      // Repeating the exact same waveform can reproduce the same error.
      // Shift the full voiced span twice. Keep the original if either pass
      // supports it, gives a different alternative or cannot finish.
      const same = this.readings
      unsupported = await this.contradicted(engine, audio, rate, evidence.speechEndSample, text, signal)
      if (signal?.aborted || this.readings !== same) return null
    }
    if (!unsupported && evidence.faintTail && evidence.guided && !evidence.fragmentedOnset &&
        !engine.correctsNames && !engine.warming && !evidence.liveDialogue &&
        evidence.speakerRegion == null && !settled && evidence.speechSeconds <= .224 &&
        audio.length <= 3 * rate && audio.length - evidence.speechEndSample >= .96 * rate &&
        timedEnd != null && letters(text).length >= 2 && letters(text).length <= 6 &&
        !performanceState().auxiliaryWorkPaused) {
      // A successful but empty recognition is evidence. A failed or timed
      // out call never is. Preserve the word if either shifted window
      // supports it, including a partial or differently written reading.
      const same = this.readings
      unsupported = await this.contradicted(engine, audio, rate, evidence.speechEndSample, text, signal, true)
      if (signal?.aborted || this.readings !== same) return null
    }
    const spoken = !unsupported && (this.heardBefore(text, start / rate, end / rate, source) ||
      (!!letters(text) && await this.heardAlone(engine, text, audio, rate, signal)))
    if (signal?.aborted) return null
    // A settled VAD endpoint can reuse a short preview even when the
    // actual close includes substantially more silence. Verify only a
    // conflicting opening after a gap, never the first turn or a joined
    // window. Read the complete, unmodified final PCM once, including
    // the final voiced frame. A partial or failed read changes nothing.
    const acceptOpening = spoken && !this.settled && !detached && complete && heard === complete && !named &&
        text === wordsText(complete.words).trim() &&
        lead && lead.end < start && audio.length === end - start && audio.length <= LEAD_SECONDS * rate &&
        evidence.guided && !evidence.liveDialogue && !evidence.continuationExpected && !evidence.opening &&
        !evidence.recoveryOnly && !evidence.fragmentedOnset && !evidence.faintTail &&
        evidence.speakerRegion === undefined && evidence.speechSeconds >= 1 &&
        engine.id === 'haas-ja-fast' && engine.isOffline && !engine.warming && !engine.correctsNames &&
        engine.recognizeWords && end - complete.end >= SETTLED_SECONDS * rate && !performanceState().auxiliaryWorkPaused
      ? disputedOpening(this.readings, engine, rate, end) : undefined

    this.settled = undefined
    // These readings also heard the beginning of the next caption.
    const remaining = this.readings.filter(reading => reading.end > end)
    this.readings = remaining
    if (!heard || !spoken) {
      this.previous = undefined
      return null
    }
    // A history-only join needs at most the retained tail. Snapshot it
    // before asynchronous hint checks, without sharing the caller's PCM.
    const trailingQuiet = end - start - evidence.speechEndSample
    const shortTail = trailingQuiet === Math.round(.128 * rate)
    const historyOnly = !engine.correctsNames
    const maxLead = LEAD_SECONDS * rate + (shortTail ? MAX_EXTRA_LEAD_SECONDS * rate : 0)
    const joined = this.withLead(audio, evidence, historyOnly ? Math.ceil(maxLead) : Infinity)
    const corrected = historyOnly ? null : await engine.processAudio(joined, rate, undefined, signal)
    if (signal?.aborted) return null
    let result = corrected ? matchingEnd(corrected.text, heard.before, text) || text : text
    if (!engine.correctsNames && engine.recognizeWithHints) {
      const hints = gameRecognitionHints(text, heard.before)
      if (named && !hints.length && engine.recognizeWords && named.to <= audio.length) {
        const same = this.readings
        const deadline = AbortSignal.timeout(240)
        const timeout = signal ? AbortSignal.any([deadline, signal]) : deadline
        const heardAgain = await engine.recognizeWords(audio.subarray(named.from,named.to), rate,timeout).catch(() => null)
        if (signal?.aborted || same !== this.readings) return null
        if (!timeout.aborted && heardAgain && wordsText(heardAgain).trim().replace(/[、,]$/u,'') === named.name + 'は') {
          const at = heardAgain.find(w => w.text.trim() === 'は')
          if (at && Math.abs(at.start * rate + named.from - named.at) <= .2 * rate &&
              Math.abs(heardAgain[0].start * rate + named.from - named.first) <= .2 * rate) {
            result = named.name + named.rest
          }
        }
      }
      if (hints.length) {
        const second = await engine.recognizeWithHints(audio, rate, hints, signal).catch(() => null)
        if (signal?.aborted) return null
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
            const attempt = await engine.recognizeWithHints(shifted, rate, hints, signal).catch(() => null)
            if (signal?.aborted) return null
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
    if (acceptOpening && result === text && !engine.warming && !engine.correctsNames &&
        !performanceState().auxiliaryWorkPaused) {
      // The completed readings have been retired. Never inspect the next
      // caption's readings for consensus or remove them after the await.
      if (signal?.aborted || remaining !== this.readings || remaining.length ||
          lead !== this.previous || this.settled) return null
      const review = new AbortController()
      this.openingReview = review
      const deadline = new AbortController()
      const stop = AbortSignal.any(signal ? [signal, review.signal, deadline.signal] : [review.signal, deadline.signal])
      const timer = setTimeout(() => deadline.abort(), 220)
      try {
        // A recognizer can ignore its signal. Do not hold the caption open
        // for it. read() uses only this final PCM because the lead is disjoint.
        const interrupted = new Promise<null>(resolve => {
          stop.addEventListener('abort', () => resolve(null), { once: true })
        })
        const verified = await Promise.race([interrupted,
          this.read(engine, audio, rate, evidence, stop).catch(() => null)])
        if (signal?.aborted || review.signal.aborted || remaining !== this.readings ||
            remaining.length || lead !== this.previous || this.settled) return null
        if (verified && !deadline.signal.aborted && !engine.warming && !engine.correctsNames &&
            !performanceState().auxiliaryWorkPaused) result = acceptOpening(verified) ?? result
      } finally {
        clearTimeout(timer)
        if (this.openingReview === review) this.openingReview = undefined
        review.abort()
      }
    }
    // A quick close can keep more trailing silence than a boundary
    // indicated by the first word of the following sentence. Keep the
    // same span of spoken history, instead of losing that much context.
    // Never remove sound or change the start of the following caption.
    let retained = LEAD_SECONDS * rate
    if (!detached && !settled && !engine.correctsNames && !evidence.liveDialogue &&
        result === text && latest?.periodAtStart === start && latest.segment === segment &&
        end - latest.end >= 0 && end - latest.end <= .08 * rate &&
        latest.speechEnd === start + evidence.speechEndSample &&
        wordsText(latest.words).trim() === text && shortTail) {
      const voice = latest.words.findLast(w => letters(w.text))
      // The midpoint after one short syllable can land before the VAD tail.
      const wordBoundary = voice ? Math.round((voice.end + .12) * rate) : end
      const extra = end - wordBoundary
      if (extra > 0 && extra <= MAX_EXTRA_LEAD_SECONDS * rate && wordBoundary > start) retained += extra
    }
    this.previous = detached || (trailingQuiet >= rate * 0.45 && pauseAfter(text) <= 0.65)
      ? undefined : { end, text, audio: historyOnly && joined !== audio
          ? joined.subarray(-retained) : joined.slice(-retained) }
    return isUnspokenOutro(result, evidence) || (evidence.liveDialogue && gameAnnouncement(result)) ? null : { text: result, language: 'ja', isFinal: true, timestamp: Date.now() }
  }

  /** Positions compare only within one stream, which captures name before the caption number. */
  private follow(rate: number, { segment }: CaptureWindow): void {
    // A newer read owns its own evidence, even in the same stream.
    this.openingReview?.abort()
    const stream = `${rate}:${captionStream(segment)}`
    if (stream !== this.stream) this.clear()
    this.stream = stream
  }

  /** Verify a disagreement in a closed report, using only the clause the
   * speaker actually voiced. One independent cut at most. No work on stable
   * readings, an incomplete speaker turn, or under resource pressure. */
  private async reviewReport(engine: STTEngine, audio: Float32Array, rate: number,
      evidence: CaptureWindow, words: TimedWord[], root: string, heard: string, tail: string,
      particle: TimedWord, signal?: AbortSignal): Promise<string | undefined> {
    const { segment, captureStartSample: start } = evidence
    const latest = this.readings.at(-1)
    if (!latest || latest.segment !== segment || signal?.aborted || engine.warming ||
        evidence.speakerRegion != null || !independentMessage(root + heard + tail) ||
        !safeReportStem(root) ||
        latest.end < latest.speechEnd) return
    const silent = sameSilentTail(this.readings, evidence, rate)
    if (!silent && latest.end - latest.speechEnd < .12 * rate) return
    const through = silent ? Math.max(latest.end, evidence.captureEndSample) : latest.end
    if (through / rate - words.at(-1)!.end < .32) return
    // A complete inflection must already have been observed adjoining the
    // reporting particle. Ignore later reads that start inside the suffix.
    const onset = Math.round(particle.start * rate), offset = Math.round(particle.end * rate)
    const early = this.readings.find(r => r.segment === segment && r !== latest && r.before &&
      r.end >= onset - .40 * rate && r.end <= offset + .40 * rate &&
      latest.end - r.end >= .50 * rate && r.words.length &&
      Math.abs(r.words[0].start - words[0].start) <= .24 &&
      /ました(?:って.*|。)?$/u.test(wordsText(r.words).trim()))
    if (!early) return
    const raw = wordsText(early.words).trim(), phrase = raw.split('って',1)[0].replace(/。$/u, '')
    const verbEnd = (tokens: TimedWord[]) => {
      const index = tokens.findIndex(w => w.text.trim() === 'って')
      return (index === -1 ? tokens : tokens.slice(0, index)).findLast(w => letters(w.text))?.end
    }
    const mark = early.words.find(w => w.text.trim() === 'って')
    const endOfVerb = verbEnd(early.words)
    if (endOfVerb == null || !(endOfVerb > words[0].start &&
        endOfVerb >= particle.start - .65 && endOfVerb <= particle.start + .16)) return
    if (raw.includes('って') && !(mark && Math.abs(mark.start - particle.start) <= .24)) return
    if (!phrase.startsWith(root) || !/^[ぁ-ん]ました$/u.test(phrase.slice(root.length))) return
    const vowel = phrase[root.length]
    const paired = pairedVowel(vowel, heard[0])
    if (/^[ぁ-ん]ました$/u.test(heard)) {
      if (!paired) return
    } else {
      // A suffix can drift between scripts as the following noun arrives.
      // A consistent compound, a new kanji or a mere kana difference is
      // insufficient. Require independent agreement at the acoustic cut.
      if (!(vowel === heard[0] || paired) || !/^[ぁ-ん]{3,4}した$/u.test(heard)) return
      const duplicated = paired && /^.{1,2}([ぁ-ん])\1した$/u.test(heard)
      if (!duplicated && !this.readings.some(r => {
        if (r.segment !== segment || r.end <= early.end || r.end >= latest.end || !r.before ||
            !r.words.some(w => w.text.trim() === 'って' && Math.abs(w.start - particle.start) <= .24)) return false
        const raw = wordsText(r.words).trim()
        if (!raw.startsWith(root) || !independentMessage(raw)) return false
        const spoken = raw.slice(root.length).split('って', 1)[0]
        return spoken[0] === heard[0] && /^[ぁ-ん]{1,2}[ァ-ヶー]{2,6}した$/u.test(spoken)
      })) return
    }
    if (performanceState().auxiliaryWorkPaused) return
    // Use a different 80 ms alignment bin from all earlier endpoints.
    const boundary = [onset - Math.round(.08 * rate), offset, onset].find(p =>
      p - start > .55 * rate && this.readings.every(r => Math.abs(r.end - p) > .10 * rate))
    if (boundary == null) return
    const previous = this.previous
    const probe = await this.read(engine, audio.subarray(0, boundary - start), rate,
      { ...evidence, captureEndSample: boundary }, signal).catch(() => null)
    if (!probe?.words.length || this.previous !== previous || this.readings.at(-1) !== latest) return
    // Compare the same voiced verb twice. A natural pause before the
    // reporting particle is not an error in the verb's end timestamp.
    const verifiedEnd = verbEnd(probe.words)
    if (verifiedEnd == null || !(Math.abs(probe.words[0].start - words[0].start) <= .24 &&
        Math.abs(Math.round(verifiedEnd * rate) - Math.round(endOfVerb * rate)) <= .24 * rate)) return
    const checked = wordsText(probe.words).trim().replace(/(?:って|。)$/u,'')
    return checked === phrase ? phrase + tail : undefined
  }

  /** For a sparse read of reported speech, verify only the audio before
   * the reporting particle. Never assume which verb form was intended. */
  private async reviewEnding(engine: STTEngine, words: TimedWord[], audio: Float32Array, rate: number,
      evidence: CaptureWindow, closed: boolean, signal?: AbortSignal): Promise<string | undefined> {
    const { captureStartSample: start, captureEndSample: end, segment } = evidence
    if (!evidence.guided || evidence.liveDialogue || engine.correctsNames ||
        !engine.recognizeWords || this.previous?.end !== start || evidence.speechSeconds < 1 ||
        audio.length > rate * 4 || words.length < 5) return
    const text = wordsText(words).trim()
    const quoted = /^([^「」『』。、!?！？0-9０-９]{2,40}\p{Script=Han})([ぁ-ん]{1,4}した)(って.+)$/u.exec(text)
    if (!quoted || text.indexOf('って') !== text.lastIndexOf('って') ||
        /(?:ない|ず|ぬ|ません|なかった|さん|ちゃん|くん|君|様)/u.test(text)) return
    const [, root, heard, tail] = quoted
    const mark = words.find(w => w.text.trim() === 'って')
    if (!mark || !Number.isFinite(mark.start) || !Number.isFinite(mark.end) ||
        mark.start * rate <= start + rate * .65 || mark.end * rate >= end - rate * .16 ||
        mark.end - mark.start < .06 || mark.end - mark.start > .56) return
    const sample1 = Math.round(mark.start * rate), sample2 = Math.round(mark.end * rate)
    const reads = this.readings.filter(r => r.segment === segment &&
      r.words.some(x => x.text.trim().startsWith('って')))
    if (reads.length > 2 && closed) {
      return this.reviewReport(engine, audio, rate, evidence, words, root, heard, tail, mark, signal)
    }
    if (!reads.length || reads.length > 2 || reads.some(r =>
        Math.abs(r.words[0].start - words[0].start) > .24 ||
        !r.words.some(x => x.text.trim() === 'って' && Math.abs(x.start - mark.start) <= .24) ||
        Math.abs(r.end - sample1) <= .1 * rate || Math.abs(r.end - sample2) <= .1 * rate)) return
    // A single, uninterrupted reading of a valid form is sufficient.
    // If one is all we heard, verify only an unusual gap before the
    // particle. The recognizer marks words in 80 ms steps.
    const previousWord = words[words.indexOf(mark) - 1]
    if (reads.length === 1 && (!previousWord || !Number.isFinite(previousWord.end) ||
        sample1 - Math.round(previousWord.end * rate) < .24 * rate)) return
    const current = root + heard
    const earlier = reads.map(r => wordsText(r.words).trim().split('って')[0])
    if (!earlier.includes(current) || (reads.length > 1 && earlier.every(x => x === current))) return
    if (earlier.some(x => !x.startsWith(root))) return
    const previous = this.previous
    const cut = async (boundary: number): Promise<string | undefined> => {
      const partial = await this.read(engine, audio.subarray(0, boundary - start), rate,
        { ...evidence, captureEndSample: boundary }, signal).catch(() => null)
      if (this.previous !== previous || !partial?.words.length || Math.abs(partial.words[0].start - words[0].start) > .24) return
      const phrase = wordsText(partial.words).trim()
      const expected = phrase.endsWith('って') ? mark.end : mark.start
      if (Math.abs(Math.round(partial.words.at(-1)!.end * rate) - Math.round(expected * rate)) > .48 * rate) return
      return phrase.replace(/って$/u, '')
    }
    const phrase = await cut(sample1)
    if (!phrase || phrase === current || !phrase.startsWith(root) ||
        !/^[ぁ-ん]ました$/u.test(phrase.slice(root.length)) ||
        Math.abs(phrase.length - current.length) > 1 ||
        commonLetters(heard, phrase.slice(root.length)) < 3) return
    if (this.previous !== previous || (!earlier.includes(phrase) && await cut(sample2) !== phrase)) return
    return phrase + tail
  }

  /** The caption's sound after the end of the previous caption, when it follows without a gap. */
  private withLead(audio: Float32Array, evidence: CaptureWindow, limit = Infinity): Float32Array {
    if (this.previous?.end !== evidence.captureStartSample) return audio
    const lead = this.previous.audio
    if (audio.length >= limit) return audio.slice(-limit)
    const prefix = lead.length + audio.length > limit ? lead.subarray(audio.length - limit) : lead
    const joined = new Float32Array(prefix.length + audio.length)
    joined.set(prefix)
    joined.set(audio, prefix.length)
    return joined
  }

  private async read(engine: STTEngine, audio: Float32Array, rate: number, evidence: CaptureWindow, signal?: AbortSignal): Promise<Heard | null> {
    if (signal?.aborted) return null
    // Only the independent history is fixed across previews. The current window
    // can change even at the same sample count. Retire the reader with its lead.
    const prior = this.previous?.end === evidence.captureStartSample ? this.previous : undefined
    if (prior && prior.reader?.engine !== engine) {
      const read = engine.prepareWordLead?.(prior.audio)
      prior.reader = read && { engine, read }
    }
    const input = prior?.reader ? audio : this.withLead(audio, evidence)
    const combined = prior?.reader && prior.audio.length + audio.length
    const words = prior?.reader
      ? await prior.reader.read(input, rate, signal)
      : await engine.recognizeWords!(input, rate, signal)
    if (signal?.aborted || !words) return null
    const origin = (evidence.captureEndSample - (combined ?? input.length)) / rate
    const timed: TimedWord[] = []
    for (const { text, start, end } of words) {
      if (text.trim()) timed.push({ text, start: start + origin, end: end + origin })
    }
    const first = prior ? firstNewWord(timed, evidence.captureStartSample / rate, this.previous?.text ?? '') : 0
    if (first === 0) return { words: timed, before: '' }
    return { words: timed.slice(first), before: wordSpan(timed, 0, first) }
  }

  /** Whether the text is long enough to trust, or another reading heard the same between two times. */
  private heardBefore(text: string, start: number, end: number, source?: Reading): boolean {
    return letters(text).length >= CONFIRM_LETTERS || this.readings.some(reading => reading !== source && soundsLike(text,
      wordsText(reading.words.filter(word => (word.start + word.end) / 2 >= start && (word.start + word.end) / 2 < end))))
  }

  private async contradicted(engine: STTEngine, audio: Float32Array, rate: number, voiceEnd: number,
      text: string, signal?: AbortSignal, fading = false): Promise<boolean> {
    const deadline = AbortSignal.timeout(220)
    const stop = signal ? AbortSignal.any([deadline, signal]) : deadline
    const clip = audio.subarray(0, voiceEnd + Math.round(.32 * rate))
    const original = sounds(text)
    let alternative = ''
    let empty = false
    for (const seconds of [.12, .24]) {
      if (stop.aborted || performanceState().auxiliaryWorkPaused) return false
      const pad = Math.round(seconds * rate)
      const shifted = new Float32Array(pad + clip.length)
      shifted.set(clip, pad)
      const words = await engine.recognizeWords!(shifted, rate, stop).catch(() => null)
      if (!words || stop.aborted) return false
      const other = sounds(wordsText(words))
      if (fading) {
        if (!other) empty = true
        else if (other.length > 2 || original.includes(other) || soundsLike(original, other)) return false
        continue
      }
      if (!other || other.length > 1 || original.includes(other) || soundsLike(original, other) ||
          (alternative && alternative !== other)) return false
      alternative = other
    }
    return !fading || empty
  }

  /** A failed recognition never discards speech. */
  private async heardAlone(engine: STTEngine, text: string, audio: Float32Array, rate: number, signal?: AbortSignal): Promise<boolean> {
    const words = await engine.recognizeWords!(audio, rate, signal)
    return !words || soundsLike(text, wordsText(words))
  }
}
