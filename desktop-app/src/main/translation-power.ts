/** Each change ends the previous generation, even across a quick off/on cycle.
 * Capture the signal before queuing work, never when it reaches the front. */
export const DISABLED = 'TRANSLATION_DISABLED'
export const disabledReply = { ok: false, error: DISABLED, code: DISABLED } as const
export class TranslationPower {
  private current = new AbortController()
  private listeners = new Set<() => void>()
  enabled = true

  get signal(): AbortSignal { return this.current.signal }

  requireEnabled(): AbortSignal {
    if (!this.enabled) throw new Error(DISABLED)
    return this.signal
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Never enable until saved. If disk access fails while turning off,
   * still revoke current work and report the failed write to the UI. */
  async change(value: boolean, save: (enabled: boolean) => void, stop: () => Promise<void>): Promise<boolean> {
    let saveError: unknown
    try { save(value) } catch (error) {
      if (value) throw error
      saveError = error
    }
    if (this.enabled !== value) {
      this.set(value)
      await stop()
    }
    if (saveError) throw saveError
    return value
  }

  set(value: boolean): void {
    if (this.enabled === value) return
    this.enabled = value
    const previous = this.current
    this.current = new AbortController()
    previous.abort(new Error(DISABLED))
    this.listeners.forEach(listener => listener())
  }
}
export const power = new TranslationPower()
