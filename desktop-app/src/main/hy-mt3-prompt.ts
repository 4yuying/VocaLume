import { literalSpans, termBoundary } from '../../../extension/translation-guards.mjs'
import { LANG_NAMES_EN, LANG_NAMES_ZH } from '../engines/language-names'
import { selectApplicableGlossary } from '../engines/translator/glossary-utils'
import { buildJaZhFidelityGuidance } from '../engines/translator/ja-zh-fidelity'
import type { WritingStyle } from './japanese-chinese-prompt'
import { plamoLiveTerms, plamoTraditionalCaptionTerms } from './plamo-3-prompt'

// Tencent's 1.8B/7B sampling profile. The worker caps output at 512
// tokens and boundedTranslation lowers the limit further for short cues.
// https://github.com/Tencent-Hunyuan/Hy-MT3#inference-and-deployment
export const HY_MT3_CAPTION_PARAMS = {
  temperature: 0.7, topP: 0.6, topK: 20, repeatPenalty: { penalty: 1.05 }, maxTokens: 512
}

type Term = { source: string; target: string }
interface HyMt3Context {
  glossary?: Term[]
  writingStyle?: WritingStyle
}

const han = /\p{Script=Han}/u
let japaneseWords: Intl.Segmenter | undefined

// A partial match can steer the whole translation. In 理科中心 the alias
// 理科中 ends inside 中心. Only pay for segmentation at adjacent kanji.
function personalTerms(text: string, from: string, glossary?: Term[]): Term[] {
  const present = selectApplicableGlossary(text, glossary)
  if (!present?.length) return []
  const protectedSpans = literalSpans(text)
  for (const match of text.matchAll(/\[V*NAME\d+\]/gu)) {
    protectedSpans.push({ index: match.index, text: match[0] })
  }
  let words: Intl.Segments | undefined
  const splitsWord = (at: number): boolean => {
    if (from !== 'ja' || !han.test(text[at - 1] ?? '') || !han.test(text[at] ?? '')) return false
    japaneseWords ??= new Intl.Segmenter('ja', { granularity: 'word' })
    words ??= japaneseWords.segment(text)
    return words.containing(at)?.index !== at
  }
  return present.filter(({ source }) => {
    for (let start = text.indexOf(source); start >= 0; start = text.indexOf(source, start + 1)) {
      const end = start + source.length
      if (!termBoundary(text, start, end)) continue
      if (protectedSpans.some(span => span.index < end && span.index + span.text.length > start)) continue
      if (!splitsWord(start) && !splitsWord(end)) return true
    }
    return false
  })
}

/** Keep the prompt local to this cue. The small model can translate a
 * previous utterance if it appears next to the current one. */
export function buildHyMt3Prompt(text: string, from: string, to: string, context?: HyMt3Context): string {
  const traditional = to === 'zh' || to === 'zh-Hant'
  const chinese = traditional || from === 'zh' || from === 'zh-Hant'
  const names = chinese ? LANG_NAMES_ZH : LANG_NAMES_EN
  const target = traditional ? '台湾繁体中文' : names[to]
  if (!target) throw new Error('Unsupported Hy-MT3 target language')
  const markers = /\[V*NAME\d+\]/u.test(text)
  const custom = personalTerms(text, from, context?.glossary)
  const terms: Term[] = []
  let budget = 320
  // A personal translation wins over any overlapping built-in term.
  for (const { source, target } of [...custom, ...plamoTraditionalCaptionTerms(text, from, to), ...plamoLiveTerms(text, from, to)]) {
    if (!target?.trim() || /[\r\n\u2028\u2029]/u.test(source + target)) continue
    if (terms.some(term => term.source.includes(source) || source.includes(term.source))) continue
    if (source.length + target.length > budget) continue
    terms.push({ source, target })
    budget -= source.length + target.length
    if (terms.length === 8) break
  }
  const lines: string[] = []
  if (terms.length) {
    lines.push(chinese ? '参考下面的翻译：' : 'Reference the following translations:')
    for (const term of terms) lines.push([term.source, chinese ? '翻译成' : 'translates to', term.target].join(' '))
    lines.push('')
  }
  if (chinese) {
    const source = names[from] ?? ''
    const style = to === 'ja' && context?.writingStyle === 'viewer' ? '使用自然亲切的观众留言语气。'
      : to === 'ja' && context?.writingStyle === 'polite' ? '使用自然的です／ます体。' : ''
    const guidance = from === 'ja' && traditional
      ? buildJaZhFidelityGuidance(custom.reduce((input, entry) => input.replaceAll(entry.source, ' '), text)) : ''
    const preserve = markers ? '方括号内的标记须逐字保留。' : ''
    lines.push(`将以下${source}文本翻译为${target}。${style}${preserve}${guidance}保留原意、否定、数字和语气，不补全未完句。只输出译文，不要额外解释：`)
  } else {
    const source = names[from] ? ` from ${names[from]}` : ''
    const preserve = markers ? ' Copy bracketed markers exactly.' : ''
    lines.push(`Translate the following text${source} into ${target}. Preserve negation, numbers and unfinished phrases.${preserve} Output only the translation without any explanation:`)
  }
  return [...lines, '', text].join('\n')
}

const ECHO_HEADERS = [
  '参考下面的翻译', '參考下面的翻譯', '只输出译文', '只輸出譯文',
  '保留原意、否定、数字和语气', '保留原意、否定、數字和語氣',
  'reference the following translations', 'translate the following text', 'output only the translation without',
  'preserve negation, numbers and unfinished phrases', 'translation:'
]

/** Withhold a possible header while it is still being decoded. Reject
 * complete instruction echoes and template tokens before display or cache. */
export function hyMt3PromptEcho(value: string, partial = false): boolean {
  const output = value.normalize('NFKC').trim().toLowerCase()
  if (/<\|hy_|(?:^|\n)\s*(?:translation|[译譯]文|翻[译譯])\s*:/u.test(output)) return true
  if (partial && /<\|hy$/u.test(output)) return true
  return output.split('\n').some(line => {
    const part = line.trim()
    if (!part) return false
    if (/^[将將]以下.{0,16}文本翻[译譯][为為]/u.test(part) || (partial && /^[将將]以下/u.test(part))) return true
    return ECHO_HEADERS.some(header => part.startsWith(header) || (partial && header.startsWith(part)))
  })
}
