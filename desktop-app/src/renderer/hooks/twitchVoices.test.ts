import { expect, it, vi } from 'vitest'
import { TwitchVoices, voiceRegion } from './twitchVoices'

it('cannot start speech from legacy music alone and closes after the last strong voice', async () => {
  const model = { process: vi.fn(async () => ({ isSpeech: .76, notSpeech: .24 })), release: vi.fn(async () => {}), reset_state: vi.fn() }
  const vad = new TwitchVoices(model)
  const frame = new Float32Array(512)
  const send = async (p: number, n: number) => {
    let result = 0
    for (let i = 0; i < n; i++) {
      result = vad.score(frame, p)
      await new Promise(resolve => setImmediate(resolve))
    }
    return result
  }
  expect(await send(.02, 12)).toBe(.02)
  expect(await send(.86, 10)).toBe(.86)
  expect(await send(.02, 8)).toBe(.32)
  expect(await send(.02, 135)).toBe(.02)
  vad.stop()
  vad.stop()
  expect(model.release).toHaveBeenCalledOnce()
})
it('trims music on both ends and withholds a label for two comparable speech runs', () => {
  const span = (start: number, count: number) => Array.from({length: count}, (_,i) => ({end: start + 512 * (1+i), p: .9}))
  const a = span(10240, 32), b = span(40000, 29)
  expect(voiceRegion(a, 1024, 64000)).toEqual([7680, 27136])
  expect(voiceRegion([...a, ...b], 1024, 64000)).toBeUndefined()
  expect(voiceRegion(b, 1024, 30000)).toBeUndefined()
})

it('adds enough context to match a short reply without borrowing the next voice', () => {
  const samples = Array.from({length: 20}, (_,i) => ({end: 5120+(i+1)*512,p:.90}))
  const region = voiceRegion(samples, 0, 22000)!
  expect(region[1]-region[0]).toBeGreaterThanOrEqual(14400)
  expect(voiceRegion(samples.slice(0,12), 0, 22000)).toBeUndefined()
})

it('expires independent confirmation without authorizing legacy audio alone', async () => {
  const scores = [.7,.93,0,0,0,0]
  const model = {process: async () => ({isSpeech:scores.shift()!,notSpeech:0}), release: async () => {}, reset_state:vi.fn()}
  const vad = new TwitchVoices(model)
  for(let i=0;i<18;i++){
    expect(vad.score(new Float32Array(512),.03)).toBe(.03)
    await new Promise(resolve => setImmediate(resolve))
    if (i===5) expect(vad.supported).toBe(true)
  }
  expect(vad.supported).toBe(false)
  vad.stop()
})

it('does not assign the strongest voice to both sides of a hand-off', () => {
  const burst = (from:number,count:number) => Array.from({length:count},(_,i)=>({end:(from+i+1)*512,p:.98}))
  expect(voiceRegion([...burst(1,40),...burst(52,17)],0,64000)).toBeUndefined()
  expect(voiceRegion([...burst(1,40),...burst(52,4)],0,64000)).toBeDefined()
})

it('extends an edge-clipped 896 ms region only inside its own cue',()=>{
  const frames=Array.from({length:22},(_,i)=>({end:(i+1)*512,p:.9}))
  expect(voiceRegion(frames,0,18000)).toEqual([0,14400])
  expect(voiceRegion(frames,0,14000)).toEqual([0,14000])
  expect(voiceRegion(frames.map(f=>({...f,end:f.end+6736})),0,18000)).toEqual([3600,18000])
})

it('keeps each dispatched block private while input frames are reused', async () => {
  const blocks: Float32Array[] = []
  const model = {
    process: async (audio: Float32Array) => {
      blocks.push(audio)
      return { isSpeech: .8, notSpeech: .2 }
    },
    release: async () => {}, reset_state: vi.fn()
  }
  const vad = new TwitchVoices(model)
  const frame = new Float32Array(512)
  for (let i = 1; i <= 6; i++) vad.score(frame.fill(i), .9)
  expect(blocks).toHaveLength(1)
  await new Promise(resolve => setImmediate(resolve))
  for (let i = 7; i <= 9; i++) vad.score(frame.fill(i), .9)
  frame.fill(-1)
  expect(blocks).toHaveLength(2)
  expect(blocks[0].every((v, i) => v === 1 + Math.floor(i / 512))).toBe(true)
  expect(blocks[1].every((v, i) => v === 7 + Math.floor(i / 512))).toBe(true)
  vad.stop()
})
