import { power } from '../translation-power'
import { ipcMain } from 'electron'
import { prepareTextModel } from '../prepare-text-model'
import { ALL_LANGUAGES, type Language } from '../../engines/types'
import { HunyuanMT3Translator } from '../../engines/translator/HunyuanMT3Translator'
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

type TextEngine = 'plamo-3' | 'hunyuan-mt-3'
function createTextModel(id: TextEngine): TextModel {
  const options = { kvCacheQuant: store.get('slmKvCacheQuant') }
  return id === 'hunyuan-mt-3' ? new HunyuanMT3Translator(options) : new PLaMo3Translator(options)
}

export function createTextTranslator(ctx: AppContext, createOwnedTranslator: (id: TextEngine) => TextModel = createTextModel,
  { keepLoadedMs = 0 }: TextTranslatorOptions = {}) {
  let translating = false
  let ownedTranslator: TextModel | undefined
  let ownedEngine: TextEngine | undefined
  let ownedTranslatorReady = false
  let idleTimer: ReturnType<typeof setTimeout> | undefined

  const releaseOwned = async (): Promise<void> => {
    clearTimeout(idleTimer)
    const translator = ownedTranslator
    ownedTranslator = undefined
    ownedEngine = undefined
    ownedTranslatorReady = false
    await translator?.dispose()
  }

  return async (input: unknown, from: unknown, to: unknown, requestSignal?: AbortSignal, onPreview?: (text: string) => void): Promise<string> => {
    const turn = power.requireEnabled()
    requestSignal = requestSignal ? AbortSignal.any([turn, requestSignal]) : turn
    requestSignal.throwIfAborted()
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
    // Only the text tab opts into provisional output. Replies and phones
    // resolve through the same final-only promise as before.
    let prefix = ''
    const preview = (text: string): void => {
      if (!requestSignal?.aborted && text.trim()) onPreview?.(prefix + text)
    }
    let remainingRetries = MAX_LIVE_PREEMPTION_RETRIES
    try {
      // Pin the saved mode for this whole request. Never reuse the previous
      // engine's warm lease after the user has chosen a different one.
      const engine = store.get('translationEngine') === 'offline-hymt3' ? 'hunyuan-mt-3' : 'plamo-3'
      if (ownedTranslator && ownedEngine !== engine) await releaseOwned()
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
            return translator.translate(chunk, from, to, { previousSegments: [], glossary: customTerms, signal,
              ...(onPreview && { onPartial: (value: string) => { if (!signal.aborted) preview(value) } }) })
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
          requestSignal.throwIfAborted()
          ownedTranslator = createOwnedTranslator(engine)
          ownedEngine = engine
          // A first-time download must not keep live capture waiting in this queue.
          await ownedTranslator.downloadModel()
        }
      }
      // Shorter units release the live slot sooner and reduce wasted work
      // when an incoming caption interrupts a long document.
      const limit = ctx.pipeline?.active ? 96 : MAX_CHUNK_LENGTH
      const joiner = to === 'ja' || to === 'zh' ? '' : ' '
      const lines = source.split(/\r\n|\r|\n/)
      for (const [index, line] of lines.entries()) {
        if (index) prefix += '\n'
        const chunks = splitTranslationText(line, limit)
        for (const [part, chunk] of chunks.entries()) {
          if (part) prefix += joiner
          const value = await translateChunk(chunk)
          if (index + 1 < lines.length || part + 1 < chunks.length) preview(value)
          prefix += value
        }
      }
      requestSignal.throwIfAborted()
      return prefix
    } finally {
      try {
        if (ownedTranslatorReady && keepLoadedMs > 0 && ownedTranslator) {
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
  // Messages arrive in bursts; reloading the local model for each one took seconds.
  const translate = createTextTranslator(ctx, undefined, { keepLoadedMs: 3 * 60_000 })
  let active: { sender: Electron.WebContents; id: number; controller: AbortController } | undefined
  ipcMain.handle('translate-text', async (event, input: unknown, from: unknown, to: unknown, id?: number) => {
    if (id === undefined) return translate(input, from, to)
    if (!Number.isSafeInteger(id) || active) throw new Error('Invalid or busy text request')
    const sender = event.sender
    const controller = new AbortController()
    const cancel = (): void => controller.abort()
    active = { sender, id, controller }
    sender.once('destroyed', cancel)
    sender.once('did-start-navigation', cancel)
    try {
      return await translate(input, from, to, controller.signal, value => {
        if (!controller.signal.aborted && !sender.isDestroyed()) sender.send('text-preview', id, value)
      })
    } finally {
      sender.off('destroyed', cancel)
      sender.off('did-start-navigation', cancel)
      active = undefined
    }
  })
  ipcMain.handle('prepare-text', () => {
    if (process.env.VOCALUME_CAPTION_TIMING === '1') console.info('Model phase panel request')
    const turn = power.signal
    if (!power.enabled || (ctx.pipeline?.active && ctx.pipeline.transcriptionOnly)) return false
    return prepareTextModel(ctx, () => !active && !turn.aborted)
  })
  ipcMain.handle('cancel-text', (event, id: number) => {
    if (active && active.sender === event.sender && active.id === id) active.controller.abort()
  })
}
