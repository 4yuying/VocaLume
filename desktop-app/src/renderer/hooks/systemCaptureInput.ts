/**
 * System-audio capture that can listen to either the whole Mac or only the
 * video player whose captions a browser shows. The browser sends that player's
 * own sound; switching between the two fades over a few milliseconds and never
 * restarts capture, so speech detection and recognition keep running.
 */

export type CaptureInput = 'system' | 'player'

/** Player sound arrives as 16 kHz mono float samples. */
export const PLAYER_SAMPLE_RATE = 16000
/** Sound is scheduled this far ahead, so uneven arrival never leaves a gap. */
export const PLAYER_LEAD_SECONDS = 0.08
/** Sound that would start later than this is dropped: captions follow the video, not a backlog. */
export const PLAYER_MAX_QUEUE_SECONDS = 1
/** Time constant of the fade when switching between the Mac and the player. */
const SWITCH_FADE_SECONDS = 0.02
/**
 * The browser's clock and this App's run at very slightly different speeds.
 * Each second of sound queued beyond the lead plays this much faster (or, when
 * the queue runs short, slower), so hours of video never pile up or run dry.
 */
export const PLAYER_DRIFT_GAIN = 0.1
/** The speed never changes by more than this: too little to hear or to confuse recognition. */
export const PLAYER_MAX_RATE_CHANGE = 0.02

/** When the next piece of player sound starts, or null when it would lag too far behind. */
export function nextPlayerStart(queuedUntil: number, now: number): number | null {
  const start = Math.max(queuedUntil, now + PLAYER_LEAD_SECONDS)
  return start - now > PLAYER_MAX_QUEUE_SECONDS ? null : start
}

/** Playback speed for the next piece of player sound, given how far ahead the queue already reaches. */
export function playerRate(ahead: number): number {
  const change = (ahead - PLAYER_LEAD_SECONDS) * PLAYER_DRIFT_GAIN
  return 1 + Math.min(PLAYER_MAX_RATE_CHANGE, Math.max(-PLAYER_MAX_RATE_CHANGE, change))
}

type InputContext = Pick<AudioContext, 'currentTime' | 'createGain' | 'createMediaStreamSource' |
  'createMediaStreamDestination' | 'createBuffer' | 'createBufferSource'>

interface InputEvents {
  onPlayerAudio: (callback: (samples: Uint8Array) => void) => (() => void)
  onCaptureInput: (callback: (input: CaptureInput) => void) => (() => void)
}

/** The stream speech detection reads: the Mac's sound or the player's, whichever the App selects. */
export function createSystemCaptureInput(
  context: InputContext, loopback: MediaStream, initial: CaptureInput, events: InputEvents
): { stream: MediaStream; close: () => void } {
  const output = context.createMediaStreamDestination()
  const mac = context.createGain()
  const player = context.createGain()
  const loopbackSource = context.createMediaStreamSource(loopback)
  loopbackSource.connect(mac)
  mac.connect(output)
  player.connect(output)

  let input = initial
  const select = (fade: boolean): void => {
    for (const [gain, on] of [[mac, input === 'system'], [player, input === 'player']] as const) {
      if (fade) gain.gain.setTargetAtTime(on ? 1 : 0, context.currentTime, SWITCH_FADE_SECONDS)
      else gain.gain.value = on ? 1 : 0
    }
  }
  select(false)

  let queuedUntil = 0
  const play = (samples: Float32Array<ArrayBuffer>): void => {
    if (input !== 'player' || !samples.length) return
    const now = context.currentTime
    const start = nextPlayerStart(queuedUntil, now)
    if (start === null) return
    const rate = playerRate(start - now)
    const buffer = context.createBuffer(1, samples.length, PLAYER_SAMPLE_RATE)
    buffer.copyToChannel(samples, 0)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate
    source.connect(player)
    source.start(start)
    queuedUntil = start + samples.length / PLAYER_SAMPLE_RATE / rate
  }

  const stopAudio = events.onPlayerAudio(bytes => {
    if (bytes.byteLength % Float32Array.BYTES_PER_ELEMENT) return
    play(new Float32Array(bytes.slice().buffer))
  })
  const stopInput = events.onCaptureInput(next => {
    if (next === input) return
    input = next
    select(true)
  })
  return {
    stream: output.stream,
    close() {
      stopAudio()
      stopInput()
      loopbackSource.disconnect()
      mac.disconnect()
      player.disconnect()
    }
  }
}
