/** AudioContext with setSinkId support (Chrome/Electron) */
interface AudioContextWithSink extends AudioContext {
  setSinkId(sinkId: string): Promise<void>
}

/**
 * Play synthesized speech via Web Audio, optionally on a chosen output device
 * (for example BlackHole, so a meeting app hears it as a microphone).
 * Resolves when playback ends.
 */
export async function playTtsAudio(
  audioData: Float32Array,
  sampleRate: number,
  volume: number,
  outputDeviceId: string,
  signal?: AbortSignal
): Promise<void> {
  const samples = audioData.buffer instanceof ArrayBuffer
    ? audioData as Float32Array<ArrayBuffer> : Float32Array.from(audioData)
  if (samples.length === 0) return

  const audioCtx = new AudioContext({ sampleRate })
  try {
    // If the selected device is gone, leave the reply silent.
    if (outputDeviceId) {
      if (!('setSinkId' in audioCtx)) throw new Error('Specific audio output devices are not supported')
      await (audioCtx as AudioContextWithSink).setSinkId(outputDeviceId)
    }
    if (audioCtx.state === 'suspended') await audioCtx.resume()
    if (signal?.aborted) return
    const buffer = audioCtx.createBuffer(1, samples.length, sampleRate)
    buffer.copyToChannel(samples, 0)

    const source = audioCtx.createBufferSource()
    source.buffer = buffer
    const gainNode = audioCtx.createGain()
    gainNode.gain.value = volume
    source.connect(gainNode)
    gainNode.connect(audioCtx.destination)

    await new Promise<void>(resolve => {
      const stop = (): void => source.stop()
      signal?.addEventListener('abort', stop, { once: true })
      source.onended = (): void => { signal?.removeEventListener('abort', stop); resolve() }
      source.start()
    })
  } finally {
    await audioCtx.close().catch(() => undefined)
  }
}
