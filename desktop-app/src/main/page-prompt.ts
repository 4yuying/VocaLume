// VocaLume website adapter for Sakutto's PFML3 builder. The decoder still
// receives literal user text and template-only special tokens separately.
import type { PlamoPart } from './plamo-3-prompt'
import { buildTranslationPrompt, cleanModelOutput, PFML3, sanitizeGlossary } from './page-pfml3'
import { hasTranslatableText, isInvisibleRunawayOutput, sanitizeTranslationInput } from './page-sanitize'
import { isBrokenTranslation } from './page-degenerate'
import { validExcerpt } from './page-excerpt'

export function pageParts(
  input: string, src: 'en' | 'ja' | undefined, terms: ReadonlyMap<string, string>, heading?: string
): PlamoPart[] {
  const text = sanitizeTranslationInput(input)
  // The page rules already checked this exact visible, current sibling.
  // Recheck before encoding. Never substitute another source of context.
  const context = src && validExcerpt(heading, src) ? heading : undefined
  const glossary = sanitizeGlossary([...terms].map(([source, target]) => ({ source, target })))
    .filter(entry => text.includes(entry.source))
  const tgt = 'zh-hant'
  const prompt = buildTranslationPrompt({ text, src, tgt, glossary, context })
  const parts: PlamoPart[] = []
  let pos = 0
  // Slice the actual upstream prompt. Never search for a user value in
  // a template. A future format change must fail closed at the boundary.
  const take = (value: string, special: boolean): void => {
    if (!value.length || !prompt.startsWith(value, pos)) throw Error('Invalid website translation prompt')
    const piece = prompt.slice(pos, pos + value.length)
    parts.push(special ? { special: piece } : piece)
    pos += value.length
  }
  const { tag, msg, key, val, index, item } = PFML3
  take(tag + 'dataset' + msg + 'translation', true)
  if (context) {
    take(tag + 'context' + msg, true)
    take(context, false)
  }
  if (glossary.length) {
    take(tag + 'glossary', true)
    for (const term of glossary) {
      take(index, true)
      take(term.source, false)
      take(item, true)
      take(term.target, false)
    }
  }
  take(tag + 'input' + (src ? key + 'lang' + val + src : '') + msg, true)
  take(text, false)
  take(tag + 'output' + key + 'lang' + val, true)
  take(tgt, false)
  take(msg, true)
  if (pos !== prompt.length) throw Error('Invalid website translation prompt')
  return parts
}

export function pageOutput(source: string, raw: string): string {
  const cleaned = cleanModelOutput(raw)
  // Sakutto engine.ts isBroken and salvageInvisible.
  // Both guards are pure. Recheck the cleaned output only if its text changed.
  const unchanged = cleaned === raw
  if (!cleaned || isBrokenTranslation(source, raw) || (!unchanged && isBrokenTranslation(source, cleaned)) ||
      (isInvisibleRunawayOutput(source, raw) &&
        (unchanged || !hasTranslatableText(cleaned) || isInvisibleRunawayOutput(source, cleaned)))) {
    throw Error('翻譯服務回傳格式不正確')
  }
  return cleaned
}
