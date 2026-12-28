import { afterEach, describe, expect, it, vi } from 'vitest'

const slots = vi.hoisted(() => ({ calls: [] as Array<{ initial: unknown; set: ReturnType<typeof vi.fn> }>, effects: [] as Array<() => void> }))
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useState: (initial: unknown) => {
    const slot = { initial, set: vi.fn() }
    slots.calls.push(slot)
    return [initial, slot.set]
  },
  useEffect: (effect: () => void) => { slots.effects.push(effect) }
}))
import { useSubtitleSettings } from './useSubtitleSettings'

afterEach(() => { slots.calls.length = 0; slots.effects.length = 0; vi.unstubAllGlobals() })

describe('subtitle settings saved before the extension-style options', () => {
  it('keep the outline on and send every appearance field', async () => {
    const saveSubtitleSettings = vi.fn()
    const old = { fontSize: 30, sourceTextColor: '#f0f0f0', translatedTextColor: '#93c5fd', backgroundOpacity: 78, position: 'bottom' }
    vi.stubGlobal('navigator', { userAgent: 'Macintosh' })
    vi.stubGlobal('window', { api: { saveSubtitleSettings, getSettings: async () => ({ subtitleSettings: old }) } })
    const state = useSubtitleSettings()
    slots.effects.forEach(effect => effect())
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(state.showOutline).toBe(true)
    const setShowOutline = slots.calls.find(slot => slot.set === state.setShowOutline)!.set
    expect(setShowOutline).toHaveBeenCalledWith(true)

    state.pushSubtitleSettings({ fontSize: 24 })
    expect(saveSubtitleSettings).toHaveBeenCalledWith(expect.objectContaining({
      fontSize: 24, showOutline: true, outlineColor: '#000000', outlineWidth: 1, backgroundColor: '#000000', captionOpacity: 100
    }))
  })
})

it('loads source and translation fonts independently and round trips a user choice', async () => {
  const saveSubtitleSettings = vi.fn()
  const sub = {sourceFont: 'serif', translatedFont: 'local:楷體'}
  vi.stubGlobal('navigator', {userAgent: 'Macintosh'})
  vi.stubGlobal('window', {api: {saveSubtitleSettings, getSettings: async () => ({subtitleSettings: sub})}})
  const state = useSubtitleSettings()
  slots.effects.forEach(effect => effect())
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(state.setSourceFont).toHaveBeenCalledWith('serif')
  expect(state.setTranslatedFont).toHaveBeenCalledWith('local:楷體')
  state.pushSubtitleSettings(sub)
  expect(saveSubtitleSettings).toHaveBeenCalledWith(expect.objectContaining(sub))
})
