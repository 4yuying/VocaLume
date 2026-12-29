import { afterEach, expect, it, vi } from 'vitest'

const captureDefaults = vi.hoisted(() => vi.fn())
vi.mock('electron-store', () => ({
  default: class {
    constructor(options: { defaults: unknown }) { captureDefaults(options.defaults) }
  }
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
  captureDefaults.mockClear()
})

it.each([
  { args: [], sourceLanguage: 'auto', targetLanguage: 'en', translationEngine: 'auto' },
  { args: ['--jtl-companion'], sourceLanguage: 'ja', targetLanguage: 'zh', translationEngine: 'offline-plamo3' }
])('keeps Quick Start pending on first launch with $args', async ({ args, ...defaults }) => {
  vi.stubGlobal('process', Object.create(process, { argv: { value: ['VocaLume', ...args] } }))
  await import('./store')
  expect(captureDefaults).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    ...defaults, hasCompletedSetup: false, isFirstRun: true, speechSelections: {}
  }))
})
