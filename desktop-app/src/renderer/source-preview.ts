import type { TranslationResult } from '../engines/types'

type Preview = {
  guide?: { pauseSamples: number }
  sourceLanguage?: string
  translationFailed?: boolean
} & Partial<Pick<TranslationResult, 'displayOnlySource' | 'isInterim' | 'transcriptionOnly' |
  'translatedText' | 'sourceText' | 'timestamp'>>

/** A vetted display prefix has no authority to move the audio boundary. */
export function isSourcePreview(item: Preview | null): boolean {
  return !!item?.isInterim && (!!item.guide || item.displayOnlySource === true) &&
    item.sourceLanguage === 'ja' && !!item.sourceText?.trim() && !item.translatedText &&
    !item.translationFailed && !item.transcriptionOnly
}
