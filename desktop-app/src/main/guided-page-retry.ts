/**
 * Time one existing serial retry against the client's guided preview cadence.
 * Guest lanes and new work must never wait here. No sentence, URL or audio
 * survives a call. A later control packet releases the timer immediately.
 */
export class GuidedPageRetry {
  private last?: number
  private session?: number
  private glimpse = false
  private interval = 0
  private wake?: () => void

  preview(at: number, session: number, extra: boolean): void {
    const span = this.last === undefined ? 0 : at - this.last
    // A normal interim is at least 500 ms apart. Only a recognized extra
    // look in a closely spaced pair predicts contention within this turn.
    this.interval = session === this.session && (extra || this.glimpse) &&
      span >= 180 && span <= 340 ? span : 0
    this.glimpse = extra
    this.last = at
    this.session = session
  }

  arrive(reset: boolean): void {
    if (reset) {
      this.interval = 0
      this.last = this.session = undefined
      this.glimpse = false
    }
    this.wake?.()
  }

  waitMs(at: number, session: number, budget: number): number {
    if (this.wake || this.last === undefined || !this.interval ||
        session !== this.session || budget < 500 || at < this.last) return 0
    const left = this.interval - (at - this.last)
    // Release early in a quiet interval and never wait more than a quarter
    // of the normal preview period, even if the speaker stops altogether.
    if (left < 0 || left > Math.min(110, this.interval / 2)) return 0
    return Math.ceil(left) + 12
  }

  outsideQueue(ms: number, turn: AbortSignal, resume: () => void): void {
    if (turn.aborted || this.wake || ms <= 0 || ms > 122) return resume()
    const wake = (): void => {
      if (this.wake !== wake) return
      clearTimeout(timer)
      this.wake = undefined
      turn.removeEventListener('abort', wake)
      resume()
    }
    const timer = setTimeout(wake, ms)
    this.wake = wake
    turn.addEventListener('abort', wake, { once: true })
  }
}
