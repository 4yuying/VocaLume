import { performanceState } from '../../main/performance-state'
import { spawn, type ChildProcess } from 'node:child_process'
import { haasModels, haasPaths } from './haas-library'
import { windowsSpeechLaunchOptions } from './windows-speech'
export { haasPaths } from './haas-library'
import { access } from 'node:fs/promises'
import { endianness } from 'node:os'
import type { GlossaryEntry, SpeechEvidence, STTEngine, STTResult, TimedWord } from '../types'
import { haasKeywords } from './haas-keywords'
import { isImplausibleTranscript, isUnspokenOutro } from './transcript-guard'
import { lowerInferencePriority, macInferenceThreads, windowsInferenceThreads } from '../inference-resources'
import { createLogger } from '../../main/logger'
const log = createLogger('haas-ja')
const LITTLE_ENDIAN = endianness() === 'LE'

export async function isHaasAvailable(): Promise<boolean> {
  const paths=haasPaths()
  if (!paths.ready) return false
  try {await Promise.all([access(paths.binary),access(paths.model)]);return true}catch{return false}
}

const phrases = [
  '鹿乃まほろさんの配信=狩野真穂さんの配信,鹿野真穂さんの配信,カノマホロサンノハイシン',
  'ポケカ=ポケカ'
]

function writePcm16(samples: Float32Array, bytes: Uint8Array<ArrayBuffer>, offset: number): void {
  const start = bytes.byteOffset + offset
  const pcm = LITTLE_ENDIAN ? new Int16Array(bytes.buffer, start, samples.length) : undefined
  const buffer = pcm ? undefined : Buffer.from(bytes.buffer, start, samples.length * 2)
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]!))
    // The smaller product picks 32768 below zero and 32767 above.
    // Clipped Float32 input keeps both products and the half-step exact
    // near every rounding boundary. Int16 stores either sign of zero as 0.
    const sample = Math.floor(Math.min(value * 32768, value * 32767) + 0.5)
    if (pcm) pcm[i] = sample
    else buffer!.writeInt16LE(sample, i * 2)
  }
}

function wav(samples: Float32Array, sampleRate: number, lead?: Uint8Array): Uint8Array<ArrayBuffer> {
  const offset = 44 + (lead?.length ?? 0)
  const bytes = new Uint8Array(offset + samples.length * 2)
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
  header.writeUInt32LE(bytes.length - 44, 40)
  if (lead) bytes.set(lead, 44)
  writePcm16(samples, bytes, offset)
  return bytes
}

// Stop waiting for this request only. Shared startup continues for other audio.
async function waitForStartup(ready: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return ready
  if (signal.aborted) return
  let cancel!: () => void
  const cancelled = new Promise<void>(resolve => { cancel = resolve })
  signal.addEventListener('abort', cancel, { once: true })
  try { await Promise.race([ready, cancelled]) }
  finally { signal.removeEventListener('abort', cancel) }
}

class TemporaryStartupSkipped extends Error {}

function startupWeight(model: string): number {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return 0
  const q = /(?:^|\/)haas-q([58])(?:\.recovered)?\.gguf$/.exec(model)?.[1]
  return q === '5' ? haasModels.haas5.bytes : q === '8' ? haasModels.haas8.bytes : 0
}

// The extra CPU recognizer is speculative. Do not budget inactive pages that
// macOS may reclaim from other apps as immediate space for two model copies.
// Keep the existing race if we cannot read the darwin memory snapshot.
function tightStartupBudget(primary: number, extra: number): boolean {
  if (!primary || !extra || process.platform !== 'darwin' || process.arch !== 'arm64') return false
  try {
    if (typeof process.getSystemMemoryInfo !== 'function') return false
    const { total, free, purgeable } = process.getSystemMemoryInfo() // KiB
    if (![total, free, purgeable].every(Number.isSafeInteger) || total <= 0 ||
        free < 0 || purgeable < 0 || free + purgeable > total) return false
    return (free + purgeable) * 1024 < primary + extra
  } catch { return false }
}

function canStartTemporary(): boolean {
  const state = performanceState()
  return !(state.lowPowerMode || state.thermalState === 'critical' || state.thermalState === 'serious' ||
    state.memoryPressure === 'critical' || state.memoryPressure === 'warning' || state.coolingDown || state.previewsPaused)
}

export class HaasJaEngine implements STTEngine {
  readonly isOffline = true
  readonly name = 'Haas-ja'
  readonly id: string
  private process?: ChildProcess
  private endpoint?: string
  private initPromise?: Promise<void>
  private cancelStartup?: () => void
  private generation = 0
  private captureFailure?: (error: unknown) => void
  private captureStart?: number
  private temporary?: HaasJaEngine
  private temporaryUsers = 0
  private startupWaiters?: Set<{ signal?: AbortSignal }>
  private triedCpu = false
  private primaryWeightBytes = 0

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

  /** Use the installed lower-footprint recognizer only for live dialogue.
   * Installed Q8-only packages and regular recognition are still supported. */
  prepareLive(): Promise<void> {
    if (!this.usePhrases && !this.initPromise) this.compact = true
    return this.initialize()
  }

  startDuringCapture(failed: (error: unknown) => void, preserveWeights = false): boolean {
    if (process.platform !== 'darwin' || this.usePhrases) return false
    const started = this.captureStart = performance.now()
    const report = (error: unknown): void => {
      if (this.captureFailure !== report) return
      this.captureFailure = undefined
      failed(error)
    }
    this.captureFailure = report
    if (!preserveWeights && !this.initPromise) this.compact = true
    const loading = this.ensureReady(true)
    void loading.then(() => {
      if (this.captureFailure !== report) return
      if (process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Live startup: Haas ready ms', Math.round(performance.now() - started))
    }, report)
    return true
  }

  watchRuntimeFailure(failed: (error: unknown) => void): void {
    if (!this.endpoint) throw new Error('Haas-ja stopped during startup.')
    this.captureFailure = failed
  }

  initialize(): Promise<void> {
    return this.ensureReady(false)
  }

  initializeForTab(): Promise<void> {
    return this.ensureReady(!this.usePhrases)
  }

  private async ensureReady(live: boolean): Promise<void> {
    if (this.endpoint) return
    if (!this.initPromise) {
      const loading = this.start(live)
      this.initPromise = loading
      void loading.catch(() => {
        if (this.initPromise === loading) this.initPromise = undefined
      })
    }
    return this.initPromise
  }

  private async start(live: boolean): Promise<void> {
    const generation=this.generation
    const {binary,model,ready}=haasPaths(this.compact)
    const weight = startupWeight(model)
    if (!this.startupWaiters) this.primaryWeightBytes = weight
    if(!ready)throw new Error('Haas-ja is unavailable. Open Models to select a Japanese recognizer.')
    await Promise.all([access(binary),access(model)]).catch(()=>{
      throw new Error(`Haas-ja needs the speech runtime and Japanese weights. Open Models and download Q8 or Q5.`)
    })
    if(generation!==this.generation)throw new Error('Haas-ja initialization cancelled')
    // Access on a slow volume can outlive every caller or a memory warning.
    // Only the optional CPU helper has waiters. Never interrupt the main load.
    if (this.startupWaiters && (!canStartTemporary() ||
        ![...this.startupWaiters].some(waiter => !waiter.signal?.aborted) ||
        tightStartupBudget(this.primaryWeightBytes, weight))) throw new TemporaryStartupSkipped()
    const windows=process.platform==='win32'
    const device = this.device ?? (windows ? 'auto' : 'gpu')
    const args=['serve',model,'--host','127.0.0.1','--port','0','--device',device]
    if(windows)args.push('--threads',String(windowsInferenceThreads().whisper))
    else if (process.platform === 'darwin') {
      // Q8 Metal does the heavy work on the GPU. A second CPU worker adds
      // synchronization on short, overlapping windows. Keep CPU fallback intact.
      const liveMetalQ8 = live && device === 'gpu' &&
        process.arch === 'arm64' && weight === haasModels.haas8.bytes
      args.push('--threads', String(liveMetalQ8 ? 1 : macInferenceThreads().speech))
    }
    if (process.platform === 'darwin' && this.device === 'cpu' && !this.usePhrases) args.push('--no-warmup')
    const child=spawn(binary,args,windows ? windowsSpeechLaunchOptions(binary) : { windowsHide: true })
    this.process=child
    if (process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Live startup: speech weights', /haas-q5(?:\.recovered)?\.gguf$/.test(model) ? 'Q5_K' : 'Q8_0')
    child.once('spawn',()=>{if(windows&&child.pid)lowerInferencePriority(child.pid)})
    try {
      const endpoint=await new Promise<string>((resolve,reject)=>{
        // A partial port number can only be completed by the same pipe.
        let output: [string, string] | undefined = ['', '']
        const timer=setTimeout(()=>reject(new Error('Haas-ja startup timed out.')),60_000)
        this.cancelStartup=()=>{output=undefined;clearTimeout(timer);reject(new Error('Haas-ja initialization cancelled'))}
        const read=(pipe: 0 | 1)=>(chunk:Buffer):void=>{
          // Keep both pipes flowing after startup without decoding more output.
          if(output===undefined)return
          // A complete banner can be followed by a long log in this same read.
          // Search the current chunk first, then retain only a bounded suffix.
          const text=output[pipe]+chunk.toString()
          const match=text.match(/Ready at http:\/\/127\.0\.0\.1:(\d+)\//)
          if(!match){output[pipe]=text.slice(-4096);return}
          output=undefined
          clearTimeout(timer)
          const port=Number(match[1])
          if(!Number.isInteger(port)||port<1||port>65535){reject(new Error('Haas-ja returned an invalid port.'));return}
          resolve('http://127.0.0.1:'+port)
        }
        child.stdout.on('data',read(0));child.stderr.on('data',read(1))
        child.once('error',error=>{clearTimeout(timer);reject(error)})
        child.once('exit',code=>{
          clearTimeout(timer)
          const error = new Error(`Haas-ja exited (${code}).`)
          reject(error)
          if (this.process === child && generation === this.generation) {
            // Ready may already have resolved the startup promise.
            this.process = undefined
            this.clearRuntime()
            this.captureFailure?.(error)
          }
        })
      })
      if(this.process!==child||generation!==this.generation)throw new Error('Haas-ja initialization cancelled')
      this.endpoint=endpoint
      this.releaseTemporary()
    } catch(error) {
      if(this.process===child)this.clearRuntime()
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

  async recognizeWithHints(samples: Float32Array, sampleRate: number, hints: readonly GlossaryEntry[], signal?: AbortSignal): Promise<STTResult | null> {
    const keywords = haasKeywords(hints)
    if (this.correctsNames || !keywords.length) return null
    const deadline = AbortSignal.timeout(600)
    return this.decode(samples, sampleRate, keywords, undefined, signal ? AbortSignal.any([deadline, signal]) : deadline)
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
  readonly recognizeWords = process.platform === 'darwin' ? this.wordReader() : undefined

  prepareWordLead(samples: Float32Array) {
    if (!this.recognizeWords) return
    const lead = new Uint8Array(samples.length * 2)
    writePcm16(samples, lead, 0)
    return this.wordReader(lead)
  }

  private wordReader(lead?: Uint8Array) {
    return async (samples: Float32Array, sampleRate: number, signal?: AbortSignal): Promise<TimedWord[] | null> => {
      // Startup may suspend before WAV encoding. Preserve the snapshot that
      // joining the two Float32 windows used to take before that wait.
      if (lead && !this.endpoint) samples = samples.slice()
      const combined = lead && samples.length + lead.length / 2
      const result = await this.transcribe(samples, sampleRate,
        [['response_format', 'verbose_json'], ['timestamp_granularities[]', 'word']], signal, lead)
      if (!result) return null
      const words = (result.words ?? []).map(({ word, start, end }) => ({ text: word, start, end }))
      return isImplausibleTranscript(words.map(word => word.text).join(''), (combined ?? samples.length) / sampleRate) ? [] : words
    }
  }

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
        await waitForStartup(Promise.race([ready, new Promise<void>(resolve => { timer = setTimeout(resolve, wait) })]), signal)
      } finally { clearTimeout(timer) }
    }
    if (this.initPromise !== pending || this.endpoint || signal?.aborted) return this
    if (!canStartTemporary()) return this
    if (!this.triedCpu) {
      // Both devices request the same weights. Check before creating a helper
      // or resolving its files, then recheck its actual selection after access.
      if (tightStartupBudget(this.primaryWeightBytes, this.primaryWeightBytes)) return this
      this.triedCpu = true
      this.temporary = new HaasJaEngine(false, 'cpu')
      this.temporary.compact = this.compact
      this.temporary.primaryWeightBytes = this.primaryWeightBytes
      this.temporary.startupWaiters = new Set()
      if (process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Live startup: waiting for Metal, local CPU requested')
    }
    const cpu = this.temporary
    if (!cpu?.startupWaiters) return this
    const waiter = { signal }
    cpu.startupWaiters.add(waiter)
    try {
      await waitForStartup(Promise.race([ready, cpu.initialize().catch(error => {
        if (this.temporary !== cpu) return
        this.temporary = undefined
        if (error instanceof TemporaryStartupSkipped) this.triedCpu = false
      })]), signal)
    } finally { cpu.startupWaiters.delete(waiter) }
    return !this.endpoint && this.temporary === cpu && cpu.endpoint ? cpu : this
  }

  private async transcribe(samples: Float32Array, sampleRate: number, fields: Array<[string, string]>, signal?: AbortSignal, lead?: Uint8Array):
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
          const result = await backend.transcribe(samples, sampleRate, fields, signal, lead)
          if (session !== this.generation || signal?.aborted) return null
          if (result) return result
        } finally {
          if (session === this.generation) {
            this.temporaryUsers--
            this.releaseTemporary()
          }
        }
      }
      if (this.initPromise) await waitForStartup(this.initPromise.catch(() => undefined), signal)
    }
    if (session !== this.generation || !this.endpoint || signal?.aborted) return null
    const generation=this.generation,controller=new AbortController()
    const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
    this.requests.add(controller)
    const timeout=setTimeout(()=>controller.abort(),15_000)
    try {
      const form=new FormData()
      form.append('file',new Blob([wav(samples,sampleRate,lead)],{type:'audio/wav'}),'audio.wav')
      for(const [name,value] of fields)form.append(name,value)
      const response=await fetch(this.endpoint+'/v1/audio/transcriptions',{method:'POST',body:form,signal:requestSignal})
      if(!response.ok)throw new Error(`Haas-ja recognition failed (HTTP ${response.status}).`)
      const result=await response.json()
      return requestSignal.aborted||generation!==this.generation?null:result
    }catch(error){if(!requestSignal.aborted)log.warn('Recognition failed:',String(error));return null}
    finally{clearTimeout(timeout);this.requests.delete(controller)}
  }

  async dispose(): Promise<void> {
    this.captureFailure = undefined
    this.clearRuntime()
  }

  private clearRuntime(): void {
    this.generation++
    this.captureStart = undefined
    this.primaryWeightBytes = 0
    this.triedCpu = false
    this.temporaryUsers = 0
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
