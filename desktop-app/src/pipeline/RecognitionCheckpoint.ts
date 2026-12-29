import type { SpeechEvidence, STTEngine, STTResult } from '../engines/types'
const MIN_TAIL_SECONDS = .192

type ExactFinal = { engine: STTEngine; evidence: string }

/** Reuse a completed recognition for identical PCM or quiet trailing audio.
 * VAD metadata alone is insufficient: compare the PCM prefix and check every
 * new 16 ms frame. Missing metadata, new speech, edits and new cues re-decode.
 */
export class RecognitionCheckpoint {
  private value?: { audio: Float32Array; rate: number; evidence: SpeechEvidence; result: STTResult; context?: string; stable: boolean; exactFinal?: ExactFinal }

  clear(): void { this.value = undefined }

  remember(audio: Float32Array, rate: number, evidence: SpeechEvidence | undefined, result: STTResult, context?: string, engine?: STTEngine): void {
    const previous = this.value
    this.clear()
    if (!result.text.trim() || !evidence?.segment || !Number.isSafeInteger(evidence.speechEndSample) ||
        !Number.isFinite(rate) || rate <= 0 || evidence.speechEndSample! <= 0 || evidence.speechEndSample! > audio.length ||
        audio.length > rate * 20) return
    // A stop can finalize the very same subsecond preview. Never use this
    // shortcut for a growing window or as an independent vote for stability.
    let exactFinal: ExactFinal | undefined
    if (audio.length < rate) {
      const { captureStartSample: start, captureEndSample: end, speechSeconds } = evidence
      if (!engine?.isOffline || engine.warming || !result.isFinal ||
          !Number.isSafeInteger(start) || start! < 0 || !Number.isSafeInteger(end) || end! - start! !== audio.length ||
          !Number.isFinite(speechSeconds) || speechSeconds <= 0 || speechSeconds * rate > evidence.speechEndSample! + 1e-6) return
      exactFinal = { engine, evidence: JSON.stringify(evidence) }
    }
    // A repeated transcript can lag behind new speech. Reject changed
    // evidence before scanning the rolling PCM buffer for agreement.
    // Only a short snapshot can require agreement on the next reuse.
    // A longer one still undergoes the full PCM checks in reuse itself.
    let stable = !!previous && !previous.exactFinal && !exactFinal &&
      audio.length - evidence.speechEndSample! < rate * MIN_TAIL_SECONDS &&
      previous.rate === rate && previous.context === context &&
      previous.evidence.segment === evidence.segment && previous.evidence.captureStartSample === evidence.captureStartSample &&
      previous.evidence.speechEndSample === evidence.speechEndSample &&
      previous.evidence.speechSeconds === evidence.speechSeconds &&
      audio.length >= previous.audio.length && previous.result.language === result.language &&
      previous.result.text.replace(/[\p{P}\s]/gu, '') === result.text.replace(/[\p{P}\s]/gu, '') &&
      quietTail(audio, previous.audio.length, rate)
    if (stable && previous) {
      for (let i = 0; i < previous.audio.length; i++) {
        if (previous.audio[i] !== audio[i]) {
          stable = false
          break
        }
      }
    }
    this.value = { audio: audio.slice(), rate, evidence: { ...evidence }, result: { ...result }, context, stable, exactFinal }
  }

  reuse(audio: Float32Array, rate: number, evidence?: SpeechEvidence, context?: string, finalEngine?: STTEngine): STTResult | null {
    const saved = this.value
    if (!saved || !evidence || rate !== saved.rate || context !== saved.context || evidence.segment !== saved.evidence.segment ||
        evidence.captureStartSample !== saved.evidence.captureStartSample ||
        evidence.speechEndSample !== saved.evidence.speechEndSample || evidence.speechSeconds !== saved.evidence.speechSeconds ||
        audio.length < saved.audio.length || audio.length > saved.audio.length + rate * 2) return null
    if (saved.exactFinal && (audio.length !== saved.audio.length || !finalEngine?.isOffline || finalEngine.warming ||
        finalEngine !== saved.exactFinal.engine || JSON.stringify(evidence) !== saved.exactFinal.evidence)) return null
    // An identical request adds no information, even before a pause. For a
    // growing window keep the quiet-tail guard; an earlier unpadded decode
    // additionally needs two matching hypotheses on identical captured speech.
    if (audio.length > saved.audio.length &&
        (audio.length - evidence.speechEndSample! < rate * MIN_TAIL_SECONDS ||
         (saved.audio.length - saved.evidence.speechEndSample! < rate * MIN_TAIL_SECONDS && !saved.stable))) return null
    if (!quietTail(audio, saved.audio.length, rate)) return null
    for (let i = 0; i < saved.audio.length; i++) if (saved.audio[i] !== audio[i]) return null
    return { ...saved.result }
  }
}

function quietTail(audio: Float32Array, offset: number, rate: number): boolean {
  const frame = Math.max(1, Math.round(rate * .016))
  for (let start = offset; start < audio.length; start += frame) {
    const end = Math.min(audio.length, start + frame)
    let energy = 0
    for (let i = start; i < end; i++) energy += audio[i]! ** 2
    if (!Number.isFinite(energy) || Math.sqrt(energy / (end - start)) > .003) return false
  }
  return true
}
