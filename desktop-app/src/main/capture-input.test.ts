import { describe, expect, it, vi } from 'vitest'
import type { AppContext } from './app-context'
import { captureInput, forwardPlayerAudio, playerAudioBytes, PLAYER_AUDIO_MAX_BYTES, syncCaptureInput } from './capture-input'

const base64 = (samples: number[]): string => Buffer.from(new Float32Array(samples).buffer).toString('base64')

function context(fields: Partial<AppContext> = {}) {
  const send = vi.fn()
  const ctx = { mainWindow: { webContents: { send, isDestroyed: () => false } }, ...fields } as unknown as AppContext
  return { ctx, send }
}

describe('what the App listens to', () => {
  it('listens to only the video player while a browser player shows the captions and sends its sound', () => {
    expect(captureInput(context({ browserShowsCaptions: true, browserPlayerAudio: true }).ctx)).toBe('player')
  })

  it('listens to the whole Mac for the floating window, or when the browser does not send its player\'s sound', () => {
    expect(captureInput(context().ctx)).toBe('system')
    expect(captureInput(context({ browserShowsCaptions: true }).ctx)).toBe('system')
    expect(captureInput(context({ browserPlayerAudio: true }).ctx)).toBe('system')
  })

  it('tells the capture only when the input changes', () => {
    const { ctx, send } = context({ browserShowsCaptions: true, browserPlayerAudio: true })
    syncCaptureInput(ctx)
    syncCaptureInput(ctx)
    ctx.browserShowsCaptions = false
    syncCaptureInput(ctx)
    expect(send.mock.calls).toEqual([['capture-input', 'player'], ['capture-input', 'system']])
  })
})

describe('player sound from the browser', () => {
  it('accepts 16 kHz float samples', () => {
    const bytes = playerAudioBytes(base64([0, 0.5, -0.25]))
    expect(bytes && Array.from(new Float32Array(bytes.slice().buffer))).toEqual([0, 0.5, -0.25])
  })

  it('refuses anything that is not valid sound', () => {
    expect(playerAudioBytes(undefined)).toBeNull()
    expect(playerAudioBytes('')).toBeNull()
    expect(playerAudioBytes(Buffer.from([1, 2, 3]).toString('base64'))).toBeNull()
    expect(playerAudioBytes(base64([0, Number.NaN]))).toBeNull()
    expect(playerAudioBytes(base64([0, Number.POSITIVE_INFINITY]))).toBeNull()
    expect(playerAudioBytes(base64(new Array(PLAYER_AUDIO_MAX_BYTES / 4 + 1).fill(0)))).toBeNull()
    expect(playerAudioBytes(base64(new Array(PLAYER_AUDIO_MAX_BYTES / 4).fill(0)))).not.toBeNull()
  })

  it('reaches the capture only while it listens to the player', () => {
    const bytes = playerAudioBytes(base64([0.1]))!
    const listening = context({ browserShowsCaptions: true, browserPlayerAudio: true })
    expect(forwardPlayerAudio(listening.ctx, bytes)).toBe(true)
    expect(listening.send).toHaveBeenCalledWith('player-audio', bytes)
    const mac = context()
    expect(forwardPlayerAudio(mac.ctx, bytes)).toBe(false)
    expect(mac.send).not.toHaveBeenCalled()
  })
})
