import { globalShortcut, clipboard } from 'electron'
import { store } from './store'
import { getMdmConfig } from './mdm-config'
import { profileFor } from '../model-catalog'
import type { AppContext } from './app-context'
import { createLogger } from './logger'
import { toggleSubtitleEditMode } from './ipc/display-ipc'
import type { Language, SourceLanguage } from '../engines/types'

const log = createLogger('shortcuts')

/** Shortcut action identifiers */
export type ShortcutAction =
  | 'toggle-capture'
  | 'toggle-overlay'
  | 'increase-font'
  | 'decrease-font'
  | 'copy-last-subtitle'
  | 'switch-languages'
  | 'toggle-edit-mode'
  | 'voice-reply'

const actionNames: Record<ShortcutAction, string> = {
  'toggle-capture': 'Toggle capture',
  'toggle-overlay': 'Toggle overlay',
  'increase-font': 'Increase font',
  'decrease-font': 'Decrease font',
  'copy-last-subtitle': 'Copy last subtitle',
  'switch-languages': 'Switch languages',
  'toggle-edit-mode': 'Toggle edit mode',
  'voice-reply': 'Speak a translated reply'
}
const active = new Map<ShortcutAction, string>()

/** Common language pairs for cycling */
const LANGUAGE_PAIRS: Array<{ source: SourceLanguage; target: Language }> = [
  { source: 'ja', target: 'en' },
  { source: 'en', target: 'ja' },
  { source: 'auto', target: 'en' },
  { source: 'auto', target: 'ja' }
]

/** Last translation result for clipboard copy */
let lastSubtitleText = ''

/** Update the last subtitle text (called from pipeline result handler) */
export function setLastSubtitleText(text: string): void {
  lastSubtitleText = text
}

// Global shortcuts are opt-in. Never persist, complete or migrate a partial map.
function getShortcutMap(): Record<string, unknown> {
  const saved: unknown = store.get('globalShortcuts' as never)
  return saved && typeof saved === 'object' && !Array.isArray(saved)
    ? Object.fromEntries(Object.entries(saved)) : {}
}

/**
 * Register all global keyboard shortcuts.
 * Returns a dispose function to unregister them.
 */
export function registerGlobalShortcuts(ctx: AppContext): () => void {
  const shortcuts = getShortcutMap()
  const registered = new Map<ShortcutAction, string>()

  function tryRegister(action: ShortcutAction, accelerator: unknown, handler: () => void): void {
    if (typeof accelerator !== 'string' || !accelerator.trim()) return
    try {
      const success = globalShortcut.register(accelerator, handler)
      if (success) {
        registered.set(action, accelerator)
        active.set(action, accelerator)
        log.info(`Registered shortcut: ${accelerator} -> ${action}`)
      } else {
        log.warn(`Failed to register shortcut (conflict?): ${accelerator} -> ${action}`)
      }
    } catch (err) {
      log.warn(`Error registering shortcut ${accelerator}:`, err)
    }
  }

  // Toggle capture (start/stop pipeline)
  tryRegister('toggle-capture', shortcuts['toggle-capture'], () => {
    const pipeline = ctx.pipeline
    if (!pipeline) return
    if (ctx.extensionConnected) return

    if (!ctx.mainWindow) {
      const window = ctx.openSettings?.()
      window?.webContents.once('did-finish-load', () => {
        if (!ctx.extensionConnected) ctx.mainWindow?.webContents.send('shortcut-action', 'toggle-capture-start')
      })
      return
    }

    if (pipeline.active) {
      // Stop pipeline — invoke the same IPC logic the renderer uses
      ctx.mainWindow?.webContents.send('shortcut-action', 'toggle-capture-stop')
    } else {
      ctx.mainWindow?.webContents.send('shortcut-action', 'toggle-capture-start')
    }
  })

  // Toggle overlay visibility
  tryRegister('toggle-overlay', shortcuts['toggle-overlay'], () => {
    const win = ctx.subtitleWindow
    if (!win) return

    if (win.isVisible()) {
      win.hide()
      log.info('Overlay hidden via shortcut')
    } else {
      win.show()
      log.info('Overlay shown via shortcut')
    }
  })

  // Increase font size
  tryRegister('increase-font', shortcuts['increase-font'], () => {
    const settings = store.get('subtitleSettings')
    // The settings slider and the extension stop at 42 px; never shrink a larger stored size.
    const newSize = Math.max(settings.fontSize, Math.min(settings.fontSize + 2, 42))
    if (newSize === settings.fontSize) return
    store.set('subtitleSettings', { ...settings, fontSize: newSize })
    ctx.subtitleWindow?.webContents.send('subtitle-settings-changed', { ...settings, fontSize: newSize })
    ctx.mainWindow?.webContents.send('subtitle-settings-changed', { ...settings, fontSize: newSize })
    log.info(`Font size increased to ${newSize}`)
  })

  // Decrease font size
  tryRegister('decrease-font', shortcuts['decrease-font'], () => {
    const settings = store.get('subtitleSettings')
    const newSize = Math.max(settings.fontSize - 2, 14)
    if (newSize === settings.fontSize) return
    store.set('subtitleSettings', { ...settings, fontSize: newSize })
    ctx.subtitleWindow?.webContents.send('subtitle-settings-changed', { ...settings, fontSize: newSize })
    ctx.mainWindow?.webContents.send('subtitle-settings-changed', { ...settings, fontSize: newSize })
    log.info(`Font size decreased to ${newSize}`)
  })

  // Copy last subtitle to clipboard
  tryRegister('copy-last-subtitle', shortcuts['copy-last-subtitle'], () => {
    if (lastSubtitleText) {
      clipboard.writeText(lastSubtitleText)
      log.info('Copied last subtitle to clipboard')
      ctx.mainWindow?.webContents.send('status-update', 'Copied subtitle to clipboard')
    }
  })

  // Switch language pair
  tryRegister('switch-languages', shortcuts['switch-languages'], () => {
    const live = ctx.pipeline?.active ? ctx.pipeline : null
    const currentSource = live?.captionPair?.source ?? store.get('sourceLanguage')
    const currentTarget = live?.captionPair?.target ?? store.get('targetLanguage')

    // Find current pair index, then advance to next
    const currentIdx = LANGUAGE_PAIRS.findIndex(
      (p) => p.source === currentSource && p.target === currentTarget
    )
    const nextIdx = (currentIdx + 1) % LANGUAGE_PAIRS.length
    const next = LANGUAGE_PAIRS[nextIdx]

    // setLanguageConfig retargets the existing decoder. It cannot load or
    // verify a different profile, or renegotiate a browser/file session.
    const config = live?.currentConfig
    const changesSource = next.source !== currentSource
    const fixedLanguage = /^(haas-ja-|kotoba-whisper$|korean-zipformer$|speech-qwen3$)/.test(config?.sttEngineId ?? '')
    const personalSwitch = live && changesSource && !getMdmConfig().lockedSttEngine
    const nextChoice = personalSwitch ? profileFor(store.get('speechSelections'), next.source) : undefined
    // English Auto uses SenseVoice. Two unset choices can still require different decoders.
    const changesEnglishEngine = personalSwitch && next.source === 'en' && !nextChoice &&
      config?.sttEngineId !== 'sensevoice-sherpa'
    // Japanese Auto on Apple Silicon needs Haas or Kotoba when coming from MLX Whisper.
    const changesJapaneseEngine = personalSwitch && currentSource === 'auto' && next.source === 'ja' && !nextChoice &&
      process.platform === 'darwin' && process.arch === 'arm64' && config?.sttEngineId === 'mlx-whisper'
    const restartingQasr = !live && (ctx.pipeline?.state === 'initializing' || ctx.pipeline?.sessionStartTime != null) &&
      ctx.pipeline?.currentConfig?.selectedSpeech === 'qasr'
    if (ctx.pipelineStarting || restartingQasr || changesEnglishEngine || ctx.extensionConnected || (live && (
      changesJapaneseEngine ||
      ctx.pipelineInputOwner === 'file' || ctx.pipelineInputOwner === 'extension' ||
      currentSource === 'yue' || currentTarget === 'yue' || config?.mode === 'e2e' ||
      (changesSource && (fixedLanguage || config?.selectedSpeech !== nextChoice))
    ))) {
      ctx.mainWindow?.webContents.send('status-update', 'Stop captions before switching languages.')
      return
    }

    store.set('sourceLanguage', next.source)
    store.set('targetLanguage', next.target)

    // Notify pipeline of language change
    ctx.pipeline?.setLanguageConfig(next.source, next.target)

    // Notify renderer to update UI
    ctx.mainWindow?.webContents.send('language-switched', {
      sourceLanguage: next.source,
      targetLanguage: next.target
    })
    ctx.mainWindow?.webContents.send('status-update',
      `Language: ${next.source} -> ${next.target}`)

    log.info(`Switched languages to ${next.source} -> ${next.target}`)
  })

  // Toggle edit mode on subtitle overlay (#590)
  tryRegister('toggle-edit-mode', shortcuts['toggle-edit-mode'], () => {
    if (!ctx.subtitleWindow) return
    const editModeEnabled = toggleSubtitleEditMode(ctx)
    ctx.mainWindow?.webContents.send('status-update',
      editModeEnabled ? 'Edit mode enabled — click translations to correct' : 'Edit mode disabled')
    log.info(`Edit mode ${editModeEnabled ? 'enabled' : 'disabled'} via shortcut`)
  })

  // Voice reply: first press starts recording your speech, second press translates and speaks it
  tryRegister('voice-reply', shortcuts['voice-reply'], () => {
    if (ctx.mainWindow) {
      ctx.mainWindow.webContents.send('shortcut-action', 'voice-reply-toggle')
      return
    }
    const window = ctx.openSettings?.()
    window?.webContents.once('did-finish-load', () => ctx.mainWindow?.webContents.send('shortcut-action', 'voice-reply-toggle'))
  })

  return () => {
    for (const [action, accelerator] of registered) {
      try {
        globalShortcut.unregister(accelerator)
      } catch (error) {
        log.warn('Unable to release shortcut for ' + action, error)
      } finally {
        if (active.get(action) === accelerator) active.delete(action)
      }
    }
    registered.clear()
  }
}

export function getDefaultShortcuts(): Partial<Record<ShortcutAction, string>> {
  return {}
}

/** Report only accelerators accepted by the OS for this application. */
export function getShortcutLabels(): Record<string, { action: string; shortcut: string }> {
  const mod = process.platform === 'darwin' ? 'Cmd' : 'Ctrl'
  return Object.fromEntries(Array.from(active, ([action, value]) => [action, {
    action: actionNames[action],
    shortcut: value.replace(/\b(?:CommandOrControl|CmdOrCtrl)\b/gi, mod)
  }]))
}
