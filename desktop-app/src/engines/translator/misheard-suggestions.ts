import type { GlossaryEntry } from '../types'
import { usableSpelling } from '../stt/haas-keywords'

export interface MisheardSuggestion {
  source: string
  spelling: string
  count: number
  example: string
}

const MAX_PER_TERM = 3
const MAX_TOTAL = 20

const KATAKANA = /^[ァ-ヺー]$/u

/** The segmenter can split a katakana word; a phrase must not end in one. */
function cutsKatakana(line: string, from: number, to: number): boolean {
  const joins = (at: number): boolean => KATAKANA.test(line[at - 1] ?? '') && KATAKANA.test(line[at] ?? '')
  return joins(from) || joins(to)
}

/** Compare spellings regardless of width, case and hiragana/katakana. */
function fold(text: string): string {
  return text.normalize('NFKC').toLowerCase()
    .replace(/[ァ-ヶ]/gu, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60))
}

/** Edits allowed for a term; short terms would match too many ordinary words. */
function tolerance(length: number): number {
  if (length >= 7) return 2
  return length >= 3 ? 1 : 0
}

function distance(a: string[], b: string[]): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    previous = row
  }
  return previous[b.length]
}

/**
 * Find words in past Japanese captions that are spelled almost like a glossary
 * term. Only the spelling is compared, so a homophone written with entirely
 * different characters is not found. The user confirms every suggestion.
 */
export function suggestMisheard(entries: readonly GlossaryEntry[], lines: readonly string[]): MisheardSuggestion[] {
  const terms = entries
    .map((entry) => ({ entry, source: entry.source.trim() }))
    .filter(({ source }) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(source))
    .map((term) => ({ ...term, folded: [...fold(term.source)] }))
    .filter((term) => tolerance(term.folded.length) > 0)
  if (!terms.length) return []
  const longest = Math.max(...terms.map((term) => term.folded.length + tolerance(term.folded.length)))

  // Whole words only, so a suggestion never starts or ends inside a word.
  const segmenter = new Intl.Segmenter('ja', { granularity: 'word' })
  const phrases = new Map<string, { count: number; example: string }>()
  for (const line of lines) {
    const words = [...segmenter.segment(line)]
    for (let start = 0; start < words.length; start++) {
      let phrase = ''
      for (let end = start; end < words.length && words[end].isWordLike; end++) {
        phrase += words[end].segment
        if (phrase.length > longest) break
        if (cutsKatakana(line, words[start].index, words[end].index + words[end].segment.length)) continue
        const seen = phrases.get(phrase)
        if (seen) seen.count++
        else phrases.set(phrase, { count: 1, example: line })
      }
    }
  }

  const known = new Set(entries.flatMap((entry) => [entry.source, ...(entry.misheard ?? [])]).map((text) => text.trim()))
  const results: MisheardSuggestion[] = []
  for (const { source, folded } of terms) {
    const whole = folded.join('')
    const limit = tolerance(folded.length)
    const found: MisheardSuggestion[] = []
    for (const [phrase, seen] of phrases) {
      if (known.has(phrase) || !usableSpelling(phrase)) continue
      const other = [...fold(phrase)]
      if (Math.abs(other.length - folded.length) > limit) continue
      const joined = other.join('')
      // A part of the term, or the term with words around it, is not a mistake.
      if (joined !== whole && (joined.includes(whole) || whole.includes(joined))) continue
      if (distance(folded, other) > limit) continue
      found.push({ source, spelling: phrase, ...seen })
    }
    results.push(...found.sort((a, b) => b.count - a.count).slice(0, MAX_PER_TERM))
  }
  return results.sort((a, b) => b.count - a.count).slice(0, MAX_TOTAL)
}
