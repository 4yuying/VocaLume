import type { TranslateContext, GlossaryEntry, Language } from '../engines/types'

const DEFAULT_MAX_SEGMENTS = 3

/**
 * Ring buffer that stores recent confirmed translation segments.
 * Provides context to translators that support context-aware translation.
 */
export class ContextBuffer {
  private segments: Array<{ source: string; translated: string } | null> = []
  private maxSegments: number

  constructor(maxSegments = DEFAULT_MAX_SEGMENTS) {
    this.maxSegments = maxSegments
  }

  /** A pass-through cue ages the window without supplying a translation pair. */
  add(source: string, translated: string | null): void {
    this.segments.push(translated === null ? null : { source, translated })
    if (this.segments.length > this.maxSegments) {
      this.segments.shift()
    }
  }

  /** Get the current context for translation */
  getContext(glossary?: GlossaryEntry[]): TranslateContext {
    return {
      previousSegments: this.segments.filter(segment => segment !== null),
      glossary
    }
  }

  /** Japanese live captions use only the independently verified source
   * reference. Generated history can propagate a wrong subject to new cues.
   * PLaMo 3 is trained on source/translation history and keeps it; its
   * prompt bounds the pairs and drops near-duplicates (plamoHistory). */
  forCaption(from: Language, to: Language, glossary?: GlossaryEntry[], sourceContext?: string, translatorId?: string): TranslateContext {
    const context: TranslateContext = from === 'ja' && to === 'zh' && translatorId !== 'plamo-3' ? { previousSegments: [], glossary } : this.getContext(glossary)
    if (from === 'ja' && to === 'zh' && translatorId === 'plamo-3') context.spokenCaption = true
    return sourceContext ? { ...context, sourceContext } : context
  }

  /** Clear all stored segments */
  reset(): void {
    this.segments = []
  }
}
