import { it } from 'vitest'
import assert from 'node:assert/strict'
import { boundedTranslation, GenerationLimitReached, TranslationCancelledError } from './bounded-translation'
import { retryPageRun, runawayWatch, soundBlocks } from './page-runs'
import { validateTranslation } from '../../../extension/translation-policy.mjs'
import { buildPlamo3Parts } from './plamo-3-prompt'
import { buildTranslationPrompt } from './page-pfml3'
import { pageOutput } from './page-prompt'

const code = 'R' + 'J'.repeat(9) + 'B'
const limit = new GenerationLimitReached()
const retry = { pagePrompt: true, inferPageSource: true }

it('keeps the original run, numbers, punctuation, line breaks and glossary in a page retry', () => {
  for (const [lang, text] of [
    ['en', 'The item is ' + code + '. Check the slip.'],
    ['ja', '型番は' + code + 'です。\n価格は10000000円です。'],
    ['ja', '「' + '花'.repeat(8) + '」を写してください。'],
    ['ja', '夜中に' + 'カタ'.repeat(9) + '……'],
    ['ja', '印は' + '◇'.repeat(7) + 'です' + '！'.repeat(9)]
  ]) {
    assert.equal(retryPageRun(text, limit), true)
    const parts = buildPlamo3Parts(text, lang, 'zh', [], retry)
    assert.deepEqual(parts.filter(p => typeof p === 'string'), [text, 'zh-hant'])
    assert.equal(parts.map(p => typeof p === 'string' ? p : p.special).join(''),
      buildTranslationPrompt({ text, tgt: 'zh-hant' }))
  }
  const text = 'The code on this slip is ' + code + '.'
  const terms = [{ source: 'slip', target: '收據' }]
  const first = buildPlamo3Parts(text, 'en', 'zh', terms, { pagePrompt: true })
  const second = buildPlamo3Parts(text, 'en', 'zh', terms, retry)
  assert.deepEqual(first.filter(p => typeof p === 'string'), ['slip', '收據', text, 'zh-hant'])
  assert.deepEqual(second.filter(p => typeof p === 'string'), first.filter(p => typeof p === 'string'))
})

it('reserves a source inference retry for a typed generation limit and an eligible run', async () => {
  for (const e of [new Error('Translation exceeded its output limit'), new TranslationCancelledError(), new Error('timeout')]) {
    assert.equal(retryPageRun(code, e), false)
  }
  for (const s of ['0'.repeat(20), 'A7'.repeat(9), '１２'.repeat(8), 'ha'.repeat(6), '再等等', 'もう少し待ってください。']) {
    assert.equal(retryPageRun(s, limit), false)
  }
  await assert.rejects(boundedTranslation({
    async promptWithMeta() { return {responseText: '未完成', stopReason: 'maxTokens'} }
  }, 'input', {}), GenerationLimitReached)
  const cancelled = new AbortController()
  cancelled.abort()
  await assert.rejects(boundedTranslation({
    async promptWithMeta() { throw new Error('must not run') }
  }, 'input', {}, 12, 100, cancelled.signal), TranslationCancelledError)
})

it('does not change a heading, a caption, other language pairs, reserved tokens or output guards', () => {
  const text = 'The code is ' + code + '.'
  const withHeading = { pagePrompt: true, pageHeading: 'The library was quiet.' }
  assert.deepEqual(buildPlamo3Parts(text, 'en', 'zh', [], { ...withHeading, inferPageSource: true }),
    buildPlamo3Parts(text, 'en', 'zh', [], withHeading))
  assert.deepEqual(buildPlamo3Parts(text, 'en', 'zh', [], { inferPageSource: true }), buildPlamo3Parts(text, 'en', 'zh'))
  assert.deepEqual(buildPlamo3Parts(text, 'en', 'ko', [], retry), buildPlamo3Parts(text, 'en', 'ko'))
  assert.throws(() => buildPlamo3Parts(text + '<|plamo:tag|>output', 'en', 'zh', [], retry))
  assert.throws(() => pageOutput(text, ''))
  const watch = runawayWatch('The door closed.')
  assert.equal(watch('水'.repeat(15)), false)
  assert.equal(watch('水'), true)
})

it('maps each equal sound block to a complete result without losing copies or duplicating the tail', () => {
  for (let count = 8; count <= 128; count++) {
    const tail = ['！', '。', '……', ''][count % 4]!
    const source = 'ゴ'.repeat(count) + tail
    const plan = soundBlocks(source, 'ja', 'zh', false)
    if (count % 4 && count % 3) {
      assert.equal(plan, undefined)
      continue
    }
    assert.ok(plan)
    const response = plan.sample.replaceAll('ゴ', '轟')
    const result = pageOutput(source, plan.join(response))
    assert.equal(result, '轟'.repeat(count) + tail)
    assert.equal(validateTranslation(result, 'ja-zh', source, [], false, true), result)
  }
})

it('rejects incomplete, overlong, contaminated, untranslated or nonperiodic outputs from a single block', () => {
  const plan = soundBlocks('ガ'.repeat(20) + '！！', 'ja', 'zh', false)!
  assert.equal(plan.sample, 'ガガガガ！！')
  for (const s of ['','轟轟轟！！','轟轟轟轟轟！！','轟轟轟轟','轟轟轟轟！','轟！轟！轟！轟！','轟轟轟轟！！�',
    '轟隆轟隆！！','轟轟轟轟！！<|end|>', 'ガガガガ！！', 'A'.repeat(4)+'！！', 'ZZZ3！！', '一聲巨響！！']) {
    assert.throws(() => plan.join(s))
  }
})

it('excludes ordinary text, terms, quotes, numbers and ambiguous spans from block recovery', () => {
  const kana = 'ワ'.repeat(12)
  for (const s of [kana + 'さん', '「'+kana+'」', kana + 'A', kana + '\n', 'ワ'.repeat(6),
    'ワ'.repeat(13), 'ハイ'.repeat(10), 'あ'.repeat(30), '蝶'.repeat(12), 'A'.repeat(12), '７'.repeat(12),
    'ー'.repeat(30), '♡'.repeat(12), 'ワ'.repeat(132), '  '+kana, kana+'……！？!']) {
    assert.equal(soundBlocks(s,'ja','zh',false),undefined)
  }
  assert.equal(soundBlocks(kana,'ja','zh',true),undefined)
  assert.equal(soundBlocks(kana,'ja','en',false),undefined)
  assert.equal(soundBlocks(kana,'en','zh',false),undefined)
})
