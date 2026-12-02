const captureConstraints = {
  channelCount: 1,
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false
}

function microphoneError(error) {
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
    return new Error('無法使用麥克風。請在 Safari 的網站設定允許收音。')
  }
  if (error?.name === 'NotFoundError') return new Error('找不到可用的麥克風。')
  if (error?.name === 'NotReadableError') return new Error('麥克風暫時無法使用，請關閉其他正在收音的 App 後重試。')
  return error
}

export async function createMicrophone({ onAudio, onLevel, onError, signal } = {}) {
  if (typeof onAudio !== 'function') throw new TypeError('Specify an audio callback.')
  if (signal?.aborted) throw signal.reason
  if (!globalThis.isSecureContext) throw new Error('手機收音需要受信任的 HTTPS 網址。')
  if (document.hidden) throw new Error('請在前景開啟 VocaLume 再開始收音。')
  const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext
  if (!navigator.mediaDevices?.getUserMedia || !AudioContext || !globalThis.AudioWorkletNode) {
    throw new Error('這個瀏覽器無法在網頁中收音。請使用新版 Safari。')
  }

  const context = new AudioContext({ latencyHint: 'interactive' })
  let stream
  let source
  let worklet
  let silentOutput
  let cancelStartup
  let stopped = false
  const cancelled = new Promise((_, reject) => { cancelStartup = reject })
  void cancelled.catch(() => {})

  function stop(reason = new DOMException('收音已停止。', 'AbortError')) {
    if (stopped) return
    stopped = true
    cancelStartup?.(reason)
    signal?.removeEventListener('abort', abort)
    document.removeEventListener('visibilitychange', checkVisibility)
    globalThis.removeEventListener('pagehide', leavePage)
    context.removeEventListener('statechange', checkContext)
    for (const track of stream?.getTracks() ?? []) {
      track.removeEventListener('ended', lostMicrophone)
      track.stop()
    }
    source?.disconnect()
    if (worklet) {
      worklet.onprocessorerror = null
      worklet.port.onmessage = null
      worklet.port.close()
      worklet.disconnect()
    }
    silentOutput?.disconnect()
    if (context.state !== 'closed') void context.close().catch(() => {})
  }

  function abort() { stop(signal.reason) }

  function fail(error) {
    if (stopped) return
    const starting = Boolean(cancelStartup)
    stop(error)
    if (!starting) onError?.(error)
  }

  function leavePage() { fail(new Error('頁面切到背景，已停止收音。')) }

  function checkVisibility() {
    if (document.hidden) leavePage()
  }

  function lostMicrophone() { fail(new Error('麥克風已中斷。')) }

  function checkContext() {
    if (context.state === 'interrupted' || context.state === 'closed') lostMicrophone()
  }

  try {
    if (!context.audioWorklet) throw new Error('這個瀏覽器無法處理即時收音。請使用新版 Safari。')
    signal?.addEventListener('abort', abort, { once: true })
    document.addEventListener('visibilitychange', checkVisibility)
    globalThis.addEventListener('pagehide', leavePage)

    // Start both operations directly in the click handler for Safari's user gesture.
    const resume = context.resume()
    const open = navigator.mediaDevices.getUserMedia({ video: false, audio: captureConstraints }).then(input => {
      if (stopped) {
        for (const track of input.getTracks()) track.stop()
      } else {
        stream = input
      }
    })
    const configure = context.audioWorklet.addModule(new URL('./mic-audio-worklet.js?v=22', import.meta.url))
    const connect = Promise.all([open, configure]).then(() => {
      if (stopped) return
      const tracks = stream.getAudioTracks().filter(track => track.readyState === 'live')
      if (!tracks.length) throw new Error('麥克風已中斷。')
      for (const track of tracks) track.addEventListener('ended', lostMicrophone, { once: true })
      context.addEventListener('statechange', checkContext)

      source = context.createMediaStreamSource(stream)
      worklet = new AudioWorkletNode(context, 'vocalume-microphone', { outputChannelCount: [1] })
      worklet.onprocessorerror = () => fail(new Error('收音處理中斷。請重新開始。'))
      worklet.port.onmessage = ({ data }) => {
        if (stopped) return
        if (Number.isFinite(data?.rms)) {
          onLevel?.(data.rms)
          return
        }
        if (!(data?.pcm instanceof Float32Array)) return
        const elapsed = Math.max(0, context.currentTime - data.audioTime)
        onAudio(data.pcm, {
          capturedAt: performance.now() - elapsed * 1000,
          durationMs: data.pcm.length / 16
        })
      }

      // Keep the graph running without routing microphone audio back to the speaker.
      silentOutput = context.createGain()
      silentOutput.gain.value = 0
      source.connect(worklet).connect(silentOutput).connect(context.destination)
    })
    await Promise.race([Promise.all([resume, connect]), cancelled])
    cancelStartup = undefined
    return { stop: () => stop() }
  } catch (error) {
    stop(error)
    throw microphoneError(error)
  }
}
