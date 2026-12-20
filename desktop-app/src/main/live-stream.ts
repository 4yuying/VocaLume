import { execFile, spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { createLogger } from './logger'

const log = createLogger('live-stream')

/** Audio alone when the site offers it, otherwise the smallest video. FFmpeg reads these protocols itself. */
const FORMAT = ['bestaudio[protocol^=m3u8]', 'worst[protocol^=m3u8]', 'bestaudio[protocol^=http]', 'worst[protocol^=http]'].join('/')
const RESOLVE_TIMEOUT_MS = 45_000
const NETWORK_TIMEOUT_MS = 20_000
/** Playlist reloads without new audio before the page is asked whether the broadcast is over. */
const MAX_IDLE_RELOADS = 120
/** Waits between attempts to reopen a dropped livestream: frequent at first, about a minute in all. */
const REOPEN_DELAYS_MS = [0, 2_000, 3_000, 5_000, 5_000, 5_000, 10_000, 10_000, 20_000]
const MAX_SILENT_RECONNECTS = 3

export const LIVESTREAM_ENDED = 'The livestream ended.'
const NOT_LIVE = 'This page is not live right now.'
export const CANNOT_OPEN = 'Could not open the livestream. Check the link and your connection, or update yt-dlp.'
const CONNECTION_LOST = 'The livestream connection was lost.'

const NOT_STARTED = 'This livestream has not started yet.'

/** yt-dlp reports failures only as English text. */
const FAILURES: ReadonlyArray<readonly [RegExp, string]> = [
  [/unsupported url/i, 'Livestreams from this site are not supported.'],
  [/will begin|premieres? in|not started/i, NOT_STARTED],
  [/not (?:currently )?live|is offline|has ended|recording is not available/i, NOT_LIVE],
  // Whole words only: some sites repeat the channel name, such as private_cookies, in the message.
  [/\b(?:sign in|log ?in|cookies|members|private)\b/i, 'This livestream needs a sign-in. Play it in your browser and choose System Audio instead.']
]

function failureMessage(stderr: string): string {
  // Titles in the prefix may contain the words searched for.
  const reason = stderr.replace(/^ERROR: \[[^\]]+\] [^:]*: /gm, '')
  return FAILURES.find(([pattern]) => pattern.test(reason))?.[1] ?? CANNOT_OPEN
}

export interface LiveStream {
  url: string
  headers: Record<string, string>
  /** The site confirmed a live broadcast. Anything else is read at playback speed. */
  live: boolean
  /** An HLS playlist, which says when the broadcast is over. */
  playlist: boolean
  twitch?: true
}

/** A problem to show as is. */
export class LiveStreamError extends Error {}

/** Accept a pasted page link. A YouTube channel page means its current livestream. */
export function normalizeStreamUrl(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 2048) return null
  const text = input.trim()
  let url: URL
  try { url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`) } catch { return null }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || !url.hostname.includes('.')) return null
  const channel = /(?:^|\.)youtube\.com$/.test(url.hostname) && url.pathname.match(/^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)/)
  return channel ? `${url.origin}${channel[0]}/live` : url.href
}

/** Ask yt-dlp where the page's live audio is. It never reads the browser's sign-ins. */
export async function resolveLiveStream(tool: string, page: string, signal?: AbortSignal): Promise<LiveStream> {
  const output = await new Promise<string>((accept, reject) => {
    execFile(tool, [
      '--ignore-config', '--no-plugin-dirs', '--no-cache-dir', '--no-warnings', '--no-playlist', '--playlist-items', '1',
      '--socket-timeout', '15', '-f', FORMAT, '-O', '%(.{url,http_headers,protocol,is_live,live_status})j', '--', page
    ], { timeout: RESOLVE_TIMEOUT_MS, windowsHide: true, signal }, (error, stdout, stderr) => {
      if (error) reject(new LiveStreamError(failureMessage(stderr), { cause: stderr || error }))
      else accept(stdout)
    })
  })
  const line = output.split('\n').find(text => text.startsWith('{'))
  const info = line ? JSON.parse(line) as {
    url?: string; http_headers?: Record<string, string>; protocol?: string; is_live?: boolean; live_status?: string
  } : {}
  if (info.live_status === 'is_upcoming') throw new LiveStreamError(NOT_STARTED)
  if (info.is_live === false || /^(?:was|post|not)_live$/.test(info.live_status ?? '')) throw new LiveStreamError(NOT_LIVE)
  if (!info.url) throw new LiveStreamError(CANNOT_OPEN, { cause: output })
  return {
    url: info.url,
    ...(/^https?:\/\/(?:[a-z0-9-]+\.)*twitch\.tv\/[a-z0-9_]+\/?(?:[?#].*)?$/i.test(page) ? { twitch: true as const } : {}),
    headers: info.http_headers ?? {},
    live: info.is_live === true,
    playlist: info.protocol?.startsWith('m3u8') ?? false
  }
}

/** Decode to mono 32-bit float samples until the connection closes. Resolves to whether any audio arrived. */
export function decodeLiveStream(
  ffmpeg: string,
  stream: LiveStream,
  sampleRate: number,
  reconnecting: boolean,
  onAudio: (samples: Buffer) => void,
  signal: AbortSignal
): Promise<boolean> {
  const headers = Object.entries(stream.headers)
    .filter(header => !/[\r\n]/.test(header.join('')))
    .map(([name, value]) => `${name}: ${value}\r\n`).join('')
  const started = performance.now()
  const decoder = spawn(ffmpeg, [
    '-nostdin', '-hide_banner', '-loglevel', 'error',
    ...(stream.live ? [] : ['-re']),
    // A playlist must not be able to point at local files.
    '-protocol_whitelist', 'http,https,tls,tcp,crypto,data',
    '-rw_timeout', String(NETWORK_TIMEOUT_MS * 1000),
    ...(stream.playlist ? ['-max_reload', String(MAX_IDLE_RELOADS)] : []),
    // Start near the live edge with one segment of runway. Retain normal
    // probing on retry if a playlist did not start with usable audio.
    ...(stream.twitch && stream.live && stream.playlist && !reconnecting
      ? ['-analyzeduration', '300000', '-probesize', '131072', '-live_start_index', '-2'] : []),
    // Listeners already heard the older segments before a reconnection.
    ...(stream.playlist && reconnecting ? ['-live_start_index', '-1'] : []),
    '-headers', headers, '-i', stream.url,
    '-vn', '-ac', '1', '-ar', String(sampleRate), '-c:a', 'pcm_f32le', '-f', 'f32le', 'pipe:1'
  ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, signal, killSignal: 'SIGKILL' })
  decoder.stderr.on('data', (message: Buffer) => { if (!signal.aborted) log.warn('FFmpeg:', message.toString('utf8').trim().slice(0, 500)) })
  let heard = false
  let partial: Buffer = Buffer.alloc(0)
  // An HLS server can keep returning an unchanged playlist without a socket
  // error. Restart decoding when it stops producing PCM, even if HTTP is alive.
  const restartOnSilence = (): void => { if (!signal.aborted) decoder.kill('SIGKILL') }
  const watchdog = stream.live ? setTimeout(restartOnSilence, NETWORK_TIMEOUT_MS).unref() : undefined
  decoder.stdout.on('data', (chunk: Buffer) => {
    const data = partial.length ? Buffer.concat([partial, chunk]) : chunk
    const whole = data.length - data.length % 4
    partial = data.subarray(whole)
    if (!whole || signal.aborted) return
    if (!heard && process.env.VOCALUME_CAPTION_TIMING === '1') {
      log.info('Live startup: decoder first PCM ms', Math.round(performance.now() - started))
    }
    heard = true
    watchdog?.refresh()
    onAudio(data.subarray(0, whole))
  })
  return new Promise(accept => {
    const finish = (): void => { clearTimeout(watchdog); accept(heard) }
    decoder.once('error', finish)
    decoder.once('close', finish)
  })
}

/** Tell a finished broadcast from a dropped connection or an expired link. */
export async function playlistState(stream: LiveStream): Promise<'live' | 'ended' | 'unknown'> {
  if (!stream.playlist) return 'unknown'
  try {
    const response = await fetch(stream.url, { headers: stream.headers, signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS) })
    if (!response.ok) return 'unknown'
    return (await response.text()).includes('#EXT-X-ENDLIST') ? 'ended' : 'live'
  } catch { return 'unknown' }
}

interface PlaybackSteps {
  decode: (stream: LiveStream, reconnecting: boolean) => Promise<boolean>
  state: (stream: LiveStream) => Promise<'live' | 'ended' | 'unknown'>
  resolve: () => Promise<LiveStream>
  signal: AbortSignal
}

async function reopen({ resolve, signal }: PlaybackSteps): Promise<LiveStream | string> {
  for (const delay of REOPEN_DELAYS_MS) {
    await wait(delay, undefined, { signal })
    try { return await resolve() }
    catch (error) {
      // The page says why unless it could not be reached.
      if (error instanceof LiveStreamError && error.message !== CANNOT_OPEN) {
        return error.message === NOT_LIVE ? LIVESTREAM_ENDED : error.message
      }
    }
  }
  return CONNECTION_LOST
}

/** Keep the audio coming until the broadcast ends. Resolves to the reason, or undefined when stopped by the user. */
export async function playLiveStream(stream: LiveStream, steps: PlaybackSteps): Promise<string | undefined> {
  let silentAttempts = 0
  try {
    for (let reconnecting = false; ; reconnecting = true) {
      let heard = await steps.decode(stream, reconnecting)
      if (!heard && !reconnecting && !steps.signal.aborted && stream.twitch && stream.live && stream.playlist) {
        heard = await steps.decode({ ...stream, twitch: undefined }, false)
      }
      if (steps.signal.aborted) return undefined
      if (!heard && !reconnecting) return CANNOT_OPEN
      silentAttempts = heard ? 0 : silentAttempts + 1
      if (silentAttempts > MAX_SILENT_RECONNECTS) return CONNECTION_LOST
      const state = await steps.state(stream)
      if (state === 'ended') return LIVESTREAM_ENDED
      // The same link often works again after a short network failure.
      if (state === 'live' && heard) continue
      const next = await reopen(steps)
      if (typeof next === 'string') return next
      stream = next
    }
  } catch (error) {
    if (steps.signal.aborted) return undefined
    log.error('Livestream stopped unexpectedly:', error)
    return CONNECTION_LOST
  }
}
