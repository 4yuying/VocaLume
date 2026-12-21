export interface MediaFileCue {
  jobId: string
  cueId: number
  revision: number
  startSeconds: number
  endSeconds: number
  sourceText: string
  translatedText: string
  status: 'translated' | 'translation-failed' | 'unrecognized'
}

export interface MediaFileResult {
  processedSeconds: number
  cancelled: boolean
  /** Includes revisions. A single displayed subtitle can receive several messages. */
  cueMessages: number
}

export type MediaTranscriptRow = MediaFileCue & { editedText?: string }
export type MediaSubtitleMode = 'translation' | 'bilingual' | 'source'
export type MediaCueReviewReason = 'unrecognized' | 'translation-failed' | 'overlong'

const FILE_TRANSCRIPT_PAGE_SIZE = 40
const MAX_SUBTITLE_LINES = 2
const MAX_SUBTITLE_LINE_WIDTH = 42
const WIDE_SUBTITLE_CHARACTER = /[\u3000-\u303F\uFF01-\uFF60\uFFE0-\uFFE6\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

export function pageMediaTranscript(
  rows: readonly MediaTranscriptRow[], query: string, requestedPage: number,
  include?: (row: MediaTranscriptRow) => boolean
) {
  const search = query.trim().toLocaleLowerCase()
  const matching = search || include ? rows.flatMap((row, index) => {
    if (include && !include(row)) return []
    if (search && ![row.sourceText, row.editedText ?? row.translatedText]
      .some(text => text.toLocaleLowerCase().includes(search))) return []
    return [{ row, index }]
  }) : null
  const total = matching?.length ?? rows.length
  const pages = Math.max(1, Math.ceil(total / FILE_TRANSCRIPT_PAGE_SIZE))
  const page = Math.min(pages - 1, Math.max(0, requestedPage))
  const start = page * FILE_TRANSCRIPT_PAGE_SIZE
  const end = Math.min(total, start + FILE_TRANSCRIPT_PAGE_SIZE)
  const visible = matching?.slice(start, end) ?? rows.slice(start, end).map((row, index) => ({ row, index: start + index }))
  return { page, pages, total, start, end, visible }
}

export function mergeMediaCue(
  rows: MediaTranscriptRow[], activeJob: string | null, cue: MediaFileCue
): MediaTranscriptRow[] {
  if (activeJob !== cue.jobId) return rows
  const index = rows.findIndex(row => row.jobId === cue.jobId && row.cueId === cue.cueId)
  if (index < 0) return [...rows, cue].sort((a, b) => a.cueId - b.cueId)
  const prior = rows[index]!
  if (prior.revision >= cue.revision) return rows
  return rows.map((row, i) => i === index ? { ...cue, editedText: prior.editedText } : row)
}

export function formatCueTime(seconds: number): string {
  const ms = Math.round(Math.max(0, seconds) * 1000)
  const hours = Math.floor(ms / 3_600_000)
  const minutes = Math.floor(ms / 60_000) % 60
  const wholeSeconds = Math.floor(ms / 1000) % 60
  return [hours, minutes, wholeSeconds].map(part => String(part).padStart(2, '0')).join(':') +
    '.' + String(ms % 1000).padStart(3, '0')
}

export function exportMediaTranscript(
  rows: readonly MediaTranscriptRow[], statusLabel: (status: MediaFileCue['status']) => string
): string {
  return rows.map(row => [
    `[${formatCueTime(row.startSeconds)} --> ${formatCueTime(row.endSeconds)}]`,
    row.status === 'translated' ? '' : statusLabel(row.status),
    row.sourceText,
    row.editedText ?? row.translatedText
  ].filter(Boolean).join('\n')).join('\n\n')
}

export function mediaCueReviewReasons(row: MediaFileCue): MediaCueReviewReason[] {
  const reasons: MediaCueReviewReason[] = []
  if (row.status !== 'translated') reasons.push(row.status)
  const lines = subtitleLines(row.translatedText)
  if (lines.length > MAX_SUBTITLE_LINES || lines.some(line => subtitleLineWidth(line) > MAX_SUBTITLE_LINE_WIDTH)) {
    reasons.push('overlong')
  }
  return reasons
}

export function exportMediaSubtitles(rows: readonly MediaTranscriptRow[], mode: MediaSubtitleMode): string {
  const captions: string[] = []
  const orderedRows = rows.filter(row => hasSubtitleTimes(row)).sort((a, b) => a.startSeconds - b.startSeconds)
  for (const row of orderedRows) {
    const lines = mode === 'translation' ? [] : subtitleLines(row.sourceText)
    if (mode !== 'source') lines.push(...subtitleLines(row.editedText ?? row.translatedText))
    if (!lines.length) continue
    const start = formatCueTime(row.startSeconds).replace('.', ',')
    const end = formatCueTime(row.endSeconds).replace('.', ',')
    captions.push(`${captions.length + 1}\n${start} --> ${end}\n${lines.join('\n')}`)
  }
  return captions.length ? `${captions.join('\n\n')}\n` : ''
}

function hasSubtitleTimes(row: MediaTranscriptRow): boolean {
  const start = Math.round(row.startSeconds * 1000)
  const end = Math.round(row.endSeconds * 1000)
  return row.startSeconds >= 0 && Number.isSafeInteger(start) && Number.isSafeInteger(end) && end > start
}

function subtitleLines(text: string): string[] {
  return text.split(/\r\n?|\n/u).map(line => line.trim()).filter(Boolean)
}

function subtitleLineWidth(line: string): number {
  return Array.from(line).reduce((width, character) => width + (WIDE_SUBTITLE_CHARACTER.test(character) ? 2 : 1), 0)
}
