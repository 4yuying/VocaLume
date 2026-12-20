import { expect, it } from 'vitest'
import { isolatedExertion } from './ContinuousRecognition'

it('rejects isolated exertion only for unassigned dialogue audio', () => {
  const reply={speechSeconds:.25, guided:true as const, speakerRegion:null}
  expect(isolatedExertion('くっ!',reply)).toBe(true)
  expect(isolatedExertion('グッ！',reply)).toBe(true)
  expect(isolatedExertion('くっ、走れ！',reply)).toBe(false)
  expect(isolatedExertion('うん',reply)).toBe(false)
  expect(isolatedExertion('くっ！',{speechSeconds:.2})).toBe(false)
  expect(isolatedExertion('くっ！',{...reply,speakerRegion:[0,16000]})).toBe(false)
})
