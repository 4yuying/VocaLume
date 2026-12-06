/** PLaMo 3 caption history: before/after on the frozen text corpora.
 *
 * Runs the production prompt builder and pre/post-processing (contraction
 * expansion, name markers, PLaMo terms, fidelity finishing, restore and
 * validation) on one model and context, alternating the order per item.
 * "before" sends no history, which is byte-identical to the prompt used before
 * caption history existed; "after" sends earlier caption pairs.
 *
 *   BENCH_MODE=context  items with an authored previous line (benefit)
 *   BENCH_MODE=stream   unrelated preceding corpus lines as history (leakage)
 *
 * Text only: no audio, recognition, IPC or UI. Automatic checks are necessary
 * conditions written with each set, not a quality score; read the outputs.
 *
 * From desktop-app/:
 *   npx esbuild scripts/benchmark-plamo3-history.ts --bundle --platform=node --format=esm \
 *     --external:node-llama-cpp --outfile=node_modules/.cache/benchmark-plamo3-history.mjs
 *   BENCH_MODE=stream node node_modules/.cache/benchmark-plamo3-history.mjs
 */
import { getLlama, LlamaCompletion } from 'node-llama-cpp'
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildPlamo3Prompt, plamoTraditionalCaptionTerms } from '../src/main/plamo-3-prompt'
import { finishJaZhTranslation } from '../src/engines/translator/ja-zh-fidelity'
import { finishZhJaTranslation } from '../src/engines/translator/zh-ja-fidelity'
import { expandJapaneseContractions } from '../src/engines/translator/ja-zh-short'
import { macInferenceThreads } from '../src/engines/inference-resources'
import { normalizeGreetingSource } from '../../extension/streamer-vocabulary.mjs'
import { protectNames } from '../../extension/translation-guards.mjs'
import { validateTranslation } from '../../extension/translation-policy.mjs'

const env = process.env
const ROOT = resolve(env.VOCALUME_ROOT ?? join(process.cwd(), '..'))
const MODEL = env.PLAMO_MODEL ?? join(homedir(), 'Library/Application Support/live-translate/models/gguf/plamo-3-translate-0.8b-Q4_K_M.gguf')
const OUT = env.BENCH_OUT ?? 'plamo3-history.json'
const MODE = env.BENCH_MODE === 'stream' ? 'stream' : 'context'

type Segment = { source: string; translated: string }
interface Item {
  set: string; id: string; from: string; to: string; text: string; previous?: string
  mustContain?: string[]; mustNotContain?: string[]; must?: string[]; mustNot?: string[]
  reference?: string; intent?: string
}

const load = (path: string) => JSON.parse(readFileSync(join(ROOT, 'extension/tests', path), 'utf8'))

function corpus(): Item[] {
  const items: Item[] = []
  for (const [set, file] of [['holdout', 'corpus/translation-holdout.json'], ['holdout2', 'corpus/translation-holdout-2.json']]) {
    for (const row of load(file)) items.push({ set, id: row.id, from: 'ja', to: 'zh', text: row.ja, mustContain: row.mustContain, mustNotContain: row.mustNotContain, reference: row.zh, intent: row.intent })
  }
  const quality = load('fixtures/product-quality-v1.json')
  for (const row of quality.audio) items.push({ set: 'pq-audio', id: row.id, from: row.from, to: row.to, text: row.text, must: row.must, mustNot: row.mustNot, intent: row.meaning })
  for (const row of quality.context) items.push({ set: 'pq-context', id: row.id, from: row.from, to: row.to, text: row.text, previous: row.previous, must: row.must, mustNot: row.mustNot, intent: row.meaning })
  for (const row of load('fixtures/ja-caption-context-4.5.1.json')) items.push({ set: 'caption-context', id: row.id, from: row.from, to: row.to, text: row.text, previous: row.previous })
  for (const row of load('fixtures/tense-4.5.4.json')) items.push({ set: 'tense', id: row.id, from: row.from, to: row.to, text: row.text, intent: row.intent })
  for (const row of load('fixtures/names-language-4.5.6.json').cases) items.push({ set: 'names', id: row.id, from: row.from, to: row.to, text: row.text, must: row.must, mustNot: row.mustNot })
  const defaults = MODE === 'stream' ? ['holdout', 'holdout2', 'pq-audio', 'names', 'tense'] : ['pq-context', 'caption-context']
  const sets = env.BENCH_SETS?.split(',') ?? defaults
  return items.filter(item => sets.includes(item.set))
}

function score(item: Item, output: string): { pass: boolean; failures: string[] } | undefined {
  if (!item.mustContain && !item.mustNotContain && !item.must && !item.mustNot) return undefined
  const failures: string[] = []
  for (const term of item.mustContain ?? []) if (!output.includes(term)) failures.push(`missing:${term}`)
  for (const term of item.mustNotContain ?? []) if (output.includes(term)) failures.push(`forbidden:${term}`)
  for (const pattern of item.must ?? []) if (!new RegExp(pattern, 'u').test(output)) failures.push(`missing:/${pattern}/`)
  for (const pattern of item.mustNot ?? []) if (new RegExp(pattern, 'u').test(output)) failures.push(`forbidden:/${pattern}/`)
  return { pass: failures.length === 0, failures }
}

const finish = (source: string, from: string, to: string, response: string): string =>
  from === 'ja' && to === 'zh' ? finishJaZhTranslation(source, response)
    : from === 'zh' && to === 'ja' ? finishZhJaTranslation(source, response) : response.trim()

function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0
  const mean = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length)
  return { n: sorted.length, mean: Math.round(mean), p50: Math.round(at(0.5)), p95: Math.round(at(0.95)), max: Math.round(sorted.at(-1) ?? 0) }
}

async function main(): Promise<void> {
  const threads = macInferenceThreads().llama
  const llama = await getLlama({ gpu: 'auto', maxThreads: threads })
  const model = await llama.loadModel({ modelPath: MODEL })
  // Production default (slmKvCacheQuant): flash attention with a Q8_0 KV cache.
  const context = await model.createContext({
    contextSize: 2048, threads, sequences: 2, flashAttention: true,
    experimentalKvCacheKeyType: 'Q8_0', experimentalKvCacheValueType: 'Q8_0'
  })
  const stop = [model.tokenize('<|plamo:tag|>', true), model.tokenize('<|plamo:bos|>', true)]
  const runners = (['before', 'after'] as const).map(name => {
    const sequence = context.getSequence()
    return { name, sequence, completion: new LlamaCompletion({ contextSequence: sequence }) }
  })

  async function translate(runner: typeof runners[number], item: Item, history: Segment[]) {
    let text = item.text
    const terms = plamoTraditionalCaptionTerms(text, item.from, item.to)
    if (item.from === 'ja' && item.to === 'zh') text = expandJapaneseContractions(normalizeGreetingSource(text))
    const guarded = protectNames(text, terms.length ? terms : undefined, [])
    const prompt = await buildPlamo3Prompt(guarded.text, item.from, item.to, undefined, { history })
    const evaluatedBefore = runner.sequence.tokenMeter.usedInputTokens
    const started = performance.now()
    const result = await runner.completion.generateCompletionWithMeta(prompt, {
      temperature: 0, maxTokens: Math.min(512, Math.max(64, guarded.text.length * 4 + 32)), customStopTriggers: stop
    })
    const ms = Math.round(performance.now() - started)
    let output: string, error: string | undefined
    try {
      output = validateTranslation(guarded.restore(finish(guarded.text, item.from, item.to, result.response)), `${item.from}-${item.to}`, text, undefined)
    } catch (failure) { error = String(failure); output = result.response.trim() }
    return { output, error, ms, evaluatedTokens: runner.sequence.tokenMeter.usedInputTokens - evaluatedBefore, check: score(item, output) }
  }

  const warm: Item = { set: 'warm', id: 'warm', from: 'ja', to: 'ko', text: 'こんばんは。' }
  for (const runner of runners) await translate(runner, warm, [])

  const rows: Array<Record<string, unknown> & { before: any; after: any; set: string }> = []
  const previousTranslation = new Map<string, string>()
  const stream: Array<Segment & { from: string; to: string }> = []
  for (const [index, item] of corpus().entries()) {
    let history: Segment[] = []
    if (MODE === 'context' && item.previous) {
      // The ContextBuffer holds the previous final with its own translation.
      let translated = previousTranslation.get(item.previous)
      if (translated === undefined) {
        translated = (await translate(runners[1], { ...item, text: item.previous }, [])).output
        previousTranslation.set(item.previous, translated)
      }
      history = [{ source: item.previous, translated }]
    } else if (MODE === 'stream') {
      history = stream.filter(line => line.from === item.from && line.to === item.to).slice(-3)
    }
    const row: any = { set: item.set, id: item.id, from: item.from, to: item.to, text: item.text, previous: item.previous, reference: item.reference, intent: item.intent }
    for (const runner of index % 2 === 0 ? runners : [...runners].reverse()) {
      row[runner.name] = await translate(runner, item, runner.name === 'after' ? history : [])
    }
    if (MODE === 'stream' && !row.after.error) stream.push({ source: item.text, translated: row.after.output, from: item.from, to: item.to })
    rows.push(row)
    const mark = (value: any) => value.check ? (value.check.pass ? ' ✓' : ' ✗') : ''
    console.error(`${item.set}/${item.id}: before=${row.before.output}${mark(row.before)} | after=${row.after.output}${mark(row.after)}`)
  }

  const summary: Record<string, unknown> = { mode: MODE, model: MODEL, backend: llama.gpu, gpuLayers: model.gpuLayers }
  for (const variant of ['before', 'after'] as const) {
    const checked = rows.filter(row => row[variant].check)
    summary[variant] = {
      checksPassed: `${checked.filter(row => row[variant].check.pass).length}/${checked.length}`,
      validationErrors: rows.filter(row => row[variant].error).length,
      latencyMs: stats(rows.map(row => row[variant].ms)),
      evaluatedTokens: stats(rows.map(row => row[variant].evaluatedTokens))
    }
  }
  summary.changedOutputs = `${rows.filter(row => row.before.output !== row.after.output).length}/${rows.length}`
  console.log(JSON.stringify(summary, null, 1))
  writeFileSync(OUT, JSON.stringify({ summary, rows }, null, 1))
  await context.dispose(); await model.dispose(); await llama.dispose()
}

main().catch(error => { console.error(error); process.exit(1) })
