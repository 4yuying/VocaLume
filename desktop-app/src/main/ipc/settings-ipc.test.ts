import { expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ values: new Map<string, unknown>(), handlers: new Map<string, (...args: any[]) => any>() }))
vi.mock('electron', () => ({ app: { getPath: () => '' }, ipcMain: { handle: (name: string, handler: (...args: any[]) => any) => state.handlers.set(name, handler) }, dialog: {}, shell: {} }))
vi.mock('../store', () => ({
  store: {
    get: (key: string) => state.values.get(key),
    get store() { return Object.fromEntries(state.values) },
    set(settings: Record<string, unknown>) {
      for (const [key, value] of Object.entries(settings)) state.values.set(key, value)
    }
  }
}))
vi.mock('../obs-captions', () => ({ configureObsCaptions: vi.fn(), setObsCaptionRecordMode: vi.fn(), obsCaptionStatus: vi.fn() }))
vi.mock('../window-manager', () => ({ syncDesktopSubtitleWindow: vi.fn() }))
vi.mock('../mac-engine-availability', () => ({ getMacEngineAvailability: async () => null }))
vi.mock('../interface-language', () => ({ onUiLanguageStateChanged: vi.fn() }))
vi.mock('./display-ipc', () => ({ resetSubtitlePosition: vi.fn() }))
import { registerSettingsIpc } from './settings-ipc'
import type { AppContext } from '../app-context'

it('returns the saved system audio preference to the renderer after restart', async () => {
  registerSettingsIpc({} as AppContext)
  state.handlers.get('save-settings')!({}, { audioSource: 'system' })
  // A new renderer reloads preferences through get-settings, not through the store.
  expect((await state.handlers.get('get-settings')!({})).audioSource).toBe('system')
})

it('saves the confidence indicator with the overlay style, rejecting invalid edits atomically', () => {
  state.values.clear()
  const send = vi.fn()
  const style = {
    position: 'bottom', fontSize: 30, sourceTextColor: '#ffffff', translatedTextColor: '#7dd3fc',
    backgroundOpacity: 78, showConfidenceIndicator: false
  }
  state.values.set('subtitleSettings', { position: 'bottom', outlineWidth: 2, captionMode: 'realtime' })
  state.values.set('showConfidenceIndicator', true)
  registerSettingsIpc({ subtitleWindow: { webContents: { send } } } as unknown as AppContext)
  const save = state.handlers.get('save-subtitle-settings')!
  save({}, style)
  const expected = { ...style, hideOnHover: false, captionMode: 'realtime', outlineWidth: 2 }
  expect(state.values.get('subtitleSettings')).toEqual(expected)
  expect(state.values.get('showConfidenceIndicator')).toBe(false)
  expect(send).toHaveBeenCalledWith('subtitle-settings-changed', expected)
  expect(() => save({}, { ...style, fontSize: 31, showConfidenceIndicator: 'false' })).toThrow('must be a boolean')
  expect(send).toHaveBeenCalledTimes(1)
  expect(state.values.get('subtitleSettings')).toEqual(expected)
  expect(state.values.get('showConfidenceIndicator')).toBe(false)
  state.values.clear()
})

it('keeps the private recognizer out of settings and cannot relabel a running session', () => {
  state.values.clear()
  state.values.set('speechSelections', { ja: 'qasr', ko: 'qasr' })
  state.values.set('sourceLanguage', 'ja')
  const ctx = { pipeline: { active: true, captionPair: { source: 'ja' }, currentConfig: { selectedSpeech: 'qasr' } } }
  registerSettingsIpc(ctx as unknown as AppContext)
  const save = state.handlers.get('save-settings')!
  for (const sttEngine of ['qasr', 'speech-qwen3']) expect(() => save({}, { sttEngine })).toThrow('model library')
  expect(() => save({}, { 'speechSelections.en': 'qasr' })).toThrow('model library')
  expect(() => save({}, { sourceLanguage: 'ko' })).toThrow('Qwen')
  expect(state.values.get('sourceLanguage')).toBe('ja')
  ctx.pipeline.active = false
  save({}, { sourceLanguage: 'ko' })
  expect(state.values.get('sourceLanguage')).toBe('ko')
  expect(state.values.get('speechSelections')).toEqual({ ja: 'qasr', ko: 'qasr' })
  state.values.clear()
})
