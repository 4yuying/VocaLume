import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'

const child = vi.hoisted(() => ({ execFile: vi.fn(), spawn: vi.fn() }))
vi.mock('node:child_process', () => child)
vi.mock('./logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))
// Fake timers cannot drive node:timers/promises, so route its waits through the global timer.
vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number, value: unknown, options?: { signal?: AbortSignal }) => new Promise((accept, reject) => {
    const timer = globalThis.setTimeout(() => accept(value), ms)
    options?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')) })
  })
}))

import {
  CANNOT_OPEN, decodeLiveStream, LIVESTREAM_ENDED, LiveStreamError, normalizeStreamUrl, playLiveStream, playlistState,
  resolveLiveStream, type LiveStream
} from './live-stream'

const stream: LiveStream = { url: 'https://cdn.example/live.m3u8', headers: { 'User-Agent': 'player' }, live: true, playlist: true }

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('normalizeStreamUrl', () => {
  it('turns a YouTube channel page into its current livestream', () => {
    expect(normalizeStreamUrl('https://www.youtube.com/@ANNnewsCH')).toBe('https://www.youtube.com/@ANNnewsCH/live')
    expect(normalizeStreamUrl('youtube.com/channel/UC123/streams')).toBe('https://youtube.com/channel/UC123/live')
  })

  it('keeps other page links and adds a missing scheme', () => {
    expect(normalizeStreamUrl('  twitch.tv/someone ')).toBe('https://twitch.tv/someone')
    expect(normalizeStreamUrl('https://www.youtube.com/watch?v=abc')).toBe('https://www.youtube.com/watch?v=abc')
  })

  it.each([undefined, 42, '', 'asdf', 'file:///etc/passwd', 'ftp://example.com/a', 'https://user:secret@example.com/', `https://example.com/${'a'.repeat(2048)}`])(
    'rejects %s', input => {
      expect(normalizeStreamUrl(input)).toBeNull()
    })
})

describe('resolveLiveStream', () => {
  const answer = (stdout: string, stderr = '', failed = false): void => {
    child.execFile.mockImplementation((_tool, _args, _options, done) => done(failed ? new Error('exit 1') : null, stdout, stderr))
  }

  it('returns the address, headers and kind of a live broadcast', async () => {
    answer('{"url":"https://cdn.example/a.m3u8","http_headers":{"User-Agent":"x"},"protocol":"m3u8_native","is_live":true}\n')

    await expect(resolveLiveStream('/tool', 'https://page.example/')).resolves.toEqual({
      url: 'https://cdn.example/a.m3u8', headers: { 'User-Agent': 'x' }, live: true, playlist: true
    })
  })

  it('never passes the browser sign-ins or local configuration to yt-dlp', async () => {
    answer('{"url":"https://cdn.example/a","protocol":"https"}\n')

    await resolveLiveStream('/tool', 'https://page.example/')

    const args: string[] = child.execFile.mock.calls[0][1]
    expect(args).toContain('--ignore-config')
    expect(args).toContain('--no-plugin-dirs')
    expect(args.some(arg => /cookie|netrc|username|password/.test(arg))).toBe(false)
    expect(args.slice(-2)).toEqual(['--', 'https://page.example/'])
  })

  it.each([
    ['{"url":"u","live_status":"is_upcoming"}', 'This livestream has not started yet.'],
    ['{"url":"u","live_status":"was_live"}', 'This page is not live right now.'],
    ['{"url":"u","is_live":false}', 'This page is not live right now.'],
    ['{}', CANNOT_OPEN]
  ])('rejects %s', async (output, message) => {
    answer(output)

    await expect(resolveLiveStream('/tool', 'https://page.example/')).rejects.toThrow(message)
  })

  it.each([
    ['ERROR: [youtube] a: This live event will begin in 6 hours.', 'This livestream has not started yet.'],
    ['ERROR: [twitch:stream] a: The channel is not currently live', 'This page is not live right now.'],
    ['ERROR: Unsupported URL: https://example.com/', 'Livestreams from this site are not supported.'],
    ['ERROR: [youtube] a: Sign in to confirm your age.', 'This livestream needs a sign-in. Play it in your browser and choose System Audio instead.'],
    ['ERROR: [twitch:stream] private_cookies: private_cookies does not exist', CANNOT_OPEN]
  ])('explains %s', async (stderr, message) => {
    answer('', stderr, true)

    await expect(resolveLiveStream('/tool', 'https://page.example/')).rejects.toThrow(message)
  })
})

describe('decodeLiveStream', () => {
  const decoder = (): EventEmitter & { stdout: EventEmitter; stderr: EventEmitter } => {
    const process = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() })
    child.spawn.mockReturnValue(process)
    return process
  }
  const args = (): string[] => child.spawn.mock.calls[0][1]

  it('delivers whole samples when a chunk splits one', async () => {
    const process = decoder()
    const received: number[] = []
    const done = decodeLiveStream('/ffmpeg', stream, 48000, false, data => received.push(data.length), new AbortController().signal)

    process.stdout.emit('data', Buffer.alloc(6))
    process.stdout.emit('data', Buffer.alloc(1))
    process.stdout.emit('data', Buffer.alloc(5))
    process.emit('close')

    await expect(done).resolves.toBe(true)
    expect(received).toEqual([4, 8])
  })

  it('restarts a live decoder if HTTP stays open without producing audio', async () => {
    vi.useFakeTimers()
    const process = decoder()
    const kill = vi.fn(() => process.emit('close'))
    Object.assign(process, { kill })
    const done = decodeLiveStream('/ffmpeg', stream, 48000, false, () => {}, new AbortController().signal)

    await vi.advanceTimersByTimeAsync(15_000)
    process.stdout.emit('data', Buffer.alloc(4))
    await vi.advanceTimersByTimeAsync(19_999)
    expect(kill).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(kill).toHaveBeenCalledWith('SIGKILL')
    await expect(done).resolves.toBe(true)
  })

  it('reports that nothing was heard', async () => {
    const process = decoder()
    const done = decodeLiveStream('/ffmpeg', stream, 48000, false, () => {}, new AbortController().signal)

    process.emit('close')

    await expect(done).resolves.toBe(false)
  })

  it('does not let a playlist open local files', () => {
    decoder()

    void decodeLiveStream('/ffmpeg', stream, 48000, false, () => {}, new AbortController().signal)

    expect(args()[args().indexOf('-protocol_whitelist') + 1]).not.toContain('file')
    expect(args()).not.toContain('-re')
    expect(args()).not.toContain('-live_start_index')
  })

  it('limits probing only for the first confirmed Twitch playlist', () => {
    decoder()
    void decodeLiveStream('/ffmpeg', { ...stream, twitch: true }, 48000, false, () => {}, new AbortController().signal)
    expect(args()).toContain('-analyzeduration')
    expect(args()[args().indexOf('-live_start_index') + 1]).toBe('-2')
  })

  it('rejoins at the newest audio after a reconnection', () => {
    decoder()

    void decodeLiveStream('/ffmpeg', stream, 48000, true, () => {}, new AbortController().signal)

    expect(args()[args().indexOf('-live_start_index') + 1]).toBe('-1')
  })

  it('reads an unconfirmed stream at playback speed and drops headers with line breaks', () => {
    decoder()

    void decodeLiveStream('/ffmpeg', { url: 'u', headers: { Good: '1', Bad: 'a\r\nInjected: 1' }, live: false, playlist: false },
      48000, false, () => {}, new AbortController().signal)

    expect(args()).toContain('-re')
    expect(args()[args().indexOf('-headers') + 1]).toBe('Good: 1\r\n')
  })
})

describe('playlistState', () => {
  it.each([
    ['#EXTM3U\n#EXT-X-ENDLIST', true, 'ended'],
    ['#EXTM3U\n#EXTINF:2,\na.ts', true, 'live'],
    ['', false, 'unknown']
  ])('reads %j', async (body, ok, expected) => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok, text: async () => body })))

    await expect(playlistState(stream)).resolves.toBe(expected)
  })

  it('is unknown without a network or a playlist', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))

    await expect(playlistState(stream)).resolves.toBe('unknown')
    await expect(playlistState({ ...stream, playlist: false })).resolves.toBe('unknown')
  })
})

describe('playLiveStream', () => {
  const steps = (decoded: boolean[], states: Array<'live' | 'ended' | 'unknown'>, resolve = vi.fn(async () => stream)) => ({
    decode: vi.fn(async () => decoded.shift() ?? false),
    state: vi.fn(async () => states.shift() ?? 'unknown'),
    resolve,
    signal: new AbortController().signal
  })

  it('retries an empty fast probe once with ordinary decoding', async () => {
    const playback = steps([false, true], ['ended'])
    await expect(playLiveStream({ ...stream, twitch: true }, playback)).resolves.toBe(LIVESTREAM_ENDED)
    expect(playback.decode).toHaveBeenCalledTimes(2)
    expect(playback.decode).toHaveBeenLastCalledWith({ ...stream, twitch: undefined }, false)
  })

  it('reports that the broadcast ended', async () => {
    await expect(playLiveStream(stream, steps([true], ['ended']))).resolves.toBe(LIVESTREAM_ENDED)
  })

  it('does not retry a stream that never produced audio', async () => {
    const playback = steps([false], [])

    await expect(playLiveStream(stream, playback)).resolves.toBe(CANNOT_OPEN)
    expect(playback.state).not.toHaveBeenCalled()
  })

  it('reopens the same link after a short failure', async () => {
    const playback = steps([true, true], ['live', 'ended'])

    await expect(playLiveStream(stream, playback)).resolves.toBe(LIVESTREAM_ENDED)
    expect(playback.decode).toHaveBeenLastCalledWith(stream, true)
    expect(playback.resolve).not.toHaveBeenCalled()
  })

  it('keeps asking for a new link until the network returns', async () => {
    vi.useFakeTimers()
    const next = { ...stream, url: 'https://cdn.example/new.m3u8' }
    const resolve = vi.fn<() => Promise<LiveStream>>()
      .mockRejectedValueOnce(new LiveStreamError(CANNOT_OPEN))
      .mockRejectedValueOnce(new LiveStreamError(CANNOT_OPEN))
      .mockResolvedValue(next)
    const playback = steps([true, true], ['unknown', 'ended'], resolve)

    const result = playLiveStream(stream, playback)
    await vi.advanceTimersByTimeAsync(5_000)

    await expect(result).resolves.toBe(LIVESTREAM_ENDED)
    expect(playback.decode).toHaveBeenLastCalledWith(next, true)
  })

  it('ends when the page says the broadcast is over', async () => {
    vi.useFakeTimers()
    const resolve = vi.fn(async (): Promise<LiveStream> => { throw new LiveStreamError('This page is not live right now.') })

    const result = playLiveStream(stream, steps([true], ['unknown'], resolve))
    await vi.advanceTimersByTimeAsync(0)

    await expect(result).resolves.toBe(LIVESTREAM_ENDED)
  })

  it('gives up after about a minute without a network', async () => {
    vi.useFakeTimers()
    const resolve = vi.fn(async (): Promise<LiveStream> => { throw new LiveStreamError(CANNOT_OPEN) })
    let reason: string | undefined

    void playLiveStream(stream, steps([true], ['unknown'], resolve)).then(value => { reason = value })
    await vi.advanceTimersByTimeAsync(59_000)
    expect(reason).toBeUndefined()
    await vi.advanceTimersByTimeAsync(2_000)

    expect(reason).toBe('The livestream connection was lost.')
  })

  it('stays silent when the user stops it', async () => {
    const controller = new AbortController()
    const playback = { ...steps([true], []), signal: controller.signal }
    playback.decode.mockImplementation(async () => { controller.abort(); return true })

    await expect(playLiveStream(stream, playback)).resolves.toBeUndefined()
  })
})

it.each([
  ['twitch.tv/sample_1', true],
  [' https://www.twitch.tv/sample/?a=1 ', true],
  ['https://twitch.tv.example.org/channel', false],
  ['https://example.org/?next=twitch.tv/sample', false],
  ['https://www.twitch.tv/videos/100', false],
  ['https://www.youtube.com/watch?v=x', false],
  ['file:///tmp/twitch.tv/sample', false],
  ['', false],
  [undefined, false]
] as const)('limits the shared channel check to Twitch channels (%s)', async (page, expected) => {
  const { isTwitchChannel } = await import('../live-channel')
  expect(isTwitchChannel(page)).toBe(expected)
})
