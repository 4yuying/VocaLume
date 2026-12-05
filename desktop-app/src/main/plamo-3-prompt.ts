import type { LlamaText, LlamaTextInputValue } from 'node-llama-cpp'
import { selectApplicableGlossary } from '../engines/translator/glossary-utils'

const JA_KO_LIVE_TERMS = [
  { source: '枠を取り直して', target: '방송을 다시 켜고' },
  { source: '枠取り直して', target: '방송을 다시 켜고' },
  { source: '枠を取り直す', target: '방송을 다시 켜다' },
  { source: '枠取り直す', target: '방송을 다시 켜다' },
  { source: 'スパチャ', target: '슈퍼챗' },
  { source: '初見さん', target: '처음 오신 시청자' },
  { source: '雑談枠', target: '잡담 방송' },
  { source: '回線落ち', target: '인터넷 연결 끊김' },
  { source: 'クールタイム', target: '쿨타임' }
]

// Viewer slang PLaMo 3 misread without a glossary: メン限 as 面限定, てぇてぇ as
// 嘟囔, and 赤スパ left in kana. 同接 also counts players on a game server, so
// it names people online rather than viewers, in the Taiwan form 線上 that
// normalizeTaiwanChinese would produce from 在線.
const JA_ZH_LIVE_TERMS = [
  { source: 'スパチャ', target: '超級留言' },
  { source: '赤スパ', target: '紅色超級留言' },
  { source: '初見さん', target: '第一次來的觀眾' },
  { source: '常連さん', target: '常來的觀眾' },
  { source: '雑談枠', target: '聊天直播' },
  { source: 'メン限', target: '會員限定' },
  { source: '同接', target: '同時線上人數' },
  { source: '凸待ち', target: '凸待' },
  { source: 'てぇてぇ', target: '好尊' }
]

// Livestream words PLaMo 3 read literally in short chat lines: stream as a creek,
// 방송 as a TV programme, 開台 as a product launch. Each applies to one direction,
// and not when the sentence is clearly about something else.
const CHAT_TERMS: Record<string, ReadonlyArray<{ match: RegExp; unless?: RegExp; target: string }>> = {
  'en>zh-hant': [{
    match: /\b(?:live ?)?stream\b/iu,
    unless: /\b(?:river|creek|water|bank|mountain|fish\w*|forest|data|bytes?|file)\b/iu,
    target: '直播'
  }],
  'ko>zh-hant': [{ match: /방송/u, unless: /방송국|뉴스|라디오|TV|텔레비전|드라마|예능/iu, target: '直播' }],
  'ja>zh-hant': [{ match: /^初見です/u, target: '第一次來看' }],
  'zh-hant>en': [{ match: /開[台臺]/u, unless: /電視|電臺|電台|燈/u, target: 'go live' }]
}

function chatTerms(text: string, from: string, to: string) {
  return (CHAT_TERMS[`${from}>${to}`] ?? []).flatMap(({ match, unless, target }) => {
    const source = text.match(match)?.[0]
    return source && !unless?.test(text) ? [{ source, target }] : []
  })
}

const LIVE_RESTART = /(?:枠を?取り直(?:す|して|そう))/u
const NON_STREAM_FRAME = /予約|病院|OCR|認識範囲|選択範囲|画面の枠|額縁/iu

const tag = '<|plamo:tag|>'
const msg = '<|plamo:msg|>'
const lang = '<|plamo:key|>lang<|plamo:val|>'

function plamoLanguage(code: string): string {
  const normalized = code.toLowerCase()
  return normalized === 'zh' ? 'zh-hant' : normalized
}

export function plamoTraditionalCaptionTerms(text: string, from: string, to: string) {
  if (from !== 'ja' || plamoLanguage(to) !== 'zh-hant') return []
  const terms = selectApplicableGlossary(text, JA_ZH_LIVE_TERMS) ?? []
  const restart = text.match(LIVE_RESTART)?.[0]
  if (restart && /配信|放送|すぐ戻る/u.test(text) && !NON_STREAM_FRAME.test(text)) {
    return [...terms, { source: restart, target: '重開直播' }]
  }
  return terms
}

export interface Plamo3HistorySegment { source: string; translated: string }

/** Most recent caption pairs given to the model, newest kept first. */
export const PLAMO_HISTORY_SEGMENTS = 2
/** Combined source and translation characters of those pairs. */
export const PLAMO_HISTORY_CHARACTERS = 240

const bigrams = (text: string): Set<string> => {
  const characters = [...text.replace(/[\s\p{P}]/gu, '')]
  return new Set(characters.slice(1).map((character, index) => characters[index] + character))
}

/** A previous line worded almost like the current one acts as a template, not
 * context: measured with PLaMo 3, its translation was copied together with its
 * tense (しまいました for しまいます). Short replies that echo a question's verb
 * (できましたか？ → できました。) stay, because that context resolves them. */
export function nearDuplicateCaption(previous: string, current: string): boolean {
  const a = bigrams(previous), b = bigrams(current)
  const shorter = Math.min(a.size, b.size)
  if (shorter < 7) return false
  let shared = 0
  for (const pair of a) if (b.has(pair)) shared++
  return shared / shorter >= 0.6
}

/** Earlier source/translation pairs for PFML3 document translation. The model
 * card recommends this history for consecutive text and dropping the oldest
 * pairs first. Lines that were not actually translated are left out. */
export function plamoHistory(segments?: readonly Plamo3HistorySegment[], current = ''): Plamo3HistorySegment[] {
  const selected: Plamo3HistorySegment[] = []
  let characters = 0
  for (let index = (segments?.length ?? 0) - 1; index >= 0 && selected.length < PLAMO_HISTORY_SEGMENTS; index--) {
    const source = segments![index].source?.trim() ?? ''
    const translated = segments![index].translated?.trim() ?? ''
    if (!source || !translated || source === translated || nearDuplicateCaption(source, current)) continue
    characters += source.length + translated.length
    if (characters > PLAMO_HISTORY_CHARACTERS) break
    selected.unshift({ source, translated })
  }
  return selected
}

/** PFML3 keeps the matched terms separate from the text to translate. */
export async function buildPlamo3Prompt(
  text: string,
  from: string,
  to: string,
  glossary?: Array<{ source: string; target: string }>,
  options: { history?: readonly Plamo3HistorySegment[] } = {}
): Promise<LlamaText> {
  const { LlamaText, SpecialTokensText } = await import('node-llama-cpp')
  const tokens = (text: string) => new SpecialTokensText(text)
  const terms = new Map<string, string>()
  const sourceLanguage = plamoLanguage(from)
  const targetLanguage = plamoLanguage(to)
  if (sourceLanguage === 'ja' && targetLanguage === 'ko') {
    for (const { source, target } of selectApplicableGlossary(text, JA_KO_LIVE_TERMS) ?? []) {
      terms.set(source, target)
    }
  }
  for (const { source, target } of chatTerms(text, sourceLanguage, targetLanguage)) terms.set(source, target)
  for (const { source, target } of plamoTraditionalCaptionTerms(text, from, to)) terms.set(source, target)
  for (const { source, target } of selectApplicableGlossary(text, glossary) ?? []) {
    if (target?.trim()) terms.set(source, target)
  }

  const sourceAttribute = /^[a-z]{2,3}(?:-[a-z]{2,8})?$/u.test(sourceLanguage) ? `${lang}${sourceLanguage}` : ''
  const parts: LlamaTextInputValue[] = [tokens(`${tag}dataset${msg}translation`)]
  // Model card order: earlier input/output pairs, then the glossary right
  // before the current input. History text stays literal, like the input.
  for (const segment of plamoHistory(options.history, text)) {
    parts.push(
      tokens(`${tag}input${sourceAttribute}${msg}`), segment.source,
      tokens(`${tag}output${lang}`), targetLanguage, tokens(msg), segment.translated
    )
  }
  if (terms.size) {
    parts.push(tokens(`${tag}glossary`))
    for (const [source, target] of terms) {
      parts.push(tokens('<|plamo:index|>'), source, tokens('<|plamo:item|>'), target)
    }
  }
  parts.push(
    tokens(`${tag}input${sourceAttribute}${msg}`),
    text,
    tokens(`${tag}output${lang}`),
    targetLanguage,
    tokens(msg)
  )
  return new LlamaText(parts)
}
