import { app } from 'electron'
import { join } from 'path'
import { accessSync, closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, statSync } from 'node:fs'
import { downloadModelAsset, type TransferOptions } from './model-transfer'
import { pinnedReadiness, speechPath, usable } from './speech-files'
export { downloadModelAsset } from './model-transfer'

export const MODEL_FILENAME = 'ggml-kotoba-whisper-v2.0-q5_0.bin'
export const MODEL_URL =
  'https://huggingface.co/kotoba-tech/kotoba-whisper-v2.0-ggml/resolve/e3a0cf6a62b95911703cfb97d819292e058f12c3/ggml-kotoba-whisper-v2.0-q5_0.bin'

/** Whisper model variant identifier */
export type WhisperVariant = 'kotoba-v2.0' | 'large-v3-turbo' | 'distil-large-v3' | 'base' | 'small'

/** Whisper model variant configuration */
export interface WhisperVariantConfig {
  sha256: string
  bytes: number
  filename: string
  url: string
  sizeMB: number
  label: string
  description: string
}

/** Available Whisper model variants for local STT */
export const WHISPER_VARIANTS: Record<WhisperVariant, WhisperVariantConfig> = {
  'kotoba-v2.0': {
    filename: 'ggml-kotoba-whisper-v2.0-q5_0.bin',
    sha256: '4a3b92192b5d3578ff854a5876213e2e27af0c2d357492c2d14271e82c303658',
    bytes: 537819875,
    url: 'https://huggingface.co/kotoba-tech/kotoba-whisper-v2.0-ggml/resolve/e3a0cf6a62b95911703cfb97d819292e058f12c3/ggml-kotoba-whisper-v2.0-q5_0.bin',
    sizeMB: 540,
    label: 'Kotoba Whisper v2.0 (Default)',
    description: 'Optimized for Japanese, ~540MB'
  },
  'large-v3-turbo': {
    filename: 'ggml-large-v3-turbo-q5_0.bin',
    sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
    bytes: 574041195,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q5_0.bin',
    sizeMB: 600,
    label: 'Large v3 Turbo (OpenAI)',
    description: 'Multilingual, 6x faster than large-v3, ~600MB'
  },
  'distil-large-v3': {
    filename: 'ggml-distil-large-v3.bin',
    sha256: '2883a11b90fb10ed592d826edeaee7d2929bf1ab985109fe9e1e7b4d2b69a298',
    bytes: 1519521155,
    url: 'https://huggingface.co/distil-whisper/distil-large-v3-ggml/resolve/0d78dd96ed9fc152325f63b53788fec3b43de031/ggml-distil-large-v3.bin',
    sizeMB: 1500,
    label: 'Distil Large v3 (HuggingFace)',
    description: 'Distilled large-v3, 5x faster, within 1% WER, ~1.5GB'
  },
  'small': {
    filename: 'ggml-small.bin',
    sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b',
    bytes: 487601967,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small.bin',
    sizeMB: 466,
    label: 'Small (Fast)',
    description: 'Fast multilingual, lower accuracy, ~466MB'
  },
  'base': {
    filename: 'ggml-base.bin',
    sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
    bytes: 147951465,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.bin',
    sizeMB: 142,
    label: 'Base (Fastest)',
    description: 'Fastest, lowest accuracy, ~142MB'
  }
}

/** Get available Whisper variants */
export function getWhisperVariants(): Record<WhisperVariant, WhisperVariantConfig> {
  return WHISPER_VARIANTS
}

function whisperLocation(variant?: WhisperVariant) {
  const config = variant ? WHISPER_VARIANTS[variant] : null
  const filename = config ? config.filename : MODEL_FILENAME
  const spec = config ?? WHISPER_VARIANTS['kotoba-v2.0']
  const original = join(getModelsDir(), filename)
  const recovered = original.replace(/\.bin$/, '.recovered.bin')
  // Prefer the repaired file. Windows may deny opening a file even when R_OK succeeds.
  const backup = pinnedFile(recovered, spec.bytes, spec.sha256)
  if (backup === 'ready') return { path: recovered, existingOnly: true }
  const primary = pinnedFile(original, spec.bytes, spec.sha256)
  if (primary === 'ready') return { path: original, existingOnly: true }
  if (primary === 'unreadable' || backup === 'unreadable') {
    throw Object.assign(new Error('暫時無法讀取 Whisper 模型，請確認檔案存取權限後重試。'), { code: 'EACCES' })
  }
  return { path: speechPath(original, spec.bytes, spec.sha256), existingOnly: false }
}

export function getModelPath(variant?: WhisperVariant): string {
  return whisperLocation(variant).path
}

/** Resolving the library at startup must not require a writable profile. */
export function modelsDirectoryPath(): string {
  return join(app.getPath('userData'), 'models')
}

export function getModelsDir(): string {
  const dir = modelsDirectoryPath()
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
  }
  return dir
}

export function isModelDownloaded(variant?: WhisperVariant): boolean {
  const spec = WHISPER_VARIANTS[variant ?? 'kotoba-v2.0']
  try { return usable(getModelPath(variant), spec.bytes, spec.sha256) } catch { return false }
}

/** GGUF model variant configuration */
export interface GGUFVariant {
  bytes?: number
  filename: string
  url: string
  sha256?: string
  sizeMB: number
  label: string
}

/** Model size identifier for TranslateGemma */
export type SLMModelSize = '4b' | '12b'

/** Hunyuan-MT-7B GGUF variants (Mungert quantizations) */
export const HUNYUAN_MT_VARIANTS: Record<string, GGUFVariant> = {
  'Q4_K_M': {
    filename: 'Hunyuan-MT-7B-q4_k_m.gguf',
    url: 'https://huggingface.co/Mungert/Hunyuan-MT-7B-GGUF/resolve/main/Hunyuan-MT-7B-q4_k_m.gguf',
    sizeMB: 4700,
    label: 'Q4_K_M (Recommended, ~4.7GB)'
  },
  'Q8_0': {
    filename: 'Hunyuan-MT-7B-q8_0.gguf',
    url: 'https://huggingface.co/Mungert/Hunyuan-MT-7B-GGUF/resolve/main/Hunyuan-MT-7B-q8_0.gguf',
    sizeMB: 7980,
    label: 'Q8_0 (Best quality, ~8.0GB)'
  },
  'Q3_K_M': {
    filename: 'Hunyuan-MT-7B-q3_k_m.gguf',
    url: 'https://huggingface.co/Mungert/Hunyuan-MT-7B-GGUF/resolve/main/Hunyuan-MT-7B-q3_k_m.gguf',
    sizeMB: 3760,
    label: 'Q3_K_M (Smallest, ~3.8GB)'
  }
}

/** Get Hunyuan-MT GGUF variants */
export function getHunyuanMTVariants(): Record<string, GGUFVariant> {
  return HUNYUAN_MT_VARIANTS
}

/** LFM2-350M-ENJP-MT GGUF variants (official Liquid AI quantizations) */
export const LFM2_VARIANTS: Record<string, GGUFVariant> = {
  'Q4_K_M': {
    filename: 'LFM2-350M-ENJP-MT-Q4_K_M.gguf',
    url: 'https://huggingface.co/LiquidAI/LFM2-350M-ENJP-MT-GGUF/resolve/main/LFM2-350M-ENJP-MT-Q4_K_M.gguf',
    sizeMB: 229,
    label: 'Q4_K_M (Recommended, ~229MB)'
  },
  'Q6_K': {
    filename: 'LFM2-350M-ENJP-MT-Q6_K.gguf',
    url: 'https://huggingface.co/LiquidAI/LFM2-350M-ENJP-MT-GGUF/resolve/main/LFM2-350M-ENJP-MT-Q6_K.gguf',
    sizeMB: 293,
    label: 'Q6_K (Balanced, ~293MB)'
  },
  'Q8_0': {
    filename: 'LFM2-350M-ENJP-MT-Q8_0.gguf',
    url: 'https://huggingface.co/LiquidAI/LFM2-350M-ENJP-MT-GGUF/resolve/main/LFM2-350M-ENJP-MT-Q8_0.gguf',
    sizeMB: 379,
    label: 'Q8_0 (Best quality, ~379MB)'
  }
}

/** Get LFM2-350M-ENJP-MT GGUF variants */
export function getLFM2Variants(): Record<string, GGUFVariant> {
  return LFM2_VARIANTS
}

/** PLaMo-2-Translate 10B GGUF variants (mmnga quantizations) */
export const PLAMO_VARIANTS: Record<string, GGUFVariant> = {
  'Q4_K_S': {
    filename: 'plamo-2-translate-Q4_K_S.gguf',
    url: 'https://huggingface.co/mmnga/plamo-2-translate-gguf/resolve/main/plamo-2-translate-Q4_K_S.gguf',
    sizeMB: 5510,
    label: 'Q4_K_S (Recommended, ~5.5GB)'
  },
  'Q3_K_M': {
    filename: 'plamo-2-translate-Q3_K_M.gguf',
    url: 'https://huggingface.co/mmnga/plamo-2-translate-gguf/resolve/main/plamo-2-translate-Q3_K_M.gguf',
    sizeMB: 4640,
    label: 'Q3_K_M (Smallest, ~4.6GB)'
  },
  'Q6_K': {
    filename: 'plamo-2-translate-Q6_K.gguf',
    url: 'https://huggingface.co/mmnga/plamo-2-translate-gguf/resolve/main/plamo-2-translate-Q6_K.gguf',
    sizeMB: 7820,
    label: 'Q6_K (Balanced, ~7.8GB)'
  },
  'Q8_0': {
    filename: 'plamo-2-translate-Q8_0.gguf',
    url: 'https://huggingface.co/mmnga/plamo-2-translate-gguf/resolve/main/plamo-2-translate-Q8_0.gguf',
    sizeMB: 10100,
    label: 'Q8_0 (Best quality, ~10.1GB)'
  }
}

/** Get PLaMo-2-Translate GGUF variants */
export function getPLaMoVariants(): Record<string, GGUFVariant> {
  return PLAMO_VARIANTS
}

// Both Hy-MT3 routes share one pinned download, including existing Cantonese installs.
export const HY_MT3_VARIANTS: Record<string, GGUFVariant> = {
  Q4_K_M: {
    filename: 'Hy-MT3-1.8B-Q4_K_M.gguf',
    bytes: 1348432160,
    url: 'https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF/resolve/02969629feae5b30a9c084179517a5de188f8862/Hy-MT3-1.8B-Q4_K_M.gguf',
    sha256: 'bae6e591103654ff43ef0de7d1492f6e6df1f955505f6bb2cc52e86fc399a942',
    sizeMB: 1348,
    label: 'Q4_K_M (~1.35 GB)'
  }
}

/** Preferred Networks' official PLaMo 3 Translate 0.8B quantization. */
export const PLAMO_3_VARIANTS: Record<string, GGUFVariant> = {
  Q4_K_M: {
    filename: 'plamo-3-translate-0.8b-Q4_K_M.gguf',
    bytes: 573126848,
    url: 'https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF/resolve/7de4409f84a9d70e3a5e87b81e84883d49f77b58/plamo-3-translate-0.8b-Q4_K_M.gguf',
    sha256: '70891ec70dc7ab4205745a38307867c2881b99239f20327927633abfe4bc9ec6',
    sizeMB: 573,
    label: 'Q4_K_M (~573 MB)'
  }
}

export const GGUF_VARIANTS_4B: Record<string, GGUFVariant> = {
  'Q4_K_M': {
    filename: 'translategemma-4b-it.Q4_K_M.gguf',
    url: 'https://huggingface.co/mradermacher/translategemma-4b-it-GGUF/resolve/main/translategemma-4b-it.Q4_K_M.gguf',
    sizeMB: 2600,
    label: 'Q4_K_M (Recommended, ~2.6GB)'
  },
  'Q8_0': {
    filename: 'translategemma-4b-it.Q8_0.gguf',
    url: 'https://huggingface.co/mradermacher/translategemma-4b-it-GGUF/resolve/main/translategemma-4b-it.Q8_0.gguf',
    sizeMB: 4200,
    label: 'Q8_0 (Best quality, ~4.2GB)'
  },
  'Q2_K': {
    filename: 'translategemma-4b-it.Q2_K.gguf',
    url: 'https://huggingface.co/mradermacher/translategemma-4b-it-GGUF/resolve/main/translategemma-4b-it.Q2_K.gguf',
    sizeMB: 1800,
    label: 'Q2_K (Smallest, ~1.8GB)'
  }
}

export const GGUF_VARIANTS_12B: Record<string, GGUFVariant> = {
  'Q4_K_M': {
    filename: 'translategemma-12b-it-Q4_K_M.gguf',
    url: 'https://huggingface.co/bullerwins/translategemma-12b-it-GGUF/resolve/main/translategemma-12b-it-Q4_K_M.gguf',
    sizeMB: 7300,
    label: 'Q4_K_M (Recommended, ~7.3GB)'
  },
  'Q3_K_L': {
    filename: 'translategemma-12b-it-Q3_K_L.gguf',
    url: 'https://huggingface.co/bullerwins/translategemma-12b-it-GGUF/resolve/main/translategemma-12b-it-Q3_K_L.gguf',
    sizeMB: 6480,
    label: 'Q3_K_L (Smallest, ~6.5GB)'
  },
  'Q8_0': {
    filename: 'translategemma-12b-it-Q8_0.gguf',
    url: 'https://huggingface.co/bullerwins/translategemma-12b-it-GGUF/resolve/main/translategemma-12b-it-Q8_0.gguf',
    sizeMB: 12500,
    label: 'Q8_0 (Best quality, ~12.5GB)'
  }
}

/** Get GGUF variants for the given model size */
export function getGGUFVariants(modelSize: SLMModelSize): Record<string, GGUFVariant> {
  return modelSize === '12b' ? GGUF_VARIANTS_12B : GGUF_VARIANTS_4B
}

// GGUF download lock uses shared activeDownloads map

/** Get the GGUF models subdirectory */
export function getGGUFDir(): string {
  const dir = join(getModelsDir(), 'gguf')
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
  }
  return dir
}

/** Exact lengths only for pinned releases. Never derive bytes from the rounded display size. */
function pinnedGGUF(filename: string): GGUFVariant | undefined {
  return [PLAMO_3_VARIANTS.Q4_K_M, HY_MT3_VARIANTS.Q4_K_M].find(spec => spec.filename === filename)
}

export function expectedGGUFBytes(filename: string): number | undefined {
  return pinnedGGUF(filename)?.bytes
}

/** Keep existing external model libraries readable. Never publish over a dangling or invalid link. */
function pinnedFile(path: string, bytes: number, sha: string, recovery = false) {
  try {
    const file = lstatSync(path, { throwIfNoEntry: false })
    if (!file) return 'missing'
    const linked = file.isSymbolicLink?.()
    if (linked && recovery) return 'invalid'
    const target = linked ? statSync(path, { throwIfNoEntry: false }) : file
    if (!target?.isFile()) return 'invalid'
    const state = target.size === bytes ? pinnedReadiness(path, bytes, sha) : 'mismatch'
    if (linked && state === 'mismatch') return 'invalid'
    if (state === 'unreadable') return state
    // A short regular file must also be readable before offering a repair.
    // Windows R_OK can succeed even if the account cannot obtain a read handle.
    // Probe only at model lookup, never read payload bytes or keep the handle.
    if (target.size !== bytes) accessSync(path, constants.R_OK)
    if (process.platform === 'win32') closeSync(openSync(path, 'r'))
    return state
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY') return 'unreadable'
    throw error
  }
}

// Preserve an older or truncated file. Keep the exact basename for the Metal loaders.
// Only an explicit library install can create a second copy or resume its checkpoint.
function pinnedLocation(root: string, filename: string, bytes: number, repair = false) {
  const path = join(root, filename)
  const sha = pinnedGGUF(filename)?.sha256
  if (!sha) throw new Error('Missing pinned GGUF digest')
  const state = pinnedFile(path, bytes, sha)
  if (state === 'ready' || state === 'invalid') return { path, state }

  const folder = join(root, '.recovered')
  const dir = lstatSync(folder, { throwIfNoEntry: false })
  if (!dir && repair && state === 'mismatch') mkdirSync(folder, { mode: 0o700 })
  else if (!dir?.isDirectory()) return { path, state }

  const other = join(folder, filename)
  const candidate = pinnedFile(other, bytes, sha, true)
  if (candidate === 'ready') return { path: other, state: candidate, existingOnly: state === 'unreadable' }
  // An unreadable file can become available again. Never start a transfer
  // or resume a checkpoint merely because access was denied.
  if (state === 'unreadable' || candidate === 'unreadable') return { path, state: 'unreadable' as const }
  if (candidate !== 'missing' && state === 'missing' && !repair) return { path, state: 'pending' as const }
  if (candidate === 'missing' && (state === 'mismatch' || lstatSync(other + '.partial', { throwIfNoEntry: false }))) {
    if (repair) return { path: other, state: 'missing' as const }
    // Moving the damaged original must not restart a paused repair at byte zero.
    if (state === 'missing') return { path: other, state: 'pending' as const }
  }
  return { path, state }
}

export function installedGGUFPath(filename: string): string | undefined {
  try {
    const root = getGGUFDir()
    const bytes = expectedGGUFBytes(filename)
    if (bytes === undefined) {
      const path = join(root, filename)
      return existsSync(path) ? path : undefined
    }
    const file = pinnedLocation(root, filename, bytes)
    return file.state === 'ready' ? file.path : undefined
  } catch { return }
}

export function isGGUFDownloaded(filename: string): boolean {
  return installedGGUFPath(filename) !== undefined
}

// Direct loader callers do not all pass through the library's IPC error filter.
function rejectPinnedError(error: unknown): never {
  const e = error as NodeJS.ErrnoException & { dest?: string }
  const message = String(e?.message ?? error)
  const statusLine = /^HTTP\/\d(?:\.\d)? [45]\d\d(?: [A-Za-z ]+)?$/.test(message)
  if (!e?.path && !e?.dest && (statusLine || message === 'I/O error' || !/[\\/]/.test(message))) throw error
  const code = typeof e?.code === 'string' && /^E[A-Z0-9_]+$/.test(e.code) ? e.code : undefined
  throw Object.assign(new Error('暫時無法存取翻譯模型，請稍後重試。'), { code })
}

function pinnedLookup<T>(lookup: () => T): T {
  try { return lookup() } catch (error) { return rejectPinnedError(error) }
}

/**
 * Download a GGUF model with resume support, download lock, and optional SHA256 verification.
 */
export async function downloadGGUF(
  filename: string,
  url: string,
  onProgress?: (message: string) => void,
  sha256?: string,
  options?: TransferOptions,
  repair = false
): Promise<string> {
  const spec = pinnedGGUF(filename)
  if (spec) options?.signal?.throwIfAborted()
  const root = spec ? pinnedLookup(getGGUFDir) : getGGUFDir()
  const path = join(root, filename)
  const bytes = spec?.bytes
  if (spec && bytes !== undefined) {
    // Some legacy callers pass only a name and URL. Always verify a new pinned weight.
    if (url !== spec.url || (sha256 !== undefined && sha256 !== spec.sha256)) throw new Error('Conflicting GGUF source')
    sha256 = spec.sha256
    if (options?.bytes !== undefined && options.bytes !== bytes) throw new Error('Conflicting GGUF size')
    options?.signal?.throwIfAborted()
    const file = pinnedLookup(() => pinnedLocation(root, filename, bytes, repair))
    if (file.state === 'unreadable') {
      throw Object.assign(new Error('暫時無法讀取翻譯模型，請確認檔案存取權限後重試。'), { code: 'EACCES' })
    }
    if (file.state === 'pending') throw new Error('翻譯模型修復尚未完成，請在 App 模型庫繼續安裝。')
    if (file.state === 'invalid' || file.state === 'mismatch') {
      throw new Error('Existing GGUF is not a regular file of the expected size. The original was left unchanged.')
    }
    options = { ...options, bytes }
    if ('existingOnly' in file && file.existingOnly) options.existingOnly = true
    else if (repair && file.path !== path) options.repairFrom = path
    try {
      return await downloadModelAsset(file.path, url, filename, onProgress, sha256, options)
    } catch (error) {
      options.signal?.throwIfAborted()
      return rejectPinnedError(error)
    }
  }
  return downloadModelAsset(path, url, filename, onProgress, sha256, options)
}

export async function downloadModel(
  onProgress?: (message: string) => void,
  variant?: WhisperVariant,
  signal?: AbortSignal,
  repair = false
): Promise<string> {
  const variantConfig = variant ? WHISPER_VARIANTS[variant] : null
  const { path: modelPath, existingOnly } = whisperLocation(variant)
  const filename = variantConfig ? variantConfig.filename : MODEL_FILENAME
  const url = variantConfig ? variantConfig.url : MODEL_URL
  const label = variantConfig
    ? `Whisper ${variantConfig.label} (~${variantConfig.sizeMB}MB)`
    : 'Whisper model (~540MB)'

  const spec = variantConfig ?? WHISPER_VARIANTS['kotoba-v2.0']
  const original = join(getModelsDir(), filename)
  if (!repair && modelPath !== original && !existingOnly) {
    throw new Error('請在模型庫確認重新安裝 Whisper。')
  }
  const options: TransferOptions = { bytes: spec.bytes, signal, verifyExisting: true }
  if (existingOnly) options.existingOnly = true
  else if (repair && modelPath !== original) options.repairFrom = original
  return downloadModelAsset(modelPath, url, label, onProgress, spec.sha256, options)
}
