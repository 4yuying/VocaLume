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
  private normal: Array<(preempt: AbortSignal) => Promise<void>> = []
  private interactive: Array<(preempt: AbortSignal) => Promise<void>> = []
  private interactiveStreak = 0
  private active = false
  private activeTask: ((preempt: AbortSignal) => Promise<void>) | null = null
  /** Preemption handle for the active page-text operation; null while audio runs. */
  private activePreemption: AbortController | null = null
  private highStreak = 0
  private idleWaiters: Array<() => void> = []

  run<T>(audioPriority: boolean, operation: (preempt: AbortSignal) => Promise<T>, promoteSignal?: AbortSignal, interactive = false, cancelSignal?: AbortSignal): Promise<T> {
    audioPriority ||= !!promoteSignal?.aborted
    const result = new Promise<T>((resolve, reject) => {
      if (cancelSignal?.aborted) { reject(cancelSignal.reason); return }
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
      const task = async (preempt: AbortSignal): Promise<void> => {
        cancelSignal?.removeEventListener('abort', cancel)
        try { resolve(await operation(preempt)) } catch (error) { reject(error) }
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
      ;(audioPriority ? this.high : interactive ? this.interactive : this.normal).push(task)
    })
    if (audioPriority) this.activePreemption?.abort(new Error('Preempted by live audio'))
    void this.pump()
    return result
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
        // Selections, typed replies and current video cues overtake waiting
        // page work. Bound the burst so long documents still advance.
        const urgent = !useHigh && this.interactive.length && (this.interactiveStreak < 3 || !this.normal.length)
        if (!useHigh) this.interactiveStreak = urgent ? this.interactiveStreak + 1 : 0
        const task = (useHigh ? this.high : urgent ? this.interactive : this.normal).shift()!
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
      this.idleWaiters.splice(0).forEach(resolve => resolve())
    }
  }
}
