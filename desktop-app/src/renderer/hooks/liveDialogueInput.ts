import type { Model } from '@ricky0123/vad-web/dist/models'
import { Resampler } from '@ricky0123/vad-web/dist/resampler'
import { AudioCaptureStartError } from './captureAcquisition'

// The stream decoder can deliver seconds of PCM in a single batch. Do
// not put those samples through a second real-time playback clock. Pace
// bursts to leave time for preview feedback and subsequent captions.
export function dialogueInput(rate: number, model: Model,
  receive: (audio: Float32Array, probability: number, packetEnd: boolean) => void,
  end: (reason: string) => void, hasCaption: () => boolean) {
  const converter = new Resampler({ nativeSampleRate: rate, targetSampleRate: 16000, targetFrameSize: 512 })
  const frames: Float32Array[] = []
  let stopped = false, busy = false, ready = false, released = false
  let ending: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const release = () => {
    if (released) return
    released = true
    void model.release().catch(() => {})
  }
  const close = () => {
    stopped = true
    frames.length = 0
    clearTimeout(timer)
    if (!busy) release()
  }
  // Silero keeps recurrent state across frames. A loud instrumental intro
  // can mask low-level team chat for many seconds after the music cuts.
  // Reset only at a real silent break following a long non-speech run.
  // Packet delays never count as silence. No gain change or PCM is lost.
  let background = 0, quiet = 0
  const pump = async () => {
    if (stopped || !ready || busy) return
    busy = true
    try {
      while (!stopped && frames.length) {
        const start = performance.now()
        // One legacy VAD block, three independent Silero v5 frames.
        for (let i = 0; i < 3 && frames.length && !stopped; i++) {
          const frame = frames.shift()!
          if (!hasCaption()) {
            let energy = 0
            for (const x of frame) energy += x * x
            if (energy < frame.length * 1e-6) {
              quiet++
            } else {
              if (quiet >= 8 && background >= 125) {
                model.reset_state()
                background = 0
              }
              quiet = 0
            }
          }
          const { isSpeech } = await model.process(frame)
          if (!quiet) background = isSpeech >= .5 ? Math.max(0, background - 16) : Math.min(256, background + 1)
          if (!stopped) receive(frame, isSpeech, frames.length === 0)
        }
        if (frames.length && !stopped) {
          // Catch up faster on long HLS bursts, then leave room for the
          // word-boundary response at the end of the packet.
          const budget = !hasCaption() ? 16 : frames.length > 9 ? 28 : 40
          await new Promise(resolve => setTimeout(resolve, Math.max(0, budget - (performance.now() - start))))
        }
      }
      if (!stopped && ending !== undefined) timer = setTimeout(() => end(ending!), 1600)
    } catch {
      close()
      end('Live speech detection failed.')
    } finally {
      busy = false
      if (stopped) release()
    }
  }
  const push = (pcm: Float32Array) => {
    if (stopped || ending !== undefined) return
    if (frames.length * .032 + pcm.length / rate > 64) {
      close()
      end('Live audio queue exceeded its limit.')
      return
    }
    for (const frame of converter.process(pcm)) frames.push(frame)
    void pump()
  }
  return {
    push, close,
    start: () => { if (!ready) { ready = true; void pump() } },
    finish: (reason: string) => {
      if (stopped || ending !== undefined) return
      // Flush a partial frame and the last pending pause on real EOF only.
      push(new Float32Array(rate * 2))
      ending = reason
    }
  }
}

export async function openDialogue(page: string, rate: number, input: ReturnType<typeof dialogueInput>) {
  const off = window.api.onLiveStreamAudio(bytes => input.push(new Float32Array(bytes.slice().buffer)))
  const ended = window.api.onLiveStreamEnded(input.finish)
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    off()
    ended()
    input.close()
    window.api.closeLiveStream()
  }
  try {
    const { error } = await window.api.openLiveStream(page, rate)
    if (error) throw new AudioCaptureStartError(error)
    return { start: input.start, close }
  } catch (error) {
    close()
    throw error
  }
}
