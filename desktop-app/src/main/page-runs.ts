/** Screams, laughter and sound effects that go on for a while. The model can copy
 * them without ever stopping, and then the whole paragraph has no translation.
 * Such an output ends early, and a second try reads fewer copies of the sound. */

/** Longest part that counts as one copy, in UTF-16 units. */
const UNIT = 8
/** Copies the second try reads. Shorter runs stay as they are. */
const KEPT = 4
/** Fewer copies than this are ordinary text in any script. */
const ORDINARY = 16

export const shortenRuns = (text: string): string =>
  text.replace(/(.{1,8}?)\1{6,}/gsu, (run, unit: string) =>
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
