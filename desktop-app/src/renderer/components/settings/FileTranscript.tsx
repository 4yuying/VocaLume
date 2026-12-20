import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../../ui-language'
import {
  exportMediaSubtitles, exportMediaTranscript, formatCueTime, mediaCueReviewReasons, pageMediaTranscript,
  type MediaCueReviewReason, type MediaFileCue, type MediaSubtitleMode, type MediaTranscriptRow
} from '../../../media-transcript'
import { FileMediaPlayer, type FilePlaybackRequest, type FilePlaybackSource } from './FileMediaPlayer'

const REVIEW_LABELS: Record<MediaCueReviewReason, string> = {
  unrecognized: 'Speech could not be recognized',
  'translation-failed': 'Translation failed',
  overlong: 'Translation may be too long for this subtitle'
}

type ExportFormat = MediaSubtitleMode | 'text'
type ExportState = 'idle' | 'saving' | 'saved' | 'empty' | 'srt-error' | 'text-error'

export function FileTranscript({ active, translating, rows, onEditCue, playbackSource, isTraditionalChinese, isJapanese }: {
  active: boolean
  translating: boolean
  rows: readonly MediaTranscriptRow[]
  onEditCue: (jobId: string, cueId: number, translatedText: string) => void
  playbackSource: FilePlaybackSource | null
  isTraditionalChinese: boolean
  isJapanese: boolean
}): React.JSX.Element | null {
  const [query, setQuery] = useState('')
  const [exportState, setExportState] = useState<ExportState>('idle')
  const [open, setOpen] = useState(true)
  const [requestedPage, setRequestedPage] = useState(0)
  const [reviewOnly, setReviewOnly] = useState(false)
  const [reviewed, setReviewed] = useState<ReadonlyMap<number, number>>(() => new Map())
  const [playbackRequest, setPlaybackRequest] = useState<FilePlaybackRequest>()
  const reviewFilter = useRef<HTMLInputElement>(null)
  const reviewButtons = useRef(new Map<number, HTMLButtonElement>())
  const reviewReasons = useMemo(() => new Map(rows.flatMap(row => {
    const reasons = mediaCueReviewReasons(row)
    return reasons.length ? [[row.cueId, reasons] as const] : []
  })), [rows])
  const pendingIds = useMemo(() => new Set(rows.filter(row =>
    reviewReasons.has(row.cueId) && reviewed.get(row.cueId) !== row.revision
  ).map(row => row.cueId)), [rows, reviewReasons, reviewed])
  const page = useMemo(() => open ? pageMediaTranscript(rows, query, requestedPage,
    reviewOnly ? row => pendingIds.has(row.cueId) : undefined) : null,
  [open, rows, query, requestedPage, reviewOnly, pendingIds])

  useEffect(() => {
    if (!active) setPlaybackRequest(undefined)
  }, [active])

  function toggleReviewed(row: MediaTranscriptRow): void {
    const wasPending = pendingIds.has(row.cueId)
    setReviewed(previous => {
      const next = new Map(previous)
      if (wasPending) next.set(row.cueId, row.revision)
      else next.delete(row.cueId)
      return next
    })
    if (reviewOnly && wasPending && page) {
      const index = page.visible.findIndex(item => item.row.cueId === row.cueId)
      const neighbor = page.visible[index + 1] ?? page.visible[index - 1]
      requestAnimationFrame(() => {
        const nextButton = neighbor ? reviewButtons.current.get(neighbor.row.cueId) : undefined
        const focusTarget = nextButton ?? reviewFilter.current
        focusTarget?.focus()
      })
    }
  }

  async function saveExport(format: ExportFormat): Promise<void> {
    const contents = format === 'text' ? exportMediaTranscript(rows, statusLabel) : exportMediaSubtitles(rows, format)
    if (!contents) {
      setExportState('empty')
      return
    }
    setExportState('saving')
    try {
      if (format === 'text') {
        await window.api.exportFileTranscript(contents)
        setExportState('idle')
      } else {
        const saved = await window.api.exportFileSubtitles(contents)
        setExportState(saved ? 'saved' : 'idle')
      }
    } catch {
      setExportState(format === 'text' ? 'text-error' : 'srt-error')
    }
  }

  if (!rows.length) return null

  return (
    <details className="settings-disclosure file-transcript" open={open} onToggle={event => {
      const expanded = event.currentTarget.open
      setOpen(expanded)
      if (!expanded) setPlaybackRequest(undefined)
    }}>
      <summary>{t('Subtitle editing')}</summary>
      {page && <>
        <div className="file-transcript-actions">
          <button type="button" className="file-transcript-primary" disabled={translating || exportState === 'saving'}
            onClick={() => void saveExport('translation')}>
            {t(isTraditionalChinese ? 'Export Traditional Chinese SRT' : 'Export translation SRT')}
          </button>
          <button type="button" disabled={translating || exportState === 'saving'} onClick={() => void saveExport('bilingual')}>
            {t(isTraditionalChinese && isJapanese ? 'Export Japanese–Chinese SRT' : 'Export bilingual SRT')}
          </button>
          <button type="button" disabled={translating || exportState === 'saving'} onClick={() => void saveExport('source')}>
            {t('Export original SRT')}
          </button>
          <button type="button" disabled={exportState === 'saving'} onClick={() => void saveExport('text')}>{t('Export text file')}</button>
        </div>
        {exportState === 'saved' && <p role="status">{t('SRT subtitles exported.')}</p>}
        {exportState === 'empty' && <p role="status">{t('No subtitles to export in this format.')}</p>}
        {exportState === 'srt-error' && <p role="alert">{t('Could not export the SRT subtitles.')}</p>}
        {exportState === 'text-error' && <p role="alert">{t('Could not export the transcript.')}</p>}
        <div className={`file-transcript-workspace${playbackSource ? ' has-player' : ''}`}>
          {active && playbackSource && <div className="file-transcript-player">
            <p className="file-transcript-filename">{playbackSource.name}</p>
            <FileMediaPlayer source={playbackSource} request={playbackRequest} />
          </div>}
          <div className="file-transcript-cues">
            <label className="settings-field">{t('Search original or translation')}
              <input className="settings-input" type="search" value={query}
                onChange={event => { setQuery(event.target.value); setRequestedPage(0) }} />
            </label>
            <label className="file-transcript-review-filter">
              <input type="checkbox" ref={reviewFilter} checked={reviewOnly}
                onChange={event => { setReviewOnly(event.target.checked); setRequestedPage(0) }} />
              {t('Only show cues that need review ({0})', [pendingIds.size])}
            </label>
            {page.total === 0 && <p role="status">{t(query.trim() ? 'No matching cues.' : 'No cues need review.')}</p>}
            {page.pages > 1 && <div className="file-transcript-pages">
              <button type="button" disabled={page.page === 0} onClick={() => setRequestedPage(page.page - 1)}>{t('Previous page')}</button>
              <span aria-live="polite">{t('Transcript rows {0}–{1} of {2}', [page.start + 1, page.end, page.total])}</span>
              <button type="button" disabled={page.page + 1 === page.pages} onClick={() => setRequestedPage(page.page + 1)}>{t('Next page')}</button>
            </div>}
            {page.visible.map(({ row, index }) => {
              const start = formatCueTime(row.startSeconds)
              const end = formatCueTime(row.endSeconds)
              const reasons = reviewReasons.get(row.cueId)
              const pending = pendingIds.has(row.cueId)
              return <div className="file-transcript-cue" key={row.cueId}>
                <div className="file-transcript-cue-header">
                  {playbackSource ? <button type="button" className="file-transcript-seek" aria-label={t('Play from {0}', [start])}
                    onClick={() => setPlaybackRequest({ jobId: row.jobId, startSeconds: row.startSeconds, endSeconds: row.endSeconds })}>
                    <span aria-hidden="true">▶</span> {start}–{end}
                  </button> : <span>{start}–{end}</span>}
                  {reasons && <button type="button" onClick={() => toggleReviewed(row)} ref={button => {
                    if (button) reviewButtons.current.set(row.cueId, button)
                    else reviewButtons.current.delete(row.cueId)
                  }}>
                    {t(pending ? 'Mark as reviewed' : 'Mark for review again')}
                  </button>}
                </div>
                {row.sourceText && <p className="file-transcript-original">{row.sourceText}</p>}
                {pending && reasons && <p className="file-transcript-reasons">{reasons.map(reason => t(REVIEW_LABELS[reason])).join(' · ')}</p>}
                <label className="settings-field">{t('Translation {0}', [index + 1])}
                  <textarea className="settings-input" value={row.editedText ?? row.translatedText}
                    onChange={event => onEditCue(row.jobId, row.cueId, event.target.value)} />
                </label>
              </div>
            })}
          </div>
        </div>
      </>}
    </details>
  )
}

function statusLabel(status: MediaFileCue['status']): string {
  return status === 'unrecognized' ? t('Speech could not be recognized') : t('Translation failed')
}
