/** The most texts that may decode side by side. ggml's small-batch Metal kernels take up to eight
 * sequences in a step; a ninth makes every step slower than the lane it adds. */
export const MAX_PAGE_LANES = 8
/** Something the reader is waiting for may still enter a full group. The decoder starts it next. */
export const PAGE_GUESTS = 4

/** What a helper reported, or the original pair when it reported nothing usable. */
export function pageLanes(value: unknown): number {
  return Number.isInteger(value) && Number(value) > 2 && Number(value) <= MAX_PAGE_LANES ? Number(value) : 2
}

type PageTask = (signal: AbortSignal) => Promise<void>
/** Next task for a vacant lane. When the group is full, only a guest may be returned. */
type TakePageTask = (full: boolean) => PageTask | undefined
type Room = number | (() => number)

// A group owns the existing serial lease until all in-flight jobs settle.
// No coalescing delay. Anything else closes admission and follows the
// original priority queue. A joining request keeps its own operation and ID.
export class PagePair {
  private current?: {
    key: string
    signal: AbortSignal
    running: Set<Promise<void>>
    room: Room
    open: boolean
    take?: TakePageTask
  }

  stop(): void {
    if (this.current) this.current.open = false
  }

  private full(extra = 0): boolean {
    const { room, running } = this.current!
    return running.size >= (typeof room === 'number' ? room : room()) + extra
  }

  // Fill only vacant lanes. Every borrowed operation keeps its own
  // promise, cancellation signal and final reply. Do not wait for a batch.
  pull(key?: string): void {
    const slot = this.current
    if (!slot?.open) return
    if ((key !== undefined && slot.key !== key) || slot.signal.aborted) { this.stop(); return }
    while (!this.full(PAGE_GUESTS)) {
      const task = slot.take?.(this.full())
      if (!task) return
      this.admit(task)
    }
  }

  join<T>(key: string | undefined, task: (signal: AbortSignal) => Promise<T>, guest = false): Promise<T> | undefined {
    const slot = this.current
    if (!slot || !slot.open) return
    if (!key || key !== slot.key || slot.signal.aborted) {
      this.stop()
      return
    }
    if (this.full(guest ? PAGE_GUESTS : 0)) return
    return this.admit(task)
  }

  private admit<T>(task: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const slot = this.current!
    const result = Promise.resolve().then(() => task(slot.signal))
    const settled = result.then(() => {}, () => {}).finally(() => {
      slot.running.delete(settled)
      if (this.current === slot) this.pull(slot.key)
    })
    slot.running.add(settled)
    return result
  }

  async own<T>(key: string, signal: AbortSignal, operation: (signal: AbortSignal) => Promise<T>, room: Room = 2, take?: TakePageTask): Promise<T> {
    const slot = { key, signal, room, running: new Set<Promise<void>>(), open: true, take }
    this.current = slot
    try {
      const lead = this.join(key, operation)
      if (!lead) throw new Error('Translation cancelled')
      this.pull(key)
      return await lead
    } finally {
      while (slot.running.size) await Promise.all(slot.running)
      this.current = undefined
    }
  }
}
