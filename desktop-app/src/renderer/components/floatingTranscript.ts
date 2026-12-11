/** Finished sentences the floating window keeps above the newest one. */
export const FLOATING_HISTORY_PAIRS = 4

export interface TranscriptCaption {
  timestamp: number
  sourceText: string
  translatedText: string
  speakerLabel?: string
}

export interface TranscriptPair {
  /** Unique per utterance, so React never reuses one sentence's rows for another. */
  key: string
  source: string
  translation: string
  speakerLabel?: string
}

/**
 * The finished pairs drawn above the bottom pair, oldest first.
 *
 * While a sentence is being spoken (liveLine), the bottom pair is that live
 * sentence and every finished sentence can show above it. Otherwise the newest
 * finished sentence is the bottom pair itself and is left out here.
 */
export function transcriptHistory(completed: readonly TranscriptCaption[], liveLine: boolean,
  limit: number = FLOATING_HISTORY_PAIRS): TranscriptPair[] {
  const above = liveLine ? completed : completed.slice(0, -1)
  const seen = new Set<number>()
  const unique = above.filter(caption => !seen.has(caption.timestamp) && seen.add(caption.timestamp) !== undefined)
  return unique.slice(-Math.max(0, limit)).map(caption => ({
    key: `caption-${caption.timestamp}`,
    source: caption.sourceText,
    translation: caption.translatedText,
    ...(caption.speakerLabel && { speakerLabel: caption.speakerLabel })
  }))
}
