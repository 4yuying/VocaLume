import { performanceState } from '../../main/performance-state'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { access } from 'node:fs/promises'
import { endianness, homedir } from 'node:os'
import { join } from 'node:path'
import type { GlossaryEntry, SpeechEvidence, STTEngine, STTResult, TimedWord } from '../types'
import { haasKeywords } from './haas-keywords'
import { isImplausibleTranscript, isUnspokenOutro } from './transcript-guard'
import { lowerInferencePriority, macInferenceThreads, windowsInferenceThreads } from '../inference-resources'
import { createLogger } from '../../main/logger'
const log = createLogger('haas-ja')
const LITTLE_ENDIAN = endianness() === 'LE'

export function haasPaths(compact = false) {
  if (process.platform === 'darwin' && process.arch === 'arm64' && process.resourcesPath) {
    const directory = join(process.resourcesPath, 'haas-ja')
    const binary = join(directory, 'speech')
    const small = join(directory, 'haas-q5.gguf')
    const model = compact && existsSync(small) ? small : join(directory, 'haas-q8.gguf')
    if (existsSync(binary) && existsSync(model)) return { directory, binary, model }
  }
  const windows=process.platform==='win32'
  const root=windows ? process.env.LOCALAPPDATA || join(homedir(),'AppData','Local') : join(homedir(),'Library','Application Support')
  const directory=join(root,'VocaLume','haas-ja')
  return {directory,binary:join(directory,windows?'speech.exe':'speech'),model:join(directory,'haas-q8.gguf')}
}
export async function isHaasAvailable(): Promise<boolean> {
  const paths=haasPaths()
  try {await Promise.all([access(paths.binary),access(paths.model)]);return true}catch{return false}
}

const phrases = [
  '鹿乃まほろさんの配信=狩野真穂さんの配信,鹿野真穂さんの配信,カノマホロサンノハイシン',
  'ポケカ=ポケカ'
]

function wav(samples: Float32Array, sampleRate: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const header = Buffer.from(bytes.buffer)
  header.write('RIFF')
  header.writeUInt32LE(bytes.length - 8, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(samples.length * 2, 40)
  const pcm = LITTLE_ENDIAN ? new Int16Array(bytes.buffer, 44) : undefined
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]!))
    const sample = Math.round(value * (value < 0 ? 32768 : 32767))
    if (pcm) pcm[i] = sample
    else header.writeInt16LE(sample, 44 + i * 2)
  }
  return bytes
}

export class HaasJaEngine implements STTEngine {
  readonly isOffline = true
  readonly name = 'Haas-ja Q8_0'
  readonly id: string
  private process?: ChildProcess
  private endpoint?: string
  private initPromise?: Promise<void>
  private cancelStartup?: () => void
  private generation = 0
  private captureStart?: number
  private temporary?: HaasJaEngine
  private temporaryUsers = 0
  private triedCpu = false

  get warming(): boolean { return !this.endpoint && !!this.initPromise }
  private requests = new Set<AbortController>()
  private glossaryKeywords: string[] = []

  constructor(private readonly usePhrases: boolean, private readonly device?: 'auto' | 'cpu' | 'gpu') {
    this.id = usePhrases ? 'haas-ja-recommended' : 'haas-ja-fast'
  }

  setGlossary(entries: readonly GlossaryEntry[]): void {
    this.glossaryKeywords = haasKeywords(entries)
  }

  private compact = false

  /** Use the bundled lower-footprint recognizer only for live dialogue.
   * Installed Q8-only packages and regular recognition are still supported. */
  prepareLive(): Promise<void> {
    if (!this.usePhrases && !this.initPromise) this.compact = true
    return this.initialize()
  }

  startDuringCapture(failed: (error: unknown) => void): boolean {
    if (process.platform !== 'darwin' || this.usePhrases) return false
    const started = this.captureStart = performance.now()
    void this.prepareLive().then(() => {
      if (process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Live startup: Haas ready ms', Math.round(performance.now() - started))
    }, failed)
    return true
  }

  async initialize(): Promise<void> {
    if (this.endpoint) return
    if (!this.initPromise) {
      const loading = this.start()
      this.initPromise = loading
      void loading.catch(() => {
        if (this.initPromise === loading) this.initPromise = undefined
      })
    }
    return this.initPromise
  }

  private async start(): Promise<void> {
    const generation=this.generation
    const {directory,binary,model}=haasPaths(this.compact)
    await Promise.all([access(binary),access(model)]).catch(()=>{
      throw new Error(`Haas-ja requires the speech.cpp runtime and haas-q8.gguf in ${directory}.`)
    })
    if(generation!==this.generation)throw new Error('Haas-ja initialization cancelled')
    const windows=process.platform==='win32'
    const args=['serve',model,'--host','127.0.0.1','--port','0','--device',this.device || (windows?'auto':'gpu')]
    if(windows)args.push('--threads',String(windowsInferenceThreads().whisper))
    else if (process.platform === 'darwin') args.push('--threads', String(macInferenceThreads().speech))
    if (process.platform === 'darwin' && this.device === 'cpu' && !this.usePhrases) args.push('--no-warmup')
    const child=spawn(binary,args,{windowsHide:true})
    this.process=child
    if (process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Live startup: speech weights', model.endsWith('haas-q5.gguf') ? 'Q5_K' : 'Q8_0')
    child.once('spawn',()=>{if(windows&&child.pid)lowerInferencePriority(child.pid)})
    try {
      const endpoint=await new Promise<string>((resolve,reject)=>{
        let output=''
        const timer=setTimeout(()=>reject(new Error('Haas-ja startup timed out.')),60_000)
        this.cancelStartup=()=>{clearTimeout(timer);reject(new Error('Haas-ja initialization cancelled'))}
        const read=(chunk:Buffer):void=>{
          output=(output+chunk.toString()).slice(-4096)
          const url=output.match(/Ready at (http:\/\/127\.0\.0\.1:\d+)\//)?.[1]
          if(url){clearTimeout(timer);resolve(url)}
        }
        child.stdout.on('data',read);child.stderr.on('data',read)
        child.once('error',error=>{clearTimeout(timer);reject(error)})
        child.once('exit',code=>{
          clearTimeout(timer)
          if(this.process===child){this.endpoint=undefined;this.initPromise=undefined}
          reject(new Error(`Haas-ja exited (${code}).`))
        })
      })
      if(this.process!==child||generation!==this.generation)throw new Error('Haas-ja initialization cancelled')
      this.endpoint=endpoint
      this.releaseTemporary()
    } catch(error) {
      if(this.process===child)await this.dispose()
      throw error
    } finally {if(this.process===child)this.cancelStartup=undefined}
  }

  private get keywords(): string[] {
    return this.usePhrases ? [...phrases, ...this.glossaryKeywords] : this.glossaryKeywords
  }

  get correctsNames(): boolean { return this.keywords.length > 0 }

  async processAudio(samples: Float32Array, sampleRate: number, evidence?: SpeechEvidence, signal?: AbortSignal): Promise<STTResult | null> {
    return this.decode(samples, sampleRate, this.keywords, evidence, signal)
  }

  async recognizeWithHints(samples: Float32Array, sampleRate: number, hints: readonly GlossaryEntry[]): Promise<STTResult | null> {
    const keywords = haasKeywords(hints)
    if (this.correctsNames || !keywords.length) return null
    return this.decode(samples, sampleRate, keywords, undefined, AbortSignal.timeout(600))
  }

  private async decode(samples: Float32Array, sampleRate: number, keywords: string[], evidence?: SpeechEvidence, signal?: AbortSignal): Promise<STTResult | null> {
    const fields: Array<[string, string]> = keywords.length
      ? [...keywords.map((phrase): [string, string] => ['keywords[]', phrase]), ['keywords_alpha', '2'], ['keywords_guard', 'true']]
      : []
    const text = (await this.transcribe(samples, sampleRate, fields, signal))?.text?.trim()
    if (!text || isImplausibleTranscript(text, samples.length / sampleRate) || isUnspokenOutro(text, evidence)) return null
    return { text, language: 'ja', isFinal: true, timestamp: Date.now() }
  }

  /** Word times come with the same decode. The server rejects them together with keywords.
   * Only Macs have been measured to keep up with the longer audio these requests carry. */
  readonly recognizeWords = process.platform === 'darwin'
    ? async (samples: Float32Array, sampleRate: number, signal?: AbortSignal): Promise<TimedWord[] | null> => {
      const result = await this.transcribe(samples, sampleRate,
        [['response_format', 'verbose_json'], ['timestamp_granularities[]', 'word']], signal)
      if (!result) return null
      const words = (result.words ?? []).map(({ word, start, end }) => ({ text: word, start, end }))
      return isImplausibleTranscript(words.map(word => word.text).join(''), samples.length / sampleRate) ? [] : words
    }
    : undefined

  private releaseTemporary(): void {
    if (!this.endpoint || this.temporaryUsers) return
    void this.temporary?.dispose()
    this.temporary = undefined
  }

  // Compilation of the Metal kernels can block ready for several seconds.
  // Only real capture, never standby, may start a temporary CPU recognizer.
  private async firstRecognizer(signal?: AbortSignal): Promise<HaasJaEngine> {
    const pending = this.initPromise
    const start = this.captureStart
    if (!pending || this.endpoint || start === undefined || this.device || process.arch !== 'arm64') return this
    const wait = Math.max(0, 950 - (performance.now() - start))
    const ready = pending.catch(() => undefined)
    if (wait) {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([ready, new Promise<void>(resolve => { timer = setTimeout(resolve, wait) })])
      } finally { clearTimeout(timer) }
    }
    if (this.initPromise !== pending || this.endpoint || signal?.aborted) return this
    const state = performanceState()
    if (state.lowPowerMode || state.thermalState === 'critical' || state.thermalState === 'serious' ||
        state.memoryPressure === 'critical' || state.memoryPressure === 'warning' || state.coolingDown || state.previewsPaused) return this
    if (!this.triedCpu) {
      this.triedCpu = true
      this.temporary = new HaasJaEngine(false, 'cpu')
      this.temporary.compact = this.compact
      if (process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Live startup: waiting for Metal, local CPU requested')
    }
    const cpu = this.temporary
    if (!cpu) return this
    await Promise.race([ready, cpu.initialize().catch(() => {
      if (this.temporary === cpu) this.temporary = undefined
    })])
    return !this.endpoint && this.temporary === cpu && cpu.endpoint ? cpu : this
  }

  private async transcribe(samples: Float32Array, sampleRate: number, fields: Array<[string, string]>, signal?: AbortSignal):
      Promise<{ text?: string; words?: Array<{ word: string; start: number; end: number }> } | null> {
    // Keep the first utterance local to this session, even on a cold Metal start.
    const session = this.generation
    if (!this.endpoint && !signal?.aborted && this.initPromise) {
      const backend = await this.firstRecognizer(signal)
      if (session !== this.generation || signal?.aborted) return null
      if (backend !== this && !this.endpoint && this.temporary === backend) {
        this.temporaryUsers++
        try {
          if (process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Live startup: CPU audio during Metal load')
          const result = await backend.transcribe(samples, sampleRate, fields, signal)
          if (session !== this.generation || signal?.aborted) return null
          if (result) return result
        } finally {
          this.temporaryUsers--
          this.releaseTemporary()
        }
      }
      await this.initPromise?.catch(() => undefined)
    }
    if (session !== this.generation || !this.endpoint || signal?.aborted) return null
    const generation=this.generation,controller=new AbortController()
    const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
    this.requests.add(controller)
    const timeout=setTimeout(()=>controller.abort(),15_000)
    try {
      const form=new FormData()
      form.append('file',new Blob([wav(samples,sampleRate)],{type:'audio/wav'}),'audio.wav')
      for(const [name,value] of fields)form.append(name,value)
      const response=await fetch(this.endpoint+'/v1/audio/transcriptions',{method:'POST',body:form,signal:requestSignal})
      if(!response.ok)throw new Error(`Haas-ja recognition failed (HTTP ${response.status}).`)
      const result=await response.json()
      return requestSignal.aborted||generation!==this.generation?null:result
    }catch(error){if(!requestSignal.aborted)log.warn('Recognition failed:',String(error));return null}
    finally{clearTimeout(timeout);this.requests.delete(controller)}
  }

  async dispose(): Promise<void> {
    this.generation++
    this.captureStart = undefined
    this.triedCpu = false
    void this.temporary?.dispose()
    this.temporary = undefined
    this.cancelStartup?.();this.cancelStartup=undefined
    this.initPromise=undefined
    for(const request of this.requests)request.abort()
    this.requests.clear()
    const child = this.process
    this.process = undefined
    this.endpoint = undefined
    child?.kill()
  }
}
