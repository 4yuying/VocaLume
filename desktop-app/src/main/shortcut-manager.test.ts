import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'events'
import { createAppContext } from './app-context'
import { globalShortcut } from 'electron'
import { store } from './store'
import { setLastSubtitleText, getDefaultShortcuts, getShortcutLabels, registerGlobalShortcuts } from './shortcut-manager'

// Mock electron modules
vi.mock('electron', () => ({
  globalShortcut: {
    register: vi.fn(() => true),
    unregister: vi.fn()
  },
  clipboard: {
    writeText: vi.fn()
  }
}))

vi.mock('./store', () => ({
  store: {
    get: vi.fn((key: string) => {
      const defaults: Record<string, unknown> = {
        subtitleSettings: { fontSize: 30, sourceTextColor: '#fff', translatedTextColor: '#7dd3fc', backgroundOpacity: 78, position: 'bottom', accessibility: { highContrast: false, dyslexiaFont: false, reducedMotion: false, letterSpacing: 0, wordSpacing: 0 } },
        sourceLanguage: 'ja',
        targetLanguage: 'en'
      }
      return defaults[key]
    }),
    set: vi.fn()
  }
}))

vi.mock('./mdm-config', () => ({ getMdmConfig: () => ({ lockedSttEngine: null }) }))

vi.mock('./logger', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn()
  })
}))
vi.mock('./ipc/display-ipc', () => ({ toggleSubtitleEditMode: vi.fn() }))

describe('shortcut-manager', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('setLastSubtitleText', () => {
    it('should store text for clipboard copy', () => {
      // Just verify it doesn't throw
      setLastSubtitleText('Hello world')
      setLastSubtitleText('')
    })
  })

  describe('registerGlobalShortcuts', () => {
    it('opens a background companion UI before starting desktop capture, without interrupting browser capture', async () => {
      const ctx = createAppContext()
      const webContents = Object.assign(new EventEmitter(), { send: vi.fn() })
      const window = { webContents }
      ctx.pipeline = { active: false } as never
      ctx.openSettings = vi.fn(() => { ctx.mainWindow = window as never; return ctx.mainWindow })
      vi.mocked(store.get).mockReturnValueOnce({ 'toggle-capture': 'Alt+F7' } as never)
      const dispose = registerGlobalShortcuts(ctx)
      const capture = vi.mocked(globalShortcut.register).mock.calls.find(([key]) => key === 'Alt+F7')![1]
      capture()
      expect(ctx.openSettings).toHaveBeenCalledTimes(1)
      expect(webContents.send).not.toHaveBeenCalled()
      webContents.emit('did-finish-load')
      expect(webContents.send).toHaveBeenCalledWith('shortcut-action', 'toggle-capture-start')
      webContents.send.mockClear()
      ctx.extensionConnected = true
      capture()
      expect(webContents.send).not.toHaveBeenCalled()
      dispose()
    })

    it.each([undefined, null, {}, [], { 'toggle-capture': '  ', 'voice-reply': '', 'toggle-overlay': 9, unknown: 'F9' }])(
      'keeps default keys free with absent or empty preferences %j', saved => {
        vi.mocked(store.get).mockReturnValueOnce(saved as never)
        const dispose = registerGlobalShortcuts(createAppContext())
        expect(getDefaultShortcuts()).toEqual({})
        expect(globalShortcut.register).not.toHaveBeenCalled()
        expect(getShortcutLabels()).toEqual({})
        dispose()
        expect(globalShortcut.unregister).not.toHaveBeenCalled()
        expect(store.set).not.toHaveBeenCalled()
      })

    it.each([
      { active: true, engine: 'whisper-local', selected: undefined, en: undefined, allow: false },
      { active: true, engine: 'sensevoice-sherpa', selected: undefined, en: undefined, allow: true },
      { active: true, engine: 'whisper-local', selected: 'turbo', en: 'turbo', allow: true },
      { active: true, engine: 'whisper-local', selected: 'kotoba', en: 'turbo', allow: false },
      { active: true, engine: 'speech-qwen3', selected: 'qasr', en: 'qasr', allow: false },
      { active: true, engine: 'haas-ja-fast', selected: undefined, en: undefined, allow: false },
      { active: true, engine: 'sensevoice-sherpa', selected: undefined, en: 'base', allow: false },
      { active: true, engine: 'sensevoice-sherpa', selected: 'sense', en: 'sense', allow: true },
      { active: false, engine: 'whisper-local', selected: 'kotoba', en: 'turbo', allow: true }
    ])('preserves compatible language shortcuts and never relabels another model %j', ({ active, engine, selected, en, allow }) => {
      const ctx = createAppContext()
      const setLanguageConfig = vi.fn()
      ctx.pipeline = { active, captionPair: { source: 'ja', target: 'en' },
        currentConfig: { mode: 'cascade', sttEngineId: engine, selectedSpeech: selected }, setLanguageConfig } as never
      const send = vi.fn()
      ctx.mainWindow = { webContents: { send } } as never
      vi.mocked(store.get).mockReturnValueOnce({ 'switch-languages': 'Alt+F8' } as never)
      const dispose = registerGlobalShortcuts(ctx)
      try {
        if (active) vi.mocked(store.get).mockReturnValueOnce({ en } as never)
        vi.mocked(globalShortcut.register).mock.calls[0]![1]()
        if (allow) {
          expect(setLanguageConfig).toHaveBeenCalledWith('en', 'ja')
          expect(store.set).toHaveBeenCalledWith('sourceLanguage', 'en')
        } else {
          expect(store.set).not.toHaveBeenCalled()
          expect(setLanguageConfig).not.toHaveBeenCalled()
          expect(send).toHaveBeenCalledWith('status-update', 'Stop captions before switching languages.')
        }
      } finally { dispose() }
    })

    it.each([
      // The last pair cycles from Auto -> Japanese to Japanese -> English.
      { platform: 'darwin', arch: 'arm64', source: 'auto', target: 'ja', engine: 'mlx-whisper', selected: undefined, connected: false, allow: false },
      { platform: 'darwin', arch: 'arm64', source: 'auto', target: 'en', engine: 'mlx-whisper', selected: undefined, connected: false, allow: true },
      { platform: 'darwin', arch: 'arm64', source: 'auto', target: 'en', engine: 'mlx-whisper', selected: undefined, connected: true, allow: false },
      { platform: 'darwin', arch: 'arm64', source: 'ja', target: 'en', engine: 'mlx-whisper', selected: undefined, connected: false, allow: false },
      { platform: 'darwin', arch: 'arm64', source: 'en', target: 'zh', engine: 'whisper-local', selected: 'turbo', connected: false, allow: true },
      { platform: 'linux', arch: 'arm64', source: 'auto', target: 'ja', engine: 'whisper-local', selected: undefined, connected: false, allow: true },
      { platform: 'darwin', arch: 'x64', source: 'auto', target: 'ja', engine: 'whisper-local', selected: undefined, connected: false, allow: true }
    ])('keeps the running decoder on a compatible shortcut route %j', ({ platform, arch, source, target, engine, selected, connected, allow }) => {
      const ctx = createAppContext()
      const setLanguageConfig = vi.fn()
      const stop = vi.fn()
      const send = vi.fn()
      ctx.extensionConnected = connected
      ctx.pipeline = { active: true, captionPair: { source, target }, setLanguageConfig, stop,
        currentConfig: { mode: 'cascade', sttEngineId: engine, selectedSpeech: selected } } as never
      ctx.mainWindow = { webContents: { send } } as never
      vi.mocked(store.get).mockReturnValueOnce({ 'switch-languages': 'Alt+F8' } as never)
      const dispose = registerGlobalShortcuts(ctx)
      try {
        vi.stubGlobal('process', Object.create(process, { platform: { value: platform }, arch: { value: arch } }))
        if (selected) vi.mocked(store.get).mockReturnValueOnce({ ja: selected, en: selected } as never)
        vi.mocked(globalShortcut.register).mock.calls[0]![1]()
        expect(stop).not.toHaveBeenCalled()
        if (allow) {
          const [from, to] = target === 'en' ? ['auto', 'ja'] : ['ja', 'en']
          expect(setLanguageConfig).toHaveBeenCalledExactlyOnceWith(from, to)
          expect(store.set).toHaveBeenCalledWith('sourceLanguage', from)
          expect(store.set).toHaveBeenCalledWith('targetLanguage', to)
        } else {
          expect(store.set).not.toHaveBeenCalled()
          expect(setLanguageConfig).not.toHaveBeenCalled()
          expect(send).toHaveBeenCalledExactlyOnceWith('status-update', 'Stop captions before switching languages.')
        }
      } finally {
        vi.unstubAllGlobals()
        dispose()
      }
    })

    it('displays only a saved shortcut and releases it exactly once', () => {
      const saved = Object.freeze({ 'voice-reply': 'CommandOrControl+Alt+F9' })
      vi.mocked(store.get).mockReturnValueOnce(saved as never)
      const dispose = registerGlobalShortcuts(createAppContext())
      expect(globalShortcut.register).toHaveBeenCalledExactlyOnceWith(saved['voice-reply'], expect.any(Function))
      expect(getShortcutLabels()).toEqual({ 'voice-reply': {
        action:'Speak a translated reply', shortcut: (process.platform === 'darwin' ? 'Cmd' : 'Ctrl') + '+Alt+F9'
      } })
      dispose()
      dispose()
      expect(globalShortcut.unregister).toHaveBeenCalledExactlyOnceWith(saved['voice-reply'])
      expect(getShortcutLabels()).toEqual({})
      expect(store.set).not.toHaveBeenCalled()
    })

    it('skips conflicts and invalid accelerators, then continues cleanup after an OS error', () => {
      vi.mocked(store.get).mockReturnValueOnce({
        'toggle-capture': 'Alt+F2', 'toggle-overlay': 'bad', 'copy-last-subtitle': 'Alt+F8', 'voice-reply': 'Alt+F7'
      } as never)
      vi.mocked(globalShortcut.register).mockReturnValueOnce(false).mockImplementationOnce(() => { throw Error('bad') })
      const dispose = registerGlobalShortcuts(createAppContext())
      expect(Object.keys(getShortcutLabels())).toEqual(['copy-last-subtitle','voice-reply'])
      vi.mocked(globalShortcut.unregister).mockImplementationOnce(() => { throw Error('OS error') })
      dispose()
      expect(vi.mocked(globalShortcut.unregister).mock.calls.map(([key])=>key)).toEqual(['Alt+F8','Alt+F7'])
      expect(getShortcutLabels()).toEqual({})
      expect(store.set).not.toHaveBeenCalled()
    })
  })
})
