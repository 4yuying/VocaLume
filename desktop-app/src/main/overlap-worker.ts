// The main subtitle path never waits for separation. Keep ONNX allocations
// and the synchronous native CPU work in a disposable utility process.
import { cutSpeech, isolatedTurn, hasLocalOverlap, maskSpill, quietAnswer, speechCuts, type SeparatedAudio } from '../pipeline/DialogueAudio'
import { join } from 'node:path'
import type { InferenceSession, Tensor as OrtTensor } from 'onnxruntime-node'

const port = process.parentPort!
let session: InferenceSession | undefined
let detector: InferenceSession | undefined

// The recurrent state belongs to one track of one window. Carrying it over
// from the other track makes a loud speaker look like two voices.
async function activity(samples: Float32Array, vad: InferenceSession): Promise<number[]> {
  const { Tensor } = await import('onnxruntime-node')
  const rate = new Tensor('int64', [16000n])
  let state: OrtTensor = new Tensor('float32', new Float32Array(256), [2, 1, 128])
  const result: number[] = []
  try {
    for (let i = 0; i < samples.length; i += 512) {
      const input = new Tensor('float32', samples.subarray(i, i + 512), [1, 512])
      const output = await vad.run({ input, state, sr: rate }).finally(() => input.dispose())
      state.dispose()
      state = output.stateN
      try {
        if (state.type !== 'float32') throw new Error('Unexpected VAD state')
        result.push(Number(output.output.data[0]))
      } finally { output.output.dispose() }
    }
    return result
  } finally {
    rate.dispose()
    state.dispose()
  }
}
port.on('message', async ({ data }: { data: { type: string; id: number; options: Float32Array } }) => {
  try {
    const ort = await import('onnxruntime-node')
    if (data.type === 'init') {
      session = await ort.InferenceSession.create(join(process.resourcesPath, 'overlap', 'convtasnet_sepnoisy_16k.onnx'), {
        // Avoid retaining the peak convolution workspace between sparse
        // turns on unified-memory Macs. Keep the OS pause policy intact.
        enableCpuMemArena: false, enableMemPattern: false, graphOptimizationLevel: 'basic', intraOpNumThreads: 2, interOpNumThreads: 1, executionProviders: ['cpu']
      })
      detector = await ort.InferenceSession.create(join(process.resourcesPath, 'app.asar.unpacked',
        'out/renderer/vad/silero_vad_v5.onnx'), {
        enableCpuMemArena: false, enableMemPattern: false, intraOpNumThreads: 1, interOpNumThreads: 1, executionProviders: ['cpu']
      })
      port.postMessage({ type: 'ready' })
      return
    }
    if (!session || !detector || data.type !== 'transcribe' || data.options.length !== 64000) throw new Error('Invalid separation window')
    const input = new ort.Tensor('float32', data.options, [1, 64000])
    const output = (await session.run({ mixture: input }).finally(() => input.dispose())).sources
    let a: Float32Array, b: Float32Array
    try {
      if (output.dims.join() !== '1,2,64000' || output.type !== 'float32') throw new Error('Invalid channels')
      const audio = output.data as Float32Array
      a = audio.slice(0, 64000)
      b = audio.slice(64000)
    } finally { output.dispose() }
    let overlap = 0, left = 0, right = 0, peakA = 0, peakB = 0
    for (let i = 0; i < a.length; i += 320) {
      let x = 0, y = 0
      for (let k = i; k < i + 320; k++) {
        x += a[k] ** 2
        y += b[k] ** 2
        peakA = Math.max(peakA, Math.abs(a[k]))
        peakB = Math.max(peakB, Math.abs(b[k]))
      }
      left += x
      right += y
      if (Math.min(x, y) > Math.max(.001, Math.max(x, y) * .02)) overlap++
    }
    // Remote chat can be 14–18 dB below the foreground. Only open
    // that range when both tracks also show sustained concurrent voice.
    const weak = Math.min(left, right) <= .04 * Math.max(left, right)
    const strong = Math.max(left, right)
    const faint = Math.min(left, right)
    const both = Number.isFinite(peakA + peakB) && Math.min(peakA, peakB) > .01 &&
      ((overlap >= 10 && faint > .015 * strong) ||
        (weak && faint > .003 * strong && hasLocalOverlap(a,b)))
    // Both channel buffers are private copies. Scale in place and avoid
    // retaining another pair of 4 s buffers through both VAD runs.
    const normalize = (x: Float32Array, peak: number) => {
      const scale = Math.min(weak ? 12 : 10, .90 / peak)
      for (let i = 0; i < x.length; i++) x[i] *= scale
      return x
    }
    const result: SeparatedAudio = { tracks:null, cuts:[], original:[] }
    // A short radio reply in otherwise quiet frames need not have the
    // energy of four seconds of commentary. The tracks alone never
    // authorize publishing it. Only pass a bounded cut for rechecking.
    const inspectQuiet = weak && faint > .0005 * strong && Math.min(peakA, peakB) > .016
    if (both || inspectQuiet) {
      const tracks: [Float32Array, Float32Array] = [normalize(a, peakA), normalize(b, peakB)]
      const first = await activity(tracks[0], detector)
      if (first.filter(p => p > .35).length >= 8) {
        const other = await activity(tracks[1], detector)
        const simultaneous = first.filter((p, i) => p > .25 && other[i] > .25).length
        if (weak) {
          if (both && simultaneous >= 8 && [first, other].every(ps =>
            ps.filter(p => p > .45).length >= 13 && ps.some(p => p > .75))) result.tracks = tracks
        } else if (other.filter(p => p > .35).length >= 8 && simultaneous >= 4) result.tracks = tracks
        if (!result.tracks && (inspectQuiet || (!weak && simultaneous >= 2))) {
          const i = left < right ? 0 : 1
          const cut = quietAnswer(tracks[i], tracks[1-i], i ? other : first, i ? first : other)
          if (cut) result.quiet = { audio: cutSpeech(tracks[i], cut).slice(), stop: cut.stop }
          // During a hand-off, the shorter utterance can also have the
          // higher energy. Keep at most one independently voiced clip.
          else if (!weak) {
            const otherCut = quietAnswer(tracks[1-i], tracks[i], i ? first : other, i ? other : first)
            if (otherCut) result.quiet = { audio: cutSpeech(tracks[1-i], otherCut).slice(), stop: otherCut.stop }
          }
        }
        if (result.tracks) {
          result.cuts = [speechCuts(first), speechCuts(other)]
          tracks.forEach((track, index) => maskSpill(track, result.cuts[index]))
        }
      }
    }
    // A quiet interjection may be visible only on the original mix,
    // particularly if separation has assigned both voices to one output.
    const original = speechCuts(await activity(data.options, detector))
    if (original.length >= 2 || (original.length === 1 && !result.tracks && !result.quiet &&
        isolatedTurn(original[0], data.options.length))) result.original = original
    port.postMessage({ type:'result', id:data.id, result:result.tracks || result.quiet || result.original.length ? result : null })
  } catch {
    port.postMessage({ type: data.type === 'init' ? 'fatal' : 'error', id: data.id, message: 'Optional separation unavailable' })
  }
})
