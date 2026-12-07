import { useCallback, useEffect, useRef, useState } from 'react'
import { mediaClipUrl, type FilePlaybackRequest, type FilePlaybackSource } from '../../../media-playback'
import { t } from '../../ui-language'

export type { FilePlaybackRequest, FilePlaybackSource } from '../../../media-playback'

export function FileMediaPlayer({ source, request }: {
  source: FilePlaybackSource
  request?: FilePlaybackRequest
}): React.JSX.Element {
  return <MediaPlayer key={source.jobId} source={source} request={request?.jobId === source.jobId ? request : undefined} />
}

function MediaPlayer({ source, request }: {
  source: FilePlaybackSource
  request?: FilePlaybackRequest
}): React.JSX.Element {
  const [audioOnly, setAudioOnly] = useState(false)
  const url = audioOnly ? mediaClipUrl(source, request) : source.url
  return (
    <div className="file-media-player">
      <PlaybackControls key={url} url={url} kind={audioOnly ? 'audio' : source.kind}
        request={request} audioOnly={audioOnly} onMediaError={() => setAudioOnly(true)} />
    </div>
  )
}

function PlaybackControls({ url, kind, request, audioOnly, onMediaError }: {
  url: string
  kind: FilePlaybackSource['kind']
  request?: FilePlaybackRequest
  audioOnly: boolean
  onMediaError: () => void
}): React.JSX.Element {
  const element = useRef<HTMLMediaElement | null>(null)
  const lastRequest = useRef<FilePlaybackRequest | undefined>(undefined)
  const [error, setError] = useState(false)

  const playRequestedCue = useCallback((media: HTMLMediaElement): void => {
    if (!request || request === lastRequest.current ||
        !Number.isFinite(request.startSeconds) || media.readyState < HTMLMediaElement.HAVE_METADATA) return
    lastRequest.current = request
    const start = audioOnly ? 0 : Math.max(0, request.startSeconds)
    media.currentTime = Number.isFinite(media.duration) ? Math.min(start, media.duration) : start
    void media.play().catch((failure: unknown) => {
      if (failure instanceof DOMException && failure.name === 'AbortError') return
      if (element.current === media && lastRequest.current === request) setError(true)
    })
  }, [audioOnly, request])

  useEffect(() => {
    const media = element.current
    if (media) playRequestedCue(media)
  }, [playRequestedCue])

  useEffect(() => {
    const media = element.current
    return () => media?.pause()
  }, [])

  const Player = kind === 'video' ? 'video' : 'audio'
  return (
    <>
      <Player ref={media => { element.current = media }} className="file-media-element"
        aria-label={t(audioOnly ? 'Original audio preview' : 'Original media')} src={url} controls preload="metadata"
        onLoadedMetadata={event => playRequestedCue(event.currentTarget)}
        onPlay={() => setError(false)} onError={() => audioOnly ? setError(true) : onMediaError()} />
      {error && <div role="status">{t('Could not play this media file.')}</div>}
    </>
  )
}
