export const MEDIA_PLAYBACK_SCHEME = 'vocalume-media'

export interface FilePlaybackSource {
  jobId: string
  name: string
  kind: 'audio' | 'video'
  url: string
}

export interface FilePlaybackRequest {
  jobId: string
  startSeconds: number
  endSeconds?: number
}

export const MAX_MEDIA_CLIP_SECONDS = 30

const VIDEO_PLAYBACK_EXTENSIONS = new Set([
  '3g2', '3gp', 'asf', 'avi', 'dv', 'f4v', 'm2ts', 'm4v', 'mkv', 'mov', 'mp4', 'mpeg',
  'mpg', 'mts', 'ogv', 'rm', 'ts', 'vob', 'webm', 'wmv'
])

export function mediaPlaybackUrl(jobId: string): string {
  return `${MEDIA_PLAYBACK_SCHEME}://local/${encodeURIComponent(jobId)}`
}

export function mediaClipUrl(source: FilePlaybackSource, request?: FilePlaybackRequest): string {
  const start = request && Number.isFinite(request.startSeconds) ? Math.max(0, request.startSeconds) : 0
  const end = request?.endSeconds ?? start + 10
  const duration = Number.isFinite(end) ? Math.max(0.25, Math.min(end - start, MAX_MEDIA_CLIP_SECONDS)) : 10
  return `${source.url}?start=${start.toFixed(3)}&duration=${duration.toFixed(3)}`
}

export function createFilePlaybackSource(jobId: string, name: string): FilePlaybackSource {
  const extension = name.split('.').pop()?.toLowerCase() ?? ''
  return { jobId, name, kind: VIDEO_PLAYBACK_EXTENSIONS.has(extension) ? 'video' : 'audio', url: mediaPlaybackUrl(jobId) }
}
