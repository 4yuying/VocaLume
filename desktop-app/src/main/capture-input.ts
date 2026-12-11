import type { AppContext } from './app-context'

/**
 * What the App's system-audio capture listens to: the whole Mac, or only the
 * video player whose captions a browser shows. The browser sends that player's
 * own sound, so other tabs, apps and notifications are never translated, and
 * nothing is muted for the viewer.
 */
export type CaptureInput = 'system' | 'player'

/** Player sound arrives as 16 kHz mono 32-bit float samples. */
export const PLAYER_AUDIO_SAMPLE_RATE = 16000
/** One message holds at most one second of player sound. */
export const PLAYER_AUDIO_MAX_BYTES = PLAYER_AUDIO_SAMPLE_RATE * Float32Array.BYTES_PER_ELEMENT

const announced = new WeakMap<AppContext, CaptureInput>()

/** Captions in a browser's video player: only that player. Anywhere else, such as the floating window: the whole Mac. */
export function captureInput(ctx: AppContext): CaptureInput {
  return ctx.browserShowsCaptions && ctx.browserPlayerAudio ? 'player' : 'system'
}

/** Tells the App's capture when the input changes; it switches without restarting. */
export function syncCaptureInput(ctx: AppContext): CaptureInput {
  const input = captureInput(ctx)
  const contents = ctx.mainWindow?.webContents
  // Without a window there is no capture to tell; one starting later asks for the input.
  if (announced.get(ctx) !== input && contents && !contents.isDestroyed()) {
    announced.set(ctx, input)
    contents.send('capture-input', input)
  }
  return input
}

/** Checks player sound from the browser (base64 float samples). Null when it is not valid sound. */
export function playerAudioBytes(audio: unknown): Uint8Array | null {
  if (typeof audio !== 'string' || !audio || audio.length > Math.ceil(PLAYER_AUDIO_MAX_BYTES / 3) * 4) return null
  const bytes = Buffer.from(audio, 'base64')
  if (!bytes.length || bytes.length % Float32Array.BYTES_PER_ELEMENT || bytes.length > PLAYER_AUDIO_MAX_BYTES) return null
  for (let offset = 0; offset < bytes.length; offset += Float32Array.BYTES_PER_ELEMENT) {
    if (!Number.isFinite(bytes.readFloatLE(offset))) return null
  }
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length)
}

/** Passes player sound to the App's capture while it listens to the player. Returns whether it was used. */
export function forwardPlayerAudio(ctx: AppContext, bytes: Uint8Array): boolean {
  if (captureInput(ctx) !== 'player') return false
  const contents = ctx.mainWindow?.webContents
  if (!contents || contents.isDestroyed()) return false
  contents.send('player-audio', bytes)
  return true
}
