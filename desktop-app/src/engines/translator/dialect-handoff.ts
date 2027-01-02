import type { TranslatorEngine } from '../types'
import { TranslationRequestCache } from './translation-request-cache'

/** One failed local request can have several listeners. Only this particular
 * rejection gave up the retry without history. Nothing is put on a worker
 * message, the original error, an engine or a router-wide ticket table. */
export class DialectHandoff extends Error {
  readonly #original: Error
  readonly #pending = new TranslationRequestCache(0)
  #decision?: { owner: object; revision: number; target: TranslatorEngine | null }
  #started = false

  constructor(error: Error) {
    super(error.message)
    this.name = error.name
    this.#original = error
    Object.freeze(this)
  }

  get original(): Error { return this.#original }

  // Listeners rejected by the same task resume in neighbouring microtasks.
  // Let them subscribe before dispatch so even synchronous cancellation in
  // the first listener's dispatch cannot interrupt the next live listener.
  async recover(
    owner: object, revision: number, signal: AbortSignal | undefined,
    choose: () => TranslatorEngine | null,
    work: (target: TranslatorEngine, shared: AbortSignal) => Promise<string>
  ): Promise<{ engine: TranslatorEngine; translated: string }> {
    const decision = this.#decision ??= { owner, revision, target: null }
    if (decision.owner !== owner || decision.revision !== revision) throw this.#original
    const translated = await this.#pending.run('once', async shared => {
      await Promise.resolve()
      shared.throwIfAborted()
      if (this.#started) throw this.#original
      this.#started = true
      const target = choose()
      if (!target) throw this.#original
      decision.target = target
      return work(target, shared)
    }, signal ?? new AbortController().signal)
    if (!decision.target) throw this.#original
    return { engine: decision.target, translated }
  }
}
