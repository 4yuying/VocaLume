import { afterEach, describe, expect, it, vi } from 'vitest'

const slots = vi.hoisted(() => ({
  calls: [] as Array<{ initial: unknown; set: ReturnType<typeof vi.fn> }>,
  refs: [] as Array<{ current: unknown }>,
  effects: [] as Array<() => void | (() => void)>,
  stateIndex: 0, refIndex: 0, effectIndex: 0
}))
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useRef: (initial: unknown) => (slots.refs[slots.refIndex++] ??= { current: initial }),
  useState: (initial: unknown) => {
    const slot = slots.calls[slots.stateIndex++] ??= { initial, set: vi.fn() }
    const update = slot.set.mock.calls.at(-1)
    return [update ? update[0] : slot.initial, slot.set]
  },
  useEffect: (effect: () => void | (() => void)) => { slots.effects[slots.effectIndex++] = effect }
}))
import { useSubtitleSettings } from './useSubtitleSettings'

// The first render's save callback still sees the pre-load state after the IPC resolves.
function render() {
  slots.stateIndex = slots.refIndex = slots.effectIndex = 0
  return useSubtitleSettings()
}

afterEach(() => { slots.calls.length = slots.refs.length = slots.effects.length = 0; vi.unstubAllGlobals() })

it('keeps shortcut sizes through a late snapshot without echoing the change to the host', async () => {
  let notify!: (value: unknown) => void
  const unsubscribe = vi.fn()
  const saveSubtitleSettings = vi.fn()
  vi.stubGlobal('navigator', { userAgent: 'Macintosh' })
  vi.stubGlobal('window', { api: {
    getSettings: async () => ({ subtitleSettings: { fontSize: 30, sourceFont: 'serif' } }),
    onSubtitleSettingsChanged: (listener: typeof notify) => { notify = listener; return unsubscribe },
    saveSubtitleSettings
  } })
  const state = render()
  const dispose = slots.effects[0]!()
  notify({ fontSize: 32 })
  await Promise.resolve()
  expect(state.setSourceFont).toHaveBeenCalledWith('serif')
  expect(state.setSubtitleFontSize).toHaveBeenCalledExactlyOnceWith(32)
  notify({ fontSize: 34 })
  notify({ fontSize: NaN })
  expect(state.setSubtitleFontSize).toHaveBeenLastCalledWith(34)
  expect(saveSubtitleSettings).not.toHaveBeenCalled()
  if (dispose) dispose()
  expect(unsubscribe).toHaveBeenCalledTimes(1)
  notify({ fontSize: 36 })
  expect(state.setSubtitleFontSize).toHaveBeenCalledTimes(2)
})

describe('subtitle settings saved before the extension-style options', () => {
  it('keep the outline on and send every appearance field', async () => {
    const saveSubtitleSettings = vi.fn()
    const old = { fontSize: 30, sourceTextColor: '#f0f0f0', translatedTextColor: '#93c5fd', backgroundOpacity: 78, position: 'bottom' }
    vi.stubGlobal('navigator', { userAgent: 'Macintosh' })
    vi.stubGlobal('window', { api: { saveSubtitleSettings, getSettings: async () => ({ subtitleSettings: old }) } })
    const state = render()
    slots.effects.forEach(effect => effect())
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(state.showOutline).toBe(true)
    const setShowOutline = slots.calls.find(slot => slot.set === state.setShowOutline)!.set
    expect(setShowOutline).toHaveBeenCalledWith(true)

    const loaded = render()
    expect(loaded.subtitleSourceColor).toBe(old.sourceTextColor)
    expect(loaded.subtitleTranslatedColor).toBe(old.translatedTextColor)
    loaded.pushSubtitleSettings({ fontSize: 24 })
    expect(saveSubtitleSettings).toHaveBeenCalledTimes(1)
    expect(saveSubtitleSettings).toHaveBeenCalledWith(expect.objectContaining({
      sourceTextColor: old.sourceTextColor, translatedTextColor: old.translatedTextColor,
      fontSize: 24, showOutline: true, outlineColor: '#000000', outlineWidth: 1, backgroundColor: '#000000', captionOpacity: 100
    }))
  })
})

it('loads source and translation fonts independently and round trips a user choice', async () => {
  const saveSubtitleSettings = vi.fn()
  const sub = {sourceFont: 'serif', translatedFont: 'local:楷體'}
  vi.stubGlobal('navigator', {userAgent: 'Macintosh'})
  vi.stubGlobal('window', {api: {saveSubtitleSettings, getSettings: async () => ({subtitleSettings: sub})}})
  const state = render()
  slots.effects.forEach(effect => effect())
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(state.setSourceFont).toHaveBeenCalledWith('serif')
  expect(state.setTranslatedFont).toHaveBeenCalledWith('local:楷體')
  const loaded = render()
  expect(loaded).toMatchObject(sub)
  loaded.pushSubtitleSettings(sub)
  expect(saveSubtitleSettings).toHaveBeenCalledTimes(1)
  expect(saveSubtitleSettings).toHaveBeenCalledWith(expect.objectContaining(sub))
})
