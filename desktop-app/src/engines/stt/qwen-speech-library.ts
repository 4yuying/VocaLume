import { isAbsolute, join } from 'node:path'
import { mkdirSync } from 'node:fs'
import type { SourceLanguage } from '../types'
import { modelLanguages, type SpeechModel, type SpeechSelections } from '../../model-catalog'
import { getModelsDir, downloadModelAsset } from '../model-downloader'
import { speechPath, usable, verified, verifySpeechFile } from '../speech-files'
import { bundledSpeechBinary } from './haas-library'

const name = 'Qwen3-ASR-0.6B-Q8_0.gguf'
const bytes = 841502336
const sha = '416e10c15b4a3d9002bd337d18fc450233fdf68502b6e10d1379d2789838afd0'
const url = 'https://huggingface.co/sakasegawa/Qwen3-ASR-0.6B-GGUF/resolve/e6744a19008a6296a361d58868077101e85d210b/' + name

function binaryPath(): string | undefined {
  const binary = bundledSpeechBinary()
  return binary && isAbsolute(binary) ? binary : undefined
}
export function supportsQasr(): boolean {
  return !!binaryPath()
}

function paths(binary = binaryPath()) {
  if (!binary) throw new Error('Qwen speech worker unavailable')
  const folder = join(getModelsDir(), 'speech-gguf')
  if (!isAbsolute(folder)) throw new Error('Invalid speech model directory')
  const model = speechPath(join(folder, name), bytes, sha)
  return { folder, binary, model }
}

export function qasrInstalled(): boolean {
  const binary = binaryPath()
  return !!binary && usable(paths(binary).model, bytes, sha)
}

// Only the explicit Models panel install operation calls this function.
export async function downloadQasr(progress: (message: string) => void, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const { folder, model } = paths()
  mkdirSync(folder, { recursive: true })
  const original = join(folder, name)
  await downloadModelAsset(model, url, name, progress, sha, {
    bytes, signal, verifyExisting: true, repairFrom: model !== original ? original : undefined
  })
  signal.throwIfAborted() // The transfer checks SHA before publication. Selection validates the final file.
}

export async function verifyQasr(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  const { binary, model } = paths()
  await verifySpeechFile(model, bytes, sha, signal)
  signal?.throwIfAborted()
  const current = paths()
  if (current.binary !== binary || current.model !== model || !verified(model, bytes, sha)) {
    throw new Error('Qwen speech files changed')
  }
}

// Recheck the current selection and receipt even on recovery. Standalone
// factories receive no selection and cannot use a remembered language.
export function qasrOptions(selected: SpeechModel | undefined, source: SourceLanguage,
  session: SourceLanguage | undefined, saved: SpeechSelections | undefined, locked: string | null) {
  const language = modelLanguages.find(code => code === source)
  if (locked || selected !== 'qasr' || !language || session !== language || saved?.[language] !== 'qasr') {
    throw new Error('Restart captions with an explicit Qwen speech selection')
  }
  const { binary, model } = paths()
  if (!verified(model, bytes, sha)) throw new Error('Verify the Qwen speech model before use')
  return { binary, model, language }
}

// A cancellation timeout can replace the child without asking EngineManager
// for a new factory. Bind both the initial and replacement workers to this route.
export function bindQasr(read: () => ReturnType<typeof qasrOptions>) {
  const initial = read()
  return {
    ...initial,
    validate(language: SourceLanguage) {
      const now = read()
      if (language !== initial.language || now.language !== language ||
          now.model !== initial.model || now.binary !== initial.binary) {
        throw new Error('Speech session changed')
      }
    }
  }
}
