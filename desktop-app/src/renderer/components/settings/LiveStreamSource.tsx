import { useEffect, useState } from 'react'
import { t } from '../../ui-language'

/** Approximate size of the official yt-dlp download. */
const DOWNLOAD_MB: Record<string, number> = { darwin: 54, win32: 24, linux: 41 }

interface LiveStreamSourceProps {
  url: string
  onUrlChange: (url: string) => void
  disabled: boolean
  platform: string
}

/** Link field for captions taken straight from a livestream, and the tool that finds its sound. */
export function LiveStreamSource({ url, onUrlChange, disabled, platform }: LiveStreamSourceProps): React.JSX.Element {
  // Undefined while checking, null until yt-dlp is downloaded.
  const [version, setVersion] = useState<string | null>()
  const [downloading, setDownloading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    void window.api.getLiveStreamTool().then(setVersion)
  }, [])

  const install = async (): Promise<void> => {
    setDownloading(true)
    const result = await window.api.installLiveStreamTool()
    if (result.version) setVersion(result.version)
    setError(result.error ?? '')
    setDownloading(false)
  }

  return (
    <div className="settings-live-stream">
      <label className="settings-field">
        {t('Livestream link')}
        <input
          className="settings-input"
          type="url"
          value={url}
          onChange={event => onUrlChange(event.target.value)}
          placeholder="https://www.youtube.com/watch?v=..."
          disabled={disabled}
          spellCheck={false}
        />
      </label>
      <p className="settings-note">{t('Captions come straight from the stream, so you do not need to play it. Streams that need a sign-in are not supported.')}</p>
      {version === null && (
        <p className="settings-notice">{t('yt-dlp finds the sound of the livestream. Download it once from its official GitHub page (about {0} MB).', [DOWNLOAD_MB[platform] ?? DOWNLOAD_MB.darwin])}</p>
      )}
      {version !== undefined && (
        <div className="settings-live-stream-tool">
          {version && <span>yt-dlp {version}</span>}
          <button type="button" onClick={() => void install()} disabled={disabled || downloading}>
            {t(downloading ? 'Downloading…' : version ? 'Update yt-dlp' : 'Download yt-dlp')}
          </button>
        </div>
      )}
      {error && <p role="alert" className="settings-notice">{t(error)}</p>}
    </div>
  )
}
