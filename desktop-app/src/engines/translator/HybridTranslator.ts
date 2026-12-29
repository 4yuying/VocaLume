import type { TranslatorEngine, Language, TranslateContext, TranslationResult } from '../types'
import { createLogger } from '../../main/logger'

const log = createLogger('hybrid')

/**
 * Callback type for emitting draft translation results.
 * Called by HybridTranslator after the draft engine produces a result,
 * before the refine engine runs.
 */
export type OnDraftCallback = (draft: TranslationResult) => void

/**
 * Two-stage hybrid translator: fast OPUS-MT draft + LLM refinement (#235).
 *
 * Flow:
 *   1. Run draftEngine.translate() -> emit draft via onDraft callback
 *   2. Run refineEngine.translate() -> if different from draft, return refined
 *   3. If refined matches draft, return draft (skip replacement)
 *
 * Both engines are owned by this translator and disposed together.
 */
export class HybridTranslator implements TranslatorEngine {
  readonly id = 'hybrid'
  readonly name = 'Hybrid (OPUS-MT + LLM)'
  readonly isOffline = true

  private draftEngine: TranslatorEngine
  private refineEngine: TranslatorEngine
  private onDraft: OnDraftCallback | null = null
  private draftSkipped = false
  private lifetime = new AbortController()

  constructor(draftEngine: TranslatorEngine, refineEngine: TranslatorEngine,
    private initialDirection?: () => readonly [Language, Language] | undefined) {
    this.draftEngine = draftEngine
    this.refineEngine = refineEngine
  }

  /** Set the callback for draft result emission. Called by pipeline. */
  setOnDraft(callback: OnDraftCallback): void {
    this.onDraft = callback
  }

  async initialize(): Promise<void> {
    if (this.lifetime.signal.aborted) this.lifetime = new AbortController()
    const lifetime = this.lifetime.signal
    const direction = this.initialDirection?.()
    this.draftSkipped = !!direction && this.draftEngine.supportsDirection?.(...direction) === false
    if (!this.draftSkipped) await this.draftEngine.initialize()
    lifetime.throwIfAborted()
    await this.refineEngine.initialize()
    lifetime.throwIfAborted()
  }

  async translate(text: string, from: Language, to: Language, context?: TranslateContext): Promise<string> {
    if (!text.trim()) return ''
    if (from === to) return text
    // OPUS may finish after its cue was cancelled. Keep the original lifetime
    // even if this translator has since been initialized for another session.
    const lifetime = this.lifetime.signal
    const check = (): void => {
      lifetime.throwIfAborted()
      context?.signal?.throwIfAborted()
    }
    check()
    if (this.draftEngine.supportsDirection?.(from, to) === false) {
      // A restricted fast model must never expose the wrong language as a
      // preview or fallback. Go straight to the compatible translator.
      const translated = await this.refineEngine.translate(text, from, to, context)
      check()
      return translated
    }
    if (this.draftSkipped) {
      await this.draftEngine.initialize()
      check()
      this.draftSkipped = false
    }

    // Stage 1: Fast draft translation
    const draftText = await this.draftEngine.translate(text, from, to, context)
    check()

    // Emit draft result via callback so pipeline can forward it
    if (this.onDraft && draftText) {
      this.onDraft({
        sourceText: text,
        translatedText: draftText,
        sourceLanguage: from,
        targetLanguage: to,
        timestamp: Date.now(),
        translationStage: 'draft'
      })
      check()
    }

    // Stage 2: LLM refinement
    try {
      const refinedText = await this.refineEngine.translate(text, from, to, context)
      check()

      // Only return refined if it actually differs from draft (save visual churn)
      if (refinedText && refinedText !== draftText) {
        return refinedText
      }
    } catch (err) {
      check()
      // If refinement fails, fall back to draft silently
      log.warn('Refinement failed, using draft:', err)
    }

    return draftText
  }

  async dispose(): Promise<void> {
    this.lifetime.abort()
    this.onDraft = null
    // Dispose both engines safely
    try {
      await this.draftEngine.dispose()
    } catch (err) {
      log.warn('Error disposing draft engine:', err)
    }
    try {
      await this.refineEngine.dispose()
    } catch (err) {
      log.warn('Error disposing refine engine:', err)
    }
  }
}
