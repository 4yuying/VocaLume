import { prepareModelCache } from './model-cache.mjs'

const runtimeRoot = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0-dev.20250409-89f8206ba4/dist/'
const runtime = {
  mjs: runtimeRoot + 'ort-wasm-simd-threaded.mjs',
  wasm: runtimeRoot + 'ort-wasm-simd-threaded.wasm'
}
const model = 'Xenova/whisper-tiny'
const revision = '5332fcc35e32a33b86612b9a57a89be7906102b1'
const weights = new Set(['onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'])

let haasRecognize
let transcriber

function progress(entry) {
  self.postMessage({ type: 'progress', progress: entry })
}

function hasQuietAudio(audio) {
  let squareSum = 0
  for (const sample of audio) squareSum += sample * sample
  return squareSum < audio.length * 0.00000144
}

self.addEventListener('message', async ({ data }) => {
  if (data.type === 'load') {
    try {
      progress({ status: 'runtime' })
      if (['haas-plamo', 'haas-compact'].includes(data.modelProfile)) {
        const { loadHaas } = await import('./haas-browser.mjs?v=17')
        haasRecognize = await loadHaas(progress, data.modelProfile === 'haas-compact')
        self.postMessage({ type: 'ready' })
        return
      }
      const { env, pipeline } = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js')
      env.allowLocalModels = false
      env.backends.onnx.wasm.numThreads = 1
      env.backends.onnx.wasm.wasmPaths = runtime

      await prepareModelCache(env, [{ id: model, revision, extraFiles: ['preprocessor_config.json'] }], weights,
        (_model, entry) => progress(entry))
      const loaded = new Set()
      transcriber = await pipeline('automatic-speech-recognition', model, {
        device: 'wasm',
        dtype: 'q8',
        revision,
        progress_callback(entry) {
          if (loaded.size === weights.size) return
          progress(entry)
          if (weights.has(entry.file) &&
              (entry.status === 'done' || (entry.status === 'progress' && entry.progress >= 100))) {
            loaded.add(entry.file)
            if (loaded.size === weights.size) progress({ status: 'initializing' })
          }
        }
      })
      self.postMessage({ type: 'ready' })
    } catch (error) {
      console.error('VocaLume speech model initialization failed', error)
      self.postMessage({ type: 'error', error: '無法啟動日文辨識模型。請確認網路或關閉其他 Safari 分頁後重試。' })
    }
    return
  }

  if (data.type !== 'recognize' || (!transcriber && !haasRecognize)) return
  try {
    let text = ''
    if (!hasQuietAudio(data.audio)) {
      if (haasRecognize) {
        text = haasRecognize(data.audio)
      } else {
        const output = await transcriber(data.audio, {
          language: 'ja',
          task: 'transcribe',
          return_timestamps: false,
          num_beams: 1,
          max_new_tokens: Math.min(96, Math.ceil(data.audio.length / 16_000 * 14) + 16)
        })
        text = output.text.trim()
      }
      // Ignore empty punctuation and Whisper's bracketed sound descriptions.
      if (/^(?:[\s\p{P}]|\[[^\]]*\]|【[^】]*】|（[^）]*）)*$/u.test(text)) text = ''
    }
    self.postMessage({ type: 'result', id: data.id, text })
  } catch {
    self.postMessage({ type: 'result', id: data.id, error: '這段日文語音無法辨識。' })
  }
})
