import { SpeechWindows, type SpeechWindow } from '../../../../extension/streaming.mjs'
import type { SpeechEvidence, TranslationResult } from '../../engines/types'

/** The capture windows measure pauses in steps this long. */
const STEP_SAMPLES = 512
/** Word-aligned recognizers answer in about 100 ms, so the spoken words can
 * refresh this often; the preview budget still spaces out slow recognition. */
export const GUIDED_PREVIEW_INTERVAL_MS = 300

/** Seconds between live previews of a word-guided caption. */
export function guidedPreviewSeconds(settingMs: number): number {
  return Math.min(settingMs, GUIDED_PREVIEW_INTERVAL_MS) / 1000
}
let nextCapture = 0

export interface GuidedDelivery {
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
  // Upstream's quicker clause and breath cuts; the browser extension tunes its own.
  private readonly windows = new SpeechWindows({ shortCues: true, upstreamPauses: true })
  private readonly name = `guided-${++nextCapture}`
  private previewing = false
  private nextPreviewAt = 0

  constructor(private readonly delivery: GuidedDelivery, private readonly intervalSeconds: number) {}

  push(frame: Float32Array, speechProbability: number): void {
    for (let start = 0; start < frame.length; start += STEP_SAMPLES) {
      const ready = !this.previewing && performance.now() >= this.nextPreviewAt && this.delivery.canPreview()
      const window = this.windows.push(frame.subarray(start, start + STEP_SAMPLES), speechProbability, this.intervalSeconds, ready)
      if (window?.final) this.finish(window)
      else if (window) void this.preview(window)
    }
  }

  private async preview(window: SpeechWindow): Promise<void> {
    this.previewing = true
    try {
      const result = await this.delivery.preview(window.audio, this.evidence(window))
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
    this.delivery.final(window.audio, this.evidence(window))
  }

  private evidence(window: SpeechWindow): SpeechEvidence {
    return {
      guided: true,
      segment: `${this.name}:${window.id}`,
      speechSeconds: window.speechSeconds,
      speechEndSample: window.lastSpeechSample - window.startSample,
      captureStartSample: window.startSample,
      captureEndSample: window.endSample,
      continuationExpected: window.final && !window.utteranceEnd
    }
  }
}
