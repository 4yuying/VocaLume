import { independentMessage, spokenModelInput, spokenSpacing, spokenSubject } from './spoken-japanese'
import { CaptionLoopError, unpromptedCaptionLoop } from './caption-loop'
import { canRewriteCantonese, isLocalCaptionTranslator } from '../../engine-selection'
import { matchingYoutubeGlossary } from '../../../../extension/youtube-glossary.mjs'
import { gameCaptionTerms, gameModelInput, localizeSquad, recoverScoreTerm } from '../japanese-game-context'
import { jaZhCaptionExamples, plamoHistory, plamoTraditionalCaptionTerms } from '../../main/plamo-3-prompt'
import { join } from 'path'
import { TranslationRequestCache } from './translation-request-cache'
import { DialectHandoff } from './dialect-handoff'
import { translationContextForModel } from '../../main/translation-session'
import type { TranslatorEngine, Language, TranslateContext } from '../types'
import { getGGUFDir, downloadGGUF } from '../model-downloader'
import { waitForTransfer } from '../model-transfer'
import type { WorkerInitOptions } from '../../main/worker-pool'
import { workerPool, WorkerTerminatedError, type WorkerPool } from '../../main/worker-pool'
import { createLogger } from '../../main/logger'
import { greetingTranslation, normalizeGreetingSource } from '../../../../extension/streamer-vocabulary.mjs'
import { gameTermTranslation, selectGameTerminology } from '../../../../extension/game-vocabulary.mjs'
import { shortJaZhTranslation, expandJapaneseContractions, normalizeAudioCheck, shortVolumeQuestion } from './ja-zh-short'
import { contextualShortReply } from './contextual-short-reply'
import { protectNames, alreadyTargetLanguage, isNonLinguisticText } from '../../../../extension/translation-guards.mjs'
import { englishShortChatTranslation, validateTranslation } from '../../../../extension/translation-policy.mjs'

export interface GGUFVariantConfig {
  bytes?: number
  filename: string
  url: string
  sha256?: string
}

/**
 * Abstract base class for LLM-based translator engines that run via
 * the shared node-llama-cpp UtilityProcess worker pool.
 *
 * Subclasses provide model-specific configuration via template methods;
 * the lifecycle (initialize → download → acquire worker → translate → dispose)
 * is handled entirely by this base class.
 */
export abstract class LlamaWorkerTranslator implements TranslatorEngine {
  abstract readonly id: string
  abstract readonly name: string
  readonly isOffline = true

  // Text only and in memory. A long page and the one read before it both fit.
  private readonly translationRequests = new TranslationRequestCache(512, 1_800_000)
  private textRevision = 0
  /** Page texts this engine finished, each with a way to look at it once more. */
  private readonly finished = new Map<string, (signal: AbortSignal, group?: string) => Promise<string>>()
  protected initialized = false
  private initPromise: Promise<void> | null = null
  private disposing: Promise<void> | null = null
  protected captureLoad?: Promise<void>
  protected onProgress?: (message: string) => void
  protected variant: string
  protected kvCacheQuant: boolean
  protected modelPath: string = ''
  private _log: ReturnType<typeof createLogger> | null = null
  /** Aborted by `interrupt`. An interrupted engine is finished: it starts no
   * load and sends no request, so nothing it queued can reload its model after
   * the worker was stopped for someone else. */
  private interruption = new AbortController()

  /** The worker this engine runs in. Production shares one; a prototype may
   * pass its own so its model never enters the shared worker's queue. */
  protected pool: WorkerPool

  constructor(options?: { onProgress?: (message: string) => void; variant?: string; kvCacheQuant?: boolean; pool?: WorkerPool }) {
    this.pool = options?.pool ?? workerPool
    const report = options?.onProgress
    this.onProgress = report && (message => {
      try { report(message) } catch { /* A closed progress view must not interrupt model ownership. */ }
    })
    this.variant = options?.variant ?? 'Q4_K_M'
    this.kvCacheQuant = options?.kvCacheQuant ?? true
  }

  private get log(): ReturnType<typeof createLogger> {
    if (!this._log) this._log = createLogger(this.id)
    return this._log
  }

  // ── Template methods (override in subclasses) ──────────────────────

  /** Return the GGUF variant config map for the current model */
  protected abstract getVariants(): Record<string, GGUFVariantConfig>

  /** Human-readable label shown in progress messages (e.g. "Hunyuan-MT 7B") */
  protected abstract getModelSizeLabel(): string

  /** Extra WorkerInitOptions fields (e.g. modelType, draftModelPath) */
  protected getExtraInitOptions(): Partial<WorkerInitOptions> {
    return {}
  }

  /**
   * Hook called after model download but before worker acquire.
   * Subclasses can use this to prepare additional resources (e.g. draft models).
   */
  protected async afterDownload(): Promise<void> {
    // no-op by default
  }

  /** Hook called after worker reports model loaded */
  protected getLoadedSuffix(): string {
    return ''
  }

  // ── Lifecycle ──────────────────────────────────────────────────────

  cancelPendingLoad(): void {
    if (!this.initialized) this.interruption.abort()
  }

  async initialize(): Promise<void> {
    if (this.disposing) await this.disposing
    if (this.initPromise) return this.initPromise
    this.initPromise = this.doInitialize().catch(error => { this.initPromise = null; throw error })
    return this.initPromise
  }

  /** Prepare files without taking ownership of the shared worker. */
  async downloadModel(): Promise<string> {
    const variants = this.getVariants()
    const variantConfig = variants[this.variant] ?? variants['Q4_K_M']!
    const { filename, url, sha256, bytes } = variantConfig
    if (bytes !== undefined) return downloadGGUF(filename, url, this.onProgress, sha256, { bytes })
    await downloadGGUF(filename, url, this.onProgress, sha256)
    return join(getGGUFDir(), filename)
  }

  private async doInitialize(): Promise<void> {
    if (this.initialized) return

    this.modelPath = await this.downloadModel()
    this.interruption.signal.throwIfAborted()
    await this.afterDownload()
    this.interruption.signal.throwIfAborted()

    const label = this.getModelSizeLabel()
    this.onProgress?.(`Starting ${label} worker...`)

    await this.pool.acquire({
      modelPath: this.modelPath,
      kvCacheQuant: this.kvCacheQuant,
      ...this.getExtraInitOptions()
    }, this.onProgress, this.interruption.signal)

    // The worker may finish acquiring just as a primary load is retired.
    if (this.interruption.signal.aborted) {
      await this.pool.release()
      this.interruption.signal.throwIfAborted()
    }
    this.initialized = true
    const suffix = this.getLoadedSuffix()
    this.onProgress?.(`${label} model loaded${suffix}`)
  }

  private serialContext(text: string, from: Language, to: Language, context?: TranslateContext): Omit<TranslateContext, 'signal' | 'onPartial'> | undefined {
    const terms = selectGameTerminology(text, from, to, context?.glossary)
    if (!context && !terms.length) return undefined
    // A page group selects a PLaMo transport, never model context or a Hy-MT3 cache key.
    const {signal: _signal, onPartial: _onPartial, residentRetry: _residentRetry, canRetryDialect: _canRetryDialect, spokenCaption: _spokenCaption, captionSource: _captionSource, webGroup: _webGroup, pageHeading: _pageHeading, pageNames: _pageNames, pagePrompt: _pagePrompt, rank: _rank, livePagePair: _livePagePair, ...value} = context || {previousSegments: []}
    return { ...value, previousSegments: value.previousSegments || [], ...(terms.length && {glossary:[...(context?.glossary || []), ...terms]}) }
  }

  protected get workerOptions(): WorkerInitOptions {
    return { modelPath: this.modelPath, kvCacheQuant: this.kvCacheQuant, ...this.getExtraInitOptions() }
  }

  canRetryFromMemory(): boolean {
    return this.initialized && !this.disposing && !this.interruption.signal.aborted &&
      this.pool.idleFor(this.workerOptions)
  }

  async translate(text: string, from: Language, to: Language, context?: TranslateContext): Promise<string> {
    if (!text.trim()) return ''
    if (context?.residentRetry && !this.canRetryFromMemory()) throw new Error('Local retry no longer available')
    const asked = text
    // Qwen names Cantonese directly. Other recognizers use zh with a rewrite flag.
    const rewriteCantonese = canRewriteCantonese(this.id) && to === 'zh' &&
      (from === 'yue' || (from === 'zh' && context?.cantoneseToWrittenChinese))
    if (from === to && !rewriteCantonese) return text
    // Some recognizers report zh for both Mandarin and Cantonese. Only an explicit
    // speech selection changes the general Hy-MT3 prompt, never the STT result.
    const cantoneseSpeech = this.id === 'hunyuan-mt-3' && from === 'zh' &&
      context?.captionSource === 'yue' && to !== 'zh' && to !== 'yue'
    // PLaMo uses yue only as an internal rewrite marker, never as a language tag.
    const plamoSource = this.id === 'plamo-3' && from === 'yue' && to !== 'zh' ? 'zh' : from
    const workerFrom = rewriteCantonese || cantoneseSpeech ? 'yue' : plamoSource
    context?.signal?.throwIfAborted()
    this.interruption.signal.throwIfAborted()
    if (this.id === 'hunyuan-mt-3' && context?.glossary?.length) {
      // Bind user terms to the spelling in this cue. In particular, an ASCII
      // abbreviation inside another word must not become a model instruction.
      context = { ...context, glossary: matchingYoutubeGlossary(text, context.glossary) }
    }
    // こん + a name the viewer keeps (こんすい with 星街すいせい in the glossary) is a
    // time-neutral hello. A personal term for the greeting itself wins.
    const glossaryNames = (context?.glossary ?? []).map(entry => entry.source).filter(Boolean)
    const greetingTerm = context?.glossary?.some(entry => /^(?:こん|コン|kon)/iu.test(entry.source ?? '') && text.includes(entry.source))
    if (from === 'ja' && !greetingTerm) {
      if (to === 'zh') {
        const greeting = greetingTranslation(text, glossaryNames)
        if (greeting) return greeting
      }
      text = normalizeGreetingSource(text, glossaryNames)
    }
    const hasGlossary = context?.glossary?.some(entry => entry.source?.trim() && text.includes(entry.source))
    if (isNonLinguisticText(text) && !hasGlossary) return text
    const personalGlossary = context?.glossary ?? []
    const plamoTerms = this.id === 'plamo-3'
      ? plamoTraditionalCaptionTerms(text, from, to).filter(term => !personalGlossary.some(entry => entry.source === term.source))
      : []
    const namingGlossary = plamoTerms.length ? [...personalGlossary, ...plamoTerms] : context?.glossary
    const japanesePage = this.id === 'plamo-3' && from === 'ja' && to === 'zh' &&
      !!(context?.pageNames || context?.webGroup) && !personalGlossary.length
    const protectedSource = protectNames(text, namingGlossary, [], japanesePage)
    if (!rewriteCantonese && alreadyTargetLanguage(text, from, to) && !hasGlossary) return text
    if (protectedSource.entries.length && !/[\p{L}\p{N}]/u.test(protectedSource.body)) return protectedSource.restore(protectedSource.text)
    if (!hasGlossary) {
      if (this.id === 'plamo-3' && from === 'en' && to === 'zh') {
        const short = englishShortChatTranslation(text)
        if (short !== undefined) return short
      }
      const reply = contextualShortReply(text, from, to, context?.sourceContext)
      if (reply !== undefined) return reply
      const term = gameTermTranslation(text, from, to)
      if (term) return term
    }
    // User terminology wins. Otherwise known standalone greetings need no GPU
    // inference, and a longer opening is normalized without touching names.
    if (from === 'ja' && to === 'zh' && !hasGlossary) {
      context?.signal?.throwIfAborted()
      this.interruption.signal.throwIfAborted()
      const greeting = greetingTranslation(text)
      if (greeting) return greeting
      const short = shortJaZhTranslation(text)
      if (short !== undefined) return short
      text = expandJapaneseContractions(normalizeGreetingSource(text))
    }
    const revision = this.textRevision
    if (!this.initialized && this.captureLoad) {
      // Release an obsolete cue immediately. The next cue still owns the shared startup.
      await waitForTransfer(this.captureLoad, this.requestSignal(context?.signal))
      if (revision !== this.textRevision) throw new Error('Translation cache disposed')
      context?.signal?.throwIfAborted()
      this.interruption.signal.throwIfAborted()
    }
    if (!this.initialized) {
      throw new Error(`[${this.id}-worker] Not initialized`)
    }

    const t0 = performance.now()
    const serialContext = structuredClone(translationContextForModel(
      this.serialContext(text, from, to, context) ?? { previousSegments: [] }, this.workerOptions.modelType ?? ''
    ))
    // Lock only these unambiguous Pokémon terms; personal glossary overrides
    // were already excluded by selectGameTerminology. Keep display source intact.
    const lockedTerms = [...selectGameTerminology(text, from, to, context?.glossary), ...(context?.glossary || [])]
      .filter(entry => from === 'ja' && to === 'zh' && ['ポケカ', 'ポケモンカード', 'ポケモン'].includes(entry.source))
    let modelInput = text
    if (this.id === 'plamo-3' && from === 'ja' && to === 'zh') {
      const contextual = gameCaptionTerms(text, serialContext?.previousSegments ?? [])
      modelInput = gameModelInput(text, contextual, personalGlossary)
      const precise = [...plamoTerms, ...contextual].filter(entry =>
        ['サーマルシャツ', 'サーマルグリス', 'サーマルペースト', 'ペース', 'フェース', 'スペース',
          'オルト', 'ボルト', 'ボイチャ', 'インパウンド', 'オイルリーグ', 'オイルリグ', 'シーフ',
          '風ルーン', '星ルーン', 'カゼルーン', 'ホシルーン', 'ルーン', 'クラフトテーブル', 'パリィ', 'パリ', 'ゆみ', '泳ぎボンベ', '泳ぎコンベ', '泳ぎのボンベ', '泳ぎのコンベ',
          'ポート', 'ボート', 'ゼロスト', '探検', '探険', 'ヘイト',
          'スタミナ', 'リング', 'アンチ', 'リンコン', 'リコン', 'オブザーバー視点', 'オブザー視点',
          'ヘビカク', 'ヘビ拡', 'ヘビ拡マガ', 'エネルギー格魔が', 'エネルギー拡マガ', 'スナイパー拡マガ',
          'パイル', 'バッテトイレ', 'バッテと医療', '医療キッター', 'ワンチャン', '射線', '車線', '2パ', '２パ',
          'モブ', '漁ってる', '漁っている', '漁ってた', '漁っていた', '漁る', 'ファーム', 'ノーヒット',
          'キル', 'グレ', 'キングダム', '最終アンチ', '上キープ', 'キルポ', 'ピーク', 'ピーキー', 'ヘムロック', 'プラウラー', 'パイロン', 'ウルト', 'ウル促', '蘇生', 'チュニック', 'チュニッシュ', 'ワンちゃん'].includes(entry.source) &&
        !personalGlossary.some(user => user.source && text.includes(user.source) &&
          (user.source.includes(entry.source) || entry.source.includes(user.source))))
      lockedTerms.push(...precise)
    }
    if (isLocalCaptionTranslator(this.id) && from === 'ja' && to === 'zh' && !hasGlossary) {
      modelInput = normalizeAudioCheck(modelInput)
      const question = shortVolumeQuestion(modelInput)
      if (question) return question
    }
    // A glossary hint alone still lets PLaMo conflate music and sound
    // effects. Restore the exact noun, with no marker gaps between Han words.
    const music = this.id === 'plamo-3' && from === 'en' && to === 'zh' && !hasGlossary
      ? text.match(/\bbackground music\b/iu)?.[0] : undefined
    if (music) lockedTerms.push({ source: music, target: '背景音樂' })
    const spoken = !!context?.spokenCaption && this.id === 'plamo-3' && from === 'ja' && to === 'zh' &&
      !context.pagePrompt && !context.pageNames && !context.webGroup && !hasGlossary
    if (spoken) {
      const isolated = independentMessage(modelInput)
      modelInput = spokenModelInput(modelInput)
      if (isolated && serialContext && !personalGlossary.length) serialContext.previousSegments = []
    }
    const captionSpacing = (value: string): string => spoken
      ? spokenSubject(text, spokenSpacing(value, lockedTerms)) : music
      ? value.replace(/(?<=\p{Script=Han}) +(?=背景音樂)|(?<=背景音樂) +(?=\p{Script=Han})/gu, '') : value
    const protectedText = protectNames(modelInput, namingGlossary, lockedTerms, japanesePage)
    // Exact text, direction, model options, register and terminology all belong
    // to the key. Nothing is normalized away from what the model sees.
    const webGroup = this.id === 'plamo-3' ? context?.webGroup : undefined
    const pagePrompt = this.id === 'plamo-3' && context?.pagePrompt === true
    const pageHeading = webGroup ? context?.pageHeading : undefined
    // The page run only chooses a transport, so a reloaded page finds its paragraphs here.
    const baseKey = JSON.stringify([this.workerOptions, text, from, workerFrom, to, serialContext, !!webGroup, pageHeading, japanesePage, pagePrompt, spoken, modelInput])
    // A single-attempt retry must not take over a normal caller's in-flight retry policy.
    const key = context?.residentRetry ? 'resident:' + baseKey : context?.canRetryDialect ? 'dialect:' + baseKey : baseKey
    const accept = (output: string): string => {
      const restored = captionSpacing(protectedText.restore(output))
      const localized = this.id === 'plamo-3' && from === 'ja' && to === 'zh'
        ? localizeSquad(text, restored, serialContext?.previousSegments ?? [], personalGlossary)
        : restored
      return validateTranslation(localized, `${from}-${to}`, text, serialContext?.glossary, false, japanesePage)
    }
    // Validate inside the cache task: rejecting only at the browser leaves the
    // bad native result cached, so retrying the same caption can never recover.
    const result = await this.translationRequests.run(key, async (signal, onPartial) => {
      const history = serialContext?.previousSegments
      const checkLoop = this.id === 'plamo-3' && from === 'ja' && to === 'zh' && !!history?.length
      const looping = (value: string): boolean => checkLoop && unpromptedCaptionLoop(text, value)
      const request = (requestContext: typeof serialContext, requestSignal = signal): Promise<string> => this.pool.sendRequest(
        { type: 'translate', text: protectedText.text, from: workerFrom, to, context: requestContext, ...(pagePrompt && { pagePrompt }), ...(webGroup && { webGroup, pageHeading }),
          ...(pagePrompt && !webGroup && context?.rank === 0 && context.livePagePair === true && { livePagePair: true }),
          ...(this.id === 'plamo-3' && context?.rank !== undefined && { rank: context.rank }) },
        'translate', this.workerOptions, requestSignal,
        context?.onPartial ? value => { if (!requestSignal.aborted && !looping(value)) onPartial(value) } : undefined
      )
      const output = context?.residentRetry
        ? await this.pool.sendResidentTranslation(
          { type: 'translate', text: protectedText.text, from: workerFrom, to, context: serialContext }, this.workerOptions, signal)
        : await request(serialContext)
      let validated: string
      try {
        // A history example can cause an early stop after the first
        // clause. Retry only a tiny comma-terminated fragment of a long,
        // multi-clause source; do not penalize a concise complete answer.
        if (this.id === 'plamo-3' && from === 'ja' && to === 'zh' && serialContext?.previousSegments?.length &&
            /[、。！？!?].{10,}/u.test(text) && !/[、,，]\s*$/u.test(text) && /[、,，]\s*$/u.test(output) &&
            text.length >= 18 && output.trim().length * 3 < text.length) {
          throw new Error('Incomplete caption after history')
        }
        validated = accept(output)
        // A new question can inherit the last answer verbatim. Retry
        // without that history only when the source is clearly different.
        const prior = serialContext?.previousSegments?.at(-1)
        if (this.id === 'plamo-3' && from === 'ja' && to === 'zh' && prior &&
            text.length >= 10 && /どこ|誰|だれ|なんで|どうして|[?？]/u.test(text) &&
            prior.translated === validated && !text.includes(prior.source) && !prior.source.includes(text)) {
          throw new Error('Unrelated repeated translation')
        }
      } catch (invalid) {
        if (signal.aborted || context?.residentRetry) throw invalid
        // On the first cue there is no history to drop. If a score call
        // failed language validation, protect the term before one local
        // retry. Keep validation and cancellation on both attempts.
        if (this.id === 'plamo-3' && from === 'ja' && to === 'zh' && /[ァ-ヶ]/u.test(output)) {
          const score = recoverScoreTerm(text, personalGlossary)
          if (score && output.includes(score.source)) {
            const marked = protectNames(modelInput, namingGlossary, [...lockedTerms, score])
            if (marked.text !== protectedText.text) {
              const corrected = await this.pool.sendRequest(
                { type:'translate', text:marked.text, from, to, context:{ ...serialContext, previousSegments:[] } },
                'translate', this.workerOptions, signal
              )
              const restored = marked.restore(corrected)
                .replace(/(?<=\p{Script=Han}) +(?=擊殺分)|(?<=擊殺分) +(?=\p{Script=Han})/gu, '')
              return validateTranslation(restored, 'ja-zh', text, serialContext?.glossary)
            }
          }
        }
        // Greedy decoding repeats the same output for the same prompt. When
        // caption history shaped a rejected result (a name left in kana, a lost
        // marker), the history-free prompt is the one retry that can differ.
        if (!serialContext?.previousSegments?.length) throw invalid
        // Only the final router can offer a fully resident alternative. Never
        // hand off user terms or skip normal recovery for other failures.
        // The task signal above belongs to all listeners. A cancelled first
        // listener must not force another live listener to redo this request.
        if (context?.canRetryDialect && this.id === 'plamo-3' && invalid instanceof Error &&
            invalid.name === 'TranslationValidationError' && !serialContext.glossary?.length &&
            !protectedText.entries.length && context.canRetryDialect()) throw new DialectHandoff(invalid)
        this.log.warn(`Retrying ${from}→${to} without caption history after rejected output`)
        const retry = accept(await request({ ...serialContext, previousSegments: [] }))
        if (looping(retry)) throw new CaptionLoopError('Repeated translation after caption recovery')
        return retry
      }
      if (context?.residentRetry) {
        if (looping(validated)) throw new CaptionLoopError('Repeated translation after caption recovery')
        return validated
      }
      // A demonstrative at the end of a complete utterance sometimes
      // becomes an unfinished Chinese determiner. A single time-bounded
      // retry is safer than inserting a noun or re-punctuating every cue.
      if (spoken && history?.length && !this.pool.hasPendingRequests &&
          performance.now() - t0 < 700 && /(?:あれ|それ|これ)(?:だ[よね]|です[よね]?)[。！!]?$/u.test(text) &&
          /(?:這|那)(?:種|個類型的|樣的)$/u.test(validated) && !/[「」『』]/u.test(text)) {
        signal.throwIfAborted()
        const bounded = AbortSignal.any([signal, AbortSignal.timeout(450)])
        try {
          const revised = accept(await request({ ...serialContext, previousSegments: [] }, bounded))
          bounded.throwIfAborted()
          if (!looping(revised) && !/(?:這|那)(?:種|個類型的|樣的)$/u.test(revised)) return revised
        } catch { signal.throwIfAborted() }
      }
      if (!looping(validated)) return validated

      // Do not re-enter outer validation recovery, cache the loop or delay a
      // waiting caption. Only retry if the effective PFML3 prompt will change.
      const elapsed = performance.now() - t0
      signal.throwIfAborted()
      if (elapsed >= 1000 || this.pool.hasPendingRequests ||
          !jaZhCaptionExamples(plamoHistory(history, protectedText.text), protectedText.text).length) {
        throw new CaptionLoopError('Repeated translation in live caption')
      }
      const deadline = AbortSignal.timeout(Math.min(800, Math.ceil(1500 - elapsed)))
      const bounded = AbortSignal.any([signal, deadline])
      try {
        const retry = accept(await request({ ...serialContext, previousSegments: [] }, bounded))
        bounded.throwIfAborted()
        if (!looping(retry)) return retry
      } catch (error) {
        signal.throwIfAborted()
        throw new CaptionLoopError('Caption recovery failed', { cause: error })
      }
      throw new CaptionLoopError('Repeated translation after caption recovery')
    }, this.requestSignal(context?.signal), context?.onPartial ? value => {
      const restored = captionSpacing(protectedText.restorePartial(value))
      if (restored.trim()) context.onPartial!(restored)
    } : undefined)
    const ms = performance.now() - t0
    this.log.debug(`translate ${from}→${to} inputLen=${text.length} outputLen=${result.length} time=${ms.toFixed(0)}ms`)
    // Even a cache hit yields before installing the review. A handoff or
    // cancelled caller must not restore the old document's review rights.
    if (revision === this.textRevision && !context?.signal?.aborted && pagePrompt && to === 'zh' && !protectedText.entries.length && !serialContext?.glossary?.length && !serialContext?.previousSegments?.length) {
      const name = JSON.stringify([asked, from, to, pageHeading ?? ''])
      this.finished.delete(name)
      const look = async (signal: AbortSignal, group?: string): Promise<string> => {
        // Native clients provide the same document group as the original request.
        if (group !== undefined && group !== (webGroup ?? '')) return ''
        const output = await this.pool.review({ text: protectedText.text, from, to, ...(pageHeading && { pageHeading }) }, this.workerOptions, signal)
        // Cancellation, a new draft or disposal can win after worker delivery.
        if (signal.aborted || this.finished.get(name) !== look || !output.trim()) return ''
        let better: string
        try { better = accept(output) } catch { return '' }
        this.translationRequests.replace(key, better)
        return better
      }
      this.finished.set(name, look)
      if (this.finished.size > 400) this.finished.delete(this.finished.keys().next().value!)
    }
    return result
  }

  /** Look at a finished page text once more, with the model that wrote it. '' keeps what the reader has. */
  async review(text: string, from: Language, to: Language, context: { signal: AbortSignal; pageHeading?: string; webGroup?: string }): Promise<string> {
    const look = this.initialized ? this.finished.get(JSON.stringify([text, from, to, context.pageHeading ?? ''])) : undefined
    return look ? look(this.requestSignal(context.signal), context.webGroup) : ''
  }

  async translateIncremental(
    text: string,
    previousOutput: string,
    from: Language,
    to: Language,
    context?: TranslateContext
  ): Promise<string> {
    if (!text.trim()) return previousOutput || ''
    // These models always translate the complete input. Reuse the validated path
    // across interim, incremental and final requests, including cancellation.
    if (isLocalCaptionTranslator(this.id)) return this.translate(text, from, to, context)
    if (from === to) return text
    if (isNonLinguisticText(text) || protectNames(text, context?.glossary).entries.length || alreadyTargetLanguage(text, from, to)) return this.translate(text, from, to, context)
    if (!this.initialized) {
      throw new Error(`[${this.id}-worker] Not initialized`)
    }

    const result = await this.pool.sendRequest(
      { type: 'translate-incremental', text, previousOutput, from, to, context: this.serialContext(text, from, to, context) },
      'translate-incremental', this.workerOptions, this.requestSignal(context?.signal)
    )
    return validateTranslation(result, `${from}-${to}`, text, context?.glossary)
  }

  /**
   * SSBD (Self-Speculative Biased Decoding) translation for re-translation (#607).
   * Uses the previous translation as a speculative draft, verifying tokens in batch.
   * Only re-generates from the divergence point, significantly speeding up
   * re-translations when the source text is only slightly changed.
   *
   * Falls back to regular translate if SSBD fails in the worker.
   *
   * @param text - New source text to translate
   * @param previousOutput - Previous translation to use as speculative draft
   * @param from - Source language
   * @param to - Target language
   * @param context - Translation context (glossary, previous segments)
   */
  async translateSSBD(
    text: string,
    previousOutput: string,
    from: Language,
    to: Language,
    context?: TranslateContext
  ): Promise<string> {
    if (!text.trim()) return previousOutput || ''
    // These models always translate the complete input. Reuse the validated path
    // across interim, incremental and final requests, including cancellation.
    if (isLocalCaptionTranslator(this.id)) return this.translate(text, from, to, context)
    if (from === to) return text
    if (isNonLinguisticText(text) || protectNames(text, context?.glossary).entries.length || alreadyTargetLanguage(text, from, to)) return this.translate(text, from, to, context)
    if (!this.initialized) {
      throw new Error(`[${this.id}-worker] Not initialized`)
    }

    const t0 = performance.now()
    const result = await this.pool.sendRequest(
      { type: 'translate-ssbd', text, previousOutput, from, to, context: this.serialContext(text, from, to, context) },
      'translate-ssbd', this.workerOptions, this.requestSignal(context?.signal)
    )
    const ms = performance.now() - t0
    this.log.debug(`ssbd ${from}→${to} inputLen=${text.length} outputLen=${result.length} time=${ms.toFixed(0)}ms`)
    return validateTranslation(result, `${from}-${to}`, text, context?.glossary)
  }

  /**
   * SimulMT translation with persistent KV cache session (#550).
   * Uses a multi-turn conversational format where the system prompt
   * and prior context are cached in KV, reducing latency for
   * incremental translation during simultaneous interpreting.
   *
   * @param text - Current source text (may be partial clause)
   * @param previousOutput - Previous translation to extend
   * @param from - Source language
   * @param to - Target language
   * @param isRevision - True when full clause arrived, retranslate for accuracy
   * @param context - Translation context (glossary, previous segments)
   */
  async translateSimulMt(
    text: string,
    previousOutput: string,
    from: Language,
    to: Language,
    isRevision: boolean,
    context?: TranslateContext
  ): Promise<string> {
    if (!text.trim()) return previousOutput || ''
    // These models always translate the complete input. Reuse the validated path
    // across interim, incremental and final requests, including cancellation.
    if (isLocalCaptionTranslator(this.id)) return this.translate(text, from, to, context)
    if (from === to) return text
    if (isNonLinguisticText(text) || protectNames(text, context?.glossary).entries.length || alreadyTargetLanguage(text, from, to)) return this.translate(text, from, to, context)
    if (!this.initialized) {
      throw new Error(`[${this.id}-worker] Not initialized`)
    }

    const t0 = performance.now()
    const result = await this.pool.sendRequest(
      { type: 'translate-simulmt', text, previousOutput, from, to, isRevision, context: this.serialContext(text, from, to, context) },
      'translate-simulmt', this.workerOptions, this.requestSignal(context?.signal)
    )
    const ms = performance.now() - t0
    const label = isRevision ? 'simulmt-rev' : 'simulmt-incr'
    this.log.debug(`${label} ${from}→${to} inputLen=${text.length} outputLen=${result.length} time=${ms.toFixed(0)}ms`)
    return validateTranslation(result, `${from}-${to}`, text, context?.glossary)
  }

  /** Reset the persistent SimulMT session (e.g. on speech segment boundary) */
  resetSimulMtSession(): void {
    if (this.initialized && !isLocalCaptionTranslator(this.id)) {
      this.pool.sendFireAndForget({ type: 'simulmt-reset' }, this.modelPath)
    }
  }

  /** Stops the shared worker immediately. A load in progress rejects instead of
   * finishing, and the next request respawns the worker. `dispose` still
   * releases this engine's reference afterwards. */
  interrupt(reason: string): void {
    // Terminate first, so work in progress fails as terminated rather than as
    // a cancellation sent to a process that is about to be killed.
    this.pool.terminate(reason)
    if (!this.interruption.signal.aborted) this.interruption.abort(new WorkerTerminatedError(reason))
  }

  /** The caller's signal, also aborted when this engine is interrupted. */
  private requestSignal(signal?: AbortSignal): AbortSignal {
    this.interruption.signal.throwIfAborted()
    return signal ? AbortSignal.any([signal, this.interruption.signal]) : this.interruption.signal
  }

  /** Retain model weights across a handoff, without the previous client's text. */
  clearTextHistory(): void {
    this.textRevision++
    this.translationRequests.clear()
    this.finished.clear()
  }

  dispose(): Promise<void> {
    if (this.disposing) return this.disposing
    // Publish the shared completion before clearing history can trigger abort callbacks.
    const done = Promise.withResolvers<void>()
    this.disposing = done.promise.finally(() => { this.disposing = null })
    void this.disposeOnce().then(done.resolve, done.reject)
    return this.disposing
  }

  private async disposeOnce(): Promise<void> {
    this.clearTextHistory()
    const pending = this.captureLoad
    this.captureLoad = undefined
    if (!pending && this.initPromise && !this.initialized) this.cancelPendingLoad()
    if (pending && !this.initialized) {
      // Cancel a queued acquire without killing a worker owned by another client.
      this.interruption.abort()
      await pending.catch(() => {})
    }
    const release = this.initialized
    this.initialized = false
    this.initPromise = null
    if (release) await this.pool.release()
  }
}
