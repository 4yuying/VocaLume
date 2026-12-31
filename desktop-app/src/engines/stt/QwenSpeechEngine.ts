import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { localDrivePath, windowsSpeechLaunchOptions } from './windows-speech'
import { TextDecoder } from 'node:util'
import { lowerInferencePriority, macInferenceThreads, windowsInferenceThreads } from '../inference-resources'
import { verifySpeechFile } from '../speech-files'
import type { SourceLanguage, SpeechEvidence, STTEngine, STTResult } from '../types'

type Options = {
  binary: string
  model: string
  language: SourceLanguage
  validate(language: SourceLanguage): void
}
type LaunchOptions = { env: NodeJS.ProcessEnv; cwd?: string; windowsHide?: boolean; shell?: false }
type Launch = (file: string, args: string[], options: LaunchOptions) => ChildProcessWithoutNullStreams
type Job = {
  id: string
  pcm: Buffer
  rate: number
  language: SourceLanguage
  signal?: AbortSignal
  cancel: () => void
  done: ReturnType<typeof Promise.withResolvers<STTResult | null>>
  sent: boolean
}
type Session = {
  ready: ReturnType<typeof Promise.withResolvers<void>>
  verification: AbortController
  child?: ChildProcessWithoutNullStreams
  loaded: boolean
  explicit: boolean
  cancelTimer?: ReturnType<typeof setTimeout>
  jobs: Job[]
  timer?: ReturnType<typeof setTimeout>
}

// Pin the experimental 0.6B artifact independently of model registration.
const bytes = 841502336
const sha = '416e10c15b4a3d9002bd337d18fc450233fdf68502b6e10d1379d2789838afd0'
const supported = (x: unknown): x is 'ja' | 'zh' | 'yue' | 'en' | 'ko' =>
  x === 'ja' || x === 'zh' || x === 'yue' || x === 'en' || x === 'ko'

function encode(samples: Float32Array): Buffer | null {
  // An all-zero PCM request can still produce text. Skip only digital silence,
  // keeping the original length, quiet samples and leading pauses for speech.
  let pcm: Buffer | null = null
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i]!
    if (!Number.isFinite(x)) throw new Error('Invalid speech sample')
    const value = Math.round(Math.max(-1, Math.min(1, x)) * 32767)
    if (!pcm) {
      if (value === 0) continue
      pcm = Buffer.allocUnsafe(samples.length * 2)
      if (i) pcm.fill(0, 0, 2 * i)
    }
    pcm.writeInt16LE(value, 2 * i)
  }
  return pcm
}

export class QwenSpeechEngine implements STTEngine {
  readonly id = 'speech-qwen3'
  readonly name = 'Qwen3-ASR 0.6B'
  readonly isOffline = true
  private session?: Session
  private generation = 0
  private sequence = 0
  private retired = false
  private failure?: (error: unknown) => void
  private language: SourceLanguage

  constructor(private readonly options: Options, private readonly launch: Launch = spawn) {
    if (process.platform === 'win32') {
      if (process.arch !== 'x64' || !localDrivePath(options.binary) || !/\.exe$/i.test(options.binary) || !localDrivePath(options.model)) {
        throw new Error('Windows x64 speech executable and local model paths required')
      }
    } else if (!isAbsolute(options.binary) || !isAbsolute(options.model)) throw new Error('Absolute speech paths required')
    this.options = { ...options }
    this.language = options.language
    this.setLanguage(options.language)
  }

  setLanguage(language: SourceLanguage): void {
    if (language !== 'auto' && !supported(language)) throw new Error('Unsupported speech language')
    if (language !== this.language) this.options.validate(language)
    this.language = language
  }

  watchRuntimeFailure(failed: (error: unknown) => void): void {
    if (!this.session?.loaded) throw new Error('Speech worker stopped during startup')
    this.failure = failed
  }

  get warming(): boolean { return !!this.session && !this.session.loaded }

  initialize(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    this.retired = false
    const session = this.ensure(true)
    if (!signal || session.loaded) return session.ready.promise
    const cancel = () => this.close(session, true)
    signal.addEventListener('abort', cancel, { once: true })
    return session.ready.promise.finally(() => signal.removeEventListener('abort', cancel))
  }

  private ensure(explicit: boolean): Session {
    if (this.session) {
      if (explicit) this.session.explicit = true
      return this.session
    }
    const s: Session = { ready: Promise.withResolvers<void>(), verification: new AbortController(), loaded: false, jobs: [], explicit }
    s.timer = setTimeout(() => this.close(s), 60_000)
    this.session = s
    void this.open(s).catch(() => this.close(s))
    return s
  }

  private async open(s: Session): Promise<void> {
    const { binary, model } = this.options
    await verifySpeechFile(model, bytes, sha, s.verification.signal)
    if (this.session !== s) return
    this.options.validate(this.language)
    clearTimeout(s.timer)
    // Do not pass the application's entire environment to a speech subprocess.
    const windows = process.platform === 'win32'
    const threads = windows ? windowsInferenceThreads().whisper : macInferenceThreads().speech
    const args = ['worker', model, '--device', 'auto', '--threads', String(threads)]
    if (windows) {
      s.child = this.launch(binary, args, windowsSpeechLaunchOptions(binary))
      const worker = s.child
      worker.once('spawn', () => {
        if (this.session === s && worker.pid && worker.pid > 0 && worker.pid !== process.pid &&
            worker.exitCode === null && worker.signalCode === null) {
          lowerInferencePriority(worker.pid)
        }
      })
    } else {
      const { HOME, TMPDIR, LANG, LC_ALL } = process.env
      s.child = this.launch(binary, args, { env: { HOME, TMPDIR, LANG, LC_ALL, SPEECH_NO_UPDATE_CHECK: '1' } })
    }
    const child = s.child
    const fail = () => this.close(s)
    child.on('error', fail)
    child.once('exit', fail)
    child.once('close', fail)
    child.stdin.on('error', fail)
    child.stdout.on('error', fail)
    child.stdout.once('end', fail)
    child.stderr.on('error', fail)
    child.stderr.resume()
    s.timer = setTimeout(fail, 60_000)
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let buffer = ''
    child.stdout.on('data', (chunk: Buffer) => {
      if (this.session !== s) return
      try {
        buffer += decoder.decode(chunk, { stream: true })
        while (this.session === s) {
          const newline = buffer.indexOf('\n')
          if (newline > 1048576 || (newline < 0 && buffer.length > 1048576)) return fail()
          if (newline < 0) break
          const message = JSON.parse(buffer.slice(0, newline))
          buffer = buffer.slice(newline + 1)
          this.receive(s, message)
        }
      } catch { fail() }
    })
  }

  private receive(s: Session, m: Record<string, unknown>): void {
    if (!m || typeof m !== 'object' || typeof m.type !== 'string' || m.type === 'fatal') return this.close(s)
    if (!s.loaded) {
      if (m.type !== 'ready' || m.protocol !== 4 || m.version !== '0.10.1') return this.close(s)
      this.options.validate(this.language)
      clearTimeout(s.timer)
      s.loaded = true
      s.ready.resolve()
      this.sendNext(s)
      return
    }
    if (!['progress', 'error', 'cancelled', 'end'].includes(m.type) || typeof m.id !== 'string') return this.close(s)
    const job = s.jobs[0]
    if (!job || m.id !== job.id || m.type === 'progress') return
    if (m.type === 'end' && !job.sent && !job.signal?.aborted) return this.close(s)
    clearTimeout(s.timer)
    clearTimeout(s.cancelTimer)
    s.jobs.shift()
    job.signal?.removeEventListener('abort', job.cancel)
    if (job.signal?.aborted || m.type === 'cancelled') job.done.resolve(null)
    else if (m.type !== 'end' || m.stop !== 'complete' || typeof m.text !== 'string') {
      job.done.reject(new Error('Speech recognition incomplete'))
    } else {
      const text = m.text.trim()
      const language = job.language === 'auto' ? (Array.isArray(m.languages) ? m.languages[0] : undefined) : job.language
      if (!text) job.done.resolve(null)
      else if (!supported(language)) job.done.reject(new Error('Unknown speech language'))
      else job.done.resolve({ text, language, isFinal: true, timestamp: Date.now() })
    }
    this.sendNext(s)
  }

  async processAudio(samples: Float32Array, rate: number, _evidence?: SpeechEvidence, signal?: AbortSignal): Promise<STTResult | null> {
    if (this.retired || !samples.length || signal?.aborted) return null
    if (!Number.isSafeInteger(rate) || rate <= 0) throw new Error('Invalid speech rate')
    const pcm = encode(samples)
    if (!pcm) return null
    const generation = this.generation
    const s = this.ensure(false)
    void s.ready.promise.catch(() => {})
    const job: Job = {
      id: String(++this.sequence), pcm, rate, language: this.language, signal, sent: false,
      done: Promise.withResolvers<STTResult | null>(), cancel: () => {
        // An unsent job may have moved to the replacement worker.
        const current = this.session
        if (current) this.cancel(current, job)
      }
    }
    s.jobs.push(job)
    signal?.addEventListener('abort', job.cancel, { once: true })
    if (s.loaded && s.jobs.length === 1) this.sendNext(s)
    const result = await job.done.promise
    return signal?.aborted || generation !== this.generation ? null : result
  }

  private cancel(s: Session, job: Job): void {
    const index = s.jobs.indexOf(job)
    if (index < 0) return
    job.done.resolve(null)
    if (index || !s.loaded) {
      s.jobs.splice(index, 1)
      if (!s.loaded && !s.explicit && !s.jobs.length) this.close(s)
      return
    }
    // A worker may never acknowledge cancel during chunk assembly. Keep
    // the original job deadline as well so cancellation cannot extend it.
    s.cancelTimer = setTimeout(() => {
      if (s.jobs[0] === job) this.close(s)
    }, 1000)
    this.write(s, { type: 'cancel', id: job.id })
  }

  private sendNext(s: Session): void {
    const job = s.jobs[0]
    if (!job || this.session !== s) return
    s.timer = setTimeout(() => this.close(s), 60_000)
    let offset = 0
    const next = (): void => {
      if (this.session !== s || s.jobs[0] !== job || job.signal?.aborted) return
      if (offset < job.pcm.length) {
        const seq = offset / 32000
        const pcm = job.pcm.toString('base64', offset, offset + 32000)
        offset += 32000
        this.write(s, { type: 'chunk', id: job.id, seq, pcm }, next)
      } else {
        job.sent = true
        this.write(s, { type: 'transcribe', id: job.id, sample_rate: job.rate, language: job.language })
      }
    }
    next()
  }

  private write(s: Session, message: object, next?: () => void): void {
    try {
      s.child!.stdin.write(JSON.stringify(message) + '\n', error => {
        if (error) this.close(s)
        else next?.()
      })
    } catch { this.close(s) }
  }

  private close(s: Session, disposed = false): void {
    if (this.session !== s) return
    this.session = undefined
    clearTimeout(s.timer)
    clearTimeout(s.cancelTimer)
    // Only the head could have been written. Never replay a submitted job.
    const cancelled = s.jobs[0]?.signal?.aborted || (!s.loaded && !s.explicit && !s.jobs.length)
    const waiting = !disposed && s.loaded && cancelled ? s.jobs.splice(1) : []
    s.verification.abort()
    const error = new Error(disposed ? 'Speech session closed' : 'Speech worker unavailable')
    s.ready.reject(error)
    for (const job of s.jobs.splice(0)) {
      job.signal?.removeEventListener('abort', job.cancel)
      if (disposed) job.done.resolve(null)
      else job.done.reject(error)
    }
    if (waiting.length) {
      const replacement = this.ensure(false)
      void replacement.ready.promise.catch(() => {})
      replacement.jobs.push(...waiting)
    }
    const child = s.child
    if (child && child.exitCode === null && child.signalCode === null) {
      const reap = setTimeout(() => { try { child.kill('SIGKILL') } catch { /* exited */ } }, 1500)
      reap.unref()
      if (process.platform === 'win32') child.once('exit', () => clearTimeout(reap))
      child.once('close', () => clearTimeout(reap))
      try { child.stdin.end() } catch { /* reap still armed */ }
    }
    if (!disposed && !cancelled && this.failure) {
      const notify = this.failure
      this.failure = undefined
      notify(error)
    }
  }

  async dispose(): Promise<void> {
    this.retired = true
    this.failure = undefined
    this.generation++
    if (this.session) this.close(this.session, true)
  }
}
