export class PcmRing {
  constructor(capacity: number)
  readonly capacity: number
  readonly length: number
  clear(): void
  push(samples: Float32Array): void
  snapshot(count?: number): Float32Array<ArrayBuffer>
}

/** Sound of the open caption so far, or of a finished one. Positions count 16 kHz samples. */
export interface SpeechWindow {
  id: number
  utteranceId: number
  utteranceEnd: boolean
  final: boolean
  audio: Float32Array<ArrayBuffer>
  speechSeconds: number
  sampleCount: number
  startSample: number
  endSample: number
  lastSpeechSample: number
}

export class SpeechWindows {
  constructor(options?: { shortCues?: boolean })
  push(frame: Float32Array, probability: number, interval?: number, previewAllowed?: boolean, opening?: boolean): SpeechWindow | null
  packetPreview(): SpeechWindow | null
  finish(): SpeechWindow | null
  hint(text: string, utteranceId: number, id?: number, sampleCount?: number, guide?: { endSample?: number; pauseSamples: number; closedTurn?: true; replyEndSample?: number }): SpeechWindow | undefined
}
