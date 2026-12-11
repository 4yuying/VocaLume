import { describe, expect, it, vi } from 'vitest'
import { createSystemCaptureInput, nextPlayerStart, playerRate, PLAYER_LEAD_SECONDS, PLAYER_MAX_QUEUE_SECONDS, PLAYER_MAX_RATE_CHANGE, PLAYER_SAMPLE_RATE, type CaptureInput } from './systemCaptureInput'

function fakeContext() {
  const gains: Array<{ gain: { value: number; setTargetAtTime: ReturnType<typeof vi.fn> }; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = []
  const started: Array<{ at: number; frames: number; rate: number; speed: number }> = []
  const context = {
    currentTime: 10,
    createGain: () => {
      const node = { gain: { value: 1, setTargetAtTime: vi.fn((value: number) => { node.gain.value = value }) }, connect: vi.fn(), disconnect: vi.fn() }
      gains.push(node)
      return node
    },
    createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
    createMediaStreamDestination: () => ({ stream: { id: 'selected' } }),
    createBuffer: (_channels: number, frames: number, rate: number) => ({ frames, rate, copyToChannel: vi.fn() }),
    createBufferSource: () => {
      const source = { buffer: null as null | { frames: number; rate: number }, playbackRate: { value: 1 }, connect: vi.fn(),
        start: vi.fn((at: number) => { started.push({ at, frames: source.buffer!.frames, rate: source.buffer!.rate, speed: source.playbackRate.value }) }) }
      return source
    }
  }
  let audio: ((samples: Uint8Array) => void) | undefined
  let input: ((next: CaptureInput) => void) | undefined
  const unsubscribed: string[] = []
  const events = {
    onPlayerAudio: (callback: (samples: Uint8Array) => void) => { audio = callback; return () => unsubscribed.push('audio') },
    onCaptureInput: (callback: (next: CaptureInput) => void) => { input = callback; return () => unsubscribed.push('input') }
  }
  const sound = (count: number): Uint8Array => new Uint8Array(new Float32Array(count).fill(0.1).buffer)
  return { context, gains, started, events, unsubscribed, push: (count: number) => audio?.(sound(count)), select: (next: CaptureInput) => input?.(next) }
}

describe('player sound scheduling', () => {
  it('starts a little ahead, then back to back, and drops sound that would lag too far', () => {
    expect(nextPlayerStart(0, 10)).toBeCloseTo(10 + PLAYER_LEAD_SECONDS)
    expect(nextPlayerStart(10.3, 10)).toBe(10.3)
    expect(nextPlayerStart(10 + PLAYER_MAX_QUEUE_SECONDS + 0.01, 10)).toBeNull()
  })

  it('plays at normal speed at the lead, a little faster when sound piles up, slower when it runs short, within limits', () => {
    expect(playerRate(PLAYER_LEAD_SECONDS)).toBe(1)
    expect(playerRate(PLAYER_LEAD_SECONDS + 0.05)).toBeGreaterThan(1)
    expect(playerRate(PLAYER_LEAD_SECONDS - 0.05)).toBeLessThan(1)
    expect(playerRate(PLAYER_MAX_QUEUE_SECONDS)).toBeLessThanOrEqual(1 + PLAYER_MAX_RATE_CHANGE)
    expect(playerRate(-10)).toBeGreaterThanOrEqual(1 - PLAYER_MAX_RATE_CHANGE)
  })

  it('a browser clock running 0.1% fast for an hour neither drops sound nor builds a backlog', () => {
    const fake = fakeContext()
    createSystemCaptureInput(fake.context as never, {} as MediaStream, 'player', fake.events)
    const chunk = 800
    const chunkSeconds = chunk / PLAYER_SAMPLE_RATE
    const hour = 3600
    for (let sent = 0; sent < hour / chunkSeconds; sent++) {
      // The browser delivers 1.001 seconds of sound per second of this App's clock.
      fake.context.currentTime = 10 + sent * chunkSeconds / 1.001
      fake.push(chunk)
    }
    const last = fake.started[fake.started.length - 1]
    expect(fake.started).toHaveLength(hour / chunkSeconds)
    expect(last.at - fake.context.currentTime).toBeLessThan(PLAYER_LEAD_SECONDS + 0.05)
  })
})

describe('system capture that hears the whole Mac or only a browser video player', () => {
  it('hears only the player while selected, back to back, at the player\'s sample rate', () => {
    const fake = fakeContext()
    const input = createSystemCaptureInput(fake.context as never, {} as MediaStream, 'player', fake.events)
    const [mac, player] = fake.gains
    expect(input.stream).toEqual({ id: 'selected' })
    expect([mac.gain.value, player.gain.value]).toEqual([0, 1])
    fake.push(1600)
    fake.push(1600)
    expect(fake.started).toHaveLength(2)
    expect(fake.started[0].rate).toBe(PLAYER_SAMPLE_RATE)
    expect(fake.started[1].at).toBeCloseTo(fake.started[0].at + 1600 / PLAYER_SAMPLE_RATE / fake.started[0].speed)
  })

  it('hears the whole Mac otherwise, ignores player sound then, and switches without restarting', () => {
    const fake = fakeContext()
    createSystemCaptureInput(fake.context as never, {} as MediaStream, 'system', fake.events)
    const [mac, player] = fake.gains
    expect([mac.gain.value, player.gain.value]).toEqual([1, 0])
    fake.push(1600)
    expect(fake.started).toHaveLength(0)
    fake.select('player')
    expect(mac.gain.setTargetAtTime).toHaveBeenCalledWith(0, 10, expect.any(Number))
    expect(player.gain.setTargetAtTime).toHaveBeenCalledWith(1, 10, expect.any(Number))
    fake.push(1600)
    expect(fake.started).toHaveLength(1)
  })

  it('stops listening for sound and input changes when closed', () => {
    const fake = fakeContext()
    createSystemCaptureInput(fake.context as never, {} as MediaStream, 'system', fake.events).close()
    expect(fake.unsubscribed.sort()).toEqual(['audio', 'input'])
  })
})
