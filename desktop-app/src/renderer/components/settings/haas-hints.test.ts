import { expect, it } from 'vitest'
import { modelLanguage, type ModelStatus } from '../../../model-catalog'
import { assignedHaasHints } from './haas-hints'

const status: ModelStatus = { active: { ja: 'haas8' }, supported: ['haas5', 'haas8'], installed: ['haas8'] }
const library = { status, offline: false, pending: false, pausing: false }

function hints(changes: Partial<ModelStatus>) {
  return assignedHaasHints('ja', { ...library, status: { ...status, ...changes } }, false)
}

it('requires the exact saved Haas variant even if automatic Japanese routing can use another one', () => {
  expect(hints({ installed: ['haas5'], windowsJapanese: 'haas-ja-fast' })).toBe('hidden')
  expect(hints({ installed: [] })).toBe('hidden')
  expect(hints({ supported: ['haas5'] })).toBe('hidden')
  expect(hints({ invalidSelections: ['ja'] })).toBe('hidden')
  expect(hints({ failure: 'haas8' })).toBe('hidden')
})

it('leaves managed, automatic and other language or model choices alone', () => {
  expect(hints({ speechLocked: true })).toBe('hidden')
  expect(hints({ active: {} })).toBe('hidden')
  expect(hints({ active: { ja: 'qasr' }, supported: ['qasr'], installed: ['qasr'] })).toBe('hidden')
  for (const source of ['auto', 'ko', 'en', 'zh', 'yue']) {
    expect(assignedHaasHints(modelLanguage(source), library, false)).toBe('hidden')
  }
})

it('keeps a cached choice read-only during capture, transfers or a failed status poll', () => {
  expect(assignedHaasHints('ja', { ...library, status: undefined }, false)).toBe('hidden')
  expect(assignedHaasHints('ja', library, true)).toBe('disabled')
  for (const flag of ['offline', 'pending', 'pausing'] as const) {
    expect(assignedHaasHints('ja', { ...library, [flag]: true }, false)).toBe('disabled')
  }
  expect(hints({ busy: 'haas8' })).toBe('disabled')
})

it('allows both installed variants and ignores unrelated failures', () => {
  expect(assignedHaasHints(modelLanguage('ja-JP'), library, false)).toBe('enabled')
  expect(hints({ active: { ja: 'haas5' }, installed: ['haas5'], failure: 'plamo' })).toBe('enabled')
})
