import { prepareModelCache } from './model-cache.mjs'

const runtimeRoot = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0-dev.20250409-89f8206ba4/dist/'
const runtime = {
  mjs: runtimeRoot + 'ort-wasm-simd-threaded.mjs',
  wasm: runtimeRoot + 'ort-wasm-simd-threaded.wasm'
}
const models = [
  { id: 'Xenova/opus-mt-ja-en', revision: '1a906cfaaf7c8f4193f67f5885c082aa6dbd9d16', stage: 'ja-en' },
  { id: 'Xenova/opus-mt-en-zh', revision: '046f55aec303cdee3e0318604406d4df20f1e8ea', stage: 'en-zh' }
]
const weights = new Set(['onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'])
const superChat = /スーパーチャット|スパチャ/g
const translatedSuperChat = /YouTube\s*(?:Supermp|Sump|超級音響)|(?:YouTube\s*)?(?:Super[\s-]*Chat|超級聊天(?:室)?)/gi
const superChatThanks = /^(?:スーパーチャット|スパチャ)(?:を)?\s*ありがとう(?:ございます)?(?:[。！!、,]\s*|$)/

let translateCaption
let japaneseToEnglish
let englishToChinese
let toTraditionalChinese

function loadModel(pipeline, { id, revision, stage }) {
  const loaded = new Set()
  return pipeline('translation', id, {
    dtype: 'q8',
    device: 'wasm',
    revision,
    progress_callback(progress) {
      if (loaded.size === weights.size) return
      self.postMessage({ type: 'progress', progress: { ...progress, stage } })
      if (weights.has(progress.file) &&
          (progress.status === 'done' || (progress.status === 'progress' && progress.progress >= 100))) {
        loaded.add(progress.file)
        if (loaded.size === weights.size) {
          self.postMessage({ type: 'progress', progress: { status: 'initializing', stage } })
        }
      }
    }
  })
}

self.addEventListener('message', async ({ data }) => {
  if (data.type === 'load') {
    try {
      self.postMessage({ type: 'progress', progress: { status: 'runtime' } })
      if (['haas-plamo', 'plamo-compact'].includes(data.modelProfile)) {
        const compact = data.modelProfile === 'plamo-compact'
        const { loadPlamo } = await import('./plamo-browser.mjs?v=20')
        translateCaption = await loadPlamo(progress => self.postMessage({ type: 'progress', progress }), compact)
        self.postMessage({ type: 'ready', engine: compact ? 'PLaMo 3 Translate 0.8B Q2_K' : 'PLaMo 3 Translate 0.8B Q4_K_M' })
        return
      }
      const [{ env, pipeline }, { default: OpenCC }] = await Promise.all([
        import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js'),
        import('https://cdn.jsdelivr.net/npm/opencc-js@1.4.2/dist/esm/cn2t.js')
      ])
      env.allowLocalModels = false
      // A single Wasm thread avoids isolation headers that can break third-party embeds.
      // The Web Worker already keeps inference away from the video and UI thread.
      env.backends.onnx.wasm.numThreads = 1
      env.backends.onnx.wasm.wasmPaths = runtime

      await prepareModelCache(env, models, weights, ({ stage }, progress) => {
        self.postMessage({ type: 'progress', progress: { ...progress, stage } })
      })
      toTraditionalChinese = OpenCC.Converter({ from: 'cn', to: 'twp' })
      // Serial setup limits simultaneous ONNX temporary buffers on mobile.
      japaneseToEnglish = await loadModel(pipeline, models[0])
      englishToChinese = await loadModel(pipeline, models[1])
      self.postMessage({ type: 'ready', engine: 'OPUS-MT 日 → 英 → 中 q8 · WASM · OpenCC' })
    } catch (error) {
      console.error('VocaLume model initialization failed', error)
      self.postMessage({ type: 'error', error: error?.message?.startsWith('PLaMo「') ? error.message : '無法載入手機翻譯模型。請檢查網路與可用記憶體後再試。' })
    }
    return
  }

  if (data.type !== 'translate' || (!englishToChinese && !translateCaption)) return
  try {
    const target = data.target ?? 'zh-hant'
    if (!['zh-hant', 'zh-hans', 'en', 'ko'].includes(target)) throw new Error('Unsupported caption language')
    const thanks = target === 'zh-hant' && superChatThanks.exec(data.text)
    const rest = thanks ? data.text.slice(thanks[0].length).trim() : data.text
    const prefix = thanks ? '謝謝你的超級留言。' : ''
    if (!rest) {
      self.postMessage({ type: 'result', id: data.id, text: prefix })
      return
    }
    if (translateCaption) {
      const text = await translateCaption(rest, target)
      self.postMessage({ type: 'result', id: data.id, text: prefix + text })
      return
    }
    const source = rest.replace(superChat, ' YouTube Super Chat ')
    const options = { num_beams: 1, max_new_tokens: 96 }
    const [intermediate] = await japaneseToEnglish(source, options)
    if (!intermediate?.translation_text?.trim()) throw new Error('Empty intermediate model output')
    if (target === 'en') {
      self.postMessage({ type: 'result', id: data.id, text: intermediate.translation_text.trim() })
      return
    }
    if (target === 'ko') throw new Error('Korean requires PLaMo')
    const [result] = await englishToChinese(intermediate.translation_text, options)
    const text = result?.translation_text?.trim()
    if (!text) throw new Error('Empty model output')
    const traditional = target === 'zh-hans' ? text : toTraditionalChinese(text)
    self.postMessage({
      type: 'result',
      id: data.id,
      text: prefix + (source !== rest ? traditional.replace(translatedSuperChat, '超級留言') : traditional)
    })
  } catch {
    self.postMessage({ type: 'result', id: data.id, error: '這則字幕翻譯失敗。' })
  }
})
