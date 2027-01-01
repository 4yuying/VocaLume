type LocalTask = (preempt: AbortSignal, joined?: boolean) => Promise<void>

export type PageTurn = { scope: string; current: () => boolean; retry: boolean; restored: boolean }

/** Serial model access, with bounded preference for live audio over page text.
 *
 * Priority alone cannot protect live captions: a page-text operation that has
 * already entered the serial slot may make several model calls. Arriving audio
 * therefore asks the active page-text operation to release its optional work
 * through the signal passed to it. An operation that ignores the signal keeps
 * the previous behavior.
 */
export class CompanionScheduler {
  /** A live utterance normally produces at most six rolling decode windows.
   * Let two complete utterances clear before page text receives a slot. This
   * prevents a multi-second page translation from landing between the interim
   * and final decode while still bounding page-text starvation. */
  private static readonly MAX_AUDIO_STREAK = 12
  private high: Array<(preempt: AbortSignal) => Promise<void>> = []
  private normal: LocalTask[] = []
  private readonly pageTurns = new WeakMap<LocalTask, PageTurn>()
  private readonly pageKeys = new WeakMap<LocalTask, string>()
  private interactive: Array<(preempt: AbortSignal) => Promise<void>> = []
  private interactiveStreak = 0
  private active = false
  private activeTask: ((preempt: AbortSignal) => Promise<void>) | null = null
  /** Preemption handle for the active page-text operation; null while audio runs. */
  private activePreemption: AbortController | null = null
  private highStreak = 0
  private idleWaiters: Array<() => void> = []

  run<T>(audioPriority: boolean, operation: (preempt: AbortSignal, joined?: boolean) => Promise<T>, promoteSignal?: AbortSignal, interactive = false, cancelSignal?: AbortSignal, pageKey?: string, pageTurn?: PageTurn): Promise<T> {
    if (cancelSignal?.aborted) return Promise.reject(cancelSignal.reason)
    audioPriority ||= !!promoteSignal?.aborted
    const result = new Promise<T>((resolve, reject) => {
      const cancel = (): void => {
        for (const list of [this.normal, this.interactive, this.high]) {
          const index = list.indexOf(task)
          if (index >= 0) {
            list.splice(index, 1)
            promoteSignal?.removeEventListener('abort', promote)
            reject(cancelSignal?.reason)
            break
          }
        }
      }
      const task = async (preempt: AbortSignal, joined = false): Promise<void> => {
        cancelSignal?.removeEventListener('abort', cancel)
        try { resolve(joined ? await operation(preempt, true) : await operation(preempt)) } catch (error) { reject(error) }
        finally { promoteSignal?.removeEventListener('abort', promote) }
      }
      const promote = (): void => {
        if (this.activeTask === task) {
          this.activePreemption = null
          return
        }
        const queue = interactive ? this.interactive : this.normal
        const index = queue.indexOf(task)
        if (index < 0) return
        queue.splice(index, 1)
        this.high.push(task)
        this.preemptActive(new Error('Preempted by live audio'))
      }
      cancelSignal?.addEventListener('abort', cancel, { once: true })
      if (!audioPriority) promoteSignal?.addEventListener('abort', promote, { once: true })
      if (pageTurn && !pageKey && !audioPriority && !interactive) this.pageTurns.set(task, pageTurn)
      if (pageKey && !audioPriority) this.pageKeys.set(task, pageKey)
      ;(audioPriority ? this.high : interactive ? this.interactive : this.normal).push(task)
    })
    if (audioPriority) this.activePreemption?.abort(new Error('Preempted by live audio'))
    void this.pump()
    return result
  }

  // Move the one existing retry over just one fresh short read of
  // the same page. Never bypass audio, selection, or an older retry.
  restorePage(turn: PageTurn): void {
    const [first, second] = this.normal
    if (!second || !this.activeTask || this.activePreemption || this.high.length || this.interactive.length ||
        !turn.retry || turn.restored || this.pageTurns.get(second) !== turn) return
    const next = this.pageTurns.get(first)
    if (!next || next.retry || next.scope !== turn.scope) return
    // A retiring translator cannot make its queue hint fatal to capture.
    try { if (!next.current() || !turn.current()) return } catch { return }
    turn.restored = true
    this.normal[0] = second
    this.normal[1] = first
  }

  // Count borrowed work against the same burst as standalone requests.
  // When a paragraph is due, wait for a vacancy before admitting more guests.
  private takeText(key?: string, full = false): LocalTask | undefined {
    const selection = this.interactive.at(0)
    if (key !== undefined && selection && this.pageKeys.get(selection) !== key) return
    if (selection && (this.interactiveStreak < 3 || !this.normal.length)) {
      this.interactiveStreak++
      return this.interactive.shift()
    }
    const next = this.normal.at(0)
    if (full || !next || (key !== undefined && this.pageKeys.get(next) !== key)) return
    this.interactiveStreak = 0
    return this.normal.shift()
  }

  // Requests read from one native message burst may be queued before
  // the first one has acquired the model. Admit only the matching FIFO
  // head under its existing lease. Never skip a different or promoted task.
  // A selection goes first, and may enter a full group. One that cannot share
  // the decoder stops the refills instead, so the group drains for it.
  takePage(key: string, full = false): ((signal: AbortSignal) => Promise<void>) | undefined {
    if (!this.activeTask || this.high.length || !this.activePreemption || this.activePreemption.signal.aborted ||
        this.pageKeys.get(this.activeTask) !== key) return
    const next = this.takeText(key, full)
    if (!next) return
    return signal => next(signal, true)
  }

  /** Ask the active page-text operation to release optional work now, as
   * arriving audio would. Used when its client has gone away. */
  preemptActive(reason: Error): void {
    this.activePreemption?.abort(reason)
  }

  idle(): Promise<void> {
    return !this.active && !this.high.length && !this.normal.length && !this.interactive.length
      ? Promise.resolve() : new Promise(resolve => this.idleWaiters.push(resolve))
  }

  private async pump(): Promise<void> {
    if (this.active) return
    this.active = true
    try {
      while (this.high.length || this.normal.length || this.interactive.length) {
        const useHigh = this.high.length > 0 && (this.highStreak < CompanionScheduler.MAX_AUDIO_STREAK || (!this.normal.length && !this.interactive.length))
        const task = (useHigh ? this.high.shift() : this.takeText())!
        this.highStreak = useHigh ? this.highStreak + 1 : 0
        const preemption = new AbortController()
        this.activeTask = task
        this.activePreemption = useHigh ? null : preemption
        try { await task(preemption.signal) }
        finally {
          this.activePreemption = null
          this.activeTask = null
        }
      }
    } finally {
      this.active = false
      this.highStreak = 0
      this.interactiveStreak = 0
      this.idleWaiters.splice(0).forEach(resolve => resolve())
    }
  }
}

/** One socket may admit several page operations before the previous translator
 * has finished releasing its worker reference. Only share the selection step.
 * Individual requests still own their signals, validation, and replies. */
export function shareTranslatorSelection<Mode, Engine>(select: (mode: Mode) => Promise<Engine>): (mode: Mode) => Promise<Engine> {
  let pending: { mode: Mode; result: Promise<Engine> } | undefined
  return mode => {
    if (pending && pending.mode === mode) return pending.result
    const result = select(mode).finally(() => {
      if (pending?.result === result) pending = undefined
    })
    pending = { mode, result }
    return result
  }
}
