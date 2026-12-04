import { AudioCaptureStartError } from './captureAcquisition'

/** Short pieces let the queue be checked before it runs dry. */
const PIECE_SECONDS = 0.1
const LOW_AUDIO_SECONDS = 0.15
/** Margin so a piece is never scheduled in the past. */
const START_DELAY_SECONDS = 0.1
/** Silence after the last word, so speech detection can finish the sentence. */
const CLOSING_SILENCE_MS = 3000
/** Longer than any normal wait between bursts. */
const STALL_LIMIT_MS = 8000

type StreamContext = Pick<AudioContext, 'sampleRate' | 'currentTime' | 'createBuffer' | 'createBufferSource' |
  'createMediaStreamDestination' | 'suspend' | 'resume'>

/**
 * Play decoded audio into a stream in real time. Livestream audio arrives in bursts, sometimes late.
 * The context pauses while it waits, so a late burst never becomes a silent gap inside a sentence.
 * After a long wait it plays silence instead, so speech detection can finish the last sentence.
 * Nothing plays until start(): a pause while capture is still connecting would leave it without a first frame.
 */
export function createStreamPlayer(context: StreamContext): {
  stream: MediaStream
  push: (samples: Float32Array<ArrayBuffer>) => void
  start: () => void
  finish: (onPlayed: () => void) => void
} {
  const output = context.createMediaStreamDestination()
  const rate = context.sampleRate
  const pieceFrames = Math.round(rate * PIECE_SECONDS)
  // Whole frames keep neighbouring pieces free of gaps and overlaps.
  let nextFrame = 0
  let queued = 0
  let played: (() => void) | undefined
  let stallTimer: ReturnType<typeof setTimeout> | undefined
  let stalled = false
  const endWait = (): void => {
    clearTimeout(stallTimer)
    stallTimer = undefined
    stalled = false
  }
  const setPaused = (paused: boolean): void => {
    // Capture may already have closed the context.
    void (paused ? context.suspend() : context.resume()).catch(() => {})
  }
  const pieceEnded = (): void => {
    queued--
    if (played) { if (!queued) played() }
    else if (!stalled && nextFrame / rate - context.currentTime < LOW_AUDIO_SECONDS) {
      setPaused(true)
      stallTimer ??= setTimeout(() => { stalled = true; setPaused(false) }, STALL_LIMIT_MS)
    }
  }
  const play = (samples: Float32Array<ArrayBuffer>): void => {
    endWait()
    for (let offset = 0; offset < samples.length; offset += pieceFrames) {
      const piece = samples.subarray(offset, offset + pieceFrames)
      const buffer = context.createBuffer(1, piece.length, rate)
      buffer.copyToChannel(piece, 0)
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(output)
      source.onended = pieceEnded
      nextFrame = Math.max(nextFrame, Math.ceil((context.currentTime + START_DELAY_SECONDS) * rate))
      source.start(nextFrame / rate)
      nextFrame += piece.length
      queued++
    }
    setPaused(false)
  }
  let held: Float32Array<ArrayBuffer>[] | undefined = []
  const start = (): void => {
    const waiting = held
    held = undefined
    waiting?.forEach(play)
  }
  return {
    stream: output.stream,
    push(samples) {
      if (held) held.push(samples)
      else play(samples)
    },
    start,
    finish(onPlayed) {
      start()
      endWait()
      played = onPlayed
      setPaused(false)
      if (!queued) onPlayed()
    }
  }
}

/** Open a livestream page as an audio source. The caller calls start() once capture is connected, and must close it. */
export async function openLiveStream(
  context: AudioContext,
  page: string,
  onEnded: (reason: string) => void
): Promise<{ stream: MediaStream; start: () => void; close: () => void }> {
  const player = createStreamPlayer(context)
  let closing: ReturnType<typeof setTimeout> | undefined
  const stopAudio = window.api.onLiveStreamAudio(samples => player.push(new Float32Array(samples.slice().buffer)))
  const stopEnded = window.api.onLiveStreamEnded(reason => player.finish(() => {
    closing = setTimeout(() => onEnded(reason), CLOSING_SILENCE_MS)
  }))
  const close = (): void => {
    stopAudio()
    stopEnded()
    clearTimeout(closing)
    window.api.closeLiveStream()
  }
  const { error } = await window.api.openLiveStream(page, context.sampleRate)
  if (error) {
    close()
    throw new AudioCaptureStartError(error)
  }
  return { stream: player.stream, start: player.start, close }
}
