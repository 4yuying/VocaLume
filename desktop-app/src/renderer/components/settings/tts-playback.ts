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
  audioData: number[],
  sampleRate: number,
  volume: number,
  outputDeviceId: string
): Promise<void> {
  const samples = new Float32Array(audioData)
  if (samples.length === 0) return

  const audioCtx = new AudioContext({ sampleRate })
  // Route before starting so the first syllable reaches the chosen device
  if (outputDeviceId && 'setSinkId' in audioCtx) {
    await (audioCtx as AudioContextWithSink).setSinkId(outputDeviceId).catch((err: unknown) => {
      const e = err instanceof Error ? err : new Error(String(err))
      console.warn('[tts-playback] setSinkId failed, falling back to default device:', e.message)
    })
  }
  const buffer = audioCtx.createBuffer(1, samples.length, sampleRate)
  buffer.copyToChannel(samples, 0)

  const source = audioCtx.createBufferSource()
  source.buffer = buffer
  const gainNode = audioCtx.createGain()
  gainNode.gain.value = volume
  source.connect(gainNode)
  gainNode.connect(audioCtx.destination)

  await new Promise<void>(resolve => {
    source.onended = (): void => resolve()
    source.start()
  })
  await audioCtx.close().catch((err: unknown) => {
    const e = err instanceof Error ? err : new Error(String(err))
    console.warn('[tts-playback] AudioContext close failed:', e.message)
  })
}
