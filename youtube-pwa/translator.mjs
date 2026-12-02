const abortError = () => new DOMException('翻譯已停止。', 'AbortError')
const initializationTimeout = 90_000

/** Load the browser-only model on demand and keep inference outside the playback thread. */
export function createTranslator({ onProgress, signal, modelProfile } = {}) {
  if (signal?.aborted) return Promise.reject(signal.reason ?? abortError())

  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./translation-worker.mjs?v=22', import.meta.url), { type: 'module' })
    let closed = false
    let requestId = 0
    let loadingTimer
    const requests = new Map()

    function close(error = abortError()) {
      if (closed) return
      closed = true
      clearTimeout(loadingTimer)
      signal?.removeEventListener('abort', onAbort)
      worker.terminate()
      reject(error)
      for (const request of requests.values()) request.reject(error)
      requests.clear()
    }

    const onAbort = () => close(signal.reason ?? abortError())

    function waitForModel() {
      clearTimeout(loadingTimer)
      loadingTimer = setTimeout(() => {
        close(new Error('模型準備逾時。請檢查網路，或關閉其他 Safari 分頁後重試。'))
      }, modelProfile ? 900_000 : initializationTimeout)
    }

    function translate(text, target) {
      if (closed) return Promise.reject(abortError())
      const source = text.trim()
      if (!source) return Promise.resolve('')
      if (source.length > 1_000) return Promise.reject(new Error('單則字幕超過翻譯長度上限。'))
      if (requests.size) return Promise.reject(new Error('上一則字幕尚未翻譯完成。'))
      return new Promise((resolve, reject) => {
        const id = ++requestId
        requests.set(id, { resolve, reject })
        worker.postMessage({ type: 'translate', id, text: source, target })
      })
    }

    signal?.addEventListener('abort', onAbort, { once: true })
    worker.addEventListener('error', () => close(new Error('無法啟動瀏覽器翻譯引擎。')))
    worker.addEventListener('messageerror', () => close(new Error('翻譯引擎回應無法讀取。')))
    worker.addEventListener('message', ({ data }) => {
      if (data.type === 'progress') {
        waitForModel()
        onProgress?.(data.progress)
      } else if (data.type === 'ready') {
        clearTimeout(loadingTimer)
        resolve({ translate, engine: data.engine, dispose: close })
      } else if (data.type === 'error') {
        close(new Error(data.error))
      } else if (data.type === 'result') {
        const request = requests.get(data.id)
        if (!request) return
        requests.delete(data.id)
        if (data.error) request.reject(new Error(data.error))
        else request.resolve(data.text)
      }
    })
    waitForModel()
    worker.postMessage({ type: 'load', modelProfile })
  })
}
