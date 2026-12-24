import React, { useRef } from 'react'
import { ToolIcon } from '../ToolIcon'
import { t } from '../../ui-language'
import { MEDIA_FILE_ACCEPT } from '../../../media-formats'
import type { MediaTranscriptRow } from '../../../media-transcript'
import type { FilePlaybackSource } from './FileMediaPlayer'
import { FileTranscript } from './FileTranscript'
import { buttonStyle, type Language, type SourceLanguage } from './shared'

export function FileTranslationSettings({ active, disabled, jobId, watchFolder, onToggleWatchFolder, onTranslateFile, onCancel,
  rows, onEditCue, playbackSource, fileLanguages, review, onReview }: {
  active: boolean
  disabled: boolean
  jobId: string | null
  watchFolder: string | null
  onToggleWatchFolder: () => Promise<void>
  onTranslateFile: (file: File) => Promise<void>
  onCancel: () => Promise<void>
  rows: readonly MediaTranscriptRow[]
  onEditCue: (jobId: string, cueId: number, translatedText: string) => void
  playbackSource: FilePlaybackSource | null
  fileLanguages: { source: SourceLanguage; target: Language } | null
  review: boolean
  onReview: (enabled: boolean) => void
}): React.JSX.Element {
  const fileInput = useRef<HTMLInputElement>(null)
  return <>
      <div className="file-open">
        <ToolIcon name="files" />
        <h2>{t("Translate an audio or video file")}</h2>
        <p className="settings-intro">{t("MP3, M4A, WAV, FLAC, WebM, MP4 and other common formats.")}</p>
        <button type="button" className="settings-input" disabled={disabled}
          aria-label={t("Choose a file to begin translation")}
          title={t("MP3, M4A, WAV, FLAC, WebM, MP4 and other common formats.")}
          onClick={() => fileInput.current?.click()}>{t("Choose a file to begin translation")}</button>
        <input ref={fileInput} id="media-file" type="file" accept={MEDIA_FILE_ACCEPT} disabled={disabled} hidden
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void onTranslateFile(file)
          }} />
      </div>
      <label className="settings-check">
        <input type="checkbox" checked={review} disabled={disabled} onChange={event => onReview(event.target.checked)} />
        {t('Review uncertain file segments')}
      </label>
      {jobId && <button type="button" onClick={() => void onCancel()}
        style={{ ...buttonStyle, background: '#7f1d1d', color: '#fecaca' }}>{t("Cancel file translation")}</button>}
    <button type="button" style={buttonStyle} disabled={disabled && !watchFolder}
      onClick={() => void onToggleWatchFolder()}>
      {watchFolder ? t('Stop watching folder') : t('Watch folder and translate automatically')}
    </button>
    {watchFolder && <p className="settings-note">{watchFolder}</p>}
    <FileTranscript key={rows[0]?.jobId} active={active} translating={jobId !== null} rows={rows} onEditCue={onEditCue}
      playbackSource={playbackSource?.jobId === rows[0]?.jobId ? playbackSource : null}
      isTraditionalChinese={fileLanguages?.target === 'zh'} isJapanese={fileLanguages?.source === 'ja'} />
  </>
}
