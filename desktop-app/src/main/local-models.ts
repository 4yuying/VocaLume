import { mkdirSync } from 'node:fs'
import { availableParallelism, totalmem } from 'node:os'
import { resolveWindowsJapaneseFallback } from '../engine-selection'
import { managedSpeech } from './caption-route'
import { extname, join } from 'node:path'
import { downloadGGUF, downloadModel, downloadModelAsset, installedGGUFPath, isGGUFDownloaded, getModelsDir,
  isModelDownloaded, getModelPath, WHISPER_VARIANTS, HY_MT3_VARIANTS, PLAMO_3_VARIANTS } from '../engines/model-downloader'
import { speechPath, verifyModelFile, verifySpeechFile } from '../engines/speech-files'
import { importWeight } from '../engines/model-transfer'
import { downloadQasr, qasrInstalled, supportsQasr, verifyQasr } from '../engines/stt/qwen-speech-library'
import { haasFile, haasModels, haasBinaryAvailable } from '../engines/stt/haas-library'
import { isSenseVoiceModelInstalled, SenseVoiceSherpaEngine } from '../engines/stt/SenseVoiceSherpaEngine'
import { ensureKoreanZipformerModel, isKoreanZipformerModelInstalled, verifyKoreanZipformerModel } from '../engines/stt/KoreanZipformerEngine'
import { modelFailureReason } from './model-failure'
import { modelLanguage, modelLanguages, speechModels, speechOptions, whisperChoices, profileFor,
  type LocalModel, type ModelLanguage, type ModelStatus, type SpeechModel, type SpeechSelections } from '../model-catalog'

const text = { plamo: PLAMO_3_VARIANTS.Q4_K_M!, hymt: HY_MT3_VARIANTS.Q4_K_M! }
function supported(candidates: readonly SpeechModel[] = speechModels):SpeechModel[] {
  const canUseHaas = ((process.platform==='darwin' && process.arch==='arm64') ||
    (process.platform==='win32' && process.arch==='x64')) && candidates.some(id=>id.startsWith('haas')) && haasBinaryAvailable()
  return candidates.filter(id => id==='qasr' ? supportsQasr() : id.startsWith('haas') ? canUseHaas : id!=='zipko' ||
    process.platform==='linux' || process.platform==='win32')
}
export function installed(id:LocalModel):boolean {
  try {
    switch (id) {
      case 'qasr':return qasrInstalled()
      case 'sense':return isSenseVoiceModelInstalled()
      case 'haas8':case 'haas5':return !!haasFile(id)
      case 'zipko':return isKoreanZipformerModelInstalled()
      case 'plamo':case 'hymt':return isGGUFDownloaded(text[id].filename)
      default:return isModelDownloaded(whisperChoices[id])
    }
  } catch { return false }
}

type Transfer = { id: LocalModel; localImport: boolean }
let current: (Transfer & {job:Promise<void>; control:AbortController; percent?:number}) | undefined
let failed: (Transfer & { reason?: ModelStatus['failureReason'] }) | undefined
export function modelStatus(saved?:SpeechSelections):ModelStatus {
  const available=supported()
  const all:LocalModel[]=[...available,'plamo','hymt']
  const active:SpeechSelections={}
  const invalidSelections: ModelLanguage[] = []
  for (const l of modelLanguages) {
    const p=profileFor(saved,l)
    // Keep the saved choice visible so the existing Auto action can clear it.
    if (p) active[l]=p
    else if (saved?.[l] && String(saved[l]) !== 'auto') invalidSelections.push(l)
  }
  const present = all.filter(installed)
  // The library can offer a download before the advanced selector can run Haas.
  const windowsJapanese = process.platform !== 'win32' ? undefined : process.arch !== 'x64' ? 'whisper-local'
    : present.includes('haas8') || present.includes('haas5') ? 'haas-ja-fast'
    : resolveWindowsJapaneseFallback({
      logicalCpus: availableParallelism(), totalMemoryBytes: totalmem(), senseVoiceInstalled: present.includes('sense')
    })
  if (failed && present.includes(failed.id)) failed = undefined
  return {supported:available,installed:present,active,invalidSelections,windowsJapanese,busy:current?.id,progress:current?.percent,
    failure:failed?.id,failureReason:failed?.reason,localImport:(current ?? failed)?.localImport}
}
export function validChoice(lang:unknown,id:unknown):boolean {
  const language=modelLanguages.find(x=>x===lang)
  if(!language)return false
  if(id==='auto')return true
  // Reopening a selection only needs its own runtime. Keep the full list for the library.
  const choice=speechModels.find(k=>k===id)
  if (!choice || !speechOptions(language,true,true).includes(choice)) return false
  // qasrInstalled already requires the same bundled binary as supportsQasr.
  return (choice==='qasr' || supported([choice]).length===1) && installed(choice)
}
/** Never rewrite a saved selection when its installation becomes unavailable. */
export function requireSpeechChoice(saved: SpeechSelections | undefined, source: string, locked: boolean | string | null, variant?: unknown): SpeechModel | undefined {
  if (locked === true) return
  const lang = modelLanguage(source)
  const id = locked ? managedSpeech(lang ?? source, locked, variant) : lang && saved?.[lang]
  if (!id || String(id) === 'auto') return
  if (!validChoice(lang, id)) {
    if (locked) throw new Error('管理設定指定的語音模型缺檔或本機不支援，請聯絡管理員。')
    throw new Error('所選語音模型缺檔或本機不支援。請在 App 模型庫安裝、重選或改回自動，再開始收音。')
  }
  return id
}
export async function verifySelection(id: SpeechModel, signal?: AbortSignal): Promise<void> {
  if (id === 'qasr') return verifyQasr(signal)
  if (id === 'sense') return // The release digest covers the archive, not legacy extracted files.
  if (id === 'zipko') {
    await verifyKoreanZipformerModel(undefined, signal)
    return
  }
  if (id === 'haas5' || id === 'haas8') {
    const spec = haasModels[id]
    const file = haasFile(id)
    if (!file) throw new Error('Haas-ja unavailable')
    await verifySpeechFile(file, spec.bytes, spec.sha, signal)
    if (haasFile(id) !== file) throw new Error('Speech model changed')
    return
  }
  const variant = whisperChoices[id]
  const spec = WHISPER_VARIANTS[variant]
  const file = getModelPath(variant)
  await verifySpeechFile(file, spec.bytes, spec.sha256, signal)
  if (getModelPath(variant) !== file) throw new Error('Speech model changed')
}
async function fetchWeights(id:LocalModel,signal:AbortSignal):Promise<void> {
  const progress=(message:string):void=>{
    const percent=message.match(/(\d+)%/)
    if (current?.id===id && percent) current.percent=Math.min(99,Number(percent[1]))
  }
  switch(id) {
    case 'plamo':case 'hymt': {
      const v=text[id]
      await downloadGGUF(v.filename,v.url,progress,v.sha256,{bytes:v.bytes,signal,verifyExisting:true},true)
      break
    }
    case 'qasr':await downloadQasr(progress,signal);break
    case 'sense':await new SenseVoiceSherpaEngine({onProgress:progress}).installWeights(signal);break
    case 'zipko':await ensureKoreanZipformerModel(undefined,progress,signal,true);break
    case 'haas5':case 'haas8':{
      const v=haasModels[id],folder=join(getModelsDir(),'haas-ja')
      mkdirSync(folder,{recursive:true})
      const original = join(folder, v.name)
      const path = speechPath(original, v.bytes, v.sha)
      await downloadModelAsset(path, v.url, v.name, progress, v.sha, {
        bytes: v.bytes, signal, verifyExisting: true, repairFrom: path !== original ? original : undefined
      })
      break
    }
    default:await downloadModel(progress,whisperChoices[id],signal,true)
  }
  if(!installed(id))throw new Error('Model file size is invalid. Existing data was preserved.')
}
/** Caller sends a catalog key only. Paths, source hosts and checksums stay in the main process. */
export async function installModel(key:unknown):Promise<void> {
  const keys:LocalModel[]=[...supported(),'plamo','hymt']
  const id=keys.find(k=>k===key)
  if(!id)throw new Error('Unsupported model')
  await install(id, 'download', async signal => {
    if (!installed(id)) return fetchWeights(id, signal)
    // Status only checks metadata. An explicit install must verify an existing
    // file without starting a repair or changing the user's selection.
    if (id !== 'plamo' && id !== 'hymt') return verifySelection(id, signal)
    const { filename, bytes, sha256 } = text[id]
    const file = installedGGUFPath(filename)
    if (!file || !bytes || !sha256) throw new Error('Missing pinned model')
    await verifyModelFile(file, bytes, sha256, signal)
    if (installedGGUFPath(filename) !== file) throw new Error('Translation model changed')
  }).catch(rejectTransfer)
}

export async function importHaas(id:'haas5' | 'haas8', selected:string):Promise<void> {
  if (!supported().includes(id)) throw new Error('Unsupported model')
  const spec = haasModels[id]
  const source = process.platform === 'darwin' && extname(selected).toLowerCase() === '.app'
    ? join(selected,'Contents','Resources','haas-ja',spec.name)
    : selected
  if (extname(source).toLowerCase() !== '.gguf') throw new Error('Expected a model file')
  await install(id, 'import', async signal => {
    const folder = join(getModelsDir(),'haas-ja')
    mkdirSync(folder,{recursive:true})
    await importWeight(source,speechPath(join(folder,spec.name),spec.bytes,spec.sha),spec,signal)
  }).catch(rejectTransfer)
}

// Keep raw filesystem errors inside the main process. Classification has already run.
function rejectTransfer(error: unknown): never {
  const e = error as NodeJS.ErrnoException | undefined
  const message = String(e?.message ?? error)
  const statusLine = /^HTTP\/\d(?:\.\d)? [45]\d\d(?: [A-Za-z ]+)?$/.test(message)
  if (!e?.path && (statusLine || message === 'I/O error' || !/[\\/]/.test(message))) throw error
  const code = typeof e?.code === 'string' && /^E[A-Z0-9_]+$/.test(e.code) ? e.code : undefined
  throw Object.assign(new Error('Model transfer failed'), { code })
}

async function install(id:LocalModel,kind:'download'|'import',run:(signal:AbortSignal)=>Promise<void>):Promise<void> {
  // A click after Pause must not join the job that is shutting down.
  if (current?.control.signal.aborted) await current.job
  if (kind === 'import' && installed(id)) return
  if (current) {
    if (current.id === id) return current.job
    throw new Error('Another model is downloading')
  }
  failed=undefined
  const transfer = { id, localImport: kind === 'import' }
  const control=new AbortController()
  const job = run(control.signal).catch(error => {
    if (!control.signal.aborted) {
      failed = { ...transfer, reason: modelFailureReason(error, transfer.localImport) }
      throw error
    }
  }).finally(() => {
    if (current?.control === control) current = undefined
  })
  current = { ...transfer, job, control }
  return job
}

export async function pauseModel(key:unknown):Promise<void> {
  if(!current || current.id!==key)return
  const {job,control}=current
  control.abort()
  await job.catch(()=>{})
}
