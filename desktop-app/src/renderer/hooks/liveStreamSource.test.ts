import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStreamPlayer, openLiveStream } from './liveStreamSource'

const RATE = 48000

function fakeContext() {
  const pieces: Array<{ at: number; length: number; onended: (() => void) | null }> = []
  const context = {
    sampleRate: RATE,
    currentTime: 0,
    createMediaStreamDestination: () => ({ stream: { id: 'live' } }),
    createBuffer: (_channels: number, length: number) => ({ length, copyToChannel: () => {} }),
    createBufferSource: () => {
      const source = {
        buffer: null as null | { length: number },
        onended: null as (() => void) | null,
        connect: () => {},
        start(at: number) { pieces.push(Object.assign(source, { at, length: source.buffer!.length })) }
      }
      return source
    },
    suspend: vi.fn(async () => {}),
    resume: vi.fn(async () => {})
  }
  /** Advance the clock to the end of each piece in turn. */
  const play = (count = pieces.length): void => {
    for (const piece of pieces.splice(0, count)) {
      context.currentTime = piece.at + piece.length / RATE
      piece.onended?.()
    }
  }
  return { context, pieces, play }
}

type Context = Parameters<typeof createStreamPlayer>[0]

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('createStreamPlayer', () => {
  it('holds audio and never pauses until capture is connected', () => {
    const { context, pieces } = fakeContext()
    const player = createStreamPlayer(context as unknown as Context)

    player.push(new Float32Array(RATE / 20))
    vi.advanceTimersByTime(60_000)
    expect(pieces).toHaveLength(0)
    expect(context.suspend).not.toHaveBeenCalled()
    player.start()

    expect(pieces).toHaveLength(1)
  })

  it('plays the held audio when the broadcast ends before capture is connected', () => {
    const { context, pieces, play } = fakeContext()
    const player = createStreamPlayer(context as unknown as Context)
    const played = vi.fn()
    player.push(new Float32Array(RATE / 20))

    player.finish(played)
    expect(pieces).toHaveLength(1)
    play()

    expect(played).toHaveBeenCalledOnce()
  })

  it('schedules neighbouring pieces without gaps or overlaps', () => {
    const { context, pieces } = fakeContext()
    const player = createStreamPlayer(context as unknown as Context)
    player.start()

    player.push(new Float32Array(RATE / 4))
    player.push(new Float32Array(RATE / 4))

    const frames = pieces.map(piece => [Math.round(piece.at * RATE), piece.length])
    expect(frames).toHaveLength(6)
    for (let i = 1; i < frames.length; i++) expect(frames[i][0]).toBe(frames[i - 1][0] + frames[i - 1][1])
  })

  it('pauses when audio runs out and continues when more arrives', () => {
    const { context, play } = fakeContext()
    const player = createStreamPlayer(context as unknown as Context)
    player.start()
    player.push(new Float32Array(RATE))

    play(5)
    expect(context.suspend).not.toHaveBeenCalled()
    play()
    expect(context.suspend).toHaveBeenCalled()

    context.resume.mockClear()
    player.push(new Float32Array(RATE))
    expect(context.resume).toHaveBeenCalled()
  })

  it('plays silence after a long wait so the last sentence can finish', () => {
    const { context, pieces, play } = fakeContext()
    const player = createStreamPlayer(context as unknown as Context)
    player.start()
    player.push(new Float32Array(RATE / 2))
    play(pieces.length - 1)
    context.resume.mockClear()

    vi.advanceTimersByTime(7_999)
    expect(context.resume).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(context.resume).toHaveBeenCalledOnce()

    // The piece still queued must not pause the context again.
    context.suspend.mockClear()
    play()
    expect(context.suspend).not.toHaveBeenCalled()
  })

  it('does not wake the context when audio arrived in time', () => {
    const { context, play } = fakeContext()
    const player = createStreamPlayer(context as unknown as Context)
    player.start()
    player.push(new Float32Array(RATE / 2))
    play()

    vi.advanceTimersByTime(5_000)
    player.push(new Float32Array(RATE / 2))
    context.resume.mockClear()
    vi.advanceTimersByTime(60_000)

    expect(context.resume).not.toHaveBeenCalled()
  })

  it('reports the end only after the last piece has played', () => {
    const { context, play } = fakeContext()
    const player = createStreamPlayer(context as unknown as Context)
    player.start()
    const played = vi.fn()
    player.push(new Float32Array(RATE / 2))

    player.finish(played)
    play(4)
    expect(played).not.toHaveBeenCalled()
    play()

    expect(played).toHaveBeenCalledOnce()
  })
})

describe('openLiveStream', () => {
  function stubApi(result: { error?: string } = {}) {
    const handlers: { audio?: (samples: Uint8Array) => void; ended?: (reason: string) => void } = {}
    const api = {
      onLiveStreamAudio: vi.fn(handler => { handlers.audio = handler; return vi.fn() }),
      onLiveStreamEnded: vi.fn(handler => { handlers.ended = handler; return vi.fn() }),
      openLiveStream: vi.fn(async () => result),
      closeLiveStream: vi.fn()
    }
    vi.stubGlobal('window', { api })
    return { api, handlers }
  }

  it('plays the received samples and reports the end after a closing silence', async () => {
    const { context, pieces, play } = fakeContext()
    const { api, handlers } = stubApi()
    const ended = vi.fn()

    const source = await openLiveStream(context as unknown as AudioContext, 'https://page.example/', ended)
    handlers.audio!(new Uint8Array(RATE / 10 * 4))
    expect(pieces).toHaveLength(0)
    source.start()
    expect(pieces).toHaveLength(1)
    handlers.ended!('The livestream ended.')
    play()
    expect(ended).not.toHaveBeenCalled()
    vi.advanceTimersByTime(3_000)

    expect(api.openLiveStream).toHaveBeenCalledWith('https://page.example/', RATE)
    expect(ended).toHaveBeenCalledWith('The livestream ended.')
    source.close()
    expect(api.closeLiveStream).toHaveBeenCalledOnce()
  })

  it('closes and explains a link that cannot be opened', async () => {
    const { context } = fakeContext()
    const { api } = stubApi({ error: 'This page is not live right now.' })

    await expect(openLiveStream(context as unknown as AudioContext, 'x', vi.fn())).rejects.toThrow('This page is not live right now.')
    expect(api.closeLiveStream).toHaveBeenCalledOnce()
  })
})
