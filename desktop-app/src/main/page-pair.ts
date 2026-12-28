export type PageCapacity = 2 | 3 | 4 | 5
type TakePageTask = () => ((signal: AbortSignal) => Promise<void>) | undefined

// A page owns the existing serial lease until all in-flight jobs settle.
// No coalescing delay. Anything else closes admission and follows the
// original priority queue. A joining request keeps its own operation and ID.
export class PagePair {
  private current?: {
    key: string
    signal: AbortSignal
    running: Set<Promise<void>>
    capacity: PageCapacity
    open: boolean
    take?: TakePageTask
  }

  stop(): void {
    if (this.current) this.current.open = false
  }

  // Fill only vacant lanes. Every borrowed operation keeps its own
  // promise, cancellation signal and final reply. Do not wait for a batch.
  pull(key: string): void {
    const slot = this.current
    if (!slot?.open) return
    if (slot.key !== key || slot.signal.aborted) { this.stop(); return }
    while (slot.running.size < slot.capacity) {
      const task = slot.take?.()
      if (!task) return
      this.join(key, task)
    }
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
    const settled = result.then(() => {}, () => {}).finally(() => {
      slot.running.delete(settled)
      if (this.current === slot) this.pull(key)
    })
    slot.running.add(settled)
    return result
  }

  async own<T>(key: string, signal: AbortSignal, operation: (signal: AbortSignal) => Promise<T>, capacity: PageCapacity = 2, take?: TakePageTask): Promise<T> {
    const slot = { key, signal, capacity, running: new Set<Promise<void>>(), open: true, take }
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
