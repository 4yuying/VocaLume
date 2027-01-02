import { totalmem } from 'node:os'
import { WorkerPool } from '../../main/worker-pool'
import { performanceState } from '../../main/performance-state'
import { installedGGUFPath, HY_MT3_VARIANTS } from '../model-downloader'
import { HunyuanMT3Translator } from './HunyuanMT3Translator'
import type { Language, TranslateContext, TranslatorEngine } from '../types'

const ready = (): string => {
  const path = installedGGUFPath(HY_MT3_VARIANTS.Q4_K_M!.filename)
  if (!path) throw new Error('Install Hy-MT3 in the model library first.')
  return path
}

class InstalledHy extends HunyuanMT3Translator {
  // Enabling a secondary route must never start a download.
  override async downloadModel(): Promise<string> { return ready() }
}

/**
 * Opt-in, installed Hy-MT3 for difficult final sentences. Keep the primary
 * model resident when the device supports two workers. No secondary allocation
 * occurs until a sentence is actually routed here.
 */
export class LocalHyQuality implements TranslatorEngine {
  readonly id = 'hunyuan-mt-3'
  readonly name = 'Hy-MT3 1.8B (Offline)'
  readonly isOffline = true
  private closed = false
  private lifetime = new AbortController()
  private busy = 0
  private releaseAfterWork = false
  private retiring?: Promise<void>
  private instance?: TranslatorEngine
  private pending?: Promise<TranslatorEngine>
  private closing?: Promise<void>
  constructor(private readonly available: () => string, private readonly create: (lifetime: AbortSignal) => TranslatorEngine) {}

  async initialize(): Promise<void> {
    if (this.closed) throw new Error('Quality model closed')
    this.available()
  }

  private prepare(): Promise<TranslatorEngine> {
    const epoch = this.lifetime
    return this.pending ??= Promise.resolve().then(async () => {
      if (this.closed) throw new Error('Quality model closed')
      epoch.signal.throwIfAborted()
      this.available()
      const instance = this.instance = this.create(epoch.signal)
      try {
        await instance.initialize()
        return instance
      } catch (error) {
        await instance.dispose().catch(() => {})
        if (this.instance === instance) this.instance = undefined
        throw error
      }
    }).catch(error => {
      if (epoch === this.lifetime) this.pending = undefined
      throw error
    })
  }

  canRetryFromMemory(): boolean {
    return !this.closed && !this.retiring && !this.busy && !this.releaseAfterWork &&
      this.instance?.canRetryFromMemory?.() === true
  }

  async translate(text: string, from: Language, to: Language, context?: TranslateContext): Promise<string> {
    if (this.closed) throw new Error('Quality model closed')
    if (context?.residentRetry && !this.canRetryFromMemory()) throw new Error('Local retry no longer available')
    const signal = context?.signal ? AbortSignal.any([context.signal, this.lifetime.signal]) : this.lifetime.signal
    signal.throwIfAborted()
    this.busy++
    try {
      if (this.retiring) await this.retiring
      signal.throwIfAborted()
      const engine = context?.residentRetry ? this.instance : await this.prepare()
      if (!engine) throw new Error('Local retry no longer available')
      signal.throwIfAborted()
      const translated = await engine.translate(text, from, to, {previousSegments: [], ...context, signal})
      signal.throwIfAborted()
      return translated
    } finally {
      if (--this.busy === 0 && this.releaseAfterWork) this.releaseOptionalModel('memory')
    }
  }

  releaseOptionalModel(reason: 'suspended' | 'memory'): void {
    if (this.closed) return
    if (reason === 'memory' && this.busy) {
      this.releaseAfterWork = true
      return
    }
    this.releaseAfterWork = false
    const old = this.pending
    if (!old && !this.busy) return
    this.lifetime.abort()
    this.lifetime = new AbortController()
    this.instance?.cancelPendingLoad?.()
    this.instance = undefined
    this.pending = undefined
    if (!old) return
    // No new load until this instance has relinquished its own reference.
    // A failed initialize has already disposed its instance in prepare().
    const release = old.then(engine => engine.dispose()).catch(() => {})
    this.retiring = release
    void release.then(() => {
      if (this.retiring === release) this.retiring = undefined
    })
  }

  dispose(): Promise<void> {
    if (this.closing) return this.closing
    this.closed = true
    this.lifetime.abort()
    this.instance?.cancelPendingLoad?.()
    return this.closing = (async () => {
      await this.retiring
      const engine = await this.pending?.catch(() => undefined)
      await engine?.dispose()
      this.instance = undefined
      this.pending = undefined
    })()
  }
}

export function localHyQuality(kvCacheQuant: boolean, onProgress: (text: string) => void): TranslatorEngine {
  return new LocalHyQuality(ready, lifetime => {
    const state = performanceState()
    const separate = totalmem() >= 15 * 1024 ** 3 && state.memoryPressure === 'nominal' &&
      !state.auxiliaryWorkPaused && !state.lowPowerMode
    return new InstalledHy({
      kvCacheQuant, pool: separate ? new WorkerPool() : undefined,
      // A destroyed renderer must not turn a successful acquire into a leaked reference.
      onProgress: text => { try { if (!lifetime.aborted) onProgress(text) } catch { /* Status only. */ } }
    })
  })
}
