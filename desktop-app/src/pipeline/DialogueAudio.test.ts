import { expect, it } from 'vitest'
import { hasLocalOverlap } from './DialogueAudio'

it('finds a quiet short second track inside a much longer foreground', () => {
  const first = Float32Array.from({length:64000}, (_,i) => .2*Math.sin(i*.09))
  const other = Float32Array.from(first, (_,i) => i < 6400 ? .04*Math.sin(i*.21) : 0)
  expect(hasLocalOverlap(first,other)).toBe(true)
  expect(hasLocalOverlap(other,first)).toBe(true)
  expect(hasLocalOverlap(first,first.map(x => -.2*x))).toBe(false)
  expect(hasLocalOverlap(first,other.map((x,i) => i < 3200 ? x : 0))).toBe(false)
  expect(hasLocalOverlap(first,new Float32Array(first.length))).toBe(false)
})
