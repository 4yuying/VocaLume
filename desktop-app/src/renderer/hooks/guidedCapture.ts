import { voiceRegion } from './twitchVoices'
import { SpeechWindows, type SpeechWindow } from '../../../../extension/streaming.mjs'
import type { SpeechEvidence, TranslationResult } from '../../engines/types'

/** The capture windows measure pauses in steps this long. */
const STEP_SAMPLES = 512
let nextCapture = 0

export interface GuidedDelivery {
  /** A quiet reply rejected by the main gate. Never send it as a final. */
  recover?: (audio: Float32Array, evidence: SpeechEvidence) => void
  /** Recognize the open caption. The result's guide tells where it ends. */
  preview: (audio: Float32Array, evidence: SpeechEvidence) => Promise<Pick<TranslationResult, 'sourceText' | 'guide'> | null>
  /** Whether finished captions leave the recognizer free. */
  canPreview: () => boolean
  /** Milliseconds until the app welcomes another preview. */
  previewDelay: () => Promise<number>
  final: (audio: Float32Array, evidence: SpeechEvidence) => void
}

/** Ends each caption where its recognized words do, instead of at a fixed length. */
export class GuidedCapture {
  private readonly windows = new SpeechWindows({ shortCues: true })
  private readonly name = `guided-${++nextCapture}`
  private previewing = false
  private previewSent = false
  private nextPreviewAt = 0
  private tailTimer?: ReturnType<typeof setTimeout>

  private first = true
  get started(): boolean { return !this.first }
  private primaryEnd = 0
  private confirmedEnd = -Infinity
  private waitingForTail = false
  private predicateUntil = 0
  private lastSecondary = -Infinity
  private lastVoice = -Infinity
  private position = 0
  private nextQuietCheck = 0
  private quietFrames: { audio: Float32Array; p: number; supported: boolean }[] = []
  private frames: { end: number; p: number; supported: boolean }[] = []

  constructor(private readonly delivery: GuidedDelivery, private readonly intervalSeconds: number,
    private readonly filterEffects = false) {}

  push(frame: Float32Array, speechProbability: number, primary = speechProbability, independentlyHeard = false, packetEnd = false): void {
    if (this.tailTimer !== undefined) {
      clearTimeout(this.tailTimer)
      this.tailTimer = undefined
    }
    for (let start = 0; start < frame.length; start += STEP_SAMPLES) {
      this.position += Math.min(STEP_SAMPLES, frame.length - start)
      if (this.filterEffects) {
        this.frames.push({ end: this.position, p: primary, supported: independentlyHeard })
        if (this.frames.length > 420) this.frames.splice(0, 32)
      }
      // At an isolated onset the radio detector can mistake a sustained
      // backing track for speech. Require a compact run from the primary
      // detector itself. A single high frame cannot authorize later audio.
      if (independentlyHeard) this.lastSecondary = this.position
      if (this.filterEffects && independentlyHeard && this.position - this.primaryEnd <= 8192) {
        // A quiet voice returning after music can trigger the second VAD
        // late. Require sustained primary speech within the same 1.54 s,
        // never the secondary detector alone or scattered music peaks.
        const turn = this.frames.slice(-48).filter(f => f.p >= .4)
        if (turn.length >= 22 && turn.filter(f => f.p >= .5).length >= 14 &&
            turn.filter(f => f.p >= .65).length >= 3 && turn.at(-1)!.end - turn[0].end <= 36 * 512) {
          this.confirmedEnd = this.primaryEnd
        }
      }
      if (this.filterEffects && independentlyHeard && this.position - this.primaryEnd <= 4096) {
        // A quiet question can finish before legacy VAD returns. Confirm
        // only the same short peak, never a later click or a legacy-only run.
        const burst = this.frames.slice(-18).filter(f => f.p >= .5)
        if (burst.length >= 8 && burst.at(-1)!.end - burst[0].end <= 5120 &&
            burst.filter(f => f.p >= .8).length >= 2 && burst.some(f => f.p >= .9)) {
          this.confirmedEnd = burst.at(-1)!.end
        }
      }
      if (this.filterEffects && primary >= .5) {
        this.primaryEnd = this.position
        const recent = this.frames.slice(-14)
        // Mixed speech often has two strong bursts separated by a short
        // dip. Count support over one second as well as the compact onset.
        const mixed = this.frames.slice(-32)
        if ((recent.filter(f => f.p >= .5).length >= 11 && recent.filter(f => f.p >= .78).length >= 4) ||
            (mixed.filter(f => f.p >= .4).length >= 18 && mixed.filter(f => f.p >= .70).length >= 5)) {
          this.confirmedEnd = this.position
        }
      }
      // Silero v5 yields one independent probability per 32 ms. An isolated
      // click or music attack can spike for a few frames. During conversation
      // keep softer replies, including quiet names between turns.
      // In a game mix one model can stay below its ordinary onset
      // threshold for the whole session. Accept a sustained *joint*
      // rise on real frames, including before the first caption. A lone
      // radio spike, music alone or elapsed wall time cannot open a cue.
      const paired = this.filterEffects && independentlyHeard && primary >= .09
      if (paired && this.position - this.confirmedEnd > 16000) {
        const recent = this.frames.slice(-36)
        const joint = recent.filter(f => f.supported && f.p >= .12)
        const strong = joint.filter(f => f.p >= .29)
        const peaks = joint.filter(f => f.p >= .42)
        if (joint.length >= (this.first ? 14 : 11) && strong.length >= (this.first ? 5 : 2) &&
            (peaks.length >= 2 || (!this.first && strong.length >= 4))) {
          this.confirmedEnd = this.position
          this.primaryEnd = this.position
        }
      }
      const inConversation = !this.first && this.position - Math.max(this.lastVoice, this.confirmedEnd) <= 16000 * 4
      if (this.filterEffects && this.delivery.recover && !this.first && !inConversation &&
          this.position >= this.nextQuietCheck && this.position - this.lastVoice <= 25 * 16000) {
        this.followQuiet(frame.subarray(start, start + STEP_SAMPLES), primary, independentlyHeard)
      } else if (this.quietFrames.length) this.quietFrames = []
      const ordinary = this.filterEffects && !inConversation
        ? (primary < .42 ? primary * .5 : primary) : speechProbability
      // Capture the onset while accumulating evidence above. Until a
      // complete burst passes the gate, no audio goes to the recognizer.
      const probability = paired && primary >= .12 ? Math.max(ordinary, .32) : ordinary
      const ready = !this.previewing && performance.now() >= this.nextPreviewAt && this.delivery.canPreview()
      // A half-second decode often contains only a filler and then the
      // next opportunity is an entire HLS packet later. Use a phrase.
      // Take the fullest available phrase in the first packet. A network
      // gap can trigger a preview but is never evidence of a speech pause.
      // The first strongly voiced window can give the reader a source
      // before the usual cadence. Keep all admission and power limits,
      // slow user intervals, and the independent dialogue detector.
      const firstInterval = this.first && !this.previewSent && this.intervalSeconds <= .8
        ? Math.min(.5, this.intervalSeconds) : this.intervalSeconds
      const interval = !this.filterEffects ? firstInterval
        : this.first ? (packetEnd ? 1.16 : 1.72)
        : packetEnd ? Math.min(.32, this.intervalSeconds) : this.intervalSeconds
      let window = this.windows.push(frame.subarray(start, start + STEP_SAMPLES), probability, interval, ready)
      // A short first reply followed by a real pause needs no second speaker
      // to close it. Never cut through an unfinished guide or ongoing speech.
      if (this.first && this.filterEffects && !window && !this.waitingForTail && this.position >= this.predicateUntil &&
          this.position - this.confirmedEnd < 16000 && !paired) {
        const pause = (this.position - this.primaryEnd) / STEP_SAMPLES
        // During initial catch-up a short exclamation can arrive before
        // the recognizer can return a guide. Only split at a clean gap
        // after substantial, confident speech. Keep the longer pause
        // for fragments and ambiguous onsets.
        const strong = pause === 10 && this.frames.slice(-52).filter(f => f.p >= .5).length >= 20 &&
          this.frames.slice(-9).every(f => f.p < .25)
        if (strong || (pause === 19 && this.frames.slice(-15).every(f => f.p < .25))) {
          window = this.windows.finish()
        }
      }
      // With no preview available, a quiet turn can run into the next
      // player. Close it after a sustained pause in BOTH detectors.
      if (!window && this.filterEffects && !this.first && this.position >= this.predicateUntil && speechProbability < .15 &&
          this.position - Math.max(this.primaryEnd, this.lastSecondary) === STEP_SAMPLES * 20 &&
          this.frames.slice(-16).every(f => f.p < .20)) {
        window = this.windows.finish()
      }
      if (this.filterEffects && window) {
        if (!inConversation && (window.speechSeconds < .256 || this.confirmedEnd <= window.startSample)) {
          // A distant response after a pause may miss the initial gate.
          // Ask the optional second pass only for a dual-detector peak
          // close to an established conversation. Do not extend the call.
          if (window.final && !this.first && this.position - this.lastVoice <= 12 * 16000 &&
              this.lastSecondary >= window.startSample && window.audio.length <= 4 * 16000 &&
              window.speechSeconds >= .192 && this.frames.slice(-125)
              .filter(f => f.end > window!.startSample && f.p >= .50).length >= 6) {
            this.delivery.recover?.(window.audio, { ...this.evidence(window), recoveryOnly: true })
          }
          continue
        }
      }
      if (window?.final) this.finish(window)
      else if (window) void this.preview(window)
      else if (packetEnd && !ready && this.filterEffects && !this.first &&
          start + STEP_SAMPLES >= frame.length && (inConversation || this.position - this.confirmedEnd < 16000)) {
        this.retryTail(this.position, performance.now() + 950)
      }
    }
  }

  // The last audio frame can arrive while the preceding preview is in flight.
  // Service only the newest tail, within budget and while this session is live.
  private retryTail(end: number, deadline: number): void {
    const now = performance.now()
    const delay = Math.max(65, this.nextPreviewAt - now)
    if (now + delay > deadline) return
    this.tailTimer = setTimeout(() => {
      this.tailTimer = undefined
      if (this.position !== end || performance.now() > deadline) return
      if (this.previewing || performance.now() < this.nextPreviewAt || !this.delivery.canPreview()) {
        this.retryTail(end, deadline)
        return
      }
      const tail = this.windows.packetPreview()
      if (tail) void this.preview(tail)
    }, delay)
  }

  // A low-level remote microphone may never trigger the main VAD after
  // the foreground drops out. Keep less than three seconds of real PCM.
  // This can only request an independent recheck, never open a main cue.
  private followQuiet(frame: Float32Array, p: number, supported: boolean): void {
    if (frame.length !== STEP_SAMPLES) { this.quietFrames = []; return }
    this.quietFrames.push({ audio: frame.slice(), p, supported })
    if (this.quietFrames.length > 88) this.quietFrames.shift()
    const frames = this.quietFrames
    if (frames.length < 38 || (frames.length < 88 && !frames.slice(-6).every(f => f.p < .07))) return
    const voiced = frames.filter(f => f.supported && f.p >= .10)
    if (voiced.length < 16 || voiced.filter(f => f.p >= .19).length < 5 ||
        frames.filter(f => f.p >= .50).length >= 12) return
    const audio = new Float32Array(frames.length * STEP_SAMPLES)
    frames.forEach((f,i) => audio.set(f.audio,i * STEP_SAMPLES))
    this.delivery.recover?.(audio, {
      segment: this.name + ':quiet', liveDialogue:true, guided:true, recoveryOnly:true,
      captureStartSample:this.position - audio.length, captureEndSample:this.position,
      speechSeconds:voiced.length * STEP_SAMPLES / 16000, speechEndSample:audio.length
    })
    this.quietFrames = []
    this.nextQuietCheck = this.position + 16000
  }

  private async preview(window: SpeechWindow): Promise<void> {
    this.previewSent = true
    this.previewing = true
    try {
      const result = await this.delivery.preview(window.audio, this.evidence(window))
      // The dual-detector shortcut must not outrun an explicit long
      // pause from STT. Late previews cannot extend a subsequent turn.
      if (result && window.lastSpeechSample > this.lastVoice) {
        const pause = result.guide?.pauseSamples ?? 0
        this.predicateUntil = pause >= 1.4 * 16000 ? window.lastSpeechSample + pause : 0
      }
      if (this.first && result) this.waitingForTail = /(?:から|でも|とか|という|ので|けど|を|に|が|は)[。、！？!?\s]*$/u.test(result.sourceText.trim())
      const ended = result && this.windows.hint(result.sourceText, window.utteranceId, window.id, window.sampleCount, result.guide)
      if (ended) this.finish(ended)
      else this.nextPreviewAt = performance.now() + await this.delivery.previewDelay()
    } catch {
      // A closed session can refuse an optional preview.
    } finally {
      this.previewing = false
    }
  }

  private finish(window: SpeechWindow): void {
    this.first = false
    this.predicateUntil = 0
    this.lastVoice = window.lastSpeechSample
    const evidence = this.evidence(window)
    if (this.filterEffects) {
      evidence.speakerRegion = voiceRegion(this.frames, window.startSample, window.endSample) ?? null
    }
    this.delivery.final(window.audio, evidence)
  }

  private evidence(window: SpeechWindow): SpeechEvidence {
    return {
      guided: true,
      ...(this.filterEffects && { liveDialogue: true as const, ...(this.first && { opening: true as const }) }),
      segment: `${this.name}:${window.id}`,
      speechSeconds: window.speechSeconds,
      speechEndSample: window.lastSpeechSample - window.startSample,
      captureStartSample: window.startSample,
      captureEndSample: window.endSample,
      continuationExpected: window.final && !window.utteranceEnd
    }
  }
}
