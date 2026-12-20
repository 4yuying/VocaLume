/** The one allowed recovery has failed or is ineligible. The matching
 * speech-end request must not start another round of inference. */
export class CaptionLoopError extends Error {}

// Narrow guard for a target-only phrase repeated at least four times in a
// row. Keep source repetitions, chants, laughter, and repeated personal names.
export function unpromptedCaptionLoop(source: string, output: string): boolean {
  if (output.length < 8) return false
  const repeated = /([\p{Script=Han}]{2,6})\1{3,}/u.exec(output)
  if (!repeated || new Set(repeated[1]).size < 2) return false
  const speech = source.replace(/[\p{P}\s]/gu, '')
  return !/(.{1,16})\1{2,}/u.test(speech)
}
