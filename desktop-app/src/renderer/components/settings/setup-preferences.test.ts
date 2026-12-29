import { expect, it, vi } from 'vitest'
import { persistSetup, readSetup } from './setup-preferences'

it('only releases pending shortcuts after positive setup confirmation', async () => {
  const api = { quickStartIsCompleted: vi.fn().mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce(false).mockResolvedValueOnce(true) }
  await expect(readSetup(api)).resolves.toBe('error')
  await expect(readSetup(api)).resolves.toBe('required')
  await expect(readSetup(api)).resolves.toBe('done')
})

it('completes setup and saves only edited preferences in one call', async () => {
  const api = { saveSettings: vi.fn().mockResolvedValue(undefined), quickStartSkip: vi.fn() }
  await persistSetup(api, { sourceLanguage: 'ja', engineMode: 'offline-hymt3' })
  expect(api.saveSettings).toHaveBeenCalledExactlyOnceWith({
    sourceLanguage: 'ja', translationEngine: 'offline-hymt3', hasCompletedSetup: true
  })
  expect(api.quickStartSkip).not.toHaveBeenCalled()
  await persistSetup(api, {})
  expect(api.saveSettings).toHaveBeenLastCalledWith({ hasCompletedSetup: true })
})

it('does not hide a failed save and never replays it when the user chooses later', async () => {
  const api = { saveSettings: vi.fn().mockRejectedValue(new Error('write failed')),
    quickStartSkip: vi.fn().mockResolvedValueOnce({ success: false }).mockResolvedValueOnce({ success: true }) }
  await expect(persistSetup(api, { targetLanguage: 'yue' })).rejects.toThrow('write failed')
  expect(api.quickStartSkip).not.toHaveBeenCalled()
  await expect(persistSetup(api, undefined)).rejects.toThrow('Setup incomplete')
  await persistSetup(api, undefined)
  expect(api.saveSettings).toHaveBeenCalledTimes(1)
  expect(api.quickStartSkip).toHaveBeenCalledTimes(2)
})
