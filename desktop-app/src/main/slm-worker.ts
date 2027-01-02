import { pageOutput } from './page-prompt'
import { runawayWatch, retryPageRun, soundBlocks, type SoundBlocks } from './page-runs'
import { alternativesFor, secondLook } from './second-look'
import { japaneseChineseInstruction, type WritingStyle } from './japanese-chinese-prompt'
import { buildHyMt3Prompt, hyMt3PromptEcho, HY_MT3_CAPTION_PARAMS } from './hy-mt3-prompt'
import { multilingualTranslationInstruction } from './multilingual-prompt'
import { boundedTranslation, TranslationCancelledError } from './bounded-translation'
import { PageMetal, pageCacheFormat } from './page-metal'
import { PlamoMetal, StandardContextRequired, GenerationLimitReached } from './plamo-metal'
import { buildPlamo3Parts, buildPlamo3Prompt, usesPageHeading, normalizeWrittenCantonese, type PlamoPart } from './plamo-3-prompt'
/**
 * UtilityProcess worker for SLM inference via node-llama-cpp.
 * Supports TranslateGemma, Hunyuan-MT, LFM2, and PLaMo models.
 * Runs in a separate process to avoid blocking the main process.
 *
 * IPC protocol:
 *   Main → Worker: { type: 'init', modelPath: string, kvCacheQuant?: boolean, modelType?: ModelType, draftModelPath?: string }
 *   Main → Worker: { type: 'translate', id: string, text: string, from: string, to: string }
 *   Main → Worker: { type: 'review', id: string, text: string, from: string, to: string, pageHeading?: string } (result: '' keeps the text)
 *   Main → Worker: { type: 'translate-incremental', id: string, text: string, previousOutput: string, from: string, to: string }
 *   Main → Worker: { type: 'translate-ssbd', id: string, text: string, previousOutput: string, from: string, to: string }
 *   Main → Worker: { type: 'translate-simulmt', id: string, text: string, previousOutput: string, from: string, to: string, isRevision: boolean }
 *   Main → Worker: { type: 'simulmt-reset' }
 *   Main → Worker: { type: 'summarize', id: string, transcript: string }
 *   Main → Worker: { type: 'dispose' }
 *   Worker → Main: { type: 'ready' }
 *   Worker → Main: { type: 'result', id: string, text: string }
 *   Worker → Main: { type: 'error', id?: string, message: string }
 */

import type { Llama, LlamaCompletion, LlamaModel, LlamaContext, LlamaContextSequence, Token } from 'node-llama-cpp'
import { realpath } from 'node:fs/promises'
import { LANG_NAMES_EN, LANG_NAMES_ZH } from '../engines/language-names'
import { formatGlossaryPrompt, selectApplicableGlossary } from '../engines/translator/glossary-utils'
import { buildJaZhFidelityGuidance, finishJaZhTranslation } from '../engines/translator/ja-zh-fidelity'
import { applyTaiwanLivestreamTerminology, normalizeHongKongChinese, normalizePageChinese, normalizeTaiwanChinese } from '../../../extension/taiwan-chinese.mjs'
import { finishZhJaTranslation } from '../engines/translator/zh-ja-fidelity'
import { createLogger, getLogLevel } from './logger'
import { resetTranslationHistory, translationContextForModel } from './translation-session'
import { lowerInferencePriority, macInferenceThreads, windowsInferenceThreads, windowsVramPadding } from '../engines/inference-resources'

const log = createLogger('slm-worker')
const inferenceStats = new Map<string, { count: number; total: number; inference: number; max: number }>()

function flushInferenceTiming(): void {
  if (inferenceStats.size === 0) return
  const summary = [...inferenceStats].map(([kind, { count, total, inference, max }]) =>
    `${kind} n=${count} avg=${Math.round(total / count)}ms inference=${Math.round(inference / count)}ms max=${Math.round(max)}ms`)
  log.info('Inference timing:', summary.join(' | '))
  inferenceStats.clear()
}

function recordInferenceTiming(kind: string, total: number, inference: number): void {
  let stats = inferenceStats.get(kind)
  if (!stats) {
    stats = { count: 0, total: 0, inference: 0, max: 0 }
    inferenceStats.set(kind, stats)
  }
  stats.count++
  stats.total += total
  stats.inference += inference
  stats.max = Math.max(stats.max, total)
  if (stats.count >= 50) flushInferenceTiming()
}

type ModelType = 'translategemma' | 'hunyuan-mt' | 'hunyuan-mt-15' | 'hunyuan-mt-2' | 'hunyuan-mt-3' | 'lfm2' | 'plamo' | 'plamo-3'

/** Messages sent from main process to this worker */
let activeRequest: {id:string,controller:AbortController,streamOutput?:boolean} | null = null

type WorkerInboundMessage =
  | {type:'cancel';id:string}
  | { type: 'init'; modelPath: string; kvCacheQuant?: boolean; modelType?: ModelType; draftModelPath?: string }
  | { type: 'translate'; id: string; pagePrompt?: boolean; pageHeading?: string; lane?: boolean; rank?: number; livePagePair?: true; text: string; from: string; to: string; context?: TranslateContextPayload }
  | { type: 'review'; id: string; text: string; from: string; to: string; pageHeading?: string }
  | { type: 'translate-incremental'; id: string; text: string; previousOutput: string; from: string; to: string; context?: TranslateContextPayload }
  | { type: 'translate-ssbd'; id: string; text: string; previousOutput: string; from: string; to: string; context?: TranslateContextPayload }
  | { type: 'translate-simulmt'; id: string; text: string; previousOutput: string; from: string; to: string; isRevision: boolean; context?: TranslateContextPayload }
  | { type: 'simulmt-reset' }
  | { type: 'summarize'; id: string; transcript: string }
  | { type: 'ger-correct'; id: string; text: string; language: string; glossary?: Array<{ source: string; target: string }> }
  | { type: 'dispose' }

interface TranslateContextPayload {
  writingStyle?: WritingStyle
  previousSegments?: Array<{ source: string; translated: string }>
  glossary?: Array<{ source: string; target: string }>
}

/**
 * Custom TokenPredictor that returns a fixed sequence of tokens as predictions.
 * Used for SSBD: the previous translation output tokens are fed as speculative
 * predictions, and node-llama-cpp's speculative decoding verifies them in batch.
 */
class FixedSequenceTokenPredictor {
  private tokens: Token[] = []
  private position = 0

  constructor(tokens: Token[]) {
    this.tokens = tokens
  }

  reset(): void {
    this.position = 0
  }

  pushTokens(tokens: Token[]): void {
    this.position += tokens.length
  }

  predictTokens(): Token[] {
    if (this.position >= this.tokens.length) return []
    // Return remaining tokens from the fixed sequence
    const remaining = this.tokens.slice(this.position)
    // Return a reasonable batch size for verification
    return remaining.slice(0, 32)
  }

  stop(): void {
    // no-op
  }

  updateInputTokens(): void {
    // no-op
  }

  dispose(): void {
    this.tokens = []
  }

  [Symbol.dispose](): void {
    this.dispose()
  }
}

/** Context size for translation (short segments) */
const TRANSLATION_CONTEXT_SIZE = 2048

/** Inference parameters for summarization tasks */
const SUMMARIZATION_PARAMS = {
  temperature: 0.3,
  maxTokens: 1024
} as const

let llama: Llama | null = null
let model: LlamaModel | null = null
let context: LlamaContext | null = null
let draftModel: LlamaModel | null = null
let draftContext: LlamaContext | null = null
let speculativeEnabled = false
let requestQueue: Promise<void> = Promise.resolve()
let activeModelType: ModelType = 'translategemma'

// The Cantonese caption engine shares the same GGUF and keeps its own prompt.
function isGeneralHyMt3(target?: string): boolean {
  return activeModelType === 'hunyuan-mt-3' && target !== undefined && target !== 'yue'
}

/**
 * Persistent prefix-cached session for standard translate/translate-incremental.
 * Keeps the system prompt evaluated in the KV cache so subsequent translations
 * only need to evaluate the new user message tokens.
 * The session is reset between translations via resetChatHistory() which
 * preserves the KV cache prefix — node-llama-cpp's adaptStateToTokens()
 * automatically reuses matching prefix tokens.
 */
let prefixCacheSession: import('node-llama-cpp').LlamaChatSession | null = null
let prefixCacheSequence: LlamaContextSequence | null = null
let prefixCacheSystemPrompt: string | undefined = undefined
let plamo3Completion: LlamaCompletion | null = null
let direct: PlamoMetal | PageMetal | null = null
let standardOptions: { modelPath: string; kvCacheQuant?: boolean } | undefined
let plamoStops: Token[][] | undefined

async function handleInit(
  modelPath: string,
  kvCacheQuant?: boolean,
  modelType?: ModelType,
  draftModelPath?: string,
  resume = false
): Promise<void> {
  const started = performance.now()
  const stage = (name: string): void => {
    if (process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Model phase', name, Math.round(performance.now() - started))
  }
  stage('init')
  activeModelType = modelType ?? 'translategemma'
  if (activeModelType === 'plamo-3' && !draftModelPath && !resume) {
    // The character tables (Simplified and Traditional input) are slow on first use. Read them while the
    // decoder process loads the model, not after the first selection is decoded.
    setImmediate(() => { for (const script of ['内', '內']) normalizeTaiwanChinese(script) })
    try {
      direct = await PageMetal.open(modelPath, !!kvCacheQuant) ?? await PlamoMetal.open(modelPath, !!kvCacheQuant)
      if (direct) {
        standardOptions = { modelPath, kvCacheQuant }
        if (direct instanceof PageMetal) direct.onTiming = line => log.info('Model phase native-timing', line)
        if (direct instanceof PageMetal && process.env.VOCALUME_CAPTION_TIMING === '1') {
          log.info('Model phase page-cache', pageCacheFormat())
        }
        // Exercise the tokenizer, prefill, sampling and end token. No page text is prepared.
        const probe = await direct.exchange(buildPlamo3Parts('はい。', 'ja', 'zh'), 64)
        if (!probe.trim()) throw new Error('Empty decoder self-test')
        log.info('Model loaded (backend=metal, decoder=direct, PLaMo 3)' + (direct instanceof PageMetal ? ' paired-capable' : ''))
        stage('ready')
        process.parentPort!.postMessage({ type: 'ready', ...laneState() })
        return
      }
    } catch {
      await direct?.close()
      direct = null
      standardOptions = undefined
      log.warn('Direct decoder unavailable, using standard local PLaMo 3')
    }
  }
  const { getLlama } = await import('node-llama-cpp')
  stage('import')
  const windows = process.platform === 'win32'
  // The native loader can fail on Windows model paths through a junction.
  const resolvedModelPath = windows ? await realpath(modelPath) : modelPath
  const threads = windows ? windowsInferenceThreads().llama :
    process.platform === 'darwin' ? macInferenceThreads().llama : undefined
  if (windows) log.info(`Windows inference budget: ${threads} CPU threads; background priority=${lowerInferencePriority()}`)
  if (process.platform === 'darwin') log.info(`macOS inference budget: ${threads} CPU threads`)
  log.info('Getting llama instance...')
  const options = {
    ...(threads !== undefined ? { maxThreads: threads } : {}),
    ...(windows ? { vramPadding: windowsVramPadding, build: 'never' as const, skipDownload: true } : {})
  }

  const baseContextOptions = {
    contextSize: TRANSLATION_CONTEXT_SIZE,
    ...(threads !== undefined ? { threads } : {})
  }
  const contextOptions: Record<string, unknown> = { ...baseContextOptions }
  if (kvCacheQuant) {
    // Quantized V-cache requires flash attention; retain the fallback below.
    contextOptions.flashAttention = true
    contextOptions.experimentalKvCacheKeyType = 'Q8_0'
    contextOptions.experimentalKvCacheValueType = 'Q8_0'
  }
  async function loadContext(gpu: 'auto' | false) {
    let backend = llama = await getLlama({ gpu, ...options })
    if (windows && backend.gpu === 'vulkan') {
      const devices = await backend.getGpuDeviceNames()
      // Legacy Intel integrated GPUs can report shared VRAM that the Vulkan
      // driver cannot allocate for the model context. Avoid loading twice.
      if (devices.length > 0 && devices.every(device => /Intel.*(?:UHD|HD) Graphics/i.test(device))) {
        log.info('Using CPU inference for legacy Intel integrated graphics')
        await backend.dispose()
        backend = llama = await getLlama({ gpu: false, ...options })
      }
    }
    stage('backend')
    log.info('Loading model:', resolvedModelPath)
    // This small translation model fits on Apple Silicon. Automatic layer
    // selection estimates a much larger context than the 2K we actually use.
    // Keep the backend's memory checks and fall back for constrained devices.
    const metal = process.platform === 'darwin' && process.arch === 'arm64' && backend.gpu === 'metal' &&
      activeModelType === 'plamo-3' && resolvedModelPath.endsWith('plamo-3-translate-0.8b-Q4_K_M.gguf')
    const loadDefault = () => backend.loadModel({ modelPath: resolvedModelPath })
    const loaded = model = metal
      ? await backend.loadModel({ modelPath: resolvedModelPath, gpuLayers: 'max', useMmap: true }).catch(() => loadDefault())
      : await loadDefault()
    if (metal && loaded.gpuLayers >= 17) {
      // This build of the 0.8B model offloads all 17 layers. Keep CPU
      // capacity available for recognition and dispatch the single PFML
      // sequence immediately. Partial offload retains the normal budget.
      contextOptions.threads = 1
      contextOptions.batching = { dispatchSchedule: (dispatch: () => void) => dispatch() }
    }
    stage('model')
    log.info(`Model loaded (backend=${backend.gpu}, GPU layers=${loaded.gpuLayers}), creating context...`)
    try {
      context = await loaded.createContext(contextOptions)
    } catch (error) {
      if (!kvCacheQuant) throw error
      log.warn('Retrying without KV cache quantization:', error)
      context = await loaded.createContext(baseContextOptions)
    }
    return backend
  }
  let backend
  try {
    backend = await loadContext('auto')
  } catch (error) {
    if (!windows || !llama?.gpu) throw error
    log.warn('GPU model initialization failed; retrying on CPU:', error)
    await model?.dispose()
    model = null
    await llama.dispose()
    llama = null
    backend = await loadContext(false)
  }

  stage('context')
  if (resume) return
  // Load draft model for speculative decoding if provided
  if (draftModelPath) {
    try {
      draftModel = await backend.loadModel({ modelPath: windows ? await realpath(draftModelPath) : draftModelPath })
      const draftContextOptions: Record<string, unknown> = windows ? { ...baseContextOptions } :
        threads !== undefined ? { threads } : {}
      if (kvCacheQuant) {
        draftContextOptions.flashAttention = true
        draftContextOptions.experimentalKvCacheKeyType = 'Q8_0'
        draftContextOptions.experimentalKvCacheValueType = 'Q8_0'
      }
      draftContext = await draftModel.createContext(draftContextOptions)
      speculativeEnabled = true
      log.info('Speculative decoding enabled with draft model')
    } catch (err) {
      log.error('Failed to load draft model, falling back to standard decoding:', err)
      await draftContext?.dispose()
      await draftModel?.dispose()
      draftModel = null
      draftContext = null
      speculativeEnabled = false
    }
  }

  // Initialization owns the queue until warm-up finishes. Reporting ready first
  // allowed an immediate dispose to release the context while warm-up used it.
  if (activeModelType === 'plamo-3') {
    // Warm the PFML3 completion without creating a chat wrapper on its sequence.
    try {
      await runPlamo3Inference('こんばんは。', 'ja', 'ko')
    } catch (err) {
      log.warn('PLaMo 3 warm-up failed:', err)
    }
  } else {
    await warmPrefixCache()
  }
  stage('ready')
  process.parentPort!.postMessage({ type: 'ready' })
}

/** Build context sections for the translation prompt */
function buildContextPrompt(text: string, ctx?: {
  previousSegments?: Array<{ source: string; translated: string }>
  glossary?: Array<{ source: string; target: string }>
}): string {
  if (!ctx) return ''

  const parts: string[] = []

  // Glossary terms that the sentence can actually use
  const glossaryPrompt = formatGlossaryPrompt(selectApplicableGlossary(text, ctx.glossary))
  if (glossaryPrompt) {
    parts.push(glossaryPrompt)
  }

  // Previous segments for coherence
  if (ctx.previousSegments && ctx.previousSegments.length > 0) {
    const history = ctx.previousSegments
      .map((s) => `  ${s.source}`)
      .join('\n')
    parts.push(`Previous speech for reference only. Do not translate or repeat this history:\n${history}`)
  }

  return parts.length > 0 ? parts.join('\n\n') + '\n\n' : ''
}

/** Build the translation prompt based on model type and language pair */
function buildTranslationPrompt(
  text: string,
  from: string,
  to: string,
  translateContext?: TranslateContextPayload
): string {
  if (isGeneralHyMt3(to)) return buildHyMt3Prompt(text, from, to, translateContext)
  const fromLang = LANG_NAMES_EN[from] ?? from
  const toLang = LANG_NAMES_EN[to] ?? to
  const contextSection = buildContextPrompt(text, translationContextForModel(translateContext, activeModelType))

  if (activeModelType === 'plamo') {
    // PLaMo-2-Translate uses structured tags for translation.
    // The prompt is passed directly as user content; node-llama-cpp
    // applies the chat template which includes the <|plamo:op|> tags.
    return `<|plamo:op|>dataset\ntranslation\n<|plamo:op|>input lang=${fromLang}\n${contextSection}${text}\n<|plamo:op|>output lang=${toLang}\n`
  }

  if (activeModelType === 'lfm2') {
    // LFM2 uses a simple system prompt via chat template;
    // the system message is set by node-llama-cpp's chat session,
    // so we just return the user text as the prompt body.
    return `${contextSection}${text}`
  }

  if (activeModelType === 'hunyuan-mt-3' && to === 'yue') {
    return `${contextSection}請將以下文字翻譯成香港口語粵語，使用繁體字。保留原意、否定、人名及數字，只輸出譯文。\n\n${text}`
  }

  if (activeModelType === 'hunyuan-mt-15' || activeModelType === 'hunyuan-mt-2') {
    const multilingual = multilingualTranslationInstruction(from, to, text)
    if (multilingual !== undefined) return contextSection + multilingual + text
    const isChinese = from === 'zh' || from === 'zh-Hant' || to === 'zh' || to === 'zh-Hant'
    if (isChinese) {
      const targetZh = LANG_NAMES_ZH[to] ?? to
      if (from === 'zh' && to === 'ja') {
        return contextSection + japaneseChineseInstruction(from, to, translateContext?.writingStyle, text) + text
      }
      const terms = to === 'zh' && /配信|クリア/.test(text) ? '在直播或游戏语境中，配信译为直播，クリア译为通关。' : ''
      const fidelity = to === 'zh' && from === 'ja' ? buildJaZhFidelityGuidance(text) : ''
      if (from === 'ja' && to === 'zh') {
        return `${contextSection}譯成台灣繁體中文，忠實保留否定、數字與未完句，只輸出譯文。${terms}${fidelity}\n\n${text}`
      }
      return `${contextSection}将以下文本翻译为${targetZh}，用自然流畅的台湾繁体中文口语；完整保留原意、否定、数字、时态和说话者。未说完的内容不要补完，不添加原文没有的信息。${terms}${fidelity}只输出译文，不要额外解释：\n\n${text}`
    }
    return `${contextSection}Translate the following segment into ${toLang}, without additional explanation.\n\n${text}`
  }

  if (activeModelType === 'hunyuan-mt') {
    const isChinese = from === 'zh' || to === 'zh'
    if (isChinese && to !== 'zh') {
      return `${contextSection}把下面的文本翻译成${toLang}，不要额外解释。\n\n${text}`
    }
    if (isChinese && to === 'zh') {
      return `${contextSection}把下面的文本翻译成繁体中文，不要额外解释。\n\n${text}`
    }
    return `${contextSection}Translate the following segment into ${toLang}, without additional explanation.\n\n${text}`
  }

  // TranslateGemma: simple translation prompt
  return `${contextSection}Translate the following text from ${fromLang} to ${toLang}. Output only the translation, nothing else.\n\n${text}`
}

function taiwanCaption(value: string): string {
  const normalized = normalizeTaiwanChinese(value)
  // Hy-MT3 can insert one space before the glossary term in 結束 直播.
  // Preserve layout, Latin names, numeric units and the other engines' output.
  return isGeneralHyMt3('zh') ? normalized.replace(/(?<=\p{Script=Han}) (?=直播)/gu, '') : normalized
}

// One record per streaming decode, including each independent page attempt.
// Only a final can reuse the conversion. Previews keep their original cadence.
type PlamoPreview = { page: boolean; input?: string; converted?: string }
function plamoPreview(to: string, page: boolean, streamOutput?: boolean): PlamoPreview | undefined {
  return streamOutput && to === 'zh' ? { page } : undefined
}

function finishTranslationResult(source: string, from: string, to: string, response: string, page = false, preview?: PlamoPreview): string {
  if (isGeneralHyMt3(to) && hyMt3PromptEcho(response)) throw new Error('翻譯服務回傳格式不正確')
  if (to === 'yue') return normalizeHongKongChinese(response).trim()
  if (to === 'zh') {
    const output = preview && preview.page === page && preview.input === response &&
      preview.converted !== undefined && activeModelType === 'plamo-3'
      ? preview.converted : page ? normalizePageChinese(response) : taiwanCaption(response)
    if (from === 'ja') return finishJaZhTranslation(source, applyTaiwanLivestreamTerminology(source, output))
    if (from === 'yue') {
      const fallback = output.includes('\uFFFD') ? normalizeTaiwanChinese(source) : output
      return normalizeWrittenCantonese(output, fallback).trim()
    }
    return output.trim()
  }
  return from === 'zh' && to === 'ja' ? finishZhJaTranslation(source, response) : response.trim()
}

/** Get the system prompt for LFM2 based on target language */
function getLFM2SystemPrompt(to: string): string {
  const toLang = LANG_NAMES_EN[to] ?? to
  return `Translate to ${toLang}.`
}

/** Get inference parameters based on model type */
function getInferenceParams(target?: string): { temperature: number; maxTokens: number; topK?: number; topP?: number; minP?: number; repeatPenalty?: { penalty: number } } {
  if (isGeneralHyMt3(target)) return HY_MT3_CAPTION_PARAMS
  if (activeModelType === 'plamo') {
    // PLaMo-2-Translate recommends greedy decoding (temperature=0) for translation
    return { temperature: 0, maxTokens: 1024 }
  }
  if (activeModelType === 'lfm2') {
    return { temperature: 0.5, maxTokens: 512, topP: 1.0, minP: 0.1, repeatPenalty: { penalty: 1.05 } }
  }
  if (activeModelType === 'hunyuan-mt' || activeModelType === 'hunyuan-mt-15' || activeModelType === 'hunyuan-mt-2' || activeModelType === 'hunyuan-mt-3') {
    return { temperature: 0, maxTokens: 512, repeatPenalty: { penalty: 1.05 } }
  }
  return { temperature: 0.1, maxTokens: 512 }
}

/** Create a context sequence, optionally with speculative decoding */
async function createContextSequence(): Promise<LlamaContextSequence> {
  const { DraftSequenceTokenPredictor } = await import('node-llama-cpp')

  if (speculativeEnabled && draftContext) {
    const draftSequence = draftContext.getSequence()
    return context!.getSequence({
      tokenPredictor: new DraftSequenceTokenPredictor(draftSequence, {
        minTokens: 0,
        maxTokens: 16,
        minConfidence: 0.6
      })
    })
  }
  return context!.getSequence()
}

/**
 * Ensure the prefix-cached session exists and matches the desired system prompt.
 * Creates or recreates the session if the system prompt changed.
 */
async function ensurePrefixCacheSession(systemPrompt?: string): Promise<{
  session: import('node-llama-cpp').LlamaChatSession
  created: boolean
}> {
  const { LlamaChatSession } = await import('node-llama-cpp')

  // Reuse existing session if system prompt matches
  if (prefixCacheSession && prefixCacheSystemPrompt === systemPrompt) {
    return { session: prefixCacheSession, created: false }
  }

  // Dispose stale session if system prompt changed
  if (prefixCacheSession) {
    log.info('Prefix cache invalidated: system prompt changed')
    prefixCacheSequence?.dispose?.()
    prefixCacheSession.dispose?.()
    prefixCacheSession = null
    prefixCacheSequence = null
  }

  // Create new persistent session
  prefixCacheSequence = await createContextSequence()
  prefixCacheSession = new LlamaChatSession({
    contextSequence: prefixCacheSequence,
    ...(systemPrompt && { systemPrompt })
  })
  resetTranslationHistory(prefixCacheSession, activeModelType)
  prefixCacheSystemPrompt = systemPrompt
  log.info('Prefix cache session created' + (systemPrompt ? ' (with system prompt)' : ''))

  return { session: prefixCacheSession, created: true }
}

/**
 * Warm the prefix cache by pre-evaluating the system prompt into the KV cache.
 * Called after model initialization so the first translation is fast.
 */
async function warmPrefixCache(): Promise<void> {
  if (!context) return

  try {
    const t0 = performance.now()
    // Determine the system prompt based on model type.
    // For LFM2, we use a generic warm-up prompt (actual target language will be set per-request).
    // For other models, no system prompt is used in standard translate.
    const systemPrompt = activeModelType === 'lfm2' ? getLFM2SystemPrompt('en') : undefined
    const { session } = await ensurePrefixCacheSession(systemPrompt)

    // Pre-evaluate the system prompt into KV cache using preloadPrompt
    // This forces the chat template + system prompt tokens into the context
    await session.preloadPrompt('warmup')
    // Reset so the warmup prompt doesn't affect actual translations
    resetTranslationHistory(session, activeModelType)

    const warmMs = performance.now() - t0
    log.info(`Prefix cache warmed in ${warmMs.toFixed(0)}ms`)
  } catch (err) {
    log.error('Failed to warm prefix cache (non-fatal):', err)
    // Non-fatal: translations will still work, just without prefix cache
    prefixCacheSequence?.dispose?.()
    prefixCacheSession?.dispose?.()
    prefixCacheSession = null
    prefixCacheSequence = null
  }
}

function createPartialEmitter(target?: string, sourceSize = 0, request = activeRequest, page = false, preview?: PlamoPreview): ((chunk: string) => void) | undefined {
  if (!request?.streamOutput) return undefined
  let partial = '', lastPartialAt = -Infinity
  return (chunk: string) => {
    partial += chunk
    if (!request.controller.signal.aborted && partial.trim().length >= 4 && performance.now() - lastPartialAt >= (activeModelType === 'plamo-3' && target === 'zh' && sourceSize >= 15 ? 42 : 65)) {
      const value = partial.trim()
      if (isGeneralHyMt3(target) && hyMt3PromptEcho(value, true)) return
      if (/\uFFFD|<\|plamo:|[\x5B［]\s*V*NA(?:M(?:E\d*)?)?$/iu.test(value)) return
      if (target === 'zh' && !/\p{Script=Han}/u.test(value)) return
      lastPartialAt = performance.now()
      const text = target === 'zh' ? page ? normalizePageChinese(value) : taiwanCaption(value) : value
      process.parentPort!.postMessage({ type: 'partial', id: request.id, text })
      if (preview && activeModelType === 'plamo-3') {
        preview.input = value
        preview.converted = text
      }
    }
  }
}

const laneState = (): { paired: boolean; capacity: number; livePagePair?: true } =>
  direct instanceof PageMetal && !direct.unavailable ? { paired: true, capacity: direct.lanes, livePagePair: true } : { paired: false, capacity: 2 }

/** A parallel helper that exits is replaced. After repeated losses this machine keeps one sequence. */
const MAX_HELPER_LOSSES = 3
let helperLosses = 0
/** Set while a document too long for the direct decoder has borrowed the standard context. */
let borrowed: { modelPath: string; kvCacheQuant?: boolean } | undefined
const ORDINARY_TEXT = 1000

async function reopenDirect({ modelPath, kvCacheQuant }: { modelPath: string; kvCacheQuant?: boolean }): Promise<void> {
  await releaseModels()
  direct = helperLosses < MAX_HELPER_LOSSES ? await PageMetal.open(modelPath, !!kvCacheQuant).catch(() => null) : null
  if (direct instanceof PageMetal) direct.onTiming = line => log.info('Model phase native-timing', line)
  direct ??= await PlamoMetal.open(modelPath, !!kvCacheQuant).catch(() => null)
  log.info(`Reopened the ${direct instanceof PageMetal ? 'parallel' : direct ? 'single' : 'standard'} decoder`)
  if (direct) standardOptions = { modelPath, kvCacheQuant }
  else await handleInit(modelPath, kvCacheQuant, 'plamo-3', undefined, true)
  process.parentPort!.postMessage({ type: 'lanes', ...laneState() })
}

/** The most output a text can need. Written pages report a runaway like any other broken result,
 * so the browser recovers that text alone. */
const outputLimit = (text: string): number => Math.min(512, Math.max(64, text.length * 4 + 32))
const outputError = (error: unknown, page: boolean): unknown =>
  page && error instanceof GenerationLimitReached ? new GenerationLimitReached('翻譯服務回傳格式不正確') : error

type Decode = (decoder: PlamoMetal | PageMetal, parts: PlamoPart[], source: string, signal?: AbortSignal, emit?: (chunk: string) => void, rank?: number) => Promise<string>
const decode: Decode = (decoder, parts, source, signal, emit, rank) => decoder instanceof PageMetal
  ? decoder.exchange(parts, outputLimit(source), signal, emit, rank)
  : decoder.exchange(parts, outputLimit(source), signal, emit)

/** A page text that only repeats itself gives its lane back at once instead of at the output limit. */
const decodePage: Decode = async (decoder, parts, source, signal, emit, rank) => {
  const loop = new AbortController(), runaway = runawayWatch(source)
  try {
    return await decode(decoder, parts, source, signal ? AbortSignal.any([signal, loop.signal]) : loop.signal, chunk => {
      if (runaway(chunk)) loop.abort()
      else emit?.(chunk)
    }, rank)
  } catch (error) {
    throw loop.signal.aborted && !signal?.aborted ? new GenerationLimitReached('Translation repeats itself') : error
  }
}

async function runPlamo3Inference(text: string, from: string, to: string, translateContext?: TranslateContextPayload, pagePrompt = false, inferPageSource = false, blocks?: SoundBlocks): Promise<string> {
  const input = blocks?.sample ?? text
  if (blocks) activeRequest?.controller.signal.throwIfAborted()
  const lost = direct instanceof PageMetal && direct.unavailable
  const reopen = lost ? standardOptions : text.length <= ORDINARY_TEXT ? borrowed : undefined
  if (reopen) {
    if (lost) helperLosses++
    await reopenDirect(reopen)
    activeRequest?.controller.signal.throwIfAborted()
  }
  if (direct && standardOptions) {
    const parts = buildPlamo3Parts(input, from, to, translateContext?.glossary, { history: translateContext?.previousSegments, pagePrompt, inferPageSource })
    const signal = activeRequest?.controller.signal
    const preview = plamoPreview(to, pagePrompt, !blocks && activeRequest?.streamOutput)
    let response: string | undefined
    try {
      response = await (pagePrompt ? decodePage : decode)(direct, parts, input, signal, blocks ? undefined : createPartialEmitter(to, text.length, activeRequest, pagePrompt, preview))
    } catch (error) {
      if (error instanceof TranslationCancelledError || error instanceof GenerationLimitReached) throw outputError(error, pagePrompt)
      if (direct instanceof PageMetal && direct.unavailable) {
        return runPlamo3Inference(text, from, to, translateContext, pagePrompt, inferPageSource, blocks)
      }
      // A large document needs the standard context-shift implementation.
      // Release the only model before switching. Never switch to a network provider.
      const { modelPath, kvCacheQuant } = standardOptions
      await direct.close()
      direct = null
      standardOptions = undefined
      await handleInit(modelPath, kvCacheQuant, 'plamo-3', undefined, true)
      process.parentPort!.postMessage({ type: 'lanes', ...laneState() })
      if (!(error instanceof StandardContextRequired)) throw error
      // Only this document needs it. The next ordinary text gets the fast decoder back.
      borrowed = { modelPath, kvCacheQuant }
      if (signal?.aborted) throw new TranslationCancelledError()
    }
    // An output that fails its checks is that text's problem. The decoder stays loaded.
    if (blocks) activeRequest?.controller.signal.throwIfAborted()
    if (response !== undefined) return finishTranslationResult(text, from, to, pagePrompt ? pageOutput(text, blocks ? blocks.join(response) : response) : response, pagePrompt, preview)
  }
  if (!context || !model) throw new Error('Model not initialized')
  if (!plamo3Completion) {
    const { LlamaCompletion } = await import('node-llama-cpp')
    plamo3Completion = new LlamaCompletion({ contextSequence: context.getSequence(), autoDisposeSequence: true })
  }
  const completion = plamo3Completion
  // Live captions carry the latest caption pairs; written text sends none.
  const prompt = await buildPlamo3Prompt(input, from, to, translateContext?.glossary, { history: translateContext?.previousSegments, pagePrompt, inferPageSource })
  const stop = plamoStops ??= [model.tokenize('<|plamo:tag|>', true), model.tokenize('<|plamo:bos|>', true)]

  try {
    const preview = plamoPreview(to, pagePrompt, !blocks && activeRequest?.streamOutput)
    const response = await boundedTranslation({
      async promptWithMeta(input, options) {
        const result = await completion.generateCompletionWithMeta(input, { ...options, customStopTriggers: stop })
        return { responseText: result.response, stopReason: result.metadata.stopReason }
      }
    }, prompt, { temperature: 0, maxTokens: 512, onTextChunk: blocks ? undefined : createPartialEmitter(to, text.length, activeRequest, pagePrompt, preview) }, input.length, 15_000, activeRequest?.controller.signal)
    return finishTranslationResult(text, from, to, pagePrompt ? pageOutput(text, blocks ? blocks.join(response) : response) : response, pagePrompt, preview)
  } catch (err) {
    if (!(err instanceof TranslationCancelledError)) {
      completion.dispose()
      plamo3Completion = null
    }
    throw err
  }
}

/** Run translation inference and return the result */
async function runInference(
  prompt: string,
  previousOutput?: string,
  systemPrompt?: string,
  sourceLength?: number,
  target?: string
): Promise<{ response: string; inferenceMs: number; contextMs: number }> {
  const t0 = performance.now()

  try {
    // SimulMT may own the context's only sequence. Final/debounced translation
    // takes over here, then the next interim update recreates its session.
    releaseSimulMtForStandardTranslation()
    // Use the prefix-cached session for KV cache reuse
    const { session, created } = await ensurePrefixCacheSession(systemPrompt)

    // Reset chat history before each translation to clear previous conversation
    // while preserving the system prompt prefix in the KV cache
    if (!created) {
      resetTranslationHistory(session, activeModelType)
    }

    const contextMs = performance.now() - t0

    const inferenceParams = getInferenceParams(target)
    const t1 = performance.now()
    const response = await boundedTranslation(session, prompt, {
      onTextChunk: createPartialEmitter(isGeneralHyMt3(target) ? target : undefined),
      ...inferenceParams,
      ...(previousOutput?.trim() && { responsePrefix: previousOutput })
    }, sourceLength, process.platform === 'win32' ? 45_000 : 15_000, activeRequest?.controller.signal)
    const inferenceMs = performance.now() - t1

    // Log speculative decoding stats for debugging
    if (speculativeEnabled && prefixCacheSequence?.tokenPredictions) {
      const stats = prefixCacheSequence.tokenPredictions
      const label = previousOutput !== undefined ? 'Incremental speculative' : 'Speculative'
      log.debug(`${label} stats — validated: ${stats.validated}, refuted: ${stats.refuted}`)
    }

    return { response: response.trim(), inferenceMs, contextMs }
  } catch (err) {
    // A completed cooperative cancellation does not invalidate the model sequence.
    // Clear conversation history, but retain the allocation/KV prefix for the next
    // utterance. Timeout, token exhaustion and native failures still discard it.
    if (err instanceof TranslationCancelledError && prefixCacheSession) {
      let reset = false
      try {
        resetTranslationHistory(prefixCacheSession, activeModelType)
        reset = true
      } catch (resetError) {
        log.warn('Cancelled session could not be reset; discarding it', resetError)
      }
      if (reset) throw err
    }
    // Unexpected inference errors still invalidate potentially corrupted state.
    log.error('Inference failed, invalidating prefix cache:', err)
    prefixCacheSequence?.dispose?.()
    prefixCacheSession?.dispose?.()
    prefixCacheSession = null
    prefixCacheSequence = null
    prefixCacheSystemPrompt = undefined
    throw err
  }
}

async function handleTranslate(
  id: string,
  text: string,
  from: string,
  to: string,
  translateContext?: TranslateContextPayload
): Promise<void> {
  if (!context) {
    process.parentPort!.postMessage({
      type: 'error',
      id,
      message: 'Model not initialized'
    })
    return
  }

  try {
    const memBefore = getLogLevel() === 'debug' ? process.memoryUsage() : undefined
    const t0 = performance.now()
    const prompt = buildTranslationPrompt(text, from, to, translateContext)
    const promptMs = performance.now() - t0

    const systemPrompt = activeModelType === 'lfm2' ? getLFM2SystemPrompt(to) : undefined
    const inference = await runInference(prompt, undefined, systemPrompt, text.length, to)
    const { inferenceMs, contextMs } = inference
    const response = finishTranslationResult(text, from, to, inference.response)
    const totalMs = performance.now() - t0

    recordInferenceTiming('translate', totalMs, inferenceMs)
    if (memBefore) logDetailedProfile('Profile', totalMs, promptMs, contextMs, inferenceMs, text.length, response.length, memBefore)

    process.parentPort!.postMessage({
      type: 'result',
      id,
      text: response
    })
  } catch (err) {
    process.parentPort!.postMessage({
      type: 'error',
      id,
      message: err instanceof Error ? err.message : String(err)
    })
  }
}

function logDetailedProfile(label: string, totalMs: number, promptMs: number, contextMs: number,
  inferenceMs: number, inputLen: number, outputLen: number, memBefore: NodeJS.MemoryUsage): void {
  const memAfter = process.memoryUsage()
  log.debug(
      `${label}: total=${totalMs.toFixed(0)}ms prompt=${promptMs.toFixed(0)}ms ` +
      `ctx=${contextMs.toFixed(0)}ms inference=${inferenceMs.toFixed(0)}ms ` +
      `inputLen=${inputLen} outputLen=${outputLen} ` +
      `rss=${(memAfter.rss / 1048576).toFixed(0)}MB ` +
      `heapDelta=${((memAfter.heapUsed - memBefore.heapUsed) / 1048576).toFixed(1)}MB`
  )
}

async function handleTranslateIncremental(
  id: string,
  text: string,
  previousOutput: string,
  from: string,
  to: string,
  translateContext?: TranslateContextPayload
): Promise<void> {
  if (!context) {
    process.parentPort!.postMessage({
      type: 'error',
      id,
      message: 'Model not initialized'
    })
    return
  }

  try {
    const memBefore = getLogLevel() === 'debug' ? process.memoryUsage() : undefined
    const t0 = performance.now()
    const prompt = buildTranslationPrompt(text, from, to, translateContext)
    const promptMs = performance.now() - t0
    const systemPrompt = activeModelType === 'lfm2' ? getLFM2SystemPrompt(to) : undefined
    const inference = await runInference(prompt, previousOutput, systemPrompt, text.length)
    const { inferenceMs, contextMs } = inference
    const response = finishTranslationResult(text, from, to, inference.response)
    const totalMs = performance.now() - t0

    recordInferenceTiming('incremental', totalMs, inferenceMs)
    if (memBefore) logDetailedProfile('Profile(incr)', totalMs, promptMs, contextMs, inferenceMs, text.length, response.length, memBefore)

    process.parentPort!.postMessage({
      type: 'result',
      id,
      text: response
    })
  } catch (err) {
    process.parentPort!.postMessage({
      type: 'error',
      id,
      message: err instanceof Error ? err.message : String(err)
    })
  }
}

/**
 * Handle SSBD (Self-Speculative Biased Decoding) translation.
 * Uses the previous translation output as a speculative draft:
 * 1. Tokenize the previous output
 * 2. Create a context sequence with the previous tokens as a custom predictor
 * 3. node-llama-cpp verifies them in batch and accepts/rejects
 * 4. Normal autoregressive decoding resumes from the divergence point
 *
 * Falls back to regular translation if SSBD fails.
 */
async function handleTranslateSSBD(
  id: string,
  text: string,
  previousOutput: string,
  from: string,
  to: string,
  translateContext?: TranslateContextPayload
): Promise<void> {
  if (!context || !model) {
    process.parentPort!.postMessage({
      type: 'error',
      id,
      message: 'Model not initialized'
    })
    return
  }

  try {
    const memBefore = getLogLevel() === 'debug' ? process.memoryUsage() : undefined
    const t0 = performance.now()
    const prompt = buildTranslationPrompt(text, from, to, translateContext)
    const promptMs = performance.now() - t0
    const systemPrompt = activeModelType === 'lfm2' ? getLFM2SystemPrompt(to) : undefined

    // The persistent prefix cache may own the only available sequence. Avoid
    // throwing on every streaming update when speculative decoding is unavailable.
    if (context.sequencesLeft === 0) {
      const { response, inferenceMs, contextMs } = await runInference(prompt, undefined, systemPrompt, text.length)
      logSSBDProfile(performance.now() - t0, promptMs, contextMs, inferenceMs, text.length, response.length, 0, 0, memBefore)
      process.parentPort!.postMessage({ type: 'result', id, text: finishTranslationResult(text, from, to, response) })
      return
    }

    // Tokenize the previous output for use as speculative draft
    const previousTokens = model.tokenize(previousOutput, false)

    if (previousTokens.length === 0) {
      // No tokens to speculate with, fall back to regular translation
      const { response, inferenceMs, contextMs } = await runInference(prompt, undefined, systemPrompt, text.length)
      const totalMs = performance.now() - t0
      logSSBDProfile(totalMs, promptMs, contextMs, inferenceMs, text.length, response.length, 0, 0, memBefore)
      process.parentPort!.postMessage({ type: 'result', id, text: finishTranslationResult(text, from, to, response) })
      return
    }

    // Create an SSBD-specific session with the fixed sequence token predictor
    const { LlamaChatSession } = await import('node-llama-cpp')

    // Create a dedicated sequence with the fixed-token predictor
    const predictor = new FixedSequenceTokenPredictor(previousTokens)
    const ssbdSequence = context.getSequence({
      tokenPredictor: predictor as unknown as import('node-llama-cpp').TokenPredictor
    })

    const ssbdSession = new LlamaChatSession({
      contextSequence: ssbdSequence,
      ...(systemPrompt && { systemPrompt })
    })

    resetTranslationHistory(ssbdSession, activeModelType)
    try {
      const inferenceParams = getInferenceParams()
      const t1 = performance.now()

      // Draft tokens must be verified, not forced into the response: an earlier
      // translation can become incorrect when the source hypothesis changes.
      const response = await boundedTranslation(ssbdSession, prompt, {
        ...inferenceParams
      }, text.length, 15_000, activeRequest?.controller.signal)
      const inferenceMs = performance.now() - t1

      // Collect speculative decoding stats
      const stats = ssbdSequence.tokenPredictions
      const validated = stats?.validated ?? 0
      const refuted = stats?.refuted ?? 0

      const totalMs = performance.now() - t0

      logSSBDProfile(totalMs, promptMs, 0, inferenceMs, text.length, response.trim().length, validated, refuted, memBefore)

      process.parentPort!.postMessage({
        type: 'result',
        id,
        text: finishTranslationResult(text, from, to, response)
      })
    } finally {
      ssbdSession.dispose?.()
      ssbdSequence.dispose?.()
      predictor.dispose()
    }
  } catch (err) {
    if (activeRequest?.controller.signal.aborted || /Translation (timed out|exceeded its output limit|cancelled)/.test(String(err))) {
      process.parentPort!.postMessage({type:'error',id,message:err instanceof Error ? err.message : String(err)})
      return
    }
    // SSBD failed — fall back to regular translation
    log.warn('SSBD failed, falling back to regular translate:', err instanceof Error ? err.message : err)
    try {
      const systemPrompt = activeModelType === 'lfm2' ? getLFM2SystemPrompt(to) : undefined
      const prompt = buildTranslationPrompt(text, from, to, translateContext)
      const { response } = await runInference(prompt, undefined, systemPrompt, text.length)
      process.parentPort!.postMessage({ type: 'result', id, text: finishTranslationResult(text, from, to, response) })
    } catch (fallbackErr) {
      process.parentPort!.postMessage({
        type: 'error',
        id,
        message: fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)
      })
    }
  }
}

/** Log SSBD profiling information */
function logSSBDProfile(
  totalMs: number,
  promptMs: number,
  contextMs: number,
  inferenceMs: number,
  inputLen: number,
  outputLen: number,
  validated: number,
  refuted: number,
  memBefore?: NodeJS.MemoryUsage
): void {
  recordInferenceTiming('ssbd', totalMs, inferenceMs)
  if (!memBefore) return
  const memAfter = process.memoryUsage()
  const acceptRate = validated + refuted > 0
    ? ((validated / (validated + refuted)) * 100).toFixed(0)
    : 'N/A'
  log.debug(
    `Profile(ssbd): total=${totalMs.toFixed(0)}ms prompt=${promptMs.toFixed(0)}ms ` +
    `ctx=${contextMs.toFixed(0)}ms inference=${inferenceMs.toFixed(0)}ms ` +
    `inputLen=${inputLen} outputLen=${outputLen} ` +
    `validated=${validated} refuted=${refuted} acceptRate=${acceptRate}% ` +
    `rss=${(memAfter.rss / 1048576).toFixed(0)}MB ` +
    `heapDelta=${((memAfter.heapUsed - memBefore.heapUsed) / 1048576).toFixed(1)}MB`
  )
}

/**
 * Persistent SimulMT session state.
 * Unlike regular translate which creates a new session per request,
 * SimulMT keeps a single LlamaChatSession alive across multiple turns.
 * This enables KV cache reuse for the shared system prompt + context prefix,
 * significantly reducing latency for incremental translation.
 */
let simulMtSession: import('node-llama-cpp').LlamaChatSession | null = null
let simulMtSequence: LlamaContextSequence | null = null
let simulMtLanguagePair: string = ''

/** The translation context is configured with one sequence on the user's
 * low-memory profile. Standard translation and SimulMT therefore cannot each
 * retain their own persistent sequence. Hand ownership over explicitly when
 * switching paths instead of letting getSequence() fail with "No sequences
 * left" and delaying Chinese until the fallback translation runs. */
function releasePrefixCacheForSimulMt(): void {
  if (!prefixCacheSession && !prefixCacheSequence) return
  prefixCacheSequence?.dispose?.()
  prefixCacheSession?.dispose?.()
  prefixCacheSession = null
  prefixCacheSequence = null
  prefixCacheSystemPrompt = undefined
}

function releaseSimulMtForStandardTranslation(): void {
  if (!simulMtSession && !simulMtSequence) return
  simulMtSequence?.dispose?.()
  simulMtSession?.dispose?.()
  simulMtSession = null
  simulMtSequence = null
  simulMtLanguagePair = ''
}

/**
 * Build the SimulMT multi-turn prompt.
 * Uses a conversational format where source chunks and target translations
 * alternate as user/assistant turns, enabling KV cache prefix reuse.
 */
function buildSimulMtPrompt(
  text: string,
  from: string,
  to: string,
  isRevision: boolean
): string {
  const fromLang = LANG_NAMES_EN[from] ?? from
  const toLang = LANG_NAMES_EN[to] ?? to

  if (isRevision) {
    // Revision: full clause has arrived, retranslate for accuracy
    if (activeModelType === 'hunyuan-mt-15' || activeModelType === 'hunyuan-mt-2') {
      const isChinese = from === 'zh' || from === 'zh-Hant' || to === 'zh' || to === 'zh-Hant'
      if (isChinese) {
        const targetZh = LANG_NAMES_ZH[to] ?? to
        return `将以下完整句子翻译为${targetZh}，注意只需要输出翻译后的结果：\n\n${text}`
      }
      return `Translate the following complete sentence into ${toLang}, output only the translation:\n\n${text}`
    }
    return `Translate the following complete sentence from ${fromLang} to ${toLang}. Output only the translation:\n\n${text}`
  }

  // Incremental: partial clause, translate what's available
  if (activeModelType === 'hunyuan-mt-15' || activeModelType === 'hunyuan-mt-2') {
    const isChinese = from === 'zh' || from === 'zh-Hant' || to === 'zh' || to === 'zh-Hant'
    if (isChinese) {
      const targetZh = LANG_NAMES_ZH[to] ?? to
      return `将以下文本翻译为${targetZh}，注意只需要输出翻译后的结果：\n\n${text}`
    }
    return `Translate the following partial text into ${toLang}, without additional explanation:\n\n${text}`
  }

  return `Translate this partial ${fromLang} text into ${toLang}. Output only the translation:\n\n${text}`
}

/**
 * Handle SimulMT translation with persistent session for KV cache reuse.
 * The session is kept alive across turns so the system prompt and prior
 * context remain in the KV cache, avoiding re-evaluation.
 */
async function handleTranslateSimulMt(
  id: string,
  text: string,
  previousOutput: string,
  from: string,
  to: string,
  isRevision: boolean,
  translateContext?: TranslateContextPayload
): Promise<void> {
  if (!context) {
    process.parentPort!.postMessage({
      type: 'error',
      id,
      message: 'Model not initialized'
    })
    return
  }

  try {
    const { LlamaChatSession } = await import('node-llama-cpp')

    const langPair = `${from}-${to}`
    const t0 = performance.now()

    // Reset session if language pair changed
    if (simulMtLanguagePair !== langPair) {
      if (simulMtSession) {
        simulMtSequence?.dispose?.()
        simulMtSession.dispose?.()
      }
      simulMtSession = null
      simulMtSequence = null
      simulMtLanguagePair = langPair
    }

    // Create persistent session if needed
    if (!simulMtSession) {
      releasePrefixCacheForSimulMt()
      simulMtSequence = await createContextSequence()

      const fromLang = LANG_NAMES_EN[from] ?? from
      const toLang = LANG_NAMES_EN[to] ?? to
      const systemPrompt = activeModelType === 'lfm2'
        ? getLFM2SystemPrompt(to)
        : `You are a simultaneous interpreter translating ${fromLang} to ${toLang}. ` +
          `Translate each input segment accurately and concisely. Output only the translation.`

      simulMtSession = new LlamaChatSession({
        contextSequence: simulMtSequence,
        systemPrompt
      })
      log.debug(`SimulMT session created for ${langPair}`)
    }

    const contextSection = buildContextPrompt(text, translationContextForModel(translateContext, activeModelType))
    const prompt = contextSection + buildSimulMtPrompt(text, from, to, isRevision)
    const inferenceParams = getInferenceParams()

    const t1 = performance.now()
    const response = await boundedTranslation(simulMtSession, prompt, {
      ...inferenceParams,
      ...(previousOutput?.trim() && !isRevision && { responsePrefix: previousOutput })
    }, text.length, 15_000, activeRequest?.controller.signal)
    const inferenceMs = performance.now() - t1
    const totalMs = performance.now() - t0

    const label = isRevision ? 'SimulMT(rev)' : 'SimulMT(incr)'
    recordInferenceTiming(label, totalMs, inferenceMs)
    log.debug(
      `${label}: total=${totalMs.toFixed(0)}ms inference=${inferenceMs.toFixed(0)}ms ` +
      `inputLen=${text.length} outputLen=${response.length}`
    )

    process.parentPort!.postMessage({
      type: 'result',
      id,
      text: finishTranslationResult(text, from, to, response)
    })
  } catch (err) {
    // Reset session on error to avoid corrupted state
    if (simulMtSession) {
      simulMtSequence?.dispose?.()
      simulMtSession.dispose?.()
      simulMtSession = null
      simulMtSequence = null
    }
    process.parentPort!.postMessage({
      type: 'error',
      id,
      message: err instanceof Error ? err.message : String(err)
    })
  }
}

/** Reset the persistent SimulMT session (e.g. on speech segment end) */
function handleSimulMtReset(): void {
  if (simulMtSession) {
    simulMtSequence?.dispose?.()
    simulMtSession.dispose?.()
    simulMtSession = null
    simulMtSequence = null
    log.debug('SimulMT session reset')
  }
}

async function handleSummarize(id: string, transcript: string): Promise<void> {
  if (!context) {
    process.parentPort!.postMessage({
      type: 'error',
      id,
      message: 'Model not initialized'
    })
    return
  }

  try {
    const { LlamaChatSession } = await import('node-llama-cpp')
    const session = new LlamaChatSession({
      contextSequence: context.getSequence()
    })

    const prompt = `Summarize the following meeting transcript. Extract:
1. Key decisions made
2. Action items (who does what)
3. Main discussion topics

Be concise and use bullet points.

Transcript:
${transcript}`

    const response = await session.prompt(prompt, SUMMARIZATION_PARAMS)

    session.dispose?.()

    process.parentPort!.postMessage({
      type: 'result',
      id,
      text: response.trim()
    })
  } catch (err) {
    process.parentPort!.postMessage({
      type: 'error',
      id,
      message: err instanceof Error ? err.message : String(err)
    })
  }
}

/**
 * Handle GER (Generative Error Correction) request.
 * Performs selective correction of STT output focused on glossary terms,
 * proper nouns, numbers, and units. Does NOT rewrite the entire text.
 */
async function handleGERCorrect(
  id: string,
  text: string,
  language: string,
  glossary?: Array<{ source: string; target: string }>
): Promise<void> {
  if (!context) {
    process.parentPort!.postMessage({
      type: 'error',
      id,
      message: 'Model not initialized'
    })
    return
  }

  try {
    const t0 = performance.now()
    const langName = LANG_NAMES_EN[language] ?? language

    // Build a targeted correction prompt
    const parts: string[] = []
    parts.push(
      `You are a speech recognition error corrector for ${langName}.`,
      'Fix ONLY clear errors in proper nouns, numbers, units, and technical terms.',
      'Do NOT rephrase or rewrite. Output the corrected text only.'
    )

    if (glossary && glossary.length > 0) {
      const entries = glossary.map((g) => `  "${g.source}"`).join('\n')
      parts.push(`\nKnown terms (correct spellings):\n${entries}`)
    }

    parts.push(`\nSTT output:\n${text}`)

    const prompt = parts.join('\n')

    const { response, inferenceMs } = await runInference(prompt)
    const totalMs = performance.now() - t0

    recordInferenceTiming('GER', totalMs, inferenceMs)
    log.debug(
      `GER: total=${totalMs.toFixed(0)}ms inference=${inferenceMs.toFixed(0)}ms ` +
      `inputLen=${text.length} outputLen=${response.length}`
    )

    process.parentPort!.postMessage({
      type: 'result',
      id,
      text: response
    })
  } catch (err) {
    process.parentPort!.postMessage({
      type: 'error',
      id,
      message: err instanceof Error ? err.message : String(err)
    })
  }
}

async function releaseModels(): Promise<void> {
  drafts.clear()
  await direct?.close()
  direct = null
  standardOptions = undefined
  borrowed = undefined
  plamoStops = undefined
  plamo3Completion?.dispose()
  plamo3Completion = null
  // Clean up prefix cache session
  if (prefixCacheSession) {
    prefixCacheSequence?.dispose?.()
    prefixCacheSession.dispose?.()
    prefixCacheSession = null
    prefixCacheSequence = null
    prefixCacheSystemPrompt = undefined
  }
  // Clean up SimulMT session
  if (simulMtSession) {
    simulMtSequence?.dispose?.()
    simulMtSession.dispose?.()
    simulMtSession = null
    simulMtSequence = null
  }
  if (draftContext) {
    await draftContext.dispose()
    draftContext = null
  }
  if (draftModel) {
    await draftModel.dispose()
    draftModel = null
  }
  speculativeEnabled = false
  if (context) {
    await context.dispose()
    context = null
  }
  if (model) {
    await model.dispose()
    model = null
  }
  if (llama) {
    await llama.dispose()
    llama = null
  }
}

async function handleDispose(): Promise<void> {
  try {
    flushInferenceTiming()
    await releaseModels()
  } finally {
    process.parentPort!.postMessage({ type: 'disposed' })
  }
}

/** What the model wrote for recent page texts, before any finishing step. A review starts from it. */
type Draft = { raw: string; pageHeading?: string; better?: string }
const drafts = new Map<string, Draft>()
const MAX_DRAFTS = 400
const draftKey = (msg: { text: string; from: string; to: string; pageHeading?: string }): string =>
  JSON.stringify([msg.text, msg.from, msg.to, msg.pageHeading ?? ''])

// The parent holds the existing model lease while these IDs run.
const pageJobs = new Map<string, AbortController>()
async function pageJob(engine: PageMetal, msg: Extract<WorkerInboundMessage, {type:'translate'}>): Promise<void> {
  const controller = new AbortController()
  pageJobs.set(msg.id, controller)
  try {
    const pagePrompt = msg.pagePrompt === true && !msg.context?.previousSegments?.length && msg.to === 'zh' && (msg.from === 'en' || msg.from === 'ja')
    let referenced = !!msg.pageHeading
    const source = msg.text
    const attempt = async (pageHeading?: string, inferPageSource = false, blocks?: SoundBlocks): Promise<string> => {
      const input = blocks?.sample ?? source
      const parts = buildPlamo3Parts(input, msg.from, msg.to, msg.context?.glossary, { history: msg.context?.previousSegments, pageHeading, pagePrompt, inferPageSource })
      referenced = usesPageHeading(parts, pageHeading)
      const request = { id: msg.id, controller, streamOutput: 'streamOutput' in msg && Boolean(msg.streamOutput) }
      const preview = plamoPreview(msg.to, pagePrompt, request.streamOutput)
      const emit = blocks ? undefined : createPartialEmitter(msg.to, source.length, request, pagePrompt, preview)
      const result = await (pagePrompt ? decodePage : decode)(engine, parts, input, controller.signal, emit, msg.rank)
      controller.signal.throwIfAborted()
      const text = finishTranslationResult(source, msg.from, msg.to, pagePrompt ? pageOutput(source, blocks ? blocks.join(result) : result) : result, pagePrompt, preview)
      // Capture has no review slot. Preserve any earlier independent draft.
      if (pagePrompt && !msg.livePagePair && engine.lanes > 2 && !msg.context?.glossary?.length) {
        drafts.delete(draftKey(msg))
        // A review reconstructs a tagged prompt. Never score a different prompt's output.
        if (!inferPageSource && !blocks) drafts.set(draftKey(msg), { raw: result, pageHeading })
        if (drafts.size > MAX_DRAFTS) drafts.delete(drafts.keys().next().value!)
      }
      return text
    }
    // Decoding is greedy, so only a different prompt can change a rejected result.
    const text = await attempt(msg.pageHeading).catch(error => {
      if (controller.signal.aborted || engine.unavailable || error instanceof StandardContextRequired || error instanceof TranslationCancelledError) throw error
      if (referenced) return attempt()
      if (!pagePrompt || !retryPageRun(source, error)) throw error
      const blocks = soundBlocks(source, msg.from, msg.to, !!msg.context?.glossary?.length)
      if (blocks && !msg.livePagePair) drafts.delete(draftKey(msg))
      return attempt(undefined, !blocks, blocks)
    })
    if (process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Model phase page-batch', engine.steps, engine.paired, 'reference', msg.from, referenced)
    process.parentPort!.postMessage({ type: 'result', id: msg.id, text })
  } catch (error) {
    if (engine.unavailable) process.parentPort!.postMessage({ type: 'lanes', ...laneState() })
    const failure = outputError(error, msg.pagePrompt === true)
    process.parentPort!.postMessage({ type: 'error', id: msg.id, message: controller.signal.aborted ? 'Translation cancelled'
      : engine.unavailable || error instanceof StandardContextRequired ? 'PAGE_RETRY_SINGLE'
      : failure instanceof Error ? failure.message : String(failure) })
  } finally { pageJobs.delete(msg.id) }
}

const REVIEW_LIMIT_MS = 8000
const reviews = new Map<string, AbortController>()
/** Read a finished page text once more. Whatever goes wrong here, the reader keeps the text. */
async function reviewJob(engine: PageMetal, msg: Extract<WorkerInboundMessage, {type:'review'}>): Promise<void> {
  const controller = new AbortController(), signal = AbortSignal.any([controller.signal, AbortSignal.timeout(REVIEW_LIMIT_MS)])
  reviews.set(msg.id, controller)
  let text = ''
  try {
    const draft = drafts.get(draftKey(msg)), { from } = msg
    if (draft && (from === 'en' || from === 'ja')) {
      if (draft.better === undefined) {
        const parts = buildPlamo3Parts(msg.text, from, msg.to, undefined, { pageHeading: draft.pageHeading, pagePrompt: true })
        const others = await engine.trace(parts, draft.raw, alternativesFor(msg.text, from), signal)
        const better = await secondLook(msg.text, from, draft.raw, others, (parts, scored) => engine.score(parts, scored, signal))
        draft.better = better ? finishTranslationResult(msg.text, from, msg.to, pageOutput(msg.text, better), true) : ''
      }
      text = draft.better
    }
  } catch (error) { if (!signal.aborted) log.info('Review without a result:', error instanceof Error ? error.message : error) }
  finally {
    // A rejected score ends Promise.all while sibling scores may still hold KV.
    controller.abort()
    reviews.delete(msg.id)
  }
  process.parentPort!.postMessage({ type: 'result', id: msg.id, text })
}

// Listen for messages from main process
// Serialize translate/summarize requests to prevent concurrent context access
process.parentPort!.on('message', (e: { data: WorkerInboundMessage }) => {
  const msg = e.data
  if (msg.type === 'cancel') {
    pageJobs.get(msg.id)?.abort()
    reviews.get(msg.id)?.abort()
    if (activeRequest?.id === msg.id) activeRequest.controller.abort()
    return
  }

  if (msg.type === 'translate' && activeModelType === 'plamo-3' && msg.lane === true && direct instanceof PageMetal && !direct.unavailable && !activeRequest) {
    void pageJob(direct, msg)
    return
  }
  // Waits in no queue: the helper answers in the gaps between translations.
  if (msg.type === 'review') {
    if (activeModelType === 'plamo-3' && direct instanceof PageMetal && !direct.unavailable) void reviewJob(direct, msg)
    else process.parentPort!.postMessage({ type: 'result', id: msg.id, text: '' })
    return
  }
  const handleMessage = async (): Promise<void> => {
    activeRequest = 'id' in msg ? {id:msg.id,controller:new AbortController(),streamOutput:'streamOutput' in msg && Boolean(msg.streamOutput)} : null
    try {
      if ((msg.type === 'translate-incremental' || msg.type === 'translate-ssbd' || msg.type === 'translate-simulmt') &&
          isGeneralHyMt3(msg.to)) {
        // A changed recognition hypothesis invalidates the previous translation.
        // Decode the current cue as a single user turn, including interim cues.
        await handleTranslate(msg.id, msg.text, msg.from, msg.to, msg.context)
        return
      }
      if (activeModelType === 'plamo-3') {
        if (msg.type === 'translate' || msg.type === 'translate-incremental' || msg.type === 'translate-ssbd' || msg.type === 'translate-simulmt') {
          // The translation-only template never forces a stale interim output as a prefix.
          const t0 = performance.now()
          const page = msg.type === 'translate' && msg.pagePrompt === true && !msg.context?.previousSegments?.length &&
            msg.to === 'zh' && (msg.from === 'en' || msg.from === 'ja')
          const signal = activeRequest?.controller.signal
          const text = await runPlamo3Inference(msg.text, msg.from, msg.to, msg.context, page).catch(error => {
            if (!page || signal?.aborted || !retryPageRun(msg.text, error)) throw error
            const blocks = soundBlocks(msg.text, msg.from, msg.to, !!msg.context?.glossary?.length)
            if (blocks) drafts.delete(draftKey(msg))
            return runPlamo3Inference(msg.text, msg.from, msg.to, msg.context, page, !blocks, blocks)
          })
          const ms = performance.now() - t0
          recordInferenceTiming(msg.type, ms, ms)
          process.parentPort!.postMessage({ type: 'result', id: msg.id, text })
          return
        }
        if (msg.type === 'ger-correct') {
          // This model only translates, so it cannot safely rewrite the ASR source text.
          process.parentPort!.postMessage({ type: 'result', id: msg.id, text: msg.text })
          return
        }
      }
      switch (msg.type) {
        case 'init':
          await handleInit(msg.modelPath, msg.kvCacheQuant, msg.modelType, msg.draftModelPath)
          break
        case 'translate':
          await handleTranslate(msg.id, msg.text, msg.from, msg.to, msg.context)
          break
        case 'translate-incremental':
          await handleTranslateIncremental(msg.id, msg.text, msg.previousOutput, msg.from, msg.to, msg.context)
          break
        case 'translate-ssbd':
          await handleTranslateSSBD(msg.id, msg.text, msg.previousOutput, msg.from, msg.to, msg.context)
          break
        case 'translate-simulmt':
          await handleTranslateSimulMt(msg.id, msg.text, msg.previousOutput, msg.from, msg.to, msg.isRevision, msg.context)
          break
        case 'simulmt-reset':
          handleSimulMtReset()
          break
        case 'summarize':
          await handleSummarize(msg.id, msg.transcript)
          break
        case 'ger-correct':
          await handleGERCorrect(msg.id, msg.text, msg.language, msg.glossary)
          break
        case 'dispose':
          await handleDispose()
          break
      }
    } catch (err) {
      process.parentPort!.postMessage({
        type: 'error',
        id: 'id' in msg ? msg.id : undefined,
        message: err instanceof Error ? err.message : String(err)
      })
    } finally { activeRequest = null }
  }

  // Lifecycle operations touch the same context as inference. Serialize them
  // too, so dispose/reset cannot invalidate an in-flight translation or warm-up.
  requestQueue = requestQueue.then(handleMessage, handleMessage)
})
