import { createPlamoTokenizer, plamoTraditionalPrompt } from './plamo-tokenizer.mjs'
import { plamoURL, plamoCompactURL, savedModel } from './haas-plamo-models.mjs?v=17'

const distribution = 'https://cdn.jsdelivr.net/npm/@wllama/wllama@4.0.0/esm/'
const stop = ['<|plamo:tag|>', '<|plamo:bos|>']

export async function loadPlamo(report, compact) {
  let step = '讀取翻譯引擎'
  let tokenizer
  let runtime
  try {
    const { Wllama } = await import(distribution + 'index.min.js')
    step = '讀取詞彙檔'
    const vocabulary = await fetch(new URL('./plamo-tokenizer-v1.jsonl', import.meta.url))
    if (!vocabulary.ok) throw new Error(`HTTP ${vocabulary.status}`)
    const vocabularyText = await vocabulary.text()
    if (!vocabularyText.startsWith('["<|plamo:unk|>"')) throw new Error('詞彙檔格式不符')
    step = '讀取模型檔'
    const model = await savedModel(compact ? plamoCompactURL : plamoURL, report)
    step = '初始化詞彙'
    tokenizer = createPlamoTokenizer(vocabularyText)
    step = '初始化翻譯引擎'
    runtime = new Wllama({ default: distribution + 'wasm/wllama.wasm' })
    runtime.setCompat('default')
    await runtime.loadModel([model], { n_threads: 1, n_gpu_layers: 0, n_ctx: 512, n_batch: 32, n_ubatch: 32 })
  } catch (error) {
    const detail = String(error?.message || error).replace(/https?:\/\/\S+/g, '[URL]').slice(0, 240)
    throw new Error(`PLaMo「${step}」失敗：${detail}`)
  }

  return async (text, target) => {
    const prompt = plamoTraditionalPrompt(tokenizer, text, target)
    const maxTokens = Math.min(96, 512 - prompt.length)
    if (maxTokens < 8) throw new Error('Caption exceeds the model context')
    const { choices } = await runtime.createCompletion({ prompt, temperature: 0, max_tokens: maxTokens, stop })
    const result = choices[0]?.text?.trim()
    if (!result || result.includes('\uFFFD')) throw new Error('Invalid PLaMo translation')
    return result
  }
}
