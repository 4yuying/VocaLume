import { expect, it, vi } from 'vitest'
import type { SpeechEvidence } from '../../engines/types'
import { GuidedCapture, type GuidedDelivery } from './guidedCapture'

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

it('rejects a brief isolated effect and retains a sustained voice with its original clock', () => {
  const final = vi.fn()
  const guided = new GuidedCapture({
    preview: async () => null, canPreview: () => false, previewDelay: async () => 0, final
  }, .8, true)
  const feed = (frames: number, p: number) => {
    for (let i = 0; i < frames; i++) guided.push(new Float32Array(512), p)
  }
  feed(6, .94)
  feed(50, .01)
  expect(final).not.toHaveBeenCalled()
  feed(29, .84)
  feed(52, .01)
  expect(final).toHaveBeenCalledOnce()
  expect(final.mock.calls[0][1].captureStartSample).toBeGreaterThan(6 * 512)
})

it('does not let the radio detector open a game sound, then closes the first clear pause', () => {
  const final = vi.fn()
  const guided = new GuidedCapture({
    preview: async () => null, canPreview: () => false, previewDelay: async () => 0, final
  }, .8, true)
  const feed = (n: number, primary: number) => {
    for (let i = 0; i < n; i++) guided.push(new Float32Array(512), Math.max(.32, primary), primary)
  }
  feed(9, .88)
  feed(57, .05)
  expect(final).not.toHaveBeenCalled()
  feed(16, .85)
  feed(18, .01)
  expect(final).not.toHaveBeenCalled()
  feed(1, .01)
  expect(final).toHaveBeenCalledOnce()
  expect(final.mock.calls[0][1].captureEndSample).toBe(101 * 512)
  feed(12, .8)
  feed(60, .01)
  expect(final).toHaveBeenCalledOnce() // Still reporting ongoing radio speech.
})

it('retains alternating low and high bursts in a real conversation', () => {
  const final = vi.fn()
  const guided = new GuidedCapture({
    preview: async () => null, canPreview: () => false, previewDelay: async () => 0, final
  }, .8, true)
  for (let i=0; i<32; i++) guided.push(new Float32Array(512), i%3 ? .87 : .21)
  for (let i=0; i<55; i++) guided.push(new Float32Array(512), .01)
  expect(final).toHaveBeenCalledOnce()
})

it('uses the independent detector only for a recent high-confidence short reply', () => {
  for (const accepted of [false,true]) {
    const final = vi.fn()
    const capture = new GuidedCapture({
      preview: async () => null, canPreview: () => false, previewDelay: async () => 0, final
    }, .8, true)
    const frames = [...Array(30).fill(.01),.71,.91,.95,.89,.61,.56,.56,.57,.38,...Array(48).fill(.01)]
    frames.forEach((p,i) => capture.push(new Float32Array(512),p,p,accepted && i >= 38 && i <= 41))
    expect(final).toHaveBeenCalledTimes(accepted ? 1 : 0)
  }
})

it('rechecks a distant short turn only with both detectors after a real conversation', () => {
  for (const supported of [false, true]) {
    const recover = vi.fn(), final = vi.fn()
    const capture = new GuidedCapture({
      preview: async () => null, canPreview: () => false, previewDelay: async () => 0, final, recover
    }, .8, true)
    const send = (n: number, p: number, radio = false) => {
      for (let i=0;i<n;i++) capture.push(new Float32Array(512), p, p, radio)
    }
    send(40, .98)
    send(165, .02)
    send(7, .76, supported)
    send(55, .02)
    expect(final).toHaveBeenCalledOnce()
    expect(recover).toHaveBeenCalledTimes(supported ? 1 : 0)
    if (supported) expect(recover.mock.calls[0][1].recoveryOnly).toBe(true)
  }
})

it('keeps a new exclamation out of a sustained first cue after a clear pause', () => {
  const final = vi.fn()
  const capture = new GuidedCapture({
    preview: async () => null, canPreview: () => false, previewDelay: async () => 0, final
  }, .8, true)
  const feed = (n: number, p: number) => {
    for (let i=0;i<n;i++) capture.push(new Float32Array(512),p,p)
  }
  feed(32,.92)
  feed(9,.02)
  expect(final).not.toHaveBeenCalled()
  feed(1,.02)
  expect(final).toHaveBeenCalledOnce()
  expect(final.mock.calls[0][1].captureEndSample).toBe(42*512)
})

it('allows delayed confirmation of sustained distant speech after an intro but not music alone', () => {
  for (const support of [true,false]) {
    const final = vi.fn()
    const capture = new GuidedCapture({
      preview: async () => null, canPreview: () => false, previewDelay: async () => 0, final
    }, .8, true)
    const send = (frames: number, p: number, secondary = false) => {
      for(let i=0;i<frames;i++) capture.push(new Float32Array(512),p,p,secondary)
    }
    send(81,.1)
    send(4,.68)
    send(26,.54)
    send(12,.06)
    send(4,.06,support)
    send(50,.03)
    expect(final).toHaveBeenCalledTimes(support ? 1 : 0)
  }
})

it('can request bounded verification of sustained dual-detector remote speech, but never for background alone', () => {
  for (const supported of [true,false]) {
    const recover=vi.fn(),final=vi.fn()
    const c=new GuidedCapture({preview:async()=>null,canPreview:()=>false,previewDelay:async()=>0,final,recover},.8,true)
    const frame = new Float32Array(512).fill(.04)
    for(let i=0;i<35;i++)c.push(frame,.9,.9,true)
    for(let i=0;i<180;i++)c.push(frame,0,0,false)
    expect(final).toHaveBeenCalledOnce()
    for(let i=0;i<44;i++)c.push(frame,.21,.21,supported)
    for(let i=0;i<12;i++)c.push(frame,0,0,false)
    expect(final).toHaveBeenCalledOnce()
    expect(recover).toHaveBeenCalledTimes(supported?1:0)
    if (supported) {
      expect(recover.mock.calls[0][1].recoveryOnly).toBe(true)
      expect(recover.mock.calls[0][0].length).toBeLessThan(48000)
    }
  }
})

it('opens speech before the first final only after sustained agreement under game noise', () => {
  for(const type of ['both','background','weak','noRadio']) {
    const final=vi.fn()
    const c=new GuidedCapture({preview:async()=>null,canPreview:()=>false,previewDelay:async()=>0,final},.8,true)
    const frame=new Float32Array(512).fill(.05)
    for (let i=0;i<42;i++) {
      const p=type==='background'?.025:type==='weak'?.15:i%6===1?.46:i%4===0?.34:.18
      c.push(frame,p,p,type!=='noRadio')
    }
    for (let i=0;i<50;i++) c.push(frame,.01,.01,false)
    expect(final).toHaveBeenCalledTimes(type==='both'?1:0)
    if (type==='both') {
      expect(final.mock.calls[0][1].speakerRegion).toBeNull()
      expect(final.mock.calls[0][1].speechSeconds).toBeGreaterThan(1)
    }
  }
})

it('rechecks only fresh packet audio after a busy preview, without synthesizing silence', async () => {
  vi.useFakeTimers()
  try {
    const available = { value: false }
    const preview=vi.fn<GuidedDelivery['preview']>(async()=>null)
    const final=vi.fn()
    const c=new GuidedCapture({preview,canPreview:()=>available.value,previewDelay:async()=>0,final},.8,true)
    const send=(frames:number,p:number)=>{
      for(let i=1;i<=frames;i++) c.push(new Float32Array(512),p,p,false,i===frames)
    }
    send(30,.95)
    send(50,0)
    expect(final).toHaveBeenCalledOnce()
    send(62,.95)
    await vi.advanceTimersByTimeAsync(70)
    expect(preview).not.toHaveBeenCalled()
    send(10,.95)
    available.value=true
    await vi.advanceTimersByTimeAsync(1500)
    expect(preview).toHaveBeenCalledOnce()
    expect(preview.mock.calls[0][1].captureEndSample).toBe(152*512)
    expect(final).toHaveBeenCalledOnce()
    available.value=false
    send(22,.95)
    await vi.advanceTimersByTimeAsync(1200)
    available.value=true
    await vi.advanceTimersByTimeAsync(500)
    expect(preview).toHaveBeenCalledOnce()
  } finally { vi.useRealTimers() }
})

it('opens one clear microphone preview early without accelerating subsequent calls or bypassing admission', async () => {
  const roll = async (interval: number, admit: boolean) => {
    const at: number[] = []
    const session = new GuidedCapture({
      preview: async (_audio, evidence) => { at.push(evidence.captureEndSample!); return WAIT },
      canPreview: () => admit, previewDelay: async () => 0,
      final: () => { throw new Error('Should still be speaking') }
    }, interval)
    for (let i = 0; i < 52; i++) {
      session.push(new Float32Array(512), VOICE)
      await new Promise(resolve => setImmediate(resolve))
    }
    return at
  }
  const at = await roll(.8, true)
  expect(at).toHaveLength(2)
  expect(at[0]).toBeLessThan(.6 * RATE)
  expect(at[1] - at[0]).toBeGreaterThanOrEqual(.8 * RATE)
  expect(await roll(.8, false)).toEqual([])
  expect((await roll(1.2, true))[0]).toBeGreaterThanOrEqual(1.2 * RATE)
})
