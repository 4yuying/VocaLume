import type { WebContents } from 'electron'
import { execFile } from 'node:child_process'
import type { Stats } from 'node:fs'
import { open, stat, type FileHandle } from 'node:fs/promises'
import { extname } from 'node:path'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import { MAX_MEDIA_CLIP_SECONDS, mediaPlaybackUrl } from '../media-playback'

const execute = promisify(execFile)
const CLIP_SAMPLE_RATE = 16_000
const CLIP_BYTES_PER_SAMPLE = 2

const CONTENT_TYPES = new Map([
  ['.aac', 'audio/aac'], ['.flac', 'audio/flac'], ['.m4a', 'audio/mp4'], ['.m4v', 'video/mp4'],
  ['.mkv', 'video/x-matroska'], ['.mov', 'video/quicktime'], ['.mp3', 'audio/mpeg'], ['.mp4', 'video/mp4'],
  ['.oga', 'audio/ogg'], ['.ogg', 'audio/ogg'], ['.ogv', 'video/ogg'], ['.opus', 'audio/ogg'],
  ['.wav', 'audio/wav'], ['.weba', 'audio/webm'], ['.webm', 'video/webm']
])

interface PlaybackSource {
  url: string
  path: string
  ffmpeg: () => string
  identity: Promise<string | undefined>
  dispose: () => void
}

let currentSource: PlaybackSource | undefined

const fileIdentity = (info: Stats): string =>
  `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}`

/** The handler accepts only the opaque URL of the most recent validated import. */
export function setMediaPlaybackSource(owner: WebContents, jobId: string, path: string, ffmpeg: () => string): void {
  currentSource?.dispose()
  const dispose = (): void => {
    owner.off('destroyed', dispose)
    if (currentSource === source) currentSource = undefined
  }
  const source: PlaybackSource = {
    url: mediaPlaybackUrl(jobId),
    path,
    ffmpeg,
    identity: stat(path).then(fileIdentity, () => undefined),
    dispose
  }
  currentSource = source
  owner.once('destroyed', dispose)
}

function readRange(range: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(range)
  if (!match || !match[1] && !match[2]) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
  return Number.isSafeInteger(start) && start <= end ? { start, end } : null
}

export async function serveMediaPlayback(request: Request): Promise<Response> {
  const source = currentSource
  const url = new URL(request.url)
  const parameters = new URLSearchParams(url.search)
  const hasQuery = url.search !== ''
  url.search = ''
  if (!source || url.href !== source.url) return new Response(null, { status: 404 })
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })

  let file: FileHandle | undefined
  try {
    const identity = await source.identity
    file = await open(source.path, 'r')
    const info = await file.stat()
    if (currentSource !== source || !info.isFile() || info.size === 0 || fileIdentity(info) !== identity) {
      return new Response(null, { status: 404 })
    }
    if (hasQuery) return await serveAudioClip(request, source, parameters, identity)

    const range = request.headers.get('range')
    const headers = new Headers({
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Content-Type': CONTENT_TYPES.get(extname(source.path).toLowerCase()) ?? 'application/octet-stream'
    })
    const bounds = range ? readRange(range, info.size) : { start: 0, end: info.size - 1 }
    if (!bounds) {
      headers.set('Content-Range', `bytes */${info.size}`)
      return new Response(null, { status: 416, headers })
    }
    headers.set('Content-Length', String(bounds.end - bounds.start + 1))
    if (range) headers.set('Content-Range', `bytes ${bounds.start}-${bounds.end}/${info.size}`)
    const status = range ? 206 : 200
    if (request.method === 'HEAD') return new Response(null, { status, headers })

    const stream = file.createReadStream({ ...bounds, signal: request.signal })
    file = undefined // createReadStream closes the handle on completion or cancellation.
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers })
  } catch {
    return new Response(null, { status: 404 })
  } finally {
    await file?.close().catch(() => {})
  }
}

async function serveAudioClip(request: Request, source: PlaybackSource, parameters: URLSearchParams,
  identity: string | undefined): Promise<Response> {
  const start = parameters.get('start')
  const duration = parameters.get('duration')
  if (parameters.size !== 2 || !start || !duration || !/^\d{1,5}\.\d{3}$/.test(start) ||
      !/^\d{1,2}\.\d{3}$/.test(duration) || Number(duration) < 0.25 || Number(duration) > MAX_MEDIA_CLIP_SECONDS) {
    return new Response(null, { status: 400 })
  }
  const headers = { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' }
  if (request.method === 'HEAD') return new Response(null, { headers })

  // Return a complete, short WAV so the original audio can play even if Chromium lacks the source codec.
  const { stdout: samples } = await execute(source.ffmpeg(), [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-ss', start, '-i', source.path,
    '-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0', '-t', duration,
    '-ac', '1', '-ar', String(CLIP_SAMPLE_RATE), '-f', 's16le', 'pipe:1'
  ], { encoding: 'buffer', maxBuffer: CLIP_SAMPLE_RATE * CLIP_BYTES_PER_SAMPLE * MAX_MEDIA_CLIP_SECONDS + 4096,
    timeout: 10_000, signal: request.signal, windowsHide: true })
  if (!samples.length || currentSource !== source || fileIdentity(await stat(source.path)) !== identity) {
    return new Response(null, { status: 404 })
  }

  return new Response(waveClip(samples), { headers })
}

function waveClip(samples: Buffer): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(44 + samples.length)
  const header = Buffer.from(result.buffer, 0, 44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + samples.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(CLIP_SAMPLE_RATE, 24)
  header.writeUInt32LE(CLIP_SAMPLE_RATE * CLIP_BYTES_PER_SAMPLE, 28)
  header.writeUInt16LE(CLIP_BYTES_PER_SAMPLE, 32)
  header.writeUInt16LE(8 * CLIP_BYTES_PER_SAMPLE, 34)
  header.write('data', 36)
  header.writeUInt32LE(samples.length, 40)
  result.set(samples, 44)
  return result
}
