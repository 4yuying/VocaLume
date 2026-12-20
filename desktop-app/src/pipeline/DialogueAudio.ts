// Offsets are 16 kHz sample positions within one four-second analysis.
// No phrase, profile, VAD state or audio crosses a stream boundary.
export type VoiceCut = { start: number; stop: number; voiced: number }
export type SeparatedAudio = {
  tracks: [Float32Array, Float32Array] | null
  cuts: VoiceCut[][]
  original: VoiceCut[]
  /** One independently voiced clip. Do not infer two concurrent speakers. */
  quiet?: { audio: Float32Array; stop: number }
}

export function speechCuts(vad: readonly number[]): VoiceCut[] {
  const runs: (VoiceCut & { peak: number })[] = []
  for (let i = 0; i < vad.length; i++) {
    if (!(vad[i] >= .43)) continue
    const start = i * 512
    let run = runs.at(-1)
    if (!run || start - run.stop >= 3072) {
      run = { start, stop:start, voiced:0, peak:0 }
      runs.push(run)
    }
    run.stop = start + 512
    run.voiced++
    run.peak = Math.max(run.peak, vad[i])
  }
  return runs.filter(r => r.voiced >= 8 && r.peak >= .75)
    .map(({start,stop,voiced}) => ({start,stop,voiced}))
}

// A single voice island can occupy less than half a separation window.
// Require genuine margins on both sides and enough continuous speech for
// a second read. This only admits audio to the verifier, never a subtitle.
export function isolatedTurn(cut: VoiceCut, size: number): boolean {
  const length = cut.stop - cut.start
  return cut.start >= 3072 && cut.stop <= size - 3072 &&
    length <= 30720 && cut.voiced >= 12 && cut.voiced * 512 >= length * .60
}

// Preserve consonants next to the VAD edge without including a second
// turn. The original, unmodified mixture is kept for independent checking.
export function cutSpeech(samples: Float32Array, run: VoiceCut): Float32Array {
  return samples.subarray(Math.max(0, run.start - 2944), Math.min(samples.length, run.stop + 1728))
}

// Fade separated noise only outside all voiced regions. This can remove
// bleed from the dominant microphone without moving any word timestamps.
export function maskSpill(samples: Float32Array, cuts: VoiceCut[]): void {
  if (!cuts.length) return
  let k = 0
  for (let i = 0; i < samples.length; i++) {
    while (k < cuts.length && i > cuts[k].stop) k++
    const lead = k < cuts.length ? cuts[k].start - i - 3200 : Infinity
    const tail = k ? i - cuts[k-1].stop - 2048 : Infinity
    const distance = Math.min(lead, tail)
    if (distance > 0) samples[i] *= Math.max(.04, 1 - distance / 768)
  }
}

// A brief radio reply can have very little total energy relative to four
// seconds of commentary. Test the simultaneous portion on its own. Ignore
// frames that are nearly scaled copies (leakage, including inverted phase).
export function hasLocalOverlap(a: Float32Array, b: Float32Array): boolean {
  if (a.length !== b.length) return false
  let run = 0
  for (let i = 0; i + 320 <= a.length; i += 320) {
    let x = 0, y = 0, xy = 0
    for (let j = i; j < i + 320; j++) {
      x += a[j] * a[j]
      y += b[j] * b[j]
      xy += a[j] * b[j]
    }
    if (Math.min(x,y) > Math.max(.001,Math.max(x,y) * .016) && xy * xy < .81 * x * y) {
      if (++run >= 12) return true
    } else {
      run = Math.max(0, run - 2)
    }
  }
  return false
}

// The fainter speaker can start in a gap and finish under the louder
// voice. Use only an independently voiced interval. Aligned VAD peaks
// or a scaled (even inverted) copy of the louder track are insufficient.
export function quietAnswer(voice: Float32Array, other: Float32Array,
  vad: readonly number[], foreground: readonly number[]): VoiceCut | undefined {
  if (voice.length !== other.length || vad.length !== foreground.length ||
      foreground.filter(p => p > .45).length < 13 || !foreground.some(p => p > .8)) return
  return speechCuts(vad).reverse().find(cut => {
    if (cut.start < 1024 || cut.stop > voice.length - 1024 || cut.voiced < 9 || cut.stop - cut.start > 30720) return false
    const start = cut.start / 512, stop = cut.stop / 512
    let distinct = 0, peak = 0
    for (let i = start; i < stop; i++) {
      if (vad[i] > .5 && foreground[i] < .25) distinct++
      peak = Math.max(peak, vad[i])
    }
    if (distinct < 6 || peak < .9) return false
    let x = 0, y = 0, xy = 0
    for (let i = cut.start; i < cut.stop; i++) {
      x += voice[i] ** 2
      y += other[i] ** 2
      xy += voice[i] * other[i]
    }
    return x > .02 && xy * xy < .36 * x * y
  })
}
