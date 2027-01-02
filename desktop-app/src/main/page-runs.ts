import { GenerationLimitReached } from './bounded-translation'

// A run need not be a sound. It can be a quoted word, punctuation or part
// of an identifier. Use the old eligibility boundary, never a shorter input.
const LONG_RUN = /(.{1,8}?)\1{6,}/gsu
export function retryPageRun(text: string, error: unknown): boolean {
  if (!(error instanceof GenerationLimitReached)) return false
  for (const [, unit] of text.matchAll(LONG_RUN)) if (!/\p{N}/u.test(unit)) return true
  return false
}

/**
 * Partition an isolated, uniform Japanese sound after the *whole* input
 * exceeded the decoder limit. The duplicate blocks can share one complete
 * translation. Only an exact one-to-one periodic result can be reassembled.
 * Never treat the failed decoder's prefix as text.
 */
export interface SoundBlocks {
  sample: string
  join: (raw: string) => string
}
export function soundBlocks(source: string, language: string, target: string, hasTerms: boolean): SoundBlocks | undefined {
  if (language !== 'ja' || target !== 'zh' || hasTerms || source.length > 132) return
  const match = /^([ァ-ヺ])\1{7,127}([…。！？!?]{0,4})$/u.exec(source)
  if (!match || match[0] !== source) return
  const tail = match[2]!
  const body = source.slice(0, source.length - tail.length)
  const width = [4, 3].find(n => body.length % n === 0)
  if (!width) return
  const block = body.slice(0, width)
  const pieces = Array.from({ length: body.length / width }, (_, i) => body.slice(i * width, (i + 1) * width))
  if (pieces.some(piece => piece !== block) || pieces.join('') + tail !== source) return
  return {
    sample: block + tail,
    join(raw) {
      const result = raw.trim()
      const first = /^\p{Script=Han}/u.exec(result)?.[0]
      if (!first || result !== first.repeat(width) + tail) throw new Error('Sound translation does not match its source blocks')
      const translatedBlock = first.repeat(width)
      return pieces.map(() => translatedBlock).join('') + tail
    }
  }
}

/** Longest part that counts as one copy, in UTF-16 units. */
const UNIT = 8
/** Legacy reduction, retained only for comparison in the earlier regression tests. */
const KEPT = 4
/** Fewer copies than this are ordinary text in any script. */
const ORDINARY = 16

export const shortenRuns = (text: string): string =>
  text.replace(LONG_RUN, (run, unit: string) =>
    /\p{N}/u.test(unit) ? run : unit.repeat(KEPT))

/** How often one part repeats without a break. */
function mostCopies(text: string): number {
  let most = 1
  for (const [run, unit] of text.matchAll(/(.{1,8}?)\1+/gsu)) most = Math.max(most, run.length / unit.length)
  return most
}

/** Watches one output while it is written. One sound may become two characters,
 * so the output can hold twice as many copies as the source and some more. */
export function runawayWatch(source: string): (chunk: string) => boolean {
  const limit = Math.max(ORDINARY, 2 * mostCopies(source) + 8)
  let written = ''
  return chunk => {
    written = (written + chunk).slice(-UNIT * limit)
    for (let size = 1; size <= UNIT && size * limit <= written.length; size++) {
      const unit = written.slice(-size)
      let copies = 1
      while (copies < limit && written.endsWith(unit, written.length - copies * size)) copies++
      if (copies === limit) return true
    }
    return false
  }
}
