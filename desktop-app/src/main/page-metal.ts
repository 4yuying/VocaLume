// Metal translation transport. A bounded ID map, never a shared active request.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { totalmem } from 'node:os'
import { createInterface } from 'node:readline'
import { StringDecoder } from 'node:string_decoder'
import type { PlamoPart } from './plamo-3-prompt'
import { MAX_PAGE_LANES, PAGE_GUESTS, pageLanes } from './page-pair'
import { TranslationCancelledError } from './bounded-translation'
import { GenerationLimitReached, StandardContextRequired } from './plamo-metal'
import { CLOSE_RATIO, type Alternative, type ReadBack } from './second-look'

export function pageSupported(platform: string, arch: string, memory: number, quant: boolean, override?: string): boolean {
  return override !== '0' && platform === 'darwin' && arch === 'arm64' && memory >= 12 * 1024 ** 3 && quant
}

export function pageCacheFormat(memory = totalmem()): 'f16' | 'q8' {
  return memory >= 16 * 1024 ** 3 ? 'f16' : 'q8'
}

/** Lanes to ask the helper for. The compact cache keeps the original pair. */
export function requestedPageLanes(memory = totalmem()): number {
  return pageCacheFormat(memory) === 'f16' ? MAX_PAGE_LANES : 2
}

type Item = { review?: true; receive(message: string, detail?: string): void; fail(reason: Error): void }

const encoded = (parts: PlamoPart[]) => parts.map(p => typeof p === 'string' ? [p, false] : [p.special, true])

export class PageMetal {
  private readonly jobs = new Map<number, Item>()
  private next = 0
  private ended: Promise<void>
  private closed = false
  private reviewing = 0
  get unavailable(): boolean { return this.closed }
  onTiming?: (timing: string) => void
  /** Sequences that share each step. More texts than this may be submitted; the helper keeps them in order. */
  lanes = 2
  steps = 0
  paired = 0

  private retire(terminate: boolean): void {
    const wasOpen = !this.closed
    this.closed = true
    // Each job removes its own timer, listener and slot before any retry.
    for (const job of this.jobs.values()) job.fail(new Error('Page decoder unavailable'))
    if (terminate && wasOpen) this.child.kill()
  }

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    const lost = () => this.retire(true)
    this.ended = new Promise(resolve => child.once('close', () => { this.retire(false); resolve() }))
    child.on('error', lost)
    child.stdin.on('error', lost)
    // Register before readline, which emits an unterminated last line on EOF.
    child.stdout.once('end', lost)
    child.stdout.once('close', lost)
    child.stderr.on('error', () => { /* Diagnostics carry no replies. */ })
    child.stderr.resume()
    createInterface({ input: child.stdout }).on('error', lost).on('line', line => {
      const [id, message, steps, paired, width] = line.split(' ')
      const item = this.jobs.get(id === 'ready' ? 0 : Number(id))
      // A cancelled score can still arrive as "id s<sum> <tokens>".
      if (!item) return
      if (item.review) { item.receive(message, steps); return }
      // The original helper sends only "ready". Never admit extra jobs without confirmation.
      if (id === 'ready' && message === 'ready' && this.jobs.has(0)) this.lanes = pageLanes(Number(width))
      if (steps) {
        this.steps = Number(steps); this.paired = Number(paired)
        // Only numeric diagnostics and final state. Never echo token data.
        if (process.env.VOCALUME_CAPTION_TIMING === '1' && /^\d+ (?:done|limit|cancelled|standard) [0-9e+ .-]+$/u.test(line)) this.onTiming?.(line)
      }
      item.receive(message || id)
    })
  }

  static async open(model: string, quant: boolean, root = process.resourcesPath): Promise<PageMetal | null> {
    if (!pageSupported(process.platform, process.arch, totalmem(), quant, process.env.VL_PAGE_PAIR) ||
        !root || !model.endsWith('/plamo-3-translate-0.8b-Q4_K_M.gguf')) return null
    const bin = join(root, 'bridge-scripts/bin/plamo-page')
    const lib = join(root, 'app.asar.unpacked/node_modules/@node-llama-cpp/mac-arm64-metal/bins/mac-arm64-metal')
    if (!existsSync(model) || !existsSync(bin) || !existsSync(join(lib, 'libllama.metal.v0.9.0.dylib'))) return null
    const kv = pageCacheFormat()
    const decoder = new PageMetal(spawn(bin, [model, lib, kv], {
      env: { ...process.env, VL_PAGE_LANES: String(requestedPageLanes()) }
    }))
    try { await decoder.exchange(null); return decoder }
    catch { await decoder.close(); return null }
  }

  /** `rank` above zero starts ahead of texts that are still waiting for a lane. */
  exchange(parts: PlamoPart[] | null, limit = 0, signal?: AbortSignal, onChunk?: (text: string) => void, rank = 0): Promise<string> {
    if (signal?.aborted) return Promise.reject(new TranslationCancelledError())
    if (this.closed || this.jobs.size - this.reviewing >= this.lanes + PAGE_GUESTS) return Promise.reject(new Error('Page decoder unavailable'))
    const id = parts ? ++this.next : 0
    const data = parts && JSON.stringify({ id, parts: encoded(parts), limit, ...(rank > 0 && { rank }) })
    if (data && Buffer.byteLength(data) > 65536) return Promise.reject(new StandardContextRequired())
    return new Promise((resolve, reject) => {
      const utf8 = new StringDecoder('utf8')
      let value = ''
      const cancel = (): void => {
        if (!this.closed) this.child.stdin.write(JSON.stringify({ id, cancel: true }) + '\n')
      }
      const timer = setTimeout(() => {
        finish(new Error('Page decoder timeout'))
        this.retire(true)
      }, parts ? 15000 : 60000)
      const finish = (error?: Error): void => {
        if (!this.jobs.delete(id)) return
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
        if (signal?.aborted) reject(new TranslationCancelledError())
        else if (error) reject(error)
        else resolve(value + utf8.end())
      }
      this.jobs.set(id, { fail: finish, receive: message => {
        if (parts && message.startsWith('t')) {
          const chunk = utf8.write(Buffer.from(message.slice(1), 'base64'))
          value += chunk
          if (chunk && !signal?.aborted) onChunk?.(chunk)
        } else if (message === (parts ? 'done' : 'ready')) finish()
        else if (message === 'cancelled') finish(new TranslationCancelledError())
        else if (message === 'limit') finish(new GenerationLimitReached('Translation exceeded its output limit'))
        else finish(new StandardContextRequired())
      } })
      signal?.addEventListener('abort', cancel, { once: true })
      if (data) this.child.stdin.write(data + '\n')
    })
  }

  /** Where the decoder hesitated in a finished text, and what it would have written instead. */
  trace(parts: PlamoPart[], written: string, options: number, signal: AbortSignal): Promise<Alternative[]> {
    return this.review({ parts: encoded(parts), written, options, ratio: CLOSE_RATIO }, message => {
      if (!message.startsWith('a')) return undefined
      const found = JSON.parse(Buffer.from(message.slice(1), 'base64').toString()) as [number, number, number, number, string][]
      return found.map(([from, to, gain, ratio, bytes]) => ({ from, to, gain, ratio, bytes: Buffer.from(bytes, 'base64') }))
    }, signal)
  }

  /** The log probability of the last `scored` parts after everything before them. */
  score(parts: PlamoPart[], scored: number, signal: AbortSignal): Promise<ReadBack> {
    return this.review({ parts: encoded(parts), score: scored }, (message, tokens) =>
      /^s-?\d/u.test(message) ? { sum: Number(message.slice(1)), tokens: Number(tokens) } : undefined, signal)
  }

  /** One question about a finished text. The helper answers while no text is being written. A review
   * has no place among the page texts, and a slow or lost one never closes the decoder. */
  private review<T>(job: Record<string, unknown>, read: (message: string, detail?: string) => T | undefined, signal: AbortSignal): Promise<T> {
    if (signal.aborted) return Promise.reject(new TranslationCancelledError())
    if (this.closed || this.lanes <= 2) return Promise.reject(new Error('Page decoder unavailable'))
    const id = ++this.next, data = JSON.stringify({ id, limit: 0, ...job })
    if (Buffer.byteLength(data) > 65536) return Promise.reject(new StandardContextRequired())
    return new Promise((resolve, reject) => {
      const settle = (answer?: T, error?: Error): void => {
        if (!this.jobs.delete(id)) return
        this.reviewing--
        signal.removeEventListener('abort', cancel)
        if (answer === undefined) reject(error ?? new StandardContextRequired())
        else resolve(answer)
      }
      const cancel = (): void => {
        if (!this.closed) this.child.stdin.write(JSON.stringify({ id, cancel: true }) + '\n')
        settle(undefined, new TranslationCancelledError())
      }
      this.reviewing++
      this.jobs.set(id, { review: true, fail: error => settle(undefined, error), receive: (message, detail) => {
        let answer: T | undefined
        try { answer = read(message, detail) } catch { /* An unreadable answer is no answer. */ }
        settle(answer)
      } })
      signal.addEventListener('abort', cancel, { once: true })
      this.child.stdin.write(data + '\n')
    })
  }

  async close(): Promise<void> {
    if (!this.closed) { this.closed = true; this.child.stdin.end() }
    const timer = setTimeout(() => this.child.kill(), 1200)
    try { await this.ended } finally { clearTimeout(timer) }
  }
}
