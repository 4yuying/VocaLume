/** Validate the entire PCM view, including any partial tail. Repeated
 * caption previews can contain several seconds of the same speech. */
export function finiteSamples(audio: Float32Array): boolean {
  for (let i = 0; i < audio.length; i++) {
    if (!Number.isFinite(audio[i])) return false
  }
  return true
}
