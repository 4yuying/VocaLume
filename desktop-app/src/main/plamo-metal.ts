import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { StringDecoder } from 'node:string_decoder'
import type { PlamoPart } from './plamo-3-prompt'
import { GenerationLimitReached, TranslationCancelledError } from './bounded-translation'

export class StandardContextRequired extends Error {}
export { GenerationLimitReached }

/** Private pipes only. One helper per serialized translation worker. No chat,
 * draft model or speculative sequence is ever put on this context. */
export class PlamoMetal {
  private pending?: { receive(line: string): void; fail(error: Error): void }
  private closed = false
  private readonly exit: Promise<void>

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    this.exit = new Promise(resolve => child.once('close', () => {
      this.closed = true
      this.pending?.fail(new Error('Local Metal decoder exited'))
      resolve()
    }))
    child.on('error', () => this.pending?.fail(new Error('Local Metal decoder failed')))
    child.stdin.on('error', () => this.pending?.fail(new Error('Metal decoder pipe closed')))
    child.stderr.resume()
    createInterface({ input: child.stdout }).on('line', line => this.pending?.receive(line))
  }

  static async open(model: string, quant: boolean, root = process.resourcesPath): Promise<PlamoMetal | null> {
    if (process.platform !== 'darwin' || process.arch !== 'arm64' || !root ||
        !model.endsWith('/plamo-3-translate-0.8b-Q4_K_M.gguf')) return null
    const binary = join(root, 'bridge-scripts/bin/plamo-metal')
    const lib = join(root, 'app.asar.unpacked/node_modules/@node-llama-cpp/mac-arm64-metal/bins/mac-arm64-metal')
    if (!existsSync(binary) || !existsSync(join(lib, 'libllama.metal.v0.9.0.dylib'))) return null
    const decoder = new PlamoMetal(spawn(binary, [model, lib, quant ? 'q8' : 'f16']))
    try {
      await decoder.exchange(null)
      return decoder
    } catch (error) {
      await decoder.close()
      throw error
    }
  }

  exchange(parts: PlamoPart[] | null, limit = 0, signal?: AbortSignal, onChunk?: (text: string) => void): Promise<string> {
    if (signal?.aborted) return Promise.reject(new TranslationCancelledError())
    if (this.closed || this.pending) return Promise.reject(new Error('Metal decoder unavailable'))
    const data = parts && JSON.stringify({
      parts: parts.map(p => typeof p === 'string' ? [p, false] : [p.special, true]), limit, ...(signal && { ack: true })
    })
    if (data && Buffer.byteLength(data) > 65536) return Promise.reject(new StandardContextRequired())
    return new Promise((resolve, reject) => {
      const utf8 = new StringDecoder('utf8')
      let response = ''
      const cancel = (): void => { this.child.kill('SIGUSR1') }
      const timer = setTimeout(() => {
        this.child.kill()
        finish(new Error('Local Metal decoder timed out'))
      }, parts ? 15_000 : 60_000)
      const finish = (error?: Error): void => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
        this.pending = undefined
        if (signal?.aborted) reject(new TranslationCancelledError())
        else if (error) reject(error)
        else resolve(response + utf8.end())
      }
      this.pending = {
        fail: finish,
        receive: line => {
          if (line === 'started' && parts && signal) {
            // Older helpers only see the original SIGUSR1. New helpers confirm
            // that their per-job flag has been reset, so replay an early abort.
            if (signal.aborted) cancel()
          } else if (line.startsWith('t') && parts) {
            if (signal?.aborted) return
            const text = utf8.write(Buffer.from(line.slice(1), 'base64'))
            response += text
            if (text) onChunk?.(text)
          } else if (line === (parts ? 'done' : 'ready')) finish()
          else if (line === 'cancelled') finish(new TranslationCancelledError())
          else if (line === 'standard') finish(new StandardContextRequired())
          else if (line === 'limit') finish(new GenerationLimitReached('Translation exceeded its output limit'))
          else finish(new Error('Metal decoder did not finish'))
        }
      }
      signal?.addEventListener('abort', cancel, { once: true })
      if (data) this.child.stdin.write(data + '\n')
    })
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.child.stdin.end()
    const timer = setTimeout(() => this.child.kill(), 1200)
    try { await this.exit } finally { clearTimeout(timer) }
  }
}
