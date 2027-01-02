import type { TimedWord } from '../engines/types'

/**
 * Where a Japanese caption can end, from the recognizer's word times.
 * A period from the recognizer is weak evidence and pauses are rare in fast
 * speech, so both the wording and the sound count.
 */

/** How text reads if a caption stops after it, from best to worst. */
export type CaptionEnding = 'sentence' | 'statement' | 'clause' | 'predicate' | 'word' | 'particle'

/** Quiet that ends a caption, in seconds. */
const PAUSE: Record<CaptionEnding, number> = { sentence: 0.45, statement: 0.5, predicate: 0.65, word: 0.8, clause: 0.9, particle: 1.2 }
/** Time without a new word that ends a caption while music or laughter goes on. */
const WORDLESS: Record<CaptionEnding, number> = { sentence: 0.9, statement: 1, predicate: 1.1, clause: 1.4, word: 1.5, particle: 1.8 }
/** The same for a complete sentence that several readings in a row heard without another word. */
const AGREED_WORDLESS = 0.65
/** Quiet between two words that confirms a period an earlier reading heard there. */
const STOP_GAP = 0.16
/** A timed gap long enough to separate two calls. */
const CALL_GAP = 0.36
/** How far the end of the same word moves between two readings. */
const STOP_DRIFT = 0.24
/** Cost of ending a caption while the speaker goes on: how much worse the two halves translate than the whole. */
const BREAK_COST: Record<CaptionEnding, number> = { sentence: 0, statement: 0.05, clause: 0.25, predicate: 0.5, word: 0.6, particle: 0.6 }
/** What is said about a topic can follow in a caption of its own. */
const TOPIC = /は[、,]?$/u
const TOPIC_COST = 0.25
/** The recognizer writes a comma where the speaker separates phrases. */
const COMMA = /[、,]$/u
const COMMA_VALUE = 0.15
/** Splitting before a word that leans on the one before it. */
const LEANING_COST = 0.5
/** Too little text to translate well on its own. */
const SHORT_COST = 0.4
const SHORT_SECONDS = 1.2
const SHORT_LETTERS = 6
/** A gap between words lowers the cost, up to this many seconds. */
const GAP_VALUE = 0.6
const MAX_GAP = 0.5
/** The longer a caption has been open, the more cost is accepted: [seconds, cost]. */
const PATIENCE: Array<[number, number]> = [[1.2, 0], [1.8, 0.05], [3.2, 0.15], [4.2, 0.3], [6.5, 0.45], [8, 0.6], [10, 0.9], [12, 9]]
/** A break this cheap, not after a topic, is a clear one. */
const CLEAR_COST = 0.05
/** Between breaks of similar cost, the later one gives the longer caption. */
const SIMILAR_COST = 0.12
/** The newest words still change as more sound arrives. */
const UNSETTLED_SECONDS = 0.3
/** Quiet the voice detector must also hear before the shorter pauses apply. */
const HEARD_QUIET = 0.16
/** Sound kept after the last word, for endings the word times cut short. */
const TAIL_SECONDS = 0.35

/** Endings that a clause particle or a sentence particle can follow. */
const VERB = '[うくすつぬむるぐぶただい]'
const SENTENCE = /[。！？!?]$/u
const STATEMENT = new RegExp('(?:です|でした|ます|ました|ません|ください|下さい|でしょう?|だろう?|じゃん|ございます|んだ|って感じ|ありがとう|っけ|かも|もん|だよ|' +
  `${VERB}[よわぞぜねな]|かな|よね|よな|だね|(?:の|(?<!な)ん|[うるたいす])か)(?:よ|ね|か|な|わ|さ)*[ーあぁえぇ]*$`, 'u')
const NOT_STATEMENT = /(?:みたいな|たいな|おかね)$/u
const CLAUSE = new RegExp(`(?:けど|けども|けれど|けれども|(?:です|ます|でした|ました|${VERB})が|ので|${VERB}から|のに|たら|れば|なら|ても|でも|たり|ながら|くて|て|[んい]で|${VERB}し)$`, 'u')
const PARTICLE = /(?:[をがはにへともやの]|で|より|まで|から|とか|という|っていう|みたいな|あの|その|この|こう|なんか|えっと|えーと|そして|それで|あと)$/u
const PREDICATE = new RegExp(`(?:${VERB}|[らりかがさまなばわへせれめけね]ん|よう|ろう)$`, 'u')

export function captionEnding(text: string): CaptionEnding {
  const value = text.trim()
  const words = /[\p{P}\s]$/u.test(value) ? value.replace(/[\p{P}\s]+$/u, '') : value
  if (SENTENCE.test(value) && !PARTICLE.test(words)) return 'sentence'
  if (STATEMENT.test(words) && !NOT_STATEMENT.test(words)) return 'statement'
  if (CLAUSE.test(words)) return 'clause'
  if (PARTICLE.test(words)) return 'particle'
  return PREDICATE.test(words) ? 'predicate' : 'word'
}

// These can form a whole turn. Require an actual pause and never detach
// quoted speech, an inflection, or a continuous "yes, but..." construction.
const REPLY = /^(?:そっか|そうか|なるほど|了解|わかった|分かった|わかりました|分かりました|そうですね|そうですか|やった|ありがとう|大丈夫)[。！？!?、,]*$/u

// The predicate (including a possible negation) can govern the entire
// enumeration. Give it up to the existing capture guide's maximum pause.
const openPredicate = /(?:(?:ここ){2,}こっちに何があるか|ことも|ことは|わけでは|わけじゃ|しか|できなくは)[、,。\s]*$/u
const PREDICATE_PAUSE = 1.4

/** Seconds of quiet that end a caption with this text. */
export function pauseAfter(text: string, dialogue = false): number {
  if (dialogue && openPredicate.test(text)) return PREDICATE_PAUSE
  // Require a complete polite predicate as well as the recognizer's
  // endpoint. A punctuation guess after a connective is not enough.
  if (/(?:でした|ます|ました|ません|ください|下さい|です)[。！？!?]?$/u.test(text.trim())) return 0.32
  // A complete spoken sentence may have no ASR punctuation. Only shorten
  // the wait on an affirmative sentence-final particle, never bare から/けど.
  if (!dialogue && letters(text).length >= 10 && !/[「『“"]/u.test(text) &&
      /(?:から|けど|です|ます|だ|[うくすつぬむるぐぶたい]よ)(?:ね|よ)[ねぇー]*$/u.test(text.trim())) return 0.30
  if (REPLY.test(text.trim())) return 0.37
  return PAUSE[captionEnding(text)]
}

// The same Unicode classes as letters(), for checks that only need a yes or no.
const SPOKEN = /[^\p{P}\p{S}\s]/u
const segmenter = new Intl.Segmenter('ja', { granularity: 'word' })
/** Word segments that continue the one before them: particles, verb endings, counters and bound nouns. */
const LEANING = new RegExp('^(?:[をがはにへともやのでかなねよわぞぜさばんっーれらたてだいくきしりま]|せん|しい|しく|した|から|より|まで|って|とか|[ただ]り|ながら|ので|のに|なの.*|なん[でだ].*|けれ?ど.*|' +
  '[ただ]ら|れば|なら|な[あぁー]+|ね[えぇー]+|さあ|か[なも]|もん|よね|んだ.*|っけ|だけ.*|しか|ほど|[くぐ]らい|など|ばかり|こそ|さえ|ます?|まし.*|ません|です|でし.*|だっ.*|だろ.*|' +
  'な[いくかっ]+.*|ら?れる|させ?る?|せる|た[いくん].*|そう|よう|みたい|らしい|じゃ.*|ちゃ.*|て[るい]|い[るた]|います|たち|さん|くん|さま|様|月|日|年|人|時|分|秒|円|歳|か所|回|個|者|届|' +
  'こと|とき|ところ|とこ|もの|方|後|前|ため|際|間|中|わけ|はず|つもり|ござ.*)$', 'u')
const DRAWN_OUT_PARTICLE = /^[なねよさわかのてで][ーぁあぇえ〜]+/u
const SMALL_KANA = /^[ぁぃぅぇぉっゃゅょァィゥェォッャュョーんン]/u
/** ありがとう|ございます, 提出|しました and similar, which the segmenter splits into pieces. */
const COMPLETING = /^(?:ご?ざ[いる]|でき|出来|する|すれ|さ[れせ]|しま[すしせ]|しな[いかくけ]|しよう|いたし|致し|お願い)/u
/** Nouns and numbers without a particle between them form one name or compound. */
const NOUN_END = /[\p{Script=Han}\p{Script=Katakana}\p{N}ー]$/u
const NOUN_START = /^[\p{Script=Han}\p{Script=Katakana}\p{N}]/u
/** 〜ている, 〜てください and similar. */
const AUXILIARY = /^(?:い|お|しま|くだ|下さ|くれ|もら|あげ|み|見|き|来|く|ほし|欲し)/u

/** Positions between words. False when the next word leans on the one before it. */
export function wordBreaks(text: string): Map<number, boolean> {
  const breaks = new Map<number, boolean>()
  for (const { segment, index } of segmenter.segment(text)) {
    if (index === 0 || /^[\p{P}\s]+$/u.test(segment)) continue
    const before = text.slice(0, index)
    const after = text.slice(index)
    breaks.set(index, !(LEANING.test(segment) || SMALL_KANA.test(segment) || DRAWN_OUT_PARTICLE.test(after) || COMPLETING.test(after) ||
      (AUXILIARY.test(segment) && /[てで][\p{P}\s]*$/u.test(before)) || (NOUN_START.test(segment) && NOUN_END.test(before))))
  }
  return breaks
}

export const wordsText = (words: readonly TimedWord[]): string => words.map(word => word.text).join('')
export const letters = (text: string): string => text.replace(/[\p{P}\p{S}\s]/gu, '')

function acceptedCost(seconds: number): number {
  if (seconds < PATIENCE[0][0]) return -1
  for (let i = 1; i < PATIENCE.length; i++) {
    const [from, low] = PATIENCE[i - 1], [to, high] = PATIENCE[i]
    if (seconds <= to) return low + (high - low) * (seconds - from) / (to - from)
  }
  return PATIENCE[PATIENCE.length - 1][1]
}

/** What the readings of the open caption so far have in common. */
export interface Agreement {
  /** The words have stayed the same while more sound arrived. */
  unchanged: boolean
  /** Where a reading ended a sentence: its letters, and when the last word ended. */
  stops: ReadonlyArray<{ heard: string; at: number }>
  /** When the voice paused after exactly these words, if it has gone on since without a new one. */
  rest?: number
}

/**
 * How `text`, whose last word ends `at`, ends. The recognizer hears the end of a
 * sentence, and drops the period again as soon as music goes on or the next
 * voice enters. If the spelling changed too, words that ask for more stay open.
 */
function endingOf(text: string, at: number, earlier?: Agreement): CaptionEnding {
  const ending = captionEnding(text), heard = letters(text), open = ending === 'particle' || ending === 'clause'
  return earlier?.stops.some(stop => stop.heard === heard || (!open && Math.abs(stop.at - at) <= STOP_DRIFT)) ? 'sentence' : ending
}

// A withdrawn period after a topic should not strand its predicate.
// Require two separately segmented particles, excluding e.g. かもね.
function pendingTopic(text: string, breaks?: ReadonlyMap<number, boolean>): boolean {
  const topic = /[はも]ね[、,]?$/u.exec(text)
  if (!topic || topic.index === 0 || captionEnding(text) !== 'word' || /[「『“"]/u.test(text)) return false
  const edges = breaks ?? wordBreaks(text)
  return edges.get(topic.index) === false && edges.get(topic.index + 1) === false
}

export interface CaptionEnd {
  /** When the caption ends, on the same clock as the words. */
  at: number
  /** Words that belong to it. */
  count: number
}

/**
 * Find where the open caption can end. `now` is the end of the recognized
 * sound and `lastSpeech` the last voice the detector heard in it. An extra look
 * between two regular readings asks for a `clear` end only, so that looking more
 * often does not split captions at worse places. `earlier` is what the readings
 * before this one agree on.
 */
export function findCaptionEnd(words: readonly TimedWord[], now: number, lastSpeech: number, dialogue = false, clear = false, earlier?: Agreement): CaptionEnd | null {
  const spoken = words.filter(word => SPOKEN.test(word.text))
  if (!spoken.length) return null
  const text = wordsText(words)
  const lastWord = spoken[spoken.length - 1].end
  // Timing can span two occurrences even if a breath trips the VAD.
  // Accept a repeated opening only across a real, measured inter-word
  // gap. Keep the second one for the next cue. A stutter, echo in one
  // token, number, quote or a dependent ending cannot create a new cue.
  if (!dialogue && spoken.length > 1 && !/[「『“"」』”]/u.test(text)) {
    let head = ''
    for (let i = 0; i < words.length - 1; i++) {
      head += words[i].text
      const repeat = letters(head)
      if (repeat.length > 8) break
      const next = words[i + 1]
      if (repeat.length < 2 || !SPOKEN.test(next.text) || next.start - words[i].end < CALL_GAP ||
          words[i].end - spoken[0].start < .22 || !/^[ぁ-んァ-ヶー一-龯々]+$/u.test(repeat) ||
          PARTICLE.test(repeat) || /^(?:あの|えっ|その|この|でも|だから)$/u.test(repeat)) continue
      if (letters(text.slice(head.length)).startsWith(repeat)) {
        return { at: (words[i].end + next.start) / 2, count: i + 1 }
      }
    }
  }
  // A packet can already contain the end of a command AND its answer.
  // Look for the hand-off before returning the entire trailing silence.
  // Only cut at a timed gap, never on punctuation alone or inside a quote.
  if (dialogue && spoken.length > 1) {
    let offset = 0
    for (let i = 1; i < words.length; i++) {
      offset += words[i - 1].text.length
      const next = words[i]
      if (!SPOKEN.test(next.text) || lastWord - next.start < .24) continue
      let j = i - 1
      while (j >= 0 && !SPOKEN.test(words[j].text)) j--
      if (j < 0 || next.start - words[j].end < .32) continue
      const before = text.slice(0, offset).trim()
      const after = text.slice(offset).trim()
      if (!/^(?:はい|了解|うん|わかった|分かった|オッケー|なるほど|いや[、。!！]|そうだね|待って)(?![っんたでか]|じゃ|とは|わけ)/u.test(after) ||
          /[「『“"]|(?:けど|から|ので|って|とか)[。、！？!?]*$/u.test(before) ||
          /^(?:はい|了解|うん|わかった|分かった|オッケー|なるほど|そうだね|待って)[。、！？!?]*(?:って|と[言い思]|じゃな|ではな|しな|する)/u.test(after)) continue
      if (letters(before).length < 5 || !/(?:[?？!！]|です|ます|だよ|よね|てね|てくれ|して|ください|いける|行こう|行くよ|いるよ|待って|お願い)[。、！？!?]*$/u.test(before)) continue
      return { at: Math.min(words[j].end + TAIL_SECONDS, (words[j].end + next.start) / 2), count:i }
    }
  }
  if (dialogue && /ことも[、,\s]*$/u.test(text) && now - lastSpeech < .85) return null
  const protectPredicate = dialogue && now - spoken[0].start < 10
  if (protectPredicate && openPredicate.test(text) && now - lastWord < PREDICATE_PAUSE) return null
  const ending = endingOf(text, lastWord, earlier)
  // Long causal clauses can be translated independently after a real
  // breath. Do not detach a short modifier, a quote or an unfinished noun.
  const causal = dialogue && letters(text).length >= 16 && lastWord - spoken[0].start >= 2.4 &&
    !/[「『“"]/u.test(text) && /(?:た|る|ない|った|だ|です|ます|てる)(?:から|けど|ので)[。、！!\s]*$/u.test(text)
  if (causal && now - lastSpeech >= .32 && now - lastWord >= .36) {
    return { at: Math.min(now, lastWord + TAIL_SECONDS), count: words.length }
  }
  const completeTurn = dialogue && letters(text).length >= 14 &&
    (ending === 'sentence' || ending === 'statement') && now - lastSpeech >= .28
  // A word can stay unchanged while the voice continues. If only a past
  // reading ended the topic, keep the usual word timeout until a real pause.
  const pending = !dialogue && ending === 'sentence' && pendingTopic(text)
  // The next HLS batch can be two seconds away. Honour a real pause
  // already present in this packet, never use network idle as silence.
  const delay = completeTurn ? Math.min(.30, pauseAfter(text))
    : now - lastSpeech >= HEARD_QUIET ? pauseAfter(text)
      : pending && earlier?.rest === undefined ? WORDLESS.word
        : !dialogue && earlier?.unchanged && (ending === 'sentence' || ending === 'statement') ? AGREED_WORDLESS : WORDLESS[ending]
  if (now - lastWord >= delay) return { at: Math.min(now, lastWord + TAIL_SECONDS), count: words.length }
  // The next voice is already there. Its first word only takes longer to recognize.
  if (!dialogue && earlier?.rest !== undefined && (ending === 'sentence' || ending === 'statement') && letters(text).length >= SHORT_LETTERS &&
      (earlier.unchanged || !pending)) {
    return { at: Math.min(now, Math.max(lastWord, earlier.rest)), count: words.length }
  }

  const accepted = Math.min(acceptedCost(now - spoken[0].start), clear ? CLEAR_COST : Infinity)
  if (accepted < 0) return null
  // A single word or an unsettled tail has no candidate to segment.
  let breaks: Map<number, boolean> | undefined
  let best: CaptionEnd | null = null
  let bestCost = Infinity
  let previousEnd = spoken[0].start
  let offset = 0
  let enoughLetters = false
  for (let i = 0; i < words.length - 1; i++) {
    offset += words[i].text.length
    if (SPOKEN.test(words[i].text)) previousEnd = words[i].end
    const next = words[i + 1]
    // Punctuation stays with the words before it.
    if (!SPOKEN.test(next.text)) continue
    if (lastWord - next.start < UNSETTLED_SECONDS && words.length - i < 3) continue
    const before = text.slice(0, offset)
    // Parallel Japanese objects often share the final (possibly
    // negative) verb. Do not split at a comma after 〜することも.
    if (dialogue && /ことも[、,\s]*$/u.test(before) &&
        /^.{1,16}こと(?:も|が|は)/u.test(text.slice(offset)) && next.start - previousEnd < .7) continue
    if (protectPredicate && (openPredicate.test(before) ||
        /^(?:こと[もがは]|わけ(?:では|じゃ)|しか|なかった|ません|ない)/u.test(text.slice(offset)) ||
        /ことも[、,]?[^。！？!?]{0,24}$/u.test(before) && /^(?:[^。！？!?]{0,16})こと[がもは]/u.test(text.slice(offset)))) continue
    const free = (breaks ??= wordBreaks(text)).get(offset)
    const gap = next.start - previousEnd
    let ending = free && gap >= STOP_GAP && !dialogue ? endingOf(before, previousEnd, earlier) : captionEnding(before)
    if (dialogue && gap >= .20 && letters(before).length >= 12 &&
        (ending === 'sentence' || ending === 'statement') &&
        !/^(?:けど|から|ので|なら|って|と[言い思]|わけ|かも|じゃ|では|よ|ね|の|が|し|です|ます|った|ない)/u.test(text.slice(offset)) &&
        /^(?:いや|うん|はい|そう|あっ|えっ|なるほど|大丈夫|了解|わかった|オッケー|ちょっと|待って|これ|それ|じゃあ)/u.test(text.slice(offset))) {
      return { at: (previousEnd + next.start) / 2, count: i + 1 }
    }
    if (gap >= 0.20 && REPLY.test(before.trim()) && !COMPLETING.test(text.slice(offset)) && !/^(?:[とっがなでをのに]|って|です|だろ|じゃ|そう|けど|から|か[なも]|ね|よ)/u.test(text.slice(offset))) {
      return { at: (previousEnd + next.start) / 2, count: i + 1 }
    }
    // A complete answer followed by a pause and a conversational reply
    // can stand alone even when the first speaker used very few words.
    // A segmenter given the joined text can read 分かった + いやでも
    // as the single inflection たい. Trust the timed reply in that case.
    if (gap >= 0.22 &&
        (ending === 'sentence' || ending === 'statement' || ending === 'predicate') &&
        /^(?:いや[、，]|いやでも|そっか|なるほど|はい[、。]|でも(?:俺|僕|私)|えっ[？?])/u.test(text.slice(offset)) && letters(before).length >= 3) {
      return { at: (previousEnd + next.start) / 2, count: i + 1 }
    }
    // A completed opinion followed by a new, demonstrative topic can
    // stand alone. The following words must already be heard, not inferred
    // from a pause or from a possible けど at the end of a rolling decode.
    if (!dialogue && free && lastWord - next.start >= .30 &&
        /(?:と思う|と思った|と思います|でした|ません|ました|んだ|んです)(?:けど|けれども?)[、,]?$/u.test(before) &&
        /^(?:[こそ]ういう|ああいう|[こそあ]んな|それ[はがも]|次[はに]|一方[で、]|実は)/u.test(text.slice(offset)) &&
        !/[「『“"]/u.test(before) && letters(before).length >= 10) {
      return { at: (previousEnd + next.start) / 2, count: i + 1 }
    }
    if (free === undefined || (clear && TOPIC.test(before))) continue
    // Check for actual replies first. At a weaker break use the normal word
    // cost, so a long turn can still end even without a clear sentence.
    if (!dialogue && gap < CALL_GAP && ending === 'sentence' && pendingTopic(before, breaks)) ending = 'word'
    // Once a complete prefix contains enough letters, extending it cannot
    // make it shorter. Do not latch an unmatched high surrogate at a token seam.
    const short = previousEnd - spoken[0].start < SHORT_SECONDS || (!enoughLetters && letters(before).length < SHORT_LETTERS)
    if (!enoughLetters && !short && !/[\uD800-\uDBFF]$/.test(before)) enoughLetters = true
    const cost = (TOPIC.test(before) ? TOPIC_COST : BREAK_COST[ending]) - (COMMA.test(before) ? COMMA_VALUE : 0) -
      GAP_VALUE * Math.min(MAX_GAP, Math.max(0, gap)) + (free || ending === 'sentence' ? 0 : LEANING_COST) + (short ? SHORT_COST : 0)
    if (cost > accepted || cost > bestCost + SIMILAR_COST) continue
    best = { at: gap > 0.5 ? next.start - 0.15 : (previousEnd + next.start) / 2, count: i + 1 }
    bestCost = Math.min(cost, bestCost)
  }
  return best
}

// This only starts cancellable local work. It never closes the cue.
// A changed source, glossary, or caption history discards the preparation.
export function prepareLongTurn(text: string, quietSeconds: number): boolean {
  if (quietSeconds < .128 || letters(text).length < 15) return false
  return /(?:ました|ません|です|ください|だよね|ますか|でしょうか|てほしい|お願いします|ましょう|だったよ|だったね|なかったよ|できたよ|てるよ)[。！？!?]*$/u.test(text.trim())
}

// Only a predicate plus a short connective may extend the agreed prefix.
// Do not close the cue here. A later negative, quote or subject can still
// change it. This is used for cancellable local work, not segmentation.
export function canPrepareClause(text: string, agreed: string): boolean {
  const value = text.trim()
  if (!agreed || !value.startsWith(agreed) || value.length < 10 || value.length > 48 ||
      value.length - agreed.length > 4 || letters(agreed).length < 7 ||
      /[「」『』“”"。！？!?[\]\n]|って|という|https?:/u.test(value) ||
      captionEnding(value) !== 'clause') return false
  // Require a predicate before a connective rather than a bare particle
  // (e.g. a place followed by から). Recheck the entire final separately.
  return /(?:[うくすつぬむるぐぶたい]|だ|です|ます|でした|ました|ません)(?:が|ので|のに|から|けど(?:も)?|けれど(?:も)?)[、,]?$/u.test(value)
}
