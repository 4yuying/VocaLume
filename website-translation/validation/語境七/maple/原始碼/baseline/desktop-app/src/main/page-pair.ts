// A page owns the existing serial lease until all in-flight jobs settle.
// No coalescing delay. Anything else closes admission and follows the
// original priority queue. A joining request keeps its own operation and ID.
export class PagePair {
  private current?: {
    key: string
    signal: AbortSignal
    running: Set<Promise<void>>
    capacity: 2 | 3 | 4
    open: boolean
  }

  stop(): void {
    if (this.current) this.current.open = false
  }

  join<T>(key: string | undefined, task: (signal: AbortSignal) => Promise<T>): Promise<T> | undefined {
    const slot = this.current
    if (!slot || !slot.open) return
    if (!key || key !== slot.key || slot.signal.aborted) {
      this.stop()
      return
    }
    if (slot.running.size >= slot.capacity) return
    const result = Promise.resolve().then(() => task(slot.signal))
    const settled = result.then(() => {}, () => {}).finally(() => slot.running.delete(settled))
    slot.running.add(settled)
    return result
  }

  async own<T>(key: string, signal: AbortSignal, operation: (signal: AbortSignal) => Promise<T>, capacity: 2 | 3 | 4 = 2): Promise<T> {
    const slot = { key, signal, capacity, running: new Set<Promise<void>>(), open: true }
    this.current = slot
    try {
      const lead = this.join(key, operation)
      if (!lead) throw new Error('Translation cancelled')
      return await lead
    } finally {
      while (slot.running.size) await Promise.all(slot.running)
      this.current = undefined
    }
  }
}
