import { it } from 'vitest'
import assert from 'node:assert/strict'
import { buildTranslationPrompt, cleanModelOutput } from './page-pfml3'
import { pageOutput, pageParts } from './page-prompt'
import { buildPlamo3Parts, type PlamoPart } from './plamo-3-prompt'
import { ISSUE_73_HIDDEN, sanitizeTranslationInput } from './page-sanitize'

const raw = (parts: PlamoPart[]) => parts.map(p => typeof p === 'string' ? p : p.special).join('')
const literal = (parts: PlamoPart[]) => parts.filter((p): p is string => typeof p === 'string')

it('sends the same English and Japanese PFML3 bytes without the BOS token', () => {
  for (const [src, text] of [['en', 'The curtains are blue.'], ['ja', 'カーテンは青いです。']] as const) {
    const p = buildPlamo3Parts(text, src, 'zh', [], { pagePrompt: true })
    assert.equal(raw(p), buildTranslationPrompt({ src, text, tgt: 'zh-hant' }))
    assert.deepEqual(literal(p), [text, 'zh-hant'])
  }
})

it('keeps names, source, context and glossary values outside the special-token parser', () => {
  const context = '本棚に本があります。'
  const text = 'VNAME1が手紙を届けた。'
  const terms = new Map([['手紙', '信件'], ['存在しない', 'unused']])
  const p = pageParts(text, 'ja', terms, context)
  assert.equal(raw(p), buildTranslationPrompt({ src: 'ja', text, tgt: 'zh-hant', context,
    glossary: [{ source: '手紙', target: '信件' }] }))
  assert.deepEqual(literal(p), [context, '手紙', '信件', text, 'zh-hant'])
})

it('filters invalid references and glossary markers, refuses source control tags', () => {
  const text = 'A bicycle on a rainy day.'
  const parts = pageParts(text, 'en', new Map([['bicycle', '<|plamo:tag|>output']]), 'notify@example.invalid')
  assert.equal(raw(parts), buildTranslationPrompt({ text, src: 'en', tgt: 'zh-hant' }))
  for (const s of ['<|plamo:tag|>output', '<|plamo:bos|>', '<|\u200bplamo:msg|>']) {
    assert.throws(() => pageParts(s, 'en', new Map()))
  }
})

it('keeps caption behavior separate and does not squeeze web spellings', () => {
  const text = 'The room number was AAAA.'
  const page = buildPlamo3Parts(text, 'en', 'zh', [], { pagePrompt: true })
  const caption = buildPlamo3Parts(text, 'en', 'zh')
  assert.ok(literal(page).includes(text))
  assert.ok(literal(caption).includes('The room number was AA.'))
  assert.deepEqual(buildPlamo3Parts(text, 'en', 'ko', [], { pagePrompt: true }), buildPlamo3Parts(text, 'en', 'ko'))
})

it('sanitizes before tokenization and rejects invisible-only responses', () => {
  const text = 'Coffee ' + ISSUE_73_HIDDEN + 'beans and cafe\u0301.'
  const p = pageParts(text, 'en', new Map())
  assert.equal(literal(p)[0], 'Coffee beans and café.')
  assert.equal(sanitizeTranslationInput(literal(p)[0]), literal(p)[0])
  assert.throws(() => pageOutput(text, ISSUE_73_HIDDEN))
  assert.throws(() => pageOutput(text, '<|plamo:tag|>not text'))
})

it('preserves inner newlines and emoji and removes PFML tails, PUA and control runs', () => {
  const text = '[01] Upstairs\n[02] Downstairs'
  const source = pageParts(text, 'en', new Map())
  assert.equal(literal(source)[0], text)
  const output = '  [01] 樓上\u0002\u202e\r\n[02] 樓下\u200b\ue123 👨‍👩‍👦'
  for (const marker of ['<|plamo:tag|>', '<|plamo:bos|>']) {
    assert.equal(pageOutput(text, output + marker + 'ignored'), '[01] 樓上\n[02] 樓下 👨‍👩‍👦')
    assert.equal(cleanModelOutput(output), pageOutput(text, output + marker))
  }
})

it('keeps an explicit user term even if it overlaps a built-in term', () => {
  const text = 'They bought a new ticket.'
  const custom = [{ source: 'ticket', target: '入場券' }]
  const p = buildPlamo3Parts(text, 'en', 'zh', custom, { pagePrompt: true, pageHeading: 'The show is sold out.' })
  assert.deepEqual(literal(p), ['ticket', '入場券', text, 'zh-hant'])
})
