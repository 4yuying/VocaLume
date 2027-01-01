// A second look at a finished translation, with the model that wrote it.
//
// Greedy decoding keeps the likeliest token at every step, so one early choice can leave the source
// behind ("let out the sleeves" became "take off"). Where the decoder hesitated between two tokens, the
// helper follows the other one for a few words. The same model then reads the versions back into the
// source language: a faithful sentence makes its source likely. Nothing here knows any word or phrase,
// and only a clearly better version replaces the text the reader already has.
import type { PlamoPart } from './plamo-3-prompt'
import { PFML3 } from './page-pfml3'

/** Another wording for bytes `from` to `to` of the written text. `gain` is its change in log probability. */
export interface Alternative { from: number; to: number; gain: number; ratio: number; bytes: Buffer }
export interface ReadBack { sum: number; tokens: number }
type Score = (parts: PlamoPart[], scored: number) => Promise<ReadBack>
export type LookSource = 'en' | 'ja'

/** How close the runner-up has to be before its wording is followed. */
export const CLOSE_RATIO = 0.35
/** Tuned on 360 paragraphs (51 changed, about 32 better and 5 worse), then frozen and read blind on 286 others:
 * 24 changed, 9 better, 11 as good, 4 slightly worse. */
const READ_BACK_WEIGHT = 0.15
const CLEAR_GAIN = 1
/** Being likelier is not a reason on its own. The source has to read back better as well. */
const LIKELIER_AT_MOST = 0.8
/** Per source token. A sentence that reads back better than this rarely improves. */
const SOUND = -2
const LONGEST_WHOLE = 400

/** Longer texts hesitate more often. The helper follows at most six. */
export const alternativesFor = (text: string, from: LookSource): number => text.length > (from === 'en' ? 200 : 90) ? 6 : 4

// The point of 5.30 or p.m. does not end a sentence.
const EN_SENTENCES = /(?:[^.!?]|[.!?](?!["'”’)]*(?:\s|$)))*(?:[.!?]["'”’)]*(?=\s|$)|$)/gu
const CJK_SENTENCES = /[^。！？!?]*(?:[。！？!?]+[」』”’）)]*|$)/gu
export const sentences = (text: string, language: LookSource | 'zh'): string[] =>
  (text.match(language === 'en' ? EN_SENTENCES : CJK_SENTENCES) ?? []).map(part => part.trim()).filter(Boolean)

const count = (values: Iterable<string>): Map<string, number> => {
  const seen = new Map<string, number>()
  for (const value of values) seen.set(value, (seen.get(value) ?? 0) + 1)
  return seen
}
/** Reading back rewards words copied from the source. A version may not add any. */
// Compare width variants alike. Shared punctuation (e.g. a middle dot) is not kana.
const copies = (text: string): Map<string, number> =>
  count(text.normalize('NFKC').match(/[\p{Script=Latin}\p{Script=Hiragana}\p{Script=Katakana}]/gu) ?? [])
const addsCopies = (before: string, after: string): boolean => {
  const had = copies(before)
  return [...copies(after)].some(([letter, times]) => times > (had.get(letter) ?? 0))
}
// A count alone cannot detect a swapped amount or the loss of a repeated name.
// Preserve the order already chosen by the translation, even if it differs from the source.
const latinWords = (text: string): string[] =>
  text.normalize('NFKC').match(/\p{Script=Latin}[\p{Script=Latin}\p{M}0-9]*(?:['’_-][\p{Script=Latin}0-9]+)*/gu) ?? []
const amounts = (text: string): string[] => text.normalize('NFKC').replace(/−/gu, '-')
  .replace(/([±+-])\s+(?=\d)/gu, '$1').replace(/(\d)\s+(?=[%‰])/gu, '$1')
  .match(/[±+-]?\d+(?:[.,:/]\d+)*[%‰]?/gu) ?? []

// The draft is raw Chinese. A higher model score must not turn a clock reading
// into another hour or lose the minutes. Only the comparison uses normalized text.
// Weekdays may end in a numeral right next to a period or hour. The boundary
// check applies only to bare hours. "分之後" is temporal, "分之一" is a fraction.
const CLOCK = /(?:(凌晨|清晨|上午|早上|中午|下午|傍晚|晚上|晚間|半夜)\s*|(?<![0-9零〇一二兩两三四五六七八九十百千萬万])|(?:週|周|星期|禮拜|礼拜)[一二三四五六])([0-9零〇一二兩两三四五六七八九十]{1,3})\s*([點点時时])\s*(?:(半|[一三]刻)|([0-9零〇一二兩两三四五六七八九十]{1,3})\s*分(?!之\s*[0-9零〇一二兩两三四五六七八九十百千萬万]|[數数割點点配解析別别])|(?![\s0-9零〇一二兩两三四五六七八九十百千萬万]))/gu
function clockNumber(token: string): number {
  const digits = token.replace(/[〇兩两]/gu, s => s === '〇' ? '零' : '二')
    .replace(/[零一二三四五六七八九]/gu, s => String('零一二三四五六七八九'.indexOf(s)))
  if (/^\d{1,2}$/u.test(digits)) return Number(digits)
  const parts = /^([1-5]?)十([1-9]?)$/u.exec(digits)
  return parts ? Number(parts[1] || 1) * 10 + Number(parts[2]) : NaN
}
function clockReadings(text: string): string {
  if (!/[點点時时]/u.test(text)) return ''
  const times: string[] = []
  const normalized = text.normalize('NFKC').replace(/晚间/gu, '晚間')
  for (const match of normalized.matchAll(CLOCK)) {
    const [, period, hour, unit, part, minutes] = match
    // A whole hour needs an explicit period. Bare 點 also occurs in
    // summaries, decimal numbers, scores and quantities.
    if (!period && !part && !minutes) continue
    // Without a period or an explicit hour marker, a decimal score is ambiguous.
    if (!period && /[點点]/u.test(unit) && minutes) {
      if (minutes.length === 1 && minutes !== '十') continue
      const prefix = normalized.slice(Math.max(0, match.index - 6), match.index)
      if (!minutes.includes('十') && /(?:得|得了|拿到|評分|评分|滿分|满分|總分|总分)\s*$/u.test(prefix)) continue
    }
    const h = clockNumber(hour)
    const m = part ? (part === '半' ? 30 : part === '一刻' ? 15 : 45) : minutes ? clockNumber(minutes) : 0
    if (h < 24 && m < 60) times.push((period || '') + h + ':' + m)
  }
  return times.join('|')
}

// Preserve an ordered set of verified days, treating regional synonyms
// alike. A missing or mismatched day in the draft may still be corrected.
function verifiedWeekdays(source: string, written: string): (text: string) => boolean {
  if (!/曜|days?\b/iu.test(source)) return () => true
  const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
  const original = Array.from(source.matchAll(/([月火水木金土日])曜|\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)s?\b/giu),
    ([, jp, en]) => jp ? '月火水木金土日'.indexOf(jp) : days.indexOf(en.toLowerCase())).join(',')
  const read = (s: string): string => Array.from(s.matchAll(/(?:週|周|星期|禮拜|礼拜)\s*([一二三四五六日天])/gu),
    ([, day]) => day === '天' ? 6 : '一二三四五六日'.indexOf(day)).join(',')
  const verified = original !== '' && original === read(written)
  const keep = (text: string): boolean => !verified || read(text) === original
  // A clause-final weekly rate can look like a day. Require one explicit
  // source day. Lists can legitimately abbreviate subsequent weekdays.
  if (!original || original.includes(',')) return keep
  const rate = /每(?:一?[個个]|一)?\s*(?:週|周|星期|禮拜|礼拜)\s*[一二三四五六](?:次|[十百千萬万億亿](?:次|元|人|件|份)?)(?=$|[，、。！？,.!?;；)）])/gu
  if (read(written.replace(rate, ' ')) !== original) return keep
  // Keep the previous check. If all day markers vanish after removing
  // rates, the verified day was replaced by a quantity.
  if (verified) {
    // A clause-final duration and a rate modifying a noun are not days.
    // Do not consume the beginning of 天氣 or 次日. If the draft itself
    // is ambiguous, keep the previous check.
    const countOnly = /每(?:一?[個个]|一)?[ \t\u3000]*(?:週|周|星期|禮拜|礼拜)[ \t\u3000]*[一二三四五六](?:天(?=$|[，、。！？,.!?;；)）])|次(?=的\p{Script=Han}))/u
    const trusted = !countOnly.test(written)
    return text => {
      if (!keep(text)) return false
      const rest = text.replace(rate, ' ')
      if (!trusted) return /週|周|星期|禮拜|礼拜/u.test(rest)
      // A separate weekend or a bare week label cannot stand in for the day.
      return /(?:週|周|星期|禮拜|礼拜)(?!末|[ \t\u3000]*(?:$|[，、。！？,.!?;；)）]))/u.test(rest.replace(countOnly, ' '))
    }
  }
  // Mixed day and rate: reject only a different explicit day alongside
  // the same rate. Leave abbreviations and changes of notation alone.
  const rates = JSON.stringify(written.match(rate))
  return text => {
    if (JSON.stringify(text.match(rate)) !== rates) return true
    const day = read(text.replace(rate, ' '))
    return !day || day.includes(',') || day === original
  }
}

// A lone amount may recover a missing sign or percent symbol directly from the source.
// Never infer a correction from reordered rows, multiple values or a different magnitude.
const preservesAnchors = (source: string, written: string): ((text: string) => boolean) => {
  const names = new Set(latinWords(source))
  const shared = (text: string): string => JSON.stringify(latinWords(text).filter(word => names.has(word)))
  const clocks = clockReadings(written), days = verifiedWeekdays(source, written)
  const initial = shared(written), before = amounts(written), original = amounts(source)
  const restore = original.length === 1 && before.length === 1 &&
    original[0].replace(/^[±+-]|[%‰]$/gu, '') === before[0] &&
    !/\p{Script=Latin}[±+−_-]?\d/u.test(source.normalize('NFKC'))
  return text => {
    const after = amounts(text)
    return after.length === before.length &&
      after.every((value, i) => value === before[i] || (restore && value === original[i])) &&
      (!clocks || clocks === clockReadings(text)) && days(text) && shared(text) === initial
  }
}

// Reject a pure deletion of whole sentences, including repeated sound effects.
// Joining clauses with a comma still goes through whole-paragraph scoring.
const dropsSentence = (before: string[], after: string[]): boolean => {
  if (after.length >= before.length) return false
  let next = 0
  for (const sentence of before) if (sentence === after[next]) next++
  return next === after.length
}

interface Version { at: Alternative; sentence: number; text: string }

const apply = (written: Buffer, changes: Alternative[]): string => {
  const parts: Buffer[] = []
  let at = 0
  for (const change of [...changes].sort((a, b) => a.from - b.from)) {
    if (change.from < at) return ''
    parts.push(written.subarray(at, change.from), change.bytes)
    at = change.to
  }
  return Buffer.concat([...parts, written.subarray(at)]).toString('utf8')
}

/** Alternatives that may be read back, each with the one sentence it changes (-1: the whole text). */
export function versions(source: string, from: LookSource, written: string, alternatives: Alternative[]): Version[] {
  return prepareReview(source, from, written, alternatives).found
}

// Keep the original splits and anchor checks local to this review.
function prepareReview(source: string, from: LookSource, written: string, alternatives: Alternative[]) {
  const bytes = Buffer.from(written), asked = sentences(source, from), said = sentences(written, 'zh'), found: Version[] = []
  const preserves = preservesAnchors(source, written)
  const seen = new Set([JSON.stringify(said)])
  for (const at of alternatives) {
    const text = apply(bytes, [at])
    if (!text.trim() || text.includes('\uFFFD')) continue
    const now = sentences(text, 'zh'), key = JSON.stringify(now)
    if (seen.has(key) || dropsSentence(said, now) || addsCopies(written, text) || !preserves(text)) continue
    seen.add(key)
    const changed = now.length === said.length && asked.length === said.length && asked.length > 1
      ? now.flatMap((sentence, index) => sentence === said[index] ? [] : [index]) : []
    // A fluent positive can score well even when it drops an explicit negative.
    // Check aligned sentences separately so another negative cannot mask that loss.
    const negative = /[不勿無毋禁未沒]/u
    if (changed.some(i => negative.test(said[i]) && !negative.test(now[i])) ||
        (!changed.length && negative.test(written) && !negative.test(text))) continue
    found.push({ at, sentence: changed.length === 1 ? changed[0] : -1, text })
  }
  return { bytes, asked, said, preserves, found }
}

/** The prompt that reads a Chinese version back. Its last part, the source, is what gets scored. */
export function readBackParts(version: string, source: string, from: LookSource): PlamoPart[] {
  const { tag, msg, key, val } = PFML3
  return [{ special: `${tag}dataset${msg}translation` }, { special: `${tag}input${key}lang${val}zh-hant${msg}` }, version,
    { special: `${tag}output${key}lang${val}` }, from, { special: msg }, source]
}

// One review owns every score here, including its cancellation and deadline.
// Share only identical outstanding requests. A settled score never serves a later request.
function sharePendingScores(run: Score): Score {
  const pending = new Map<string, Promise<ReadBack>>()
  return (parts, scored) => {
    const key = JSON.stringify([scored, parts])
    const current = pending.get(key)
    if (current) return current
    const result = run(parts, scored)
    pending.set(key, result)
    const release = (): void => { pending.delete(key) }
    void result.then(release, release)
    return result
  }
}

/** The better text, or undefined when what was written should stay. */
export async function secondLook(source: string, from: LookSource, written: string, alternatives: Alternative[], runScore: Score): Promise<string | undefined> {
  if (written.includes('\uFFFD')) return undefined
  const { bytes, asked, said, preserves, found } = prepareReview(source, from, written, alternatives)
  const groups = new Map<number, Version[]>()
  for (const version of found) {
    if (version.sentence < 0 && source.length > LONGEST_WHOLE) continue
    groups.set(version.sentence, [...groups.get(version.sentence) ?? [], version])
  }
  // Only repeated source sentences can ask different groups the same question.
  const score = groups.size > 1 && new Set(asked).size < asked.length ? sharePendingScores(runScore) : runScore
  const chosen = await Promise.all([...groups].map(async ([index, list]) => {
    const origin = index < 0 ? source : asked[index]
    const before = await score(readBackParts(index < 0 ? written : said[index], origin, from), 1)
    if (before.sum / Math.max(1, before.tokens) > SOUND) return undefined
    let best = CLEAR_GAIN, pick: Version | undefined
    const after = await Promise.all(list.map(version => score(readBackParts(index < 0 ? version.text : sentences(version.text, 'zh')[index], origin, from), 1)))
    list.forEach((version, i) => {
      const closer = after[i].sum - before.sum
      const gain = Math.min(version.at.gain, LIKELIER_AT_MOST) + READ_BACK_WEIGHT * closer
      if (closer > 0 && gain > best) { best = gain; pick = version }
    })
    return pick && { index, best, pick }
  }))
  const picks = chosen.filter(choice => choice !== undefined)
  if (!picks.length) return undefined
  // A whole-text version and one of a single sentence may overlap. The clearer one wins.
  const whole = picks.find(choice => choice.index < 0), parts = picks.filter(choice => choice.index >= 0)
  const use = !whole ? parts : !parts.length || whole.best > parts.reduce((sum, choice) => sum + choice.best, 0) ? [whole] : parts
  const text = apply(bytes, use.map(choice => choice.pick.at))
  if (use.length > 1) {
    // An edit through the end and an append there can turn trimmed whitespace into a sentence break.
    // Keep exactly the sentences read back, in order, including untouched sentences.
    const merged = sentences(text, 'zh'), expected = [...said]
    if (merged.length !== expected.length || !preserves(text)) return undefined
    for (const { index, pick } of use) expected[index] = sentences(pick.text, 'zh')[index]
    if (merged.some((sentence, index) => sentence !== expected[index])) return undefined
  }
  return text && !text.includes('\uFFFD') && text.trim() !== written.trim() ? text : undefined
}
