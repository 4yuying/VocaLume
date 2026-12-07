import { expect, it } from 'vitest'
import { pressureEscalation, type PerformanceState } from './performance-state'

const state = (speculativeTranslationPaused: boolean, previewsPaused: boolean): PerformanceState =>
  ({ speculativeTranslationPaused, previewsPaused }) as PerformanceState

it('fires on entering warning and again on rising to critical, not while staying', () => {
  const escalated = pressureEscalation()
  const seen = [state(true, false), state(true, false), state(true, true), state(true, true), state(true, false), state(true, true)]
    .map(escalated)
  expect(seen).toEqual([true, false, true, false, false, true])
})
