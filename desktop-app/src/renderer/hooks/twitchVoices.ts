import type { Model } from '@ricky0123/vad-web/dist/models'

// The two detectors are complementary. Silero v5 rejects music, but can
// miss a quieter radio voice. Only v5 can open or renew a conversation.
export class TwitchVoices {
  private samples = new Float32Array(1536)
  private offset = 0
  private strong = 0
  private remaining = 0
  private rescue = 0
  private heard = 0
  private blocks = 0
  private lastSupport = -Infinity

  // Evidence for a very short utterance must belong to the same
  // fraction of a second, even when the async detector falls behind.
  get supported(): boolean { return !this.closed && this.blocks - this.lastSupport <= 3 }
  private pending = false
  private closed = false

  constructor(private readonly model: Model) {}

  score(frame: Float32Array, primary: number): number {
    if (this.closed || frame.length !== 512) return primary
    this.strong = primary >= .6 ? Math.min(8, this.strong + 1) : Math.max(0, this.strong - 1)
    if (this.strong >= 6) this.remaining = 125
    else this.remaining = Math.max(0, this.remaining - 1)
    this.samples.set(frame, this.offset)
    this.offset += frame.length
    if (this.offset === this.samples.length) {
      this.offset = 0
      const block = ++this.blocks
      // Do not put the main detector behind an asynchronous inference queue.
      if (!this.pending) {
        this.pending = true
        // Hand off the complete block. Future frames only touch the new buffer.
        const audio = this.samples
        this.samples = new Float32Array(audio.length)
        void this.model.process(audio).then(result => {
          if (result.isSpeech >= .75 && this.heard >= 1) this.lastSupport = block
          this.heard = result.isSpeech >= .32 ? this.heard + 1 : 0
          // Hold a weak radio syllable across a short dip, but do not
          // extend the primary detector's conversation timeout.
          if (this.remaining && this.heard >= 2 && result.isSpeech >= .36) this.rescue = 8
        }).catch(() => this.stop()).finally(() => {
          this.pending = false
          if (this.closed) void this.model.release().catch(() => {})
        })
      }
    }
    if (this.rescue && this.remaining) {
      this.rescue--
      return Math.max(.32, primary)
    }
    this.rescue = 0
    return primary
  }

  stop(): void {
    if (this.closed) return
    this.closed = true
    if (!this.pending) void this.model.release().catch(() => {})
  }
}

// Select the strongest contiguous speech run for the embedding, retaining
// at least 96 ms at each edge for phonemes. Two comparable separated runs are ambiguous.
export function voiceRegion(frames: readonly { end: number; p: number }[], start: number, end: number): [number, number] | undefined {
  const runs: { first: number; last: number; count: number }[] = []
  for (const f of frames) {
    if (f.end <= start || f.end > end || f.p < .43) continue
    let run = runs[runs.length - 1]
    if (!run || f.end - run.last > 4096) {
      run = { first: f.end - 512, last: f.end, count: 0 }
      runs.push(run)
    }
    run.last = f.end
    run.count++
  }
  runs.sort((a,b) => b.count - a.count)
  const [first, next] = runs
  if (!first || first.count < 14 || (next && (next.count > first.count * .65 || (next.count >= 12 && next.count >= first.count * .32)))) return
  // Give the short-match path the 900 ms it needs without crossing
  // into a neighboring voice. The helper still checks voiced energy.
  const margin = first.count < 22 ? 5120 : first.count < 26 ? 3072 : 1536
  let lower = start, upper = end
  for (const run of runs.slice(1)) {
    if (run.last < first.first) lower = Math.max(lower, run.last)
    if (run.first > first.last) upper = Math.min(upper, run.first)
  }
  let from = Math.max(lower, first.first - margin), to = Math.min(upper, first.last + margin)
  // At a word cut one flank can be absent. 28 frames are only 896 ms,
  // just below the helper's 900 ms minimum. Borrow real edge samples from
  // the opposite flank of this cue only. Never pad, repeat or cross a run.
  if (to - from < 14400 && upper - lower >= 14400 && first.count >= 18) {
    from = Math.max(lower, Math.min(from, to - 14400))
    to = Math.min(upper, Math.max(to, from + 14400))
  }
  return [from - start, to - start]
}
