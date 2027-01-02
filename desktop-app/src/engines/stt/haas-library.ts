import { isAbsolute, join, win32 } from 'node:path'
import { windowsBundle, windowsWorker } from './windows-speech'
import { homedir } from 'node:os'
import { accessSync, constants, realpathSync, statSync } from 'node:fs'
import { speechPath, usable } from '../speech-files'
import type { SpeechModel } from '../../model-catalog'

const base='https://huggingface.co/sakasegawa/Haas-ja-v1.0-GGUF/resolve/6b965d5007ba780585de51549d57a8c1c0d67c7e/'
export const haasModels = {
  haas8:{ name:'haas-q8.gguf', bytes:656381472, url:base+'Haas-616M-ja-v1.0-Q8_0.gguf', sha:'cd5f60b2f1c411404b83fca4a65e3ce30a26d9e951b6a346529e65f22758afeb' },
  haas5:{ name:'haas-q5.gguf', bytes:428021280, url:base+'Haas-616M-ja-v1.0-Q5_K.gguf', sha:'880ee2d3068b98834d88cff5794442a7f36f1808a6b365a5f6188a060b689658' }
} as const
type Key = keyof typeof haasModels
let library:string|undefined
let readPreference:()=>SpeechModel|undefined = ()=>undefined
export function configureHaas(folder:string, current:()=>SpeechModel|undefined):void {
  library=folder
  readPreference=current
}
function isRuntime(path:string):boolean {
  try {
    if (!statSync(path).isFile()) return false
    accessSync(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
    return true
  } catch { return false }
}

// Qwen uses the existing packaged worker only. Do not follow a legacy
// installation or a link from the bundle to a user-writable binary.
export function bundledSpeechBinary(): string | undefined {
  if (process.platform === 'win32' && process.arch === 'x64') return windowsBundle()
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return
  const root = process.resourcesPath
  if (!root || !isAbsolute(root)) return
  const binary = join(root, 'haas-ja', 'speech')
  try {
    if (isRuntime(binary) && realpathSync(binary) === join(realpathSync(root), 'haas-ja', 'speech')) return binary
  } catch { /* A detached volume is unavailable. */ }
}
function runtime() {
  const windows=process.platform==='win32'
  const root=windows ? process.env.LOCALAPPDATA || join(homedir(),'AppData','Local') : join(homedir(),'Library','Application Support')
  const legacy=(windows ? win32.join : join)(root,'VocaLume','haas-ja')
  const resource=process.platform==='darwin' && process.arch==='arm64' && process.resourcesPath
    ? join(process.resourcesPath,'haas-ja') : undefined
  const directory=resource && isRuntime(join(resource,'speech')) ? resource : legacy
  return {directory,resource,legacy}
}
function haasRuntime() {
  // The weight search order is independent of which executable is available.
  const {directory} = runtime()
  if (process.platform === 'win32' && process.arch === 'x64') {
    const worker = bundledSpeechBinary() ?? windowsWorker(directory)
    return {directory, binary: worker ?? '', available: !!worker}
  }
  const binary = join(directory, process.platform === 'win32' ? 'speech.exe' : 'speech')
  return {directory, binary, available: isRuntime(binary)}
}
export const haasBinaryAvailable = ():boolean => haasRuntime().available
export function haasFile(id:Key):string|undefined {
  const {directory,resource,legacy}=runtime()
  const spec=haasModels[id]
  for(const folder of new Set([library,directory,legacy,resource])) {
    if(!folder)continue
    try {
      const original = join(folder,spec.name)
      const path = folder === library ? speechPath(original,spec.bytes,spec.sha) : original
      if (usable(path,spec.bytes,spec.sha)) return path
    } catch { /* try the next existing location */ }
  }
  return undefined
}
export function haasPaths(compact=false) {
  const pref=readPreference()
  const key=pref==='haas5'||pref==='haas8'?pref:undefined
  const model=key ? haasFile(key) : compact ? haasFile('haas5')??haasFile('haas8') : haasFile('haas8')??haasFile('haas5')
  const {directory:weights,binary,available}=haasRuntime()
  const directory=process.platform==='win32' && available ? win32.dirname(binary) : weights
  return {directory,binary,ready:Boolean(model && available),model:model??join(library??weights,haasModels[key??'haas8'].name)}
}
