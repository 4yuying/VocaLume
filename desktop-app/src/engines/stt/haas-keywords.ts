import type { GlossaryEntry } from '../types'

/** Each keyword adds decoding time and a small chance of a false match. */
const MAX_KEYWORDS = 50
const MAX_LENGTH = 24
/** Haas replaces a spelling anywhere in the text, even inside another word:
 * "すい" for 星街すいせい turns すいません into 星街すいせいません. */
const MIN_LENGTH = 4
const MIN_KANJI_LENGTH = 2

export function usableSpelling(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const text = value.trim()
  const minimum = /\p{Script=Han}/u.test(text) ? MIN_KANJI_LENGTH : MIN_LENGTH
  // Excludes "=", "," and line breaks, which delimit a keyword and its spellings.
  return text.length >= minimum && text.length <= MAX_LENGTH && /^[\p{L}\p{M}\p{N}ー・ '-]+$/u.test(text)
}

/** Format glossary terms as Haas keywords: `written form=spelling,spelling`.
 * Terms with known wrong spellings come first when there are too many. */
export function haasKeywords(entries: readonly GlossaryEntry[]): string[] {
  const corrected: string[] = [], plain: string[] = []
  for (const entry of entries) {
    if (!usableSpelling(entry.source)) continue
    const source = entry.source.trim()
    const misheard = Array.isArray(entry.misheard)
      ? [...new Set(entry.misheard.filter(usableSpelling).map(text => text.trim()))].filter(text => text !== source)
      : []
    if (misheard.length) corrected.push(`${source}=${misheard.join(',')}`)
    // Latin terms without a spelling would only change the case of other words.
    else if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(source)) plain.push(source)
  }
  return [...corrected, ...plain].slice(0, MAX_KEYWORDS)
}
