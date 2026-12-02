const sampleRate = 16_000
const maximumSamples = sampleRate * 12
const timeoutDuringLoad = 90_000
const timeoutDuringRecognition = 20_000

const abortError = () => new DOMException('語音辨識已停止。', 'AbortError')

/** Load the Japanese speech model in a dedicated worker. Input is 16 kHz mono PCM. */
export function createSpeechRecognizer({ onProgress, signal, modelProfile } = {}) {
  if (signal?.aborted) return Promise.reject(signal.reason ?? abortError())

  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./speech-worker.mjs?v=22', import.meta.url), { type: 'module' })
    let closed = false
    let failure
    let pending
    let requestId = 0
    let lifetimeTimer

    function close(reason = abortError()) {
      if (closed) return
      closed = true
      failure = reason
      clearTimeout(lifetimeTimer)
      signal?.removeEventListener('abort', onAbort)
      worker.terminate()
      reject(reason)
      pending?.reject(reason)
      pending = undefined
    }

    const onAbort = () => close(signal.reason ?? abortError())

    function waitForLoad() {
      clearTimeout(lifetimeTimer)
      lifetimeTimer = setTimeout(() => {
        close(new Error('語音模型準備逾時。請確認網路後重試。'))
      }, modelProfile ? 900_000 : timeoutDuringLoad)
    }

    async function recognize(audio) {
      if (closed) throw failure
      if (!(audio instanceof Float32Array) || audio.length > maximumSamples) {
        throw new TypeError('語音辨識需要 16 kHz 單聲道音訊，每段最多 12 秒。')
      }
      if (audio.length < sampleRate / 4) return ''
      if (pending) throw new Error('上一段語音尚未辨識完成。')
      // Transfer owned data. The recorder can continue to use its input buffer.
      const copied = audio.slice()
      return new Promise((resolveResult, rejectResult) => {
        const id = ++requestId
        pending = { id, resolve: resolveResult, reject: rejectResult }
        lifetimeTimer = setTimeout(() => {
          close(new Error('語音辨識逾時。請重新開啟收音。'))
        }, timeoutDuringRecognition)
        try {
          worker.postMessage({ type: 'recognize', id, audio: copied }, [copied.buffer])
        } catch (error) {
          close(error)
        }
      })
    }

    signal?.addEventListener('abort', onAbort, { once: true })
    worker.addEventListener('error', () => close(new Error('無法執行瀏覽器語音辨識。')))
    worker.addEventListener('messageerror', () => close(new Error('無法讀取語音辨識結果。')))
    worker.addEventListener('message', ({ data }) => {
      if (closed) return
      if (data.type === 'progress') {
        waitForLoad()
        onProgress?.(data.progress)
      } else if (data.type === 'ready') {
        clearTimeout(lifetimeTimer)
        resolve({ recognize, dispose: close })
        onProgress?.({ status: 'ready' })
      } else if (data.type === 'error') {
        close(new Error(data.error))
      } else if (data.type === 'result' && pending && pending.id === data.id) {
        clearTimeout(lifetimeTimer)
        const request = pending
        pending = undefined
        if (data.error) request.reject(new Error(data.error))
        else request.resolve(data.text)
      }
    })
    waitForLoad()
    try {
      worker.postMessage({ type: 'load', modelProfile })
    } catch (error) {
      close(error)
    }
  })
}
