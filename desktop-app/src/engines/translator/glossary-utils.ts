import type { GlossaryEntry } from '../types'

/**
 * Apply glossary term replacements to input text.
 * Each glossary entry's source term is replaced with its target term.
 * Skips entries with empty/whitespace-only source terms.
 */
export function applyGlossary(input: string, glossary: GlossaryEntry[] | undefined): string {
  if (!glossary?.length) return input

  let result = input
  for (const entry of glossary) {
    if (entry.source?.trim() && result.includes(entry.source)) {
      result = result.replaceAll(entry.source, entry.target)
    }
  }
  return result
}

/**
 * Format glossary entries as a prompt section for LLM-based translators.
 * Returns an empty string if glossary is empty or undefined.
 */
export function formatGlossaryPrompt(glossary: GlossaryEntry[] | undefined): string {
  if (!glossary || glossary.length === 0) return ''

  const entries = glossary
    .filter((g) => g.source && g.target)
    .map((g) => `  "${g.source}" → "${g.target}"`)
    .join('\n')
  if (!entries) return ''

  return `Use these fixed translations for specific terms:\n${entries}`
}

/**
 * Keep only the glossary entries whose source term actually occurs in the text.
 *
 * Listing unused terminology invites the model to insert it: a sentence about
 * `配信の切り抜き` came back mentioning `直播存檔` because an unrelated entry
 * was in the prompt. Filtering by occurrence keeps the instruction relevant to
 * the sentence being translated.
 */
export function selectApplicableGlossary(
  text: string,
  glossary: GlossaryEntry[] | undefined
): GlossaryEntry[] | undefined {
  if (!glossary?.length) return glossary
  const applicable = glossary.filter(entry => entry.source?.trim() && text.includes(entry.source))
  return applicable.length ? applicable : undefined
}

// A sentence that may name someone or something: an honorific, a katakana run
// (names, groups and game titles), or a stream term written correctly.
const NAMING_HINT = /さん|ちゃん|くん|様|氏|先輩|[\p{Script=Katakana}ー]{2,}/u
const MAX_STREAM_TERMS = 15

/**
 * Prompt section asking an LLM translator to repair misheard stream names.
 * It is added only to sentences that may contain a name, because a list the
 * sentence cannot use invites the model to insert one (see selectApplicableGlossary).
 */
export function formatStreamTermsPrompt(text: string, terms: readonly string[] | undefined, to: string): string {
  const names = (terms ?? []).filter(term => term.trim()).slice(0, MAX_STREAM_TERMS)
  if (!names.length || (!NAMING_HINT.test(text) && !names.some(term => text.includes(term)))) return ''
  if (to === 'zh' || to === 'zh-Hant') {
    return `本場直播的專有名詞（主播、合作對象、團體、遊戲）：${names.join('、')}。語音辨識常把這些名稱誤聽成讀音相近的錯誤漢字或片假名。若原文中有與清單讀音相近的詞，請在譯文中直接改用清單中的正確寫法，不要說明；原文沒有相關的詞時忽略此清單，不要加入任何名稱。`
  }
  return `Proper nouns of this live stream (streamer, collab partners, group, game): ${names.join(', ')}. Speech recognition often mishears them as similar-sounding wrong words. If the text contains a word that sounds like one of them, silently write the correct name from this list in the translation. If none is mentioned, ignore this list and add no names.`
}
