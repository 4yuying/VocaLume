// Metal translation transport. A bounded ID map, never a shared active request.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { totalmem } from 'node:os'
import { createInterface } from 'node:readline'
import { StringDecoder } from 'node:string_decoder'
import type { PlamoPart } from './plamo-3-prompt'
import type { PageCapacity } from './page-pair'
import { TranslationCancelledError } from './bounded-translation'
import { GenerationLimitReached, StandardContextRequired } from './plamo-metal'

export function pageSupported(platform: string, arch: string, memory: number, quant: boolean, override?: string): boolean {
  return override !== '0' && platform === 'darwin' && arch === 'arm64' && memory >= 12 * 1024 ** 3 && quant
}

export function pageCacheFormat(memory = totalmem()): 'f16' | 'q8' {
  return memory >= 16 * 1024 ** 3 ? 'f16' : 'q8'
}

type Item = { receive(message: string): void; fail(reason: Error): void }

export class PageMetal {
  private readonly jobs = new Map<number, Item>()
  private next = 0
  private ended: Promise<void>
  private closed = false
  get unavailable(): boolean { return this.closed }
  onTiming?: (timing: string) => void
  capacity: PageCapacity = 2
  steps = 0
  paired = 0

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    const error = () => {
      this.closed = true
      for (const job of this.jobs.values()) job.fail(new Error('Page decoder unavailable'))
    }
    this.ended = new Promise(resolve => child.once('close', () => { error(); resolve() }))
    child.on('error', error)
    child.stdin.on('error', error)
    child.stderr.resume()
    createInterface({ input: child.stdout }).on('line', line => {
      const [id, message, steps, paired, width] = line.split(' ')
      // The original helper sends only "ready". Never admit extra jobs without confirmation.
      if (id === 'ready' && message === 'ready' && this.jobs.has(0) && (width === '3' || width === '4' || width === '5')) {
        this.capacity = width === '5' ? 5 : width === '4' ? 4 : 3
      }
      if (steps) {
        this.steps = Number(steps); this.paired = Number(paired)
        // Only numeric diagnostics and final state. Never echo token data.
        if (process.env.VOCALUME_CAPTION_TIMING === '1' && /^\d+ (?:done|limit|cancelled|standard) [0-9e+ .-]+$/u.test(line)) this.onTiming?.(line)
      }
      this.jobs.get(id === 'ready' ? 0 : Number(id))?.receive(message || id)
    })
  }

  static async open(model: string, quant: boolean, root = process.resourcesPath): Promise<PageMetal | null> {
    if (!pageSupported(process.platform, process.arch, totalmem(), quant, process.env.VL_PAGE_PAIR) ||
        !root || !model.endsWith('/plamo-3-translate-0.8b-Q4_K_M.gguf')) return null
    const bin = join(root, 'bridge-scripts/bin/plamo-page')
    const lib = join(root, 'app.asar.unpacked/node_modules/@node-llama-cpp/mac-arm64-metal/bins/mac-arm64-metal')
    if (!existsSync(model) || !existsSync(bin) || !existsSync(join(lib, 'libllama.metal.v0.9.0.dylib'))) return null
    // The optional title slot is limited to systems already using the larger cache.
    const kv = pageCacheFormat()
    const decoder = new PageMetal(spawn(bin, [model, lib, kv], {
      env: { ...process.env, VL_PAGE_LANES: kv === 'f16' ? '5' : '2' }
    }))
    try { await decoder.exchange(null); return decoder }
    catch { await decoder.close(); return null }
  }

  exchange(parts: PlamoPart[] | null, limit = 0, signal?: AbortSignal, onChunk?: (text: string) => void): Promise<string> {
    if (signal?.aborted) return Promise.reject(new TranslationCancelledError())
    if (this.closed || this.jobs.size >= this.capacity) return Promise.reject(new Error('Page decoder unavailable'))
    const id = parts ? ++this.next : 0
    const data = parts && JSON.stringify({ id, parts: parts.map(p => typeof p === 'string' ? [p, false] : [p.special, true]), limit })
    if (data && Buffer.byteLength(data) > 65536) return Promise.reject(new StandardContextRequired())
    return new Promise((resolve, reject) => {
      const utf8 = new StringDecoder('utf8')
      let value = ''
      const cancel = (): void => { this.child.stdin.write(JSON.stringify({ id, cancel: true }) + '\n') }
      const timer = setTimeout(() => { this.closed = true; this.child.kill(); finish(new Error('Page decoder timeout')) }, parts ? 15000 : 60000)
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

  async close(): Promise<void> {
    if (!this.closed) { this.closed = true; this.child.stdin.end() }
    const timer = setTimeout(() => this.child.kill(), 1200)
    try { await this.ended } finally { clearTimeout(timer) }
  }
}
