import { expect, it } from 'vitest'
import { isolatedTurn, hasLocalOverlap, quietAnswer } from './DialogueAudio'

it('finds a quiet short second track inside a much longer foreground', () => {
  const first = Float32Array.from({length:64000}, (_,i) => .2*Math.sin(i*.09))
  const other = Float32Array.from(first, (_,i) => i < 6400 ? .04*Math.sin(i*.21) : 0)
  expect(hasLocalOverlap(first,other)).toBe(true)
  expect(hasLocalOverlap(other,first)).toBe(true)
  expect(hasLocalOverlap(first,first.map(x => -.2*x))).toBe(false)
  expect(hasLocalOverlap(first,other.map((x,i) => i < 3200 ? x : 0))).toBe(false)
  expect(hasLocalOverlap(first,new Float32Array(first.length))).toBe(false)
})

it('checks quiet staggered answers without accepting hum, spill or low confidence activity', () => {
  const first = Float32Array.from({length:64000}, (_,i) => .3*Math.sin(i*.05))
  const voice = Float32Array.from(first, (_,i) => .02*Math.sin(i*.21))
  const lead = Array.from({length:125},(_,i)=>i<40 ? .94 : .01)
  const reply = lead.map((_,i)=>i>=36 && i<49 ? .98 : .02)
  expect(quietAnswer(voice,first,reply,lead)).toEqual({start:36*512,stop:49*512,voiced:13})
  expect(quietAnswer(first.map(x=>-.05*x),first,reply,lead)).toBeUndefined()
  expect(quietAnswer(voice,first,reply.map(x=>x*.8),lead)).toBeUndefined()
  expect(quietAnswer(voice,first,lead,lead)).toBeUndefined()
  expect(quietAnswer(voice,first,reply,lead.map(()=>0))).toBeUndefined()
})

it('requires dense interior speech for a standalone cut',()=>{
  const cut={start:8192,stop:20480,voiced:18}
  expect(isolatedTurn(cut,64000)).toBe(true)
  expect(isolatedTurn({...cut,start:0},64000)).toBe(false)
  expect(isolatedTurn({...cut,voiced:12},64000)).toBe(false)
  expect(isolatedTurn(cut,21504)).toBe(false)
})
