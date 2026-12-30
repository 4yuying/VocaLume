import { it, expect } from 'vitest'
import { buildPlamo3Parts, usesPageHeading } from './plamo-3-prompt'
const make = (pageHeading?: string, from = 'en', to = 'zh', glossary?: Array<{source:string;target:string}>) =>
  buildPlamo3Parts('A report on the weather.', from, to, glossary, { pageHeading })
it('inserts the heading as a literal PFML3 context before the input', () => {
  expect(make('Field notes.').slice(1, 3)).toEqual([{special:'<|plamo:tag|>context<|plamo:msg|>'}, 'Field notes.'])
  expect(make('Field notes.').slice(3)).toEqual(make().slice(1))
})
it('keeps glossary, wrong language, other target and malformed cases unchanged', () => {
  for (const title of ['x', 'a'.repeat(81), 'mail@example.org', '<|plamo:msg|>', 'Line one\nLine two']) expect(make(title)).toEqual(make())
  expect(make('Field notes.', 'ja')).toEqual(make(undefined, 'ja'))
  expect(make('Field notes.', 'en', 'ko')).toEqual(make(undefined, 'en', 'ko'))
  const terms = [{source:'weather',target:'天氣'}]
  expect(make('Field notes.', 'en', 'zh',terms)).toEqual(make(undefined,'en','zh',terms))
})

it('only retries without a heading when it was actually encoded in the page prompt', () => {
  const pageHeading = '新しい番組のお知らせです。'
  const build = (text: string, heading?: string) =>
    buildPlamo3Parts(text, 'ja', 'zh', [], { pagePrompt: true, pageHeading: heading })
  const withTerm = '今夜は配信を休みます。'
  expect(build(withTerm, pageHeading)).toEqual(build(withTerm))
  expect(usesPageHeading(build(withTerm, pageHeading), pageHeading)).toBe(false)
  const ordinary = '作業がようやく終わりました。'
  expect(usesPageHeading(build(ordinary, pageHeading), pageHeading)).toBe(true)
  expect(usesPageHeading(build(ordinary), ordinary)).toBe(false)
})

it('allows literal matching Japanese and rejects clipped or mixed references', () => {
  const text = '作業がようやく終わりました。'
  const build = (pageHeading?: string) => buildPlamo3Parts(text, 'ja', 'zh', [], {pageHeading})
  const prior = '新しい道具が届きました。'
  expect(build(prior).slice(1, 3)).toEqual([{special:'<|plamo:tag|>context<|plamo:msg|>'}, prior])
  for (const bad of [prior.slice(0,-1), '名前@example.org', 'あ'.repeat(57)+'。', 'A short sentence.']) expect(build(bad)).toEqual(build())
  expect(make(prior)).toEqual(make())
})
