import { cutSpeech, isolatedTurn, type SeparatedAudio } from './DialogueAudio'
import { corroboratedTurn, possibleTurn, replyKey, repeatsPublished, supportedMixture, supportedCut } from './DialogueReply'
import { gameCaptionTerms, gameAnnouncement, radioAnnouncement } from '../engines/japanese-game-context'
import { WhisperWorkerClient } from '../engines/stt/whisper-worker-client'
import type { SpeechEvidence, STTEngine, TranslatorEngine, GlossaryEntry } from '../engines/types'
import { dialogueBudget, performanceState } from '../main/performance-state'
import { createLogger } from '../main/logger'

const log = createLogger('overlap')
const windowSize = 64000
// A complete two-second reply fits at any offset inside a four-second window.
const stride = 32000
const clean = (s: string) => s.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
const allowed = () => dialogueBudget(performanceState()) !== 'off'

// Compare each separated voice with the main caption over this time range.
// Matching character pairs tolerate small ASR differences and clipped edges.
function coverage(voice: string, text: string): number {
  if (voice.length < 2) return 0
  let hits = 0
  for (let i = 1; i < voice.length; i++) if (text.includes(voice.slice(i - 1, i + 1))) hits++
  return hits / (voice.length - 1)
}

// Consecutive windows often contain a complete answer followed by the
// beginning of a connector. Keep only a clause actually spoken in this
// window. Do not splice sentences or strip a trailing negative.
export function replyClause(source: string): string {
  const complete = source.trim().match(/^(.{6,}?(?:ました|ません|ます|です|ください|ましょう|だった|だよね|んだ))[。、！？!?,\s]*(?:なんで|そして|それで|えっと|あの|はい|ok)[。、…\s]*$/iu)
  return complete?.[1] ?? source
}

/** Independent re-decode with shifted context. A partial agreement on
 * numbers or polarity cannot validate the rest of a sentence. */
export function sameReply(first: string, check: string): boolean {
  // Japanese interjections can switch scripts or disappear when
  // padding shifts. Require the rest of the utterance to agree.
  const comparable = (s: string) => clean(replyClause(s))
    .replace(/ぶき(?=壊れ)/gu, '武器')
    .replace(/^(?:うわー?|あー?|なあ)?(?:わかる|分かる)(?=.{8})/u,'分かる')
    .replace(/オブザー(?:バー)?視点/gu, 'オブザーバー視点')
    .replace(/^ヤバい/u, 'やばい').replace(/^ヤバイ/u, 'やばい')
    .replace(/^(?:やばい|えっと|あの|うん)(?=.{6})/u, '')
  const a = comparable(first), b = comparable(check)
  if (!a || !b) return false
  const facts = (s: string) => s.match(/[0-9]+|[一二三四五六七八九十百千万]+|なかった|ない|なく|ません|禁止|ダメ|だめ|違う/gu)?.join('/') ?? ''
  if (facts(a) !== facts(b)) return false
  if (a === b) return true
  // A clipped final particle is safe only after the *same* predicate.
  const predicate = (s: string) => s.replace(/(てる|った|だっけ|でした|ます|です)(?:やん|よ|ね)$/u, '$1')
  if (predicate(a).length >= 5 && predicate(a) === predicate(b) && !/[?？]/u.test(first + check)) return true
  // A different person or vehicle at the beginning of a long question
  // must not pass just because both hypotheses share the same predicate.
  const head = (s: string) => s.replace(/^(?:あの|えっと|ああ|まあ|はい|うん)/u, '').slice(0, 3)
  if (head(a) !== head(b)) return false
  if (a.length <= 12 || b.length <= 12) return false
  return Math.min(coverage(a, b), coverage(b, a)) >= .72 && a.slice(-3) === b.slice(-3)
}

// A stand-alone listener response can be attached to a clipped syllable
// from the other microphone. Recover a literal span, never join words from
// two hypotheses or infer a missing predicate from the foreground.
const reactionKey = (s: string) => replyKey(responseKey(s)).replace(/そっか/gu, 'そうか')
  .replace(/そうっす/gu, 'そうです').replace(/ほんと/gu, '本当').replace(/めっちゃ/gu, 'めちゃめちゃ')
const reaction = /(?:そう(?:やんな|やねん|やわ|だよね|だね|なのよ|ですよね|っすよね|よ|ね)|確かに|たしかに|なるほど|本当だ|ほんとだ|ほんとに|了解です|わかった|分かった|助かる|大丈夫|ナイス|オッケー|そうか|そっか|そうそう|はいはい){1,5}[なぁねー]?$/u
const sensitive = /[0-9一二三四五六七八九十百千万]|なかった|ない|なく|ません|禁止|だめ|ダメ|違う|さん|ちゃん|くん|[?？]|ご視聴|登録|字幕|音楽/u

function reactionSpan(text: string): string | undefined {
  if (gameAnnouncement(text) || sensitive.test(text)) return
  const raw = clean(text)
  const hit = raw.match(reaction)?.[0]
  if (!hit || hit.length < 4 || (raw.length - hit.length > 5 && !/^.{0,2}そう(?:やんな|だね|だよね)(?:や|いや)?$/u.test(raw.slice(0, -hit.length))) ||
      /(?:は|が|も|に|を|の|って|じゃ|では|なら|かも|ない)$/u.test(raw.slice(0, -hit.length))) return
  if (/^(?:そう|はい)+$/u.test(hit) && !/^(?:そう){3,4}$|^(?:はい){3,4}$/u.test(hit)) return
  return hit
}

function sharedRun(line: string, other: string, n: number): boolean {
  for (let i = 0; i + n <= line.length; i++) if (other.includes(line.slice(i, i+n))) return true
  return false
}

// Called only for dual VAD windows. The main text must anchor the *other*
// track. A repeated particle, an unknown name or an unfinished instruction
// is insufficient. Keep the second reading independent of glossary hints.
export function remoteTurn(voice: string, anchor: string, main: string, previous: string): string | undefined {
  if (radioAnnouncement(voice) || gameAnnouncement(anchor) || /字幕|ご視聴|チャンネル登録|音楽|拍手/u.test(voice)) return
  const known = clean(anchor), foreground = clean(main)
  if (known.length < 6 || !sharedRun(known, foreground, 5) ||
      (coverage(known, foreground) < .42 && !sharedRun(known, foreground, 8))) return
  const response = reactionSpan(voice)
  const raw = clean(voice)
  const clause = response || raw
  if (!response && (clause.length < 5 || clause.length > 30 || !/[ぁ-ん]/u.test(clause) ||
      /(?:ごめんなさい|ありがとうございます|すみません|すいません|お疲れ様|失礼します|またね|こんにちは|よろしくお願いします|[ぁ-ん]っ$)/u.test(clause) ||
      /(.{1,4})\1{2,}/u.test(clause) ||
      !/(?:ですよね|ですよ|でしたよ|ますよ|ましたよ|っすね|っすよ|やんな|だよね|だよ|だね|なのよ|じゃん|んだよ|ってる|てるよ|いたよ|あるよ|いない|いないよ|できない|てない|やった|かった|かもね|ないよ|したい|ほしい|欲しい|と思う|行こう|行くよ|してる|いるよ|見える|できる|危ない|大丈夫|お願い|てくれ|ってくれ|助かった|お願いします|ですか|ますか|ましたか|だっけ|やろう|いいよ|していい|います|です|ます|だった|ください|ました|だったよ|してほしい|してくれ|して|見て|待って|行って|下がって|逃げて|撃って)$/u.test(clause))) return
  const x = reactionKey(clause)
  // Matching a repeated acknowledgement in the main turn is an echo
  // even when the other recognizer counted more repetitions.
  const repeated = /^(そう|はい|そうか|なるほど|了解|ナイス)\1+$/u.exec(x)
  if ([known, foreground, previous].some(line => {
    const y = reactionKey(line)
    return y.includes(x) || (repeated && y.includes(repeated[1].repeat(2))) ||
      coverage(x, y) >= (response ? .49 : .39) || sharedRun(x, y, response ? 4 : 5)
  })) return
  return response ?? voice
}

export function confirmRemote(voice: string, check: string, candidate: string): string | undefined {
  if (!check || radioAnnouncement(check) || radioAnnouncement(voice)) return
  const a = reactionSpan(voice), b = reactionSpan(check)
  if (a && b && candidate === a && reactionKey(a) === reactionKey(b)) return a
  // For lexical replies require the whole reading, including the question,
  // polarity, number and name. Only punctuation may differ.
  if (candidate === voice && clean(voice) === clean(check) && /[?？]/u.test(voice) === /[?？]/u.test(check) &&
      !needsAdjacent(voice)) return voice
}


// A separated voice can be clear up to an item list and then bleed
// into the other speaker. Use a third, vocabulary-assisted reading
// only if both plain readings already agree on the two modifiers,
// their order and the object particle. Never complete a disputed tail.
export function craftingHints(a: string, b: string): GlossaryEntry[] {
  const items = /^([風星火水土光闇氷雷])(?:ルーン|ルーム|ローン)と([風星火水土光闇氷雷])(?:ルーン|ルーム|ローン)を/u
  const x = items.exec(clean(a)), y = items.exec(clean(b))
  if (!x || !y || x[1] === x[2] || x[1] !== y[1] || x[2] !== y[2] ||
      !/ルーン/u.test(a + b) || !/をクラフト(?:してる|する|している)/u.test(a + b) ||
      /[0-9一二三四五六七八九十]|ない|なく|ダメ|禁止|やめ|ません|[?？]/u.test(a + b)) return []
  return [x[1], x[2]].map(name => ({
    source: name + 'ルーン', target: '', misheard: [name + 'ローン', name + 'ルーム']
  })).concat([{ source: 'クラフト', target: '', misheard: [] }])
}

export function confirmedCraft(a: string, b: string, checked: string): string | undefined {
  const [first, second] = craftingHints(a, b)
  if (!first || !second || /[0-9一二三四五六七八九十]|ない|なく|ダメ|禁止|やめ|ません|[?？]/u.test(checked)) return
  const start = first.source + 'と' + second.source + 'をクラフト'
  if (!clean(checked).startsWith(start)) return
  // Both the action and the item sequence must actually be spoken.
  // Require an isolated predicate in the assisted reading too.
  if (!/^(?:してる|している|する)(?:んで|ので|んだ|よ|ね|$)/u.test(clean(checked).slice(start.length))) return
  return clean(checked).slice(0, start.length)
}

function needsAdjacent(text: string): boolean {
  return /^(?:すいません|すみません|ごめんなさい|どうもありがとうございます|お疲れ様です|失礼します|ありがとうございました)$/u.test(clean(text))
}

// If two readings disagree on an address, a complete question that
// follows it can still be useful. Never choose an unverified name, remove
// a subject particle, or synthesize any text that neither reading contains.
export function confirmedReply(source: string, check: string, adjacent: readonly string[] = []): string | undefined {
  // Separation artefacts can decode into the same stock courtesy
  // phrase twice. Require a different window for that narrow class.
  if (needsAdjacent(source) && !adjacent.some(line => sameReply(line, source))) return
  if (mixedAnswer.test(source)) {
    const answer = distinctAnswer(source, check)
    // A long matching question cannot override disagreement on the verb.
    return answer !== source ? answer : undefined
  }
  const agree = sameReply(source, check)
  const question = (s: string) => replyClause(s).trim().match(
    /^([ぁ-んァ-ヶー一-龥]{2,7})(?:さん|ちゃん|くん)[、,\s]*((?:どこ|いつ|何|どう|誰|どっち|なぜ).{3,32}(?:ます|ました|です|ません|だ|た)か?[？?。]?)$/u)
  const first = question(source), second = question(check)
  if (!first || !second || /[一二三四五六七八九十百千万]|ない|だめ|禁止/u.test(first[1]+second[1])) return agree ? source : undefined
  const form = (s: string) => clean(s).replace(/(?:ます|ました|です|ません)か$/u, value => value.slice(0,-1))
  // The same question may have been audible near the edge of the
  // preceding window. Conflicting addresses there are not trustworthy.
  const contested = adjacent.some(line => {
    const candidate = question(line)
    return candidate && candidate[1] !== first[1] && form(candidate[2]) === form(first[2])
  })
  if (agree && !contested) return source
  if (form(first[2]) === form(second[2])) return first[2]
}

// A question on the foreground mic can mask a complete reply. The
// focused decode can contain just that answer. Never infer a missing verb.
const mixedAnswer = /^.{5,}(?:ですか|ますか|かい|[?？])[?？、。\s]*((?:はー+い|はい|了解|オッケー)[、。\s]*(?:行きます|いきます|行くよ|行けます|向かいます|わかりました|分かりました|任せて)[。！!]*)$/u
const unsafeSplit = /[「」『』"“”]|ない|なかった|ません|禁止|ダメ|だめ|って言|[0-9０-９一二三四五六七八九十百千万]/u
const answerKey = (s: string) => replyKey(s).replace(/はー+い/gu, 'はい').replace(/いきます/gu, '行きます')

export function distinctAnswer(source: string, check: string): string {
  const answer = source.match(mixedAnswer)?.[1]
  if (!answer || unsafeSplit.test(source + check) || /[?？]$/u.test(check.trim())) return source
  const second = check.match(mixedAnswer)?.[1] ?? check
  return answerKey(answer) === answerKey(second) ? answer : source
}

// The same isolated name can be misheard twice by the same model.
// For a stand-alone vocative, require a separate window or a glossary
// match. Show only the confirmed question if the name is unverified.
export function safeAddress(reply: string, adjacent: readonly string[], glossary: readonly GlossaryEntry[]): string {
  const m = reply.match(/^([ぁ-んァ-ヶー一-龥]{2,7})(?:さん|ちゃん|くん)[、,\s]*((?:どこ|いつ|何|どう|誰|どっち|なぜ).{3,32}(?:ます|ました|です|ません|だ|た)か?[？?。]?)$/u)
  if (!m || /[一二三四五六七八九十百千万]|ない|だめ|禁止/u.test(m[1])) return reply
  if (glossary.some(entry => entry.source === m[1]) || adjacent.some(line => line.includes(m[1] + 'さん') ||
      line.includes(m[1] + 'くん') || line.includes(m[1] + 'ちゃん'))) return reply
  return m[2]
}

export function verifiedTurn(heard: string, check: string, preceding: string): boolean {
  const value = clean(heard)
  return !radioAnnouncement(heard) && !radioAnnouncement(check) && !needsAdjacent(heard) && value.length >= 5 && value.length <= 38 && /[ぁ-ん]/u.test(value) &&
    /(?:てる|です|ます|ません|ました|だった|った|だよ|だね|だろ|だな|そう|やん|じゃん|んだ|ない|いける|できる|なった|かな|行こう|して|来て|るよ|たよ|ですか|ますか|たの|るの|るか|ほしい|欲しい|どこ|だっけ|いよう|行くよ|しようか|てください)$/u.test(value) &&
    !/(.{1,4})\1{2,}|ご視聴|チャンネル登録|字幕|音楽/u.test(value) &&
    coverage(value, clean(preceding)) < .38 && sameReply(heard, check)
}

// Standalone responses must be distinct from all nearby speech, including
// a kanji/kana variant. Only use this equivalence for matching, never to
// rewrite the recognized text or to bypass a second acoustic reading.
const responseKey = (text: string) => clean(text).replace(/確かに/gu, 'たしかに')
  .replace(/成る程|なる程/gu, 'なるほど').replace(/分かった|判った/gu, 'わかった')
const shortResponse = /^(?:たしかに|なるほど|わかった|了解した|ほんとだ|本当だ|任せた|それいいね|助かった|そうなんだ|了解です)(?:ね|な|です)?$/u

export function additionalSpeech(a: string, b: string, main: string, previous: string): string | undefined {
  const primary = clean(main)
  const voices = [a, b].map(source => ({ source, value: clean(source) }))
    .map(v => ({ ...v, match: coverage(v.value, primary) })).sort((x, y) => y.match - x.match)
  const [known, other] = voices
  if (radioAnnouncement(other.source) || gameAnnouncement(known.source)) return
  const run = (line: string, n: number) => {
    for (let i = 0; i + n <= line.length; i++) if (primary.includes(line.slice(i, i + n))) return true
    return false
  }
  const suffix = other.source.match(mixedAnswer)?.[1]
  if (suffix && !unsafeSplit.test(other.source) && known.match >= .78 && run(known.value, 6) &&
      run(other.value, 5) && ![main, previous, known.source].some(s => answerKey(s).includes(answerKey(suffix))) &&
      coverage(clean(suffix), primary) < .5) return other.source
  // A short answer does not necessarily end with a full predicate. Require
  // a continuous foreground match and no echoes. Recheck as captions arrive.
  const answer = responseKey(other.value)
  if (shortResponse.test(answer)) {
    const repeated = [primary, known.value, previous].some(line => {
      const nearby = responseKey(line)
      return nearby.includes(answer.replace(/(?:です|ね|な)$/u, '')) || coverage(answer, nearby) >= .5
    })
    if (!repeated && known.match >= .8 && known.value.length >= 7 && run(known.value, 6) &&
        other.match <= .12 && !/[?？]/u.test(other.source)) return other.source
    return
  }
  // The foreground can carry a shared topic, while a remote player
  // adds a complete different statement about it. Match a continuous
  // run on each track, then demand a new predicate on the second one.
  // A shared topic alone cannot authorize the reply or bypass re-decoding.
  for (const [anchor, candidate] of [[known, other], [other, known]]) {
    const value = candidate.value, tail = value.slice(-7)
    if (anchor.match >= .34 && run(anchor.value, 7) && candidate.match <= .48 &&
        value.length >= 13 && value.length <= 40 && run(value.slice(0,-6), 5) &&
        coverage(tail, primary) <= .16 && coverage(tail, anchor.value) <= .16 &&
        coverage(value, clean(previous)) < .35 && !/(.{1,4})\1{2,}/u.test(value) &&
        /(?:美味い|うまい|おいしい|強い|危ない|いける|行ける|見えない|できない|いないよ|来てる|行きたい|面白い|大丈夫|ですよ|だったよ|だよね|いますよ|ました)$/u.test(value)) return candidate.source
  }
  // A radio call can be only three mora. Require a complete, strongly
  // matched foreground and no echo on either the prior or current track.
  if (known.match >= .78 && known.value.length >= 7 && other.match === 0 &&
      /^(?:下がれ|待って|任せて|逃げて|撃って|助けて|ナイス|了解です|俺も行く|後ろいる|右にいる|左にいる|回復する|こっち来て|大丈夫です)$/u.test(other.value) &&
      coverage(other.value, known.value) === 0 && coverage(other.value, clean(previous)) === 0) return other.source
  // A three-character verb reply has only two matching pairs. A
  // shared polite ending (ます) carries no evidence of an echo.
  // Still require a strong foreground, an unseen verb stem and a
  // full second reading. Do not accept nouns or bare endings.
  if (/^[見来居出寝着待行取押持撃]ます$/u.test(other.value) &&
      known.value.length >= 8 && known.match >= .70 &&
      ![primary, known.value, clean(previous)].some(t => t.includes(other.value.slice(0, 2)))) {
    return other.source
  }
  // An imperative can be a complete tactical call without a polite
  // ending. Require a matched main track and an independent second decode.
  if (known.match >= .78 && known.value.length >= 7 && other.match <= .10 &&
      other.value.length >= 4 && other.value.length <= 18 &&
      /(?:下がれ|下がって|逃げて|撃って|起こして|助けて|回復して|待って|来て|寄って|走って|引いて|隠れて|離れて|行って|見て|止まって|守って|任せて|頑張れ)$/u.test(other.value) &&
      !/(.{1,3})\1{2,}/u.test(other.value) && coverage(other.value, known.value) < .20 &&
      coverage(other.value, clean(previous)) < .40) return other.source
  // If an acknowledgment AND a separate phrase before it are already
  // present, the track is likely two clipped foreground turns joined by
  // leakage. Do not use the partial-tail exception to repeat both.
  const acknowledgment = other.value.match(/(?:そうだね|そうやね|わかった|なるほど|了解です|オッケー)$/u)?.[0]
  if (acknowledgment && primary.includes(acknowledgment) &&
      run(other.value.slice(0, -acknowledgment.length), 4)) return
  // A partially transcribed tail is not a complete rendering. Permit a
  // separately confirmed longer line to restore missing leading words.
  const tail = other.value.length >= 9 && other.match <= .50 && known.match >= .77 &&
    primary.includes(other.value.slice(-4)) && coverage(other.value.slice(0, 5), primary) === 0
  // A long track can straddle two main captions. A continuous match
  // is stronger evidence than isolated matching pairs across both.
  const contiguous = other.match <= .12 && known.match >= .36 && known.value.length >= 10 &&
    Array.from({ length: known.value.length - 7 }, (_, i) => known.value.slice(i, i + 8))
      .some(span => primary.includes(span))
  const anchored = known.value.length >= 5 && (known.match >= .72 || (known.value.length >= 9 && known.match >= .65 && contiguous))
  if (known.value.length < 4 || (!contiguous && known.match < .55) || (!tail && other.match > .24) ||
      known.match - other.match < .32) return
  // Admit short complete replies only when the other track is firmly
  // anchored to the foreground. Reject clipped words, laughter and echoes.
  const reply = other.value.length >= 4 && anchored &&
    (tail || other.match <= .15) && /(?:です[かねよ]?|ます[かねよ]?|ました|ません|ください|だった|だよね|じゃない|ている|てない|てくれ|しよう|てます|ってる|んだ|んだよ|たよ|だよ|だね|ていい|でいい|[えきけしちにびみりれ]そう|そうだ|そうです|できた|やった|行こう|しようか|けるよ|やん|るの|たの|るか|ってこと|視点みたいな|あるよ|ないよ|いたよ|じゃん|ましょう)$/u.test(other.value)
  // Reject a hanging conjunction, a clipped noun phrase and stitched
  // fragments. A longer sentence still needs its own predicate.
  const ended = /(?:です|ます|だ|だろ|よ|わ|や|な|ね|か|ぞ|よね|ろう|でしょう|った|した|いた|れた|てる|って|たい|くれ|ない|なくて|いる|きる|れる|する|ください|ません|しよう|ましょう|でした|ちゃう|んだ|思う|いい|たらどう)$/u.test(other.value)
  if ((!reply && !ended) || (!reply && other.value.length < 10) || other.value.length > 54 || !/[ぁ-んァ-ヶ]/u.test(other.value) ||
      coverage(other.value, known.value) > .32 || coverage(other.value, clean(previous)) >= .55 ||
      /(.{1,4})\1{3}/u.test(other.value)) return
  return other.source
}

/** Preview buffers grow and repeat. Process each 16 kHz capture position just
 * once and never concatenate two streams or invent speech across a gap. */
export class OverlapWindows {
  lastWindowEnd = 0
  private end = 0
  private carry = new Float32Array(0)
  push(audio: Float32Array, end: number, close = false): Float32Array | undefined {
    const start = end - audio.length
    // A preview can already cover the final sample but still be too
    // short for the regular stride. Flush a previously unanalysed tail.
    if (end <= this.end) {
      if (!close || end - this.lastWindowEnd < 24000 || audio.length < 24576) return
      const tail = audio.subarray(-windowSize)
      const padded = new Float32Array(windowSize)
      padded.set(tail, windowSize - tail.length)
      this.lastWindowEnd = end
      return padded
    }
    // Bound silence padding. A long silence begins a fresh analysis window.
    if (start - this.end > 16000) { this.carry = new Float32Array(0); this.end = start }
    const offset = Math.max(0, this.end - start)
    const pad = Math.max(0, start - this.end)
    const joined = new Float32Array(this.carry.length + pad + audio.length - offset)
    joined.set(this.carry)
    joined.set(audio.subarray(offset), this.carry.length + pad)
    this.end = end
    if (joined.length < windowSize) {
      this.carry = joined
      // A self-contained reply can end before a full analysis window.
      // Add leading silence only. Keep real samples for the regular stride.
      if (!close || joined.length < 24576 || end - this.lastWindowEnd < 24000) return
      const padded = new Float32Array(windowSize)
      padded.set(joined, windowSize - joined.length)
      this.lastWindowEnd = end
      return padded
    }
    // If capture fell behind, keep the most recent full window, never a backlog.
    // A final may contain up to two seconds past the latest stride.
    // Include that tail while both speakers are still in the window.
    const at = close ? joined.length - windowSize : Math.floor((joined.length - windowSize) / stride) * stride
    const boundary = end - joined.length + at + windowSize
    this.carry = joined.slice(at + stride)
    if (boundary - this.lastWindowEnd < 8000) return
    this.lastWindowEnd = boundary
    return joined.slice(at, at + windowSize)
  }
}

type Work = {
  stt: STTEngine
  translator: TranslatorEngine
  glossary: GlossaryEntry[]
  foregroundBusy?: () => boolean
  current: () => boolean
  publish: (source: string, translated: string) => void
}
type Channels = SeparatedAudio | null

export class OverlappingSpeech {
  private worker?: WhisperWorkerClient<Float32Array, Channels>
  private windows = new OverlapWindows()
  private stream = ''
  private main: { text: string; start: number; end: number }[] = []
  private last: { source: string; end: number }[] = []
  private adjacent?: { end: number; voices: string[] }
  private recovery?: AbortController
  private task?: AbortController
  private queued?: () => void
  private pendingMatch?: { finish: (cancel: boolean) => void; end: number }
  private checking?: AbortController
  private retryAt = 0
  private nextWindow = 0
  private lastCheckedCut = -Infinity
  private idle?: ReturnType<typeof setTimeout>

  reset(): void {
    clearTimeout(this.idle)
    this.nextWindow = 0
    this.lastCheckedCut = -Infinity
    this.queued = undefined
    this.pendingMatch?.finish(true)
    this.checking?.abort()
    this.checking = undefined
    this.recovery?.abort()
    this.recovery = undefined
    this.task?.abort()
    this.task = undefined
    this.worker?.dispose()
    this.worker = undefined
    this.windows = new OverlapWindows()
    this.retryAt = 0
    this.last = []
    this.adjacent = undefined
    this.stream = ''
    this.main = []
  }

  remember(text: string, cue?: SpeechEvidence): void {
    if (!this.stream || cue?.captureStartSample === undefined || cue.captureEndSample === undefined ||
        !cue.segment?.startsWith(this.stream)) return
    this.main.push({ text, start: cue.captureStartSample, end: cue.captureEndSample })
    this.main = this.main.slice(-12)
    const pending = this.pendingMatch
    if (pending && cue.captureEndSample >= pending.end - 6400) pending.finish(false)
  }

  push(audio: Float32Array, cue: SpeechEvidence, work: Work, final = false): void {
    if (!cue.segment || cue.captureEndSample === undefined || !cue.guided || !allowed() || performance.now() < this.retryAt) return
    const stream = cue.segment.slice(0, cue.segment.lastIndexOf(':') + 1)
    if (!stream) return
    if (this.stream !== stream) { this.reset(); this.stream = stream }
    const limited = dialogueBudget(performanceState()) === 'limited'
    if (limited && (this.recovery || this.task || this.checking || this.pendingMatch)) return
    if (cue.recoveryOnly) {
      if (process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Quiet turn', cue.captureEndSample)
      if (this.recovery || work.stt.warming || !this.main.length) return
      const controller = this.recovery = new AbortController()
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(3500)])
      void this.recheck(audio, cue.captureEndSample, work, signal)
        .catch(() => log.debug('Side reply unavailable'))
        .finally(() => { if (this.recovery === controller) this.recovery = undefined })
      return
    }
    // A final already includes its preview PCM. Under a warning avoid
    // processing both and queue nothing behind a busy separation model.
    if (limited && (!final || cue.captureEndSample < this.nextWindow)) return
    const samples = this.windows.push(audio, cue.captureEndSample, final)
    if (!samples || work.stt.warming) return
    const end = this.windows.lastWindowEnd
    if (process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Scheduled', end)
    const start = performance.now()
    const run = () => {
      if (performance.now() - start > 3000 || !work.current() || !allowed()) return
      clearTimeout(this.idle)
      this.nextWindow = end + 32000
      const controller = this.task = new AbortController()
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(7500)])
      const valid = () => !signal.aborted && work.current() && allowed()
      void this.separate(samples, end, work, signal, valid).catch(() => {
        if (this.task !== controller) return
        this.worker?.dispose()
        this.worker = undefined
        this.retryAt = performance.now() + 12000
        log.warn('Optional overlap analysis paused')
      }).finally(() => {
        if (this.task !== controller) return
        this.task = undefined
        const next = this.queued
        this.queued = undefined
        if (dialogueBudget(performanceState()) === 'full') next?.()
        if (!this.task && this.worker) {
          this.idle = setTimeout(() => {
            this.worker?.dispose()
            this.worker = undefined
          }, dialogueBudget(performanceState()) === 'limited' ? 6000 : 18000)
          this.idle.unref?.()
        }
      })
    }
    if (this.task) this.queued = run
    else run()
  }

  // This path is for a real, unassigned audio turn. It is independent
  // of the normal four-second separation windows and fills their gaps.
  private async recheck(audio: Float32Array, end: number, work: Work, signal: AbortSignal): Promise<void> {
    const active = () => !signal.aborted && work.current() && allowed()
    if (!active()) return
    const words = await work.stt.recognizeWords?.(audio, 16000, signal)
    if (!words?.length || !active()) return
    const first = words[0].start, last = words[words.length - 1].end
    if (!Number.isFinite(first + last) || last - first < .28) return
    const heard = words.map(w => w.text).join('').trim()
    const clip = audio.subarray(Math.max(0, Math.floor((first - .17) * 16000)), Math.ceil((last + .15) * 16000))
    const shifted = new Float32Array(clip.length + 4800)
    shifted.set(clip, 1600)
    const check = await work.stt.processAudio(shifted, 16000, undefined, signal)
    const unseen = () => [this.main.filter(x => x.end > end - windowSize * 1.5).map(x => x.text),
      this.last.filter(x => x.end > end - windowSize * 2).map(x => x.source)].flat().join(' ')
    if (!check || !active() || !verifiedTurn(heard, check.text, unseen())) return
    const reply = safeAddress(heard, [], work.glossary)
    const text = await work.translator.translate(reply, 'ja', 'zh', {
      previousSegments: [], glossary: work.glossary, signal
    })
    if (active() && text.trim() && verifiedTurn(heard, check.text, unseen())) {
      this.last = [...this.last.slice(-3), { source: reply, end }]
      work.publish(reply, text)
      if (process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Recovered quiet turn', end)
    }
  }

  // Recovery is bounded to two short segments. Try an isolated output
  // first. A quiet answer can also survive only in the original mix.
  // Use real voiced positions, never the order of the separated channels.
  private async recoverCut(window: SeparatedAudio, samples: Float32Array, voices: string[], end: number,
    work: Work, nearby: () => string, signal: AbortSignal, active: () => boolean, adjacent: readonly string[], disputed = -1): Promise<void> {
    const ready = () => active() && !work.foregroundBusy?.() && !work.stt.warming
    // Never put a recovery translation ahead of the foreground that
    // woke the matcher. Waiting here holds no worker or recognition lock.
    for (let attempt=0; active() && work.foregroundBusy?.() && attempt<12; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    if (!ready() || !work.stt.recognizeWords || !nearby().trim()) return
    const timing = process.env.VOCALUME_CAPTION_TIMING === '1'
    const limited = dialogueBudget(performanceState()) === 'limited'
    const options: { audio: Float32Array; stop: number; track: number; prior?: string }[] = []
    // A single quiet clip is not a separated full turn. Always require
    // two new reads with different boundaries, main text and no echo.
    if (!limited && disputed < 0 && window.quiet) options.push({ ...window.quiet, track:-2 })
    const tracks = window.tracks ?? []
    for (const [i, cuts] of window.cuts.entries()) {
      // A failed whole-track reading can contain two separate utterances.
      // Never reuse it as confirmation. Only check an independent island
      // with two new reads, and keep the foreground as the acoustic anchor.
      if (disputed >= 0 && disputed !== i) continue
      const reference = voices[1-i]
      const overlap = coverage(replyKey(reference), replyKey(nearby()))
      if (!tracks[i] || !reference || (!overlap && !(reference.length <= 5 && voices[i].length <= 7))) continue
      for (const cut of cuts) {
        if (cut.stop - cut.start > 40000 || cut.voiced < 9) continue
        const single = cuts.length === 1
        const prior = single && disputed < 0 && possibleTurn(voices[i], nearby() + ' ' + reference)
          ? voices[i] : undefined
        if (single && !prior && (limited || overlap < .55 || replyKey(reference).length < 5 ||
            !isolatedTurn(cut, windowSize) || radioAnnouncement(voices[i]))) continue
        options.push({ audio:cutSpeech(tracks[i],cut), stop:cut.stop, track:i, prior })
      }
    }
    for (const cut of disputed < 0 ? window.original : []) {
      if (window.original.length === 1 && (limited || !isolatedTurn(cut, windowSize))) continue
      const position = end - windowSize + cut.stop
      // Do not infer a missing phrase from a cut at the window edge.
      if (cut.start < 1024 || cut.stop > windowSize - 1024 || cut.stop - cut.start > 34816 ||
          position <= this.lastCheckedCut + 2560) continue
      options.push({audio:cutSpeech(samples,cut), stop:cut.stop, track:-1})
    }
    options.sort((a,b) => Number(!!b.prior) - Number(!!a.prior) ||
      Number(a.track === -1) - Number(b.track === -1) || b.stop - a.stop)
    for (const part of options.slice(0, limited || disputed >= 0 ? 1 : 2)) {
      if (!ready()) return
      const original = part.track === -1
      const background = () => nearby() + (part.track < 0 ? '' : ' ' + voices[1-part.track])
      // When we already have a full-track hypothesis, use an independent
      // VAD cut for the second pass instead of trimming by word timestamps.
      const words = await work.stt.recognizeWords(part.audio,16000,signal)
      if (!ready()) return
      if (original) this.lastCheckedCut = Math.max(this.lastCheckedCut, end - windowSize + part.stop)
      if (!words?.length) continue
      const read = words.map(w => w.text).join('').trim()
      // A whole track can include additional speech. If the focused
      // reading disagrees, do not use the whole track as confirmation.
      const retry = !!part.prior && !limited && !corroboratedTurn(part.prior, read, background()) &&
        possibleTurn(read, background()) && part.audio.length <= 35400
      const heard = retry ? read : part.prior || read
      if (!possibleTurn(heard, background())) continue
      if (part.track >= 0 && !supportedCut(heard, voices[part.track], voices[1-part.track], adjacent)) {
        if (timing) log.info('Unconfirmed split', end)
        continue
      }
      if (original && !supportedMixture(heard, voices)) {
        if (timing) log.info('Unsupported mixture', end)
        continue
      }
      if (timing) log.info('Cut candidate', end, part.track === -2 ? 'quiet' : original ? 'original' : 'split')
      let check = read
      if (!part.prior || retry) {
        const begin = words[0].start, finish = words.at(-1)!.end
        if (!Number.isFinite(begin + finish) || finish - begin < .24) continue
        const clip = part.audio.subarray(Math.max(0,Math.round((begin-.16)*16000)), Math.round((finish+.18)*16000))
        const padded = new Float32Array(clip.length + 4800)
        padded.set(clip,1600)
        check = (await work.stt.processAudio(padded,16000,undefined,signal))?.text ?? ''
      }
      if (!ready()) return
      const reply = distinctAnswer(heard, check)
      if (mixedAnswer.test(heard) && reply === heard) continue
      const missing = () => (reply === heard ? corroboratedTurn(heard, check, background()) :
        possibleTurn(reply, background()) && !answerKey(background()).includes(answerKey(reply))) &&
        !this.last.some(x => x.end >= end - windowSize && repeatsPublished(reply,x.source))
      if (!missing()) continue
      if (timing) log.info('Cut confirmed', end, original ? 'original' : 'split')
      const hints = gameCaptionTerms(reply,[{ source: nearby() }]).filter(h => !work.glossary.some(t =>
        t.source && (h.source.includes(t.source) || t.source.includes(h.source))))
      const translation = await work.translator.translate(reply,'ja','zh',{
        previousSegments:[], glossary:[...work.glossary,...hints], signal
      }).catch(() => '')
      // A short acknowledgement from a cut can win the race against
      // the full foreground phrase by a few frames. Give only these
      // non-urgent words a brief chance to be absorbed by the main cue.
      if (active() && translation.trim() && /^(?:了解|なるほど|オッケー|わかった)$/u.test(replyKey(reply))) {
        await new Promise(resolve => setTimeout(resolve, 240))
      }
      if (!active() || !translation.trim() || !missing() || translation.trim() === reply.trim() ||
          !/[一-鿿]/u.test(translation) || /[ぁ-ん]/u.test(translation)) return
      this.last = [...this.last.slice(-3), {source:reply,end}]
      work.publish(reply,translation)
      if (timing) log.info('Published', end, original ? 'original' : 'split', 'cutEnd', end - windowSize + part.stop)
      return
    }
  }

  private async separate(samples: Float32Array, end: number, work: Work, signal: AbortSignal, valid: () => boolean): Promise<void> {
    const worker = this.worker ??= new WhisperWorkerClient<Float32Array, Channels>({
      workerFile: 'overlap-worker.js', name: 'Conv-TasNet', initPayload: {}, initTimeoutMs: 10000, requestTimeoutMs: 5000
    })
    const started = performance.now()
    const result = await worker.transcribe(samples)
    const channels = result?.tracks
    if (process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Window', end, 'ms', Math.round(performance.now() - started), 'two voices', !!channels)
    if (!result || !valid()) return
    if (result.quiet && process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Quiet clip', end)
    const voices: string[] = []
    const spans: Array<[number, number]> = []
    for (const channel of channels ?? []) {
      if (!valid()) return
      const words = await work.stt.recognizeWords?.(channel, 16000, signal)
      if (!valid()) return
      const text = words?.map(word => word.text).join('').trim() ?? ''
      voices.push(replyClause(text))
      spans.push([words?.[0]?.start ?? 0, words?.at(-1)?.end ?? 0])
    }
    const adjacent = this.adjacent && this.adjacent.end > end - windowSize ? this.adjacent.voices : []
    if (channels) this.adjacent = { end, voices }
    // Only suppress duplicates from overlapping windows. A repeated command
    // later in a game can be a genuine new utterance.
    const previous = () => this.last.filter(item => item.end >= end - windowSize).map(item => item.source).join(' ')
    const matchingMain = () => this.main.filter(x => x.end > end - windowSize - 8000 && x.start < end + 8000)
      .map(x => x.text).join(' ')
    const timing = process.env.VOCALUME_CAPTION_TIMING === '1'
    const check = async (controller: AbortController) => {
      const canPublish = () => valid() && !controller.signal.aborted && this.stream !== ''
      if (!canPublish()) return
      const checkSignal = AbortSignal.any([controller.signal, signal])
      const main = matchingMain()
      const primary = channels && voices.every(Boolean) ? additionalSpeech(voices[0], voices[1], main, previous()) : undefined
      const remote = voices.map((voice, i) => remoteTurn(voice, voices[1-i], main, previous()))
      const index = primary ? voices.indexOf(primary) : remote.findIndex(Boolean)
      const extra = primary ?? remote[index]
      const nearby = () => matchingMain() + ' ' + previous()
      if (timing && channels) log.info('Match', end, 'characters', voices[0].length, voices[1].length, main.length, 'additional', !!extra)
      if (!channels || !extra || index < 0 || replyKey(nearby()).includes(replyKey(extra))) {
        if (main) await this.recoverCut(result, samples, voices, end, work, nearby, checkSignal, canPublish, adjacent)
        return
      }
      const [begin, finish] = spans[index]
      if (!Number.isFinite(begin + finish) || finish - begin < .35) return
      const clip = channels[index].subarray(Math.max(0, Math.floor((begin - .16) * 16000)),
        Math.min(windowSize, Math.ceil((finish + .18) * 16000)))
      const padded = new Float32Array(clip.length + 4800)
      padded.set(clip, 1600)
      const confirmation = await work.stt.processAudio(padded, 16000, undefined, checkSignal)
      if (!canPublish() || !confirmation || radioAnnouncement(confirmation.text)) return
      let verified = primary ? confirmedReply(primary, confirmation.text, adjacent) : undefined
      if (!verified && primary && work.stt.recognizeWithHints && !work.stt.correctsNames) {
        const hints = craftingHints(extra, confirmation.text)
        if (hints.length && !work.glossary.some(term => term.source && extra.includes(term.source))) {
          const third = await work.stt.recognizeWithHints(channels[index], 16000, hints).catch(() => null)
          if (!canPublish() || !third) return
          verified = confirmedCraft(extra, confirmation.text, third.text)
        }
      }
      const fallback = !verified && remote[index]
      if (fallback) verified = confirmRemote(voices[index], confirmation.text, fallback)
      if (timing) log.info('Confirmed', end, !!verified, 'response', !!fallback)
      const reply = verified && safeAddress(distinctAnswer(verified, confirmation.text), adjacent, work.glossary)
      if (!reply) {
        // A rejected whole-window hypothesis must not starve a different
        // short call on that track. One retry, no backlog on constrained Macs.
        if (!verified && main && result.cuts[index]?.length &&
            dialogueBudget(performanceState()) === 'full' && !work.foregroundBusy?.()) {
          await this.recoverCut(result, samples, voices, end, work, nearby, checkSignal, canPublish, adjacent, index)
        }
        return
      }
      if (radioAnnouncement(reply)) return
      // A bare noun and copula on a separated track are especially
      // unstable under another voice. Require a second window for these,
      // not for interjections, questions or complete verbal replies.
      if (/^[一-龥ァ-ヶー]{2,6}ですね$/u.test(clean(reply)) && !shortResponse.test(responseKey(reply)) &&
          !adjacent.some(line => clean(line).includes(clean(reply)))) return
      if (clean(reply).length === 3 && (finish - begin < .45 || clean(confirmation.text) !== clean(reply))) return
      const stillMissing = () => canPublish() &&
        !this.last.some(x => x.end >= end - windowSize && repeatsPublished(reply,x.source)) &&
        !replyKey(nearby()).includes(replyKey(reply)) && coverage(clean(reply), clean(previous())) < .55 &&
        (reply === extra || coverage(clean(reply), clean(matchingMain())) < .55) &&
        (fallback ? remoteTurn(voices[index], voices[1-index], matchingMain(), previous()) === fallback
          : additionalSpeech(voices[0], voices[1], matchingMain(), previous()) === extra)
      if (!stillMissing()) return
      // No caption history or speculative state passes between speakers.
      const hints = gameCaptionTerms(reply, [{ source: main }]).filter(hint =>
        !work.glossary.some(user => user.source && (user.source.includes(hint.source) || hint.source.includes(user.source))))
      const text = await work.translator.translate(reply, 'ja', 'zh', {
        previousSegments: [], glossary: [...work.glossary, ...hints], signal: checkSignal
      }).catch(() => '')
      if (text.trim() && stillMissing()) {
        this.last = [...this.last.slice(-3), { source: reply, end }]
        work.publish(reply, text)
        if (timing) log.info('Published', end)
      }
    }
    // The foreground may be an entire HLS packet behind the separated
    // audio. Keep one window for the next real caption instead of holding
    // the worker in a polling loop. Replacing it flushes the older candidate.
    this.pendingMatch?.finish(!!this.checking)
    const expires = performance.now() + 3200
    const finish = (cancel: boolean) => {
      clearTimeout(timer)
      if (this.pendingMatch?.finish !== finish) return
      if (!cancel && this.checking && performance.now() < expires && valid()) {
        timer = setTimeout(() => finish(false), 100)
        timer.unref?.()
        return
      }
      this.pendingMatch = undefined
      if (cancel || !valid() || this.checking) return
      const controller = this.checking = new AbortController()
      void check(controller).catch(() => log.debug('Side confirmation unavailable')).finally(() => {
        if (this.checking === controller) this.checking = undefined
      })
    }
    let timer = setTimeout(() => finish(false), 3200)
    timer.unref?.()
    this.pendingMatch = { finish, end }
    if ((this.main.at(-1)?.end ?? -Infinity) >= end - 6400) finish(false)
  }
}
