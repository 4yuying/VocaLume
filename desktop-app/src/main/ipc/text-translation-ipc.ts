import { ipcMain } from 'electron'
import { ALL_LANGUAGES, type Language } from '../../engines/types'
import { PLaMo3Translator } from '../../engines/translator/PLaMo3Translator'
import { mergeGlossaries } from '../../engines/translator/glossary-manager'
import { phraseTranslation, splitTranslationText } from '../../../../extension/translation-policy.mjs'
import { selectDraftTerminology } from '../draft-glossary'
import { translateWrittenDraft } from '../draft-fidelity'
import { store } from '../store'
import type { AppContext } from '../app-context'
import { LiveWorkPreempted, liveWork } from '../live-work'

// Bound each inference so long pastes fit the local model's context window.
const MAX_INPUT_LENGTH = 3000
const MAX_CHUNK_LENGTH = 400
const MAX_LIVE_PREEMPTION_RETRIES = 2

function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && ALL_LANGUAGES.includes(value as Language)
}

type TextModel = Pick<PLaMo3Translator, 'downloadModel' | 'initialize' | 'translate' | 'dispose'>

export interface TextTranslatorOptions {
  /** Keep the owned model loaded this long after a request, so back-to-back requests skip the reload. 0 releases it at once. */
  keepLoadedMs?: number
}

export function createTextTranslator(ctx: AppContext, createOwnedTranslator: () => TextModel = () =>
  new PLaMo3Translator({
    kvCacheQuant: store.get('slmKvCacheQuant')
  }), { keepLoadedMs = 0 }: TextTranslatorOptions = {}) {
  let translating = false
  let ownedTranslator: TextModel | undefined
  let ownedTranslatorReady = false
  let idleTimer: ReturnType<typeof setTimeout> | undefined

  const releaseOwned = async (): Promise<void> => {
    clearTimeout(idleTimer)
    const translator = ownedTranslator
    ownedTranslator = undefined
    ownedTranslatorReady = false
    await translator?.dispose()
  }

  return async (input: unknown, from: unknown, to: unknown, requestSignal?: AbortSignal): Promise<string> => {
    requestSignal?.throwIfAborted()
    if (typeof input !== 'string' || !input.trim() || input.length > MAX_INPUT_LENGTH) throw new Error('Invalid text length')
    if (!isLanguage(from) || !isLanguage(to) || from === to) throw new Error('Invalid translation languages')
    if (translating) throw new Error('A text translation is already running')

    // Speech recognition writes 臺 where terminology and phrases expect 台 (開臺 → 開台).
    const source = from === 'zh' && to === 'ja' ? input.trim().replace(/臺/g, '台') : input.trim()
    const direction = `${from}-${to}`
    const customTerms = mergeGlossaries(store.get('glossaryTerms'), store.get('orgGlossaryTerms'))
    if (!customTerms.some(term => term.source && source.includes(term.source))) {
      const phrase = phraseTranslation(source, direction)
      if (phrase !== undefined) return phrase
    }

    translating = true
    clearTimeout(idleTimer)
    let succeeded = false
    let remainingRetries = MAX_LIVE_PREEMPTION_RETRIES
    try {
      const work = liveWork(ctx)
      const inferChunk = (chunk: string): Promise<string | null> => {
        return work.run('background', async workSignal => {
          const signal = requestSignal ? AbortSignal.any([workSignal, requestSignal]) : workSignal
          const pipeline = ctx.pipeline
          const liveTranslator = pipeline?.active ? pipeline.getTranslatorForBackgroundText() : null
          if (pipeline?.active && !liveTranslator) {
            throw new Error('Stop live translation to use text translation with these settings.')
          }
          const translator = liveTranslator ?? ownedTranslator
          if (!translator) return null
          signal.throwIfAborted()
          if (!liveTranslator && !ownedTranslatorReady) {
            await translator.initialize()
            ownedTranslatorReady = true
          }
          signal.throwIfAborted()
          if (direction !== 'zh-ja') {
            return translator.translate(chunk, from, to, { previousSegments: [], glossary: customTerms, signal })
          }
          const glossary = mergeGlossaries(selectDraftTerminology(chunk), customTerms)
          const result = await translateWrittenDraft(chunk, (text, draftSignal) =>
            translator.translate(text, from, to, { previousSegments: [], glossary, writingStyle: 'general', signal: draftSignal ?? signal }), signal)
          return result.text
        }, requestSignal)
      }

      const translateChunk = async (chunk: string): Promise<string> => {
        while (true) {
          try {
            const result = await inferChunk(chunk)
            requestSignal?.throwIfAborted()
            if (result !== null) return result
          } catch (error) {
            requestSignal?.throwIfAborted()
            if (!(error instanceof LiveWorkPreempted) || remainingRetries === 0) throw error
            remainingRetries--
            continue // Rejoin at background priority so the waiting caption runs first.
          }
          ownedTranslator = createOwnedTranslator()
          // A first-time download must not keep live capture waiting in this queue.
          await ownedTranslator.downloadModel()
        }
      }
      if (source.length <= MAX_CHUNK_LENGTH) {
        const result = await translateChunk(source)
        succeeded = true
        return result
      }

      const lines = []
      for (const line of source.split(/\r\n|\r|\n/)) {
        const chunks = []
        for (const chunk of splitTranslationText(line, MAX_CHUNK_LENGTH)) chunks.push(await translateChunk(chunk))
        lines.push(chunks.join(to === 'ja' || to === 'zh' ? '' : ' '))
      }
      succeeded = true
      return lines.join('\n')
    } finally {
      try {
        if (succeeded && keepLoadedMs > 0 && ownedTranslator) {
          idleTimer = setTimeout(() => { if (!translating) void releaseOwned().catch(() => undefined) }, keepLoadedMs)
          idleTimer.unref?.()
        } else {
          await releaseOwned()
        }
      } finally {
        translating = false
      }
    }
  }
}

export function registerTextTranslationIpc(ctx: AppContext): void {
  // Messages arrive in bursts; reloading PLaMo 3 for each one took seconds.
  const translate = createTextTranslator(ctx, undefined, { keepLoadedMs: 3 * 60_000 })
  ipcMain.handle('translate-text', (_event, input: unknown, from: unknown, to: unknown) => translate(input, from, to))
}
