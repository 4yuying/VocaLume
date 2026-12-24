import { isUiTest } from './ui-test-mode'
import { BrowserWindow, screen } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { store } from './store'
import { beginOverlayStartup } from './subtitle-delivery'
import { obsCaptionStatus } from './obs-captions'
import type { AppContext } from './app-context'

/** Calculate subtitle window height based on display scale factor */
export function getSubtitleHeight(display: Electron.Display, record = false): number {
  // Base height for 3 subtitle lines at default font size (30px)
  const baseHeight = record ? 480 : 200
  const scaleFactor = display.scaleFactor ?? 1
  // Scale for HiDPI displays but cap at 2x to avoid excessively tall windows
  return Math.round(baseHeight * Math.min(scaleFactor, 2))
}

/** Smallest caption box a resize may leave, in screen pixels. */
export const MIN_SUBTITLE_WIDTH = 240
/** Fits one source and one translated line at the default size; taller text scrolls. */
export const MIN_SUBTITLE_HEIGHT = 120

/** A caption box placed by the user: position, and optionally its size. */
export interface SavedSubtitlePlacement {
  x: number
  y: number
  width?: number
  height?: number
  recordHeight?: number
}

/** Round to a whole screen pixel. Math.round returns -0 for values in (-0.5, 0),
 * and Electron's setPosition/setBounds reject -0 with "conversion failure". */
export const toScreenPixel = (value: number): number => Math.round(value) + 0

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** Keep the entire overlay above taskbars and inside the selected monitor.
 * A saved width or height came from the user resizing the box; without one the
 * box keeps its default size. Any position inside the work area is allowed. */
export function getSubtitleBounds(
  display: Electron.Display, saved?: Partial<SavedSubtitlePlacement>, anchor = 'bottom', record = false
): Electron.Rectangle {
  const area = display.workArea ?? display.bounds
  const savedHeight = record ? saved?.recordHeight : saved?.height
  const height = Math.round(Math.min(area.height, finite(savedHeight)
    ? Math.max(MIN_SUBTITLE_HEIGHT, savedHeight)
    : getSubtitleHeight(display, record)))
  const width = Math.round(Math.min(area.width, finite(saved?.width)
    ? Math.max(MIN_SUBTITLE_WIDTH, saved.width)
    : Math.max(540, area.width * 0.84)))
  const maxX = area.x + area.width - width
  const maxY = area.y + area.height - height
  const x = finite(saved?.x) ? saved.x : area.x + Math.round((area.width - width) / 2)
  const y = finite(saved?.y) ? saved.y : anchor === 'top' ? area.y : maxY
  return {
    x: toScreenPixel(Math.max(area.x, Math.min(x, maxX))),
    y: toScreenPixel(Math.max(area.y, Math.min(y, maxY))),
    width,
    height
  }
}

export function isRecordCaptionLayout(): boolean {
  return (process.platform === 'win32' || process.platform === 'darwin') &&
    store.get('subtitleSettings')?.captionMode === 'record'
}

export function getSavedSubtitleBounds(display: Electron.Display): Electron.Rectangle {
  const settings = store.get('subtitleSettings')
  return getSubtitleBounds(display, store.get('subtitlePositions')?.[String(display.id)], settings?.position,
    isRecordCaptionLayout())
}

export function resizeSubtitleWindow(ctx: AppContext): void {
  const window = ctx.subtitleWindow
  if (window) window.setBounds(getSavedSubtitleBounds(screen.getDisplayMatching(window.getBounds())))
}

function prioritizeWindowsControls(ctx: AppContext): void {
  const controls = ctx.mainWindow
  if (process.platform !== 'win32' || !controls?.isFocused() || !ctx.subtitleWindow?.isVisible()) return
  if (!controls.isAlwaysOnTop()) controls.setAlwaysOnTop(true, 'screen-saver')
  controls.moveTop()
}

/** Keep the overlay above playback, and keep its own focused controls reachable. */
export function raiseSubtitleWindow(ctx: AppContext, prioritizeSubtitle = false): void {
  ctx.subtitleWindow?.setAlwaysOnTop(true, 'screen-saver')
  if (prioritizeSubtitle && process.platform === 'win32') ctx.subtitleWindow?.moveTop()
  else prioritizeWindowsControls(ctx)
}

export function createMainWindow(ctx: AppContext, show = true): void {
  const area = screen.getPrimaryDisplay().workAreaSize
  ctx.mainWindow = new BrowserWindow({
    show: show && !isUiTest,
    width: Math.min(980, area?.width ?? 980),
    height: Math.min(760, area?.height ?? 760),
    // Retain native traffic lights and the platform's own minimize/maximize/close
    // buttons. Only the main window draws its toolbar into the title bar.
    backgroundColor: '#2d2d2d',
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 14, y: 19 } }
      : { titleBarOverlay: { color: '#2d2d2d', symbolColor: '#e2e2e2', height: 50 } }),
    minWidth: 480,
    minHeight: 600,
    resizable: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    ctx.mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    ctx.mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  const controls = ctx.mainWindow
  if (process.platform === 'win32') {
    controls.on('focus', () => prioritizeWindowsControls(ctx))
    controls.on('blur', () => {
      if (controls.isAlwaysOnTop()) controls.setAlwaysOnTop(false)
    })
  }
  ctx.mainWindow.on('closed', () => {
    ctx.mainWindow = null
    ctx.subtitleWindow?.close()
  })
}

export function createSubtitleWindow(ctx: AppContext, show = true): void {
  const displays = screen.getAllDisplays()
  const savedDisplayId = store.get('selectedDisplay')
  const savedDisplay = savedDisplayId ? displays.find((d) => d.id === savedDisplayId) : null
  const primaryId = screen.getPrimaryDisplay().id
  const externalDisplay = displays.find((d) => d.id !== primaryId)
  const targetDisplay = savedDisplay || externalDisplay || displays[0]

  const window = new BrowserWindow({
    show: show && !isUiTest,
    ...getSavedSubtitleBounds(targetDisplay),
    transparent: true,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      // Captions must keep painting while the user watches another application.
      backgroundThrottling: false,
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  ctx.subtitleWindow = window
  beginOverlayStartup(window)

  window.setIgnoreMouseEvents(true, { forward: process.platform === 'darwin' })
  // Windows can lose the constructor's topmost style when click-through is set.
  // Apply the level after that change and restore it whenever the overlay shows.
  const keepOnTop = (): void => raiseSubtitleWindow(ctx)
  keepOnTop()
  window.on('show', keepOnTop)

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    window.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#/subtitle`)
  } else {
    window.loadFile(join(__dirname, '../renderer/index.html'), { hash: '/subtitle' })
  }

  window.on('closed', () => {
    if (ctx.subtitleWindow === window) ctx.subtitleWindow = null
  })
}

export function syncDesktopSubtitleWindow(ctx: AppContext, show = true): void {
  const window = ctx.subtitleWindow
  if (store.get('obsHideDesktopOverlay') && obsCaptionStatus().mode !== 'off') {
    if (window && !window.isDestroyed()) {
      window.destroy()
      ctx.mainWindow?.webContents.send('drag-mode-changed', false)
      ctx.mainWindow?.webContents.send('edit-mode-changed', false)
    }
    return
  }
  if (ctx.mainWindow && (!window || window.isDestroyed())) {
    createSubtitleWindow(ctx, show && !ctx.extensionConnected)
  }
}

/** Browser captions need no renderer, desktop microphone or audio device
 * enumeration. Settings, desktop capture and TTS create their windows on demand. */
export function ensureDesktopWindows(ctx: AppContext, show = true): BrowserWindow {
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) {
    createMainWindow(ctx, show)
  }
  syncDesktopSubtitleWindow(ctx, show)
  if (show && !isUiTest) { ctx.mainWindow!.show(); ctx.mainWindow!.focus() }
  return ctx.mainWindow!
}

/** Register display-change event handlers. Returns a cleanup function that removes the listeners. */
export function registerDisplayHandlers(ctx: AppContext): () => void {
  // #46: reposition subtitle window when external display is disconnected
  const onDisplayRemoved = (_event: Electron.Event, removed: Electron.Display): void => {
    if (!ctx.subtitleWindow) return
    const current = store.get('selectedDisplay')
    const bounds = ctx.subtitleWindow.getBounds()
    const wasSelected = current === removed.id || (
      !current && bounds.x >= removed.bounds.x && bounds.x < removed.bounds.x + removed.bounds.width &&
      bounds.y >= removed.bounds.y && bounds.y < removed.bounds.y + removed.bounds.height)
    if (wasSelected) {
      const primary = screen.getPrimaryDisplay()
      store.set('selectedDisplay', primary.id)
      ctx.subtitleWindow.setBounds(getSavedSubtitleBounds(primary))
      ctx.mainWindow?.webContents.send('subtitle-display-changed', primary.id)
    }
    ctx.mainWindow?.webContents.send('displays-changed')
  }

  const onDisplayAdded = (): void => {
    ctx.mainWindow?.webContents.send('displays-changed')
  }

  screen.on('display-removed', onDisplayRemoved)
  screen.on('display-added', onDisplayAdded)
  const onDisplayMetricsChanged = (_event: Electron.Event, display: Electron.Display): void => {
    const window = ctx.subtitleWindow
    if (window && screen.getDisplayMatching(window.getBounds()).id === display.id) {
      window.setBounds(getSavedSubtitleBounds(display))
    }
    onDisplayAdded()
  }
  screen.on('display-metrics-changed', onDisplayMetricsChanged)

  return () => {
    screen.removeListener('display-removed', onDisplayRemoved)
    screen.removeListener('display-added', onDisplayAdded)
    screen.removeListener('display-metrics-changed', onDisplayMetricsChanged)
  }
}
