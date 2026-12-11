import { expect, it, vi } from 'vitest'
import type { SpeechEvidence } from '../../engines/types'
import { GUIDED_PREVIEW_INTERVAL_MS, GuidedCapture, guidedPreviewSeconds, type GuidedDelivery } from './guidedCapture'

const RATE = 16000
/** MicVAD's legacy model reports one probability per 96 ms. */
const FRAME = 1536
const VOICE = 0.9
const QUIET = 0.01
const WAIT = { sourceText: '今日は買い物に行きました', guide: { pauseSamples: 8000 } }

/** Hears numbered samples, so that every delivered sample tells its own position. */
function capture(overrides: Partial<GuidedDelivery> = {}) {
  const finals: Array<{ audio: Float32Array; evidence: SpeechEvidence }> = []
  const preview = vi.fn<GuidedDelivery['preview']>(async () => WAIT)
  const guided = new GuidedCapture({
    preview, canPreview: () => true, previewDelay: async () => 0,
    final: (audio, evidence) => { finals.push({ audio, evidence }) }, ...overrides
  }, 0.5)
  let clock = 0
  const hear = async (seconds: number, probability: number): Promise<void> => {
    for (const until = clock + seconds * RATE; clock < until; clock += FRAME) {
      guided.push(Float32Array.from({ length: FRAME }, (_, i) => clock + i), probability)
      await new Promise(resolve => setImmediate(resolve))
    }
  }
  return { finals, preview, hear }
}

it('ends a caption where the recognized words do and opens the next one with the rest', async () => {
  const { finals, preview, hear } = capture()
  let end = 0
  preview.mockResolvedValueOnce(WAIT).mockImplementationOnce(async (_audio, evidence) => {
    end = evidence.captureEndSample! - 3000
    return { ...WAIT, guide: { ...WAIT.guide, endSample: end } }
  })

  await hear(1, QUIET)
  await hear(2.5, VOICE)

  expect(finals).toHaveLength(1)
  const [{ audio, evidence }] = finals
  expect(evidence).toMatchObject({ guided: true, captureEndSample: end, continuationExpected: true })
  expect([audio[0], audio[audio.length - 1]]).toEqual([evidence.captureStartSample, end - 1])
  const next = preview.mock.calls[2][1]
  expect(next.captureStartSample).toBe(end)
  expect(next.segment).not.toBe(evidence.segment)
})

it('ends a caption after the pause that the recognized words ask for', async () => {
  const { finals, hear } = capture()
  await hear(1.5, VOICE)
  await hear(0.4, QUIET)
  expect(finals).toHaveLength(0)
  await hear(0.3, QUIET)
  expect(finals).toHaveLength(1)
  expect(finals[0].evidence.continuationExpected).toBe(false)
})

it('previews one window at a time, and none while finished captions keep the recognizer busy', async () => {
  const pending = vi.fn(() => new Promise<never>(() => {}))
  const waiting = capture({ preview: pending })
  const busy = capture({ canPreview: () => false })
  await Promise.all([waiting.hear(2, VOICE), busy.hear(2, VOICE)])
  expect(pending).toHaveBeenCalledOnce()
  expect(busy.preview).not.toHaveBeenCalled()
})

it('waits as long as the app asks before the next preview', async () => {
  const { preview, hear } = capture({ previewDelay: async () => 60_000 })
  await hear(3, VOICE)
  expect(preview).toHaveBeenCalledOnce()
})

it('still delivers speech when previews fail', async () => {
  const { finals, preview, hear } = capture()
  preview.mockRejectedValue(new Error('The session closed.'))
  await hear(2, VOICE)
  await hear(2, QUIET)
  expect(preview.mock.calls.length).toBeGreaterThan(1)
  expect(finals).toHaveLength(1)
})

it('refreshes the spoken words every 300 ms however slow the update interval setting is', () => {
  expect(guidedPreviewSeconds(800)).toBe(GUIDED_PREVIEW_INTERVAL_MS / 1000)
  expect(guidedPreviewSeconds(3000)).toBe(0.3)
})
