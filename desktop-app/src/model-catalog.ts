import type { SelectedSttEngine, EngineMode } from './engine-selection'

export const modelLanguages = ['ja','zh','en','ko','yue'] as const
export type ModelLanguage = typeof modelLanguages[number]
export const speechModels = ['sense','haas8','haas5','turbo','kotoba','base','zipko','qasr'] as const
export type SpeechModel = typeof speechModels[number]
export type TextModel = 'plamo' | 'hymt'
export type LocalModel = SpeechModel | TextModel
export type SpeechSelections = Partial<Record<ModelLanguage, SpeechModel>>
export const modelNames: Record<LocalModel,string> = {
  sense: 'SenseVoice Small · INT8', haas8: 'Haas-ja · Q8', haas5:'Haas-ja · Q5',
  turbo: 'Whisper Large v3 Turbo · Q5', kotoba:'Kotoba Whisper v2 · Q5', base:'Whisper Base',
  qasr: 'Qwen3-ASR · 0.6B Q8_0',
  zipko: 'Zipformer KO · INT8', plamo: 'PLaMo 3 Translate · 0.8B', hymt:'Hy-MT3 · 1.8B'
}
export const textEngines: Record<TextModel,EngineMode> = { plamo:'offline-plamo3', hymt:'offline-hymt3' }
export const modelSizes: Record<LocalModel,number> = {
  sense:229, haas8:656, haas5:428, turbo:574, kotoba:538, base:148, zipko:160, qasr:842, plamo:573, hymt:1348
}
export const whisperChoices = { turbo:'large-v3-turbo', kotoba:'kotoba-v2.0', base:'base' } as const
export const modelLanguage = (source:string):ModelLanguage | undefined =>
  modelLanguages.find(x=> x === source?.toLowerCase().split('-')[0])
export function speechOptions(lang:ModelLanguage, haas:boolean, zip:boolean):SpeechModel[] {
  return [...standardSpeechOptions(lang,haas,zip), 'qasr']
}
function standardSpeechOptions(lang:ModelLanguage, haas:boolean, zip:boolean):SpeechModel[] {
  switch(lang) {
    case 'ja': return [...(haas ? ['haas8','haas5'] as const : []),'kotoba','sense','turbo']
    case 'ko': return zip ? ['zipko','sense','turbo'] : ['sense','turbo']
    case 'en': return ['turbo','sense','base']
    case 'zh': return ['sense','turbo','base']
    case 'yue': return ['sense','turbo'] // Both provide explicit Cantonese decoding.
  }
}
export function textOptions(lang:ModelLanguage,target:string):TextModel[] {
  if (modelLanguage(target)==='yue') return ['hymt']
  return lang==='yue' ? ['hymt','plamo'] : ['plamo','hymt']
}
export function profileFor(map:SpeechSelections | undefined, language:string):SpeechModel|undefined {
  const lang=modelLanguage(language)
  if (!lang) return
  const p=map?.[lang]
  return p && speechOptions(lang,true,true).includes(p) ? p : undefined
}
export function engineOf(id:SpeechModel, selected:string):SelectedSttEngine {
  switch(id) {
    case 'haas8': case 'haas5': return selected==='haas-ja-recommended' ? 'haas-ja-recommended' : 'haas-ja-fast'
    case 'qasr': return 'speech-qwen3'
    case 'zipko': return 'korean-zipformer'
    case 'sense': return 'sensevoice-sherpa'
    default: return 'whisper-local'
  }
}
export interface ModelStatus {
  supported: SpeechModel[]
  installed: LocalModel[]
  active: SpeechSelections
  invalidSelections?: ModelLanguage[]
  windowsJapanese?: 'haas-ja-fast' | 'sensevoice-sherpa' | 'whisper-local'
  speechLocked?: boolean
  busy?: LocalModel
  progress?: number
  failure?: LocalModel
  failureReason?: 'fileAccess' | 'diskFull' | 'downloadAccess' | 'downloadNetwork'
  localImport?: boolean
}
