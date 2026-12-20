import { describe, expect, it } from 'vitest'
import {
  exportMediaSubtitles, exportMediaTranscript, mediaCueReviewReasons, mergeMediaCue, pageMediaTranscript, type MediaFileCue
} from './media-transcript'

const initial: MediaFileCue = {
  jobId: 'file-one', cueId: 2, revision: 0, startSeconds: 18.123, endSeconds: 24.125,
  sourceText: '原文です', translatedText: '', status: 'translation-failed'
}

describe('file transcript rows', () => {
  it('pages only displayed rows and keeps every timestamp and edit in the full export', () => {
    const rows = Array.from({ length: 93 }, (_, index) => ({
      ...initial,
      cueId: index + 1,
      startSeconds: index,
      endSeconds: index + 1,
      sourceText: `原文 ${index + 1}`,
      editedText: index === 85 ? '手動修正' : undefined
    }))
    expect(pageMediaTranscript(rows, '', 0).visible).toHaveLength(40)
    expect(pageMediaTranscript(rows, '', 2)).toMatchObject({ page: 2, pages: 3, start: 80, end: 93 })
    const search = pageMediaTranscript(rows, ' 手動 ', 2)
    expect(search.visible).toEqual([{ row: rows[85], index: 85 }])
    expect(search.page).toBe(0)
    const full = exportMediaTranscript(rows, () => '翻譯失敗')
    expect(full.match(/ --> /gu)).toHaveLength(93)
    expect(full).toContain('原文 86\n手動修正')
  })

  it('keeps a failed cue with its original time and source in the export', () => {
    const rows = mergeMediaCue([], 'file-one', initial)
    expect(exportMediaTranscript(rows, () => '翻譯失敗'))
      .toBe('[00:00:18.123 --> 00:00:24.125]\n翻譯失敗\n原文です')
  })

  it('combines review filtering and text search without renumbering the transcript', () => {
    const rows = Array.from({ length: 90 }, (_, index) => ({
      ...initial,
      cueId: index + 1,
      status: index % 2 === 0 ? 'translation-failed' as const : 'translated' as const,
      editedText: index === 82 || index === 83 ? '手動修正' : undefined
    }))
    const needsReview = (row: MediaFileCue): boolean => mediaCueReviewReasons(row).length > 0
    const review = pageMediaTranscript(rows, '', 1, needsReview)
    expect(review).toMatchObject({ page: 1, pages: 2, start: 40, end: 45, total: 45 })
    expect(review.visible.map(({ index }) => index)).toEqual([80, 82, 84, 86, 88])
    expect(pageMediaTranscript(rows, '手動', 1, needsReview)).toMatchObject({
      page: 0, total: 1, visible: [{ row: rows[82], index: 82 }]
    })
  })

  it('isolates jobs and replaces older revisions without overwriting a manual edit', () => {
    const rows = [{ ...initial, editedText: '手動修改' }]
    const revision: MediaFileCue = { ...initial, revision: 1, endSeconds: 28, status: 'translated', translatedText: '原文' }
    expect(mergeMediaCue(rows, 'another-job', revision)).toBe(rows)
    const updated = mergeMediaCue(rows, 'file-one', revision)
    expect(updated).toEqual([{ ...revision, editedText: '手動修改' }])
    expect(mergeMediaCue(updated, 'file-one', initial)).toBe(updated)
    expect(exportMediaTranscript(updated, () => '翻譯失敗')).toContain('原文です\n手動修改')
  })
})

describe('file subtitle export', () => {
  it('exports only timed source lines, including failed translations, without changing edited cues', () => {
    const translated = { ...initial, cueId: 3, startSeconds: 3601.001, endSeconds: 3603.05,
      sourceText: ' 後半です。\r\n\r\n 続きます。 ', status: 'translated' as const, translatedText: '機器翻譯', editedText: '手動修正' }
    const missingSource = { ...initial, cueId: 1, startSeconds: 0, endSeconds: 1,
      sourceText: ' \n ', status: 'unrecognized' as const, editedText: '手動補上' }
    const rows = [translated, missingSource, initial]
    expect(exportMediaSubtitles(rows, 'source')).toBe([
      '1\n00:00:18,123 --> 00:00:24,125\n原文です',
      '2\n01:00:01,001 --> 01:00:03,050\n後半です。\n続きます。\n'
    ].join('\n\n'))
    expect(exportMediaSubtitles([missingSource], 'source')).toBe('')
    expect(rows[0]).toBe(translated)
    expect(translated.editedText).toBe('手動修正')
  })

  it('keeps media timing, orders cues, and exports normalized manual edits in translation and bilingual modes', () => {
    const translated = { ...initial, status: 'translated' as const, translatedText: '機器翻譯' }
    const rows = [
      { ...translated, cueId: 4, startSeconds: 3601.001, endSeconds: 3603.05, sourceText: '後半' },
      { ...translated, cueId: 3, startSeconds: 25, endSeconds: 26, sourceText: '削除', editedText: '  ' },
      { ...translated, editedText: '  第一行 \r\n\r\n 第二行 ' }
    ]
    expect(exportMediaSubtitles(rows, 'translation')).toBe([
      '1\n00:00:18,123 --> 00:00:24,125\n第一行\n第二行',
      '2\n01:00:01,001 --> 01:00:03,050\n機器翻譯\n'
    ].join('\n\n'))
    expect(exportMediaSubtitles(rows, 'bilingual')).toBe([
      '1\n00:00:18,123 --> 00:00:24,125\n原文です\n第一行\n第二行',
      '2\n00:00:25,000 --> 00:00:26,000\n削除',
      '3\n01:00:01,001 --> 01:00:03,050\n後半\n機器翻譯\n'
    ].join('\n\n'))
  })

  it('omits empty or invalid cues and keeps any supplied text for recognizable failures', () => {
    const failures = [initial, { ...initial, sourceText: '', status: 'unrecognized' as const }]
    expect(exportMediaSubtitles(failures, 'translation')).toBe('')
    expect(exportMediaSubtitles(failures, 'bilingual')).toBe('1\n00:00:18,123 --> 00:00:24,125\n原文です\n')
    const invalidTimes = [
      { startSeconds: -1, endSeconds: 1 }, { startSeconds: 2, endSeconds: 1 },
      { startSeconds: 0, endSeconds: 0.0001 }, { startSeconds: 0, endSeconds: Infinity },
      { startSeconds: NaN, endSeconds: 1 }
    ]
    const rows = [
      ...invalidTimes.map(times => ({ ...initial, ...times, editedText: '略過' })),
      { ...initial, editedText: '人工修復' }
    ]
    expect(exportMediaSubtitles(rows, 'translation')).toBe('1\n00:00:18,123 --> 00:00:24,125\n人工修復\n')
    expect(exportMediaSubtitles(rows, 'source')).toBe('1\n00:00:18,123 --> 00:00:24,125\n原文です\n')
  })
})

describe('file subtitle review', () => {
  it('flags recognition and translation failures and overlong original drafts', () => {
    const translated = { ...initial, status: 'translated' as const, translatedText: '短句' }
    const originalDraft = { ...translated, translatedText: '字'.repeat(22), editedText: '短句' }
    expect(mediaCueReviewReasons(translated)).toEqual([])
    expect(mediaCueReviewReasons(initial)).toEqual(['translation-failed'])
    expect(mediaCueReviewReasons({ ...initial, status: 'unrecognized' })).toEqual(['unrecognized'])
    expect(mediaCueReviewReasons(originalDraft)).toEqual(['overlong'])
    expect(mediaCueReviewReasons({ ...translated, translatedText: 'a'.repeat(42) })).toEqual([])
    expect(mediaCueReviewReasons({ ...translated, translatedText: 'one\n\n two\rthree' })).toEqual(['overlong'])
  })
})
