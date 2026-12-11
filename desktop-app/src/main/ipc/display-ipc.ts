import { screen, ipcMain, type BrowserWindow } from 'electron'
import type { AppContext } from '../app-context'
import { store } from '../store'
import {
  MIN_SUBTITLE_HEIGHT, MIN_SUBTITLE_WIDTH, getSavedSubtitleBounds, getSubtitleBounds, isRecordCaptionLayout, raiseSubtitleWindow, toScreenPixel
} from '../window-manager'
import { createLogger } from '../logger'
import { adjustFloatingSettings, syncFloatingWindow } from '../floating-window'
import { captureInput } from '../capture-input'
import { isSubtitleHoverRegion, setSubtitleHoverRegion } from '../subtitle-hover'

const log = createLogger('ipc:display')

type SubtitleInteractionMode = 'view' | 'drag' | 'edit'
interface Interaction {
  mode: SubtitleInteractionMode
  area: Electron.Rectangle | null
  hovered: boolean
  hideOnHover: boolean
  hoverHidden: boolean
  hoverTimer?: NodeJS.Timeout
  ignore?: boolean
  shape?: string
  prioritizeSubtitle?: boolean
  drag?: { x: number; y: number; bounds: Electron.Rectangle }
  resize?: { side: ResizeSide; x: number; y: number; bounds: Electron.Rectangle }
}

export type ResizeSide = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
const RESIZE_SIDES: readonly string[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

/** New bounds for a caption box dragged by one edge or corner, kept inside the work area. */
export function resizeSubtitleBounds(
  start: Electron.Rectangle, side: ResizeSide, dx: number, dy: number, area: Electron.Rectangle
): Electron.Rectangle {
  let left = start.x, top = start.y, right = start.x + start.width, bottom = start.y + start.height
  const areaRight = area.x + area.width, areaBottom = area.y + area.height
  if (side.includes('w')) left = Math.max(area.x, Math.min(left + dx, right - MIN_SUBTITLE_WIDTH))
  if (side.includes('e')) right = Math.min(areaRight, Math.max(right + dx, left + MIN_SUBTITLE_WIDTH))
  if (side.includes('n')) top = Math.max(area.y, Math.min(top + dy, bottom - MIN_SUBTITLE_HEIGHT))
  if (side.includes('s')) bottom = Math.min(areaBottom, Math.max(bottom + dy, top + MIN_SUBTITLE_HEIGHT))
  left = toScreenPixel(left); top = toScreenPixel(top)
  return { x: left, y: top, width: toScreenPixel(right) - left, height: toScreenPixel(bottom) - top }
}
const interactions = new WeakMap<BrowserWindow, Interaction>()
function interactionFor(window: BrowserWindow): Interaction {
  const existing = interactions.get(window)
  if (existing) return existing
  const interaction: Interaction = {
    mode: 'view', area: null, hovered: false, hideOnHover: false, hoverHidden: false
  }
  interactions.set(window, interaction)
  if (process.platform === 'win32') {
    window.on('show', () => updateSubtitleHover(window, interaction))
    window.on('hide', () => updateSubtitleHover(window, interaction))
    window.once('closed', () => clearInterval(interaction.hoverTimer))
  }
  return interaction
}

function updateSubtitleHover(window: BrowserWindow, interaction: Interaction): void {
  const area = interaction.area
  let hidden = false
  if (interaction.hideOnHover && interaction.mode === 'view' && !interaction.drag && area && window.isVisible()) {
    const cursor = screen.getCursorScreenPoint()
    const bounds = window.getContentBounds()
    const x = cursor.x - bounds.x
    const y = cursor.y - bounds.y
    hidden = x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height
    // Read the OS cursor even when the overlay passes mouse events to the window below.
    interaction.hoverTimer ??= setInterval(() => updateSubtitleHover(window, interaction), 40).unref()
  } else {
    clearInterval(interaction.hoverTimer)
    interaction.hoverTimer = undefined
  }
  if (interaction.hoverHidden !== hidden) {
    interaction.hoverHidden = hidden
    window.webContents.send('subtitle-hover-hidden', hidden)
  }
}

function updateSubtitleInput(ctx: AppContext, window: BrowserWindow, interaction: Interaction): void {
  const explicit = interaction.mode !== 'view'
  const windows = process.platform === 'win32'
  const area = windows && !explicit ? interaction.area : null
  const ignore = !(explicit || interaction.drag || (!interaction.hideOnHover && (windows ? area : interaction.hovered)))
  const shape = area ? `${area.x},${area.y},${area.width},${area.height}` : ''
  // Changing the Win32 region can interrupt a captured pointer while a caption reflows.
  const changeShape = windows && !interaction.drag && interaction.shape !== shape
  const prioritizeSubtitle = interaction.mode === 'drag' || !!interaction.drag
  if (ignore && interaction.ignore !== true) {
    window.setIgnoreMouseEvents(true, { forward: process.platform === 'darwin' })
  }
  if (changeShape) {
    window.setShape(area ? [area] : [])
    interaction.shape = shape
  }
  if (!ignore && interaction.ignore !== false) window.setIgnoreMouseEvents(false)
  if (windows && (interaction.ignore !== ignore || changeShape || interaction.prioritizeSubtitle !== prioritizeSubtitle)) {
    raiseSubtitleWindow(ctx, prioritizeSubtitle)
  }
  interaction.ignore = ignore
  interaction.prioritizeSubtitle = prioritizeSubtitle
  if (windows) updateSubtitleHover(window, interaction)
}

export function setSubtitleInteractionMode(ctx: AppContext, mode: SubtitleInteractionMode, enabled: boolean): boolean {
  const window = ctx.subtitleWindow
  if (!window) return false
  const interaction = interactionFor(window)
  const next = enabled ? mode : interaction.mode === mode ? 'view' : interaction.mode
  if (next !== interaction.mode && interaction.drag) {
    const resized = !!interaction.resize
    const from = interaction.drag.bounds
    interaction.drag = undefined
    interaction.resize = undefined
    rememberSubtitlePosition(ctx, window, resized, from)
  }
  interaction.mode = next
  interaction.hovered = false
  // Moving or editing keeps the window on screen even before capture starts.
  ctx.floatingWindowPositioning = next !== 'view'
  if (next === 'drag') window.showInactive()
  else if (next === 'view') syncFloatingWindow(ctx)
  updateSubtitleInput(ctx, window, interaction)
  for (const target of [window, ctx.mainWindow]) {
    if (!target || target.isDestroyed()) continue
    target.webContents.send('drag-mode-changed', next === 'drag')
    target.webContents.send('edit-mode-changed', next === 'edit')
  }
  return next === mode
}

export function toggleSubtitleEditMode(ctx: AppContext): boolean {
  const window = ctx.subtitleWindow
  return !!window && setSubtitleInteractionMode(ctx, 'edit', interactionFor(window).mode !== 'edit')
}

function rememberSubtitlePosition(
  ctx: AppContext, window: BrowserWindow, resized = false, from?: Electron.Rectangle, placed?: { x: number; y: number }
): void {
  // Right after setPosition, macOS can still report the old position from getBounds(); trust the
  // position we just set, or the drop would be saved and restored at the drag's starting point.
  const current = { ...window.getBounds(), ...placed }
  const display = screen.getDisplayMatching(current)
  const record = isRecordCaptionLayout()
  const positions = store.get('subtitlePositions') ?? {}
  // A box dropped on another display brings the size the user gave it there.
  const source = from ? screen.getDisplayMatching(from) : display
  const carried = source.id !== display.id ? positions[String(source.id)] : undefined
  const { width, height, recordHeight } = carried ?? {}
  const previous = {
    ...positions[String(display.id)],
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(recordHeight !== undefined ? { recordHeight } : {})
  }
  const placement = {
    ...previous,
    x: current.x,
    y: current.y,
    ...(resized ? { width: current.width, [record ? 'recordHeight' : 'height']: current.height } : {})
  }
  const bounds = getSubtitleBounds(display, placement, undefined, record)
  if (bounds.x !== current.x || bounds.y !== current.y || bounds.width !== current.width || bounds.height !== current.height) {
    window.setBounds(bounds)
  }
  store.set('subtitlePositions', { ...positions, [String(display.id)]: { ...placement, x: bounds.x, y: bounds.y } })
  if (store.get('selectedDisplay') !== display.id) {
    store.set('selectedDisplay', display.id)
    ctx.mainWindow?.webContents.send('subtitle-display-changed', display.id)
  }
}

export function resetSubtitlePosition(ctx: AppContext): void {
  const window = ctx.subtitleWindow
  if (!window) return
  const interaction = interactionFor(window)
  interaction.drag = undefined
  interaction.resize = undefined
  const display = screen.getDisplayMatching(window.getBounds())
  const positions = { ...store.get('subtitlePositions') }
  if (String(display.id) in positions) {
    delete positions[String(display.id)]
    store.set('subtitlePositions', positions)
  }
  window.setBounds(getSavedSubtitleBounds(display))
  updateSubtitleInput(ctx, window, interaction)
}

/** Register display and subtitle window IPC handlers */
export function registerDisplayIpc(ctx: AppContext): void {
  ipcMain.on('subtitle-hover-region', (event, region: unknown) => {
    const window = ctx.subtitleWindow
    if (window && event.sender === window.webContents &&
        (region === null || isSubtitleHoverRegion(region))) {
      setSubtitleHoverRegion(window, region)
    }
  })

  ipcMain.handle('get-displays', () => {
    const primary = screen.getPrimaryDisplay()
    return screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      label: d.id === primary.id ? `Display ${i + 1} (Main)` : `Display ${i + 1} (External)`,
      bounds: d.bounds
    }))
  })

  ipcMain.on('move-subtitle-to-display', (_event, displayId: number) => {
    const display = screen.getAllDisplays().find((d) => d.id === displayId)
    if (!display) {
      log.warn(`Display ${displayId} not found, ignoring move request`)
      return
    }
    if (ctx.subtitleWindow) {
      ctx.subtitleWindow.setBounds(getSavedSubtitleBounds(display))
      store.set('selectedDisplay', display.id)
    }
  })

  ipcMain.handle('toggle-subtitle-drag-mode', (_event, enabled: boolean) => {
    if (typeof enabled === 'boolean') setSubtitleInteractionMode(ctx, 'drag', enabled)
  })

  ipcMain.handle('get-subtitle-interaction-mode', () =>
    ctx.subtitleWindow ? interactionFor(ctx.subtitleWindow).mode : 'view')

  ipcMain.on('set-subtitle-caption-area', (event, requested: Electron.Rectangle | null, hideOnHover: boolean) => {
    const window = ctx.subtitleWindow
    if (!window || event.sender !== window.webContents || process.platform !== 'win32') return
    const interaction = interactionFor(window)
    let area: Electron.Rectangle | null = null
    if (requested && [requested.x, requested.y, requested.width, requested.height].every(Number.isFinite)) {
      const [width, height] = window.getContentSize()
      const zoom = window.webContents.getZoomFactor()
      const x = Math.max(0, Math.floor(requested.x * zoom))
      const y = Math.max(0, Math.floor(requested.y * zoom))
      const right = Math.min(width, Math.ceil((requested.x + requested.width) * zoom))
      const bottom = Math.min(height, Math.ceil((requested.y + requested.height) * zoom))
      if (right > x && bottom > y) area = { x, y, width: right - x, height: bottom - y }
    }
    interaction.area = area
    interaction.hideOnHover = hideOnHover === true
    updateSubtitleInput(ctx, window, interaction)
  })

  ipcMain.on('set-subtitle-caption-hover', (event, hovered: boolean) => {
    const window = ctx.subtitleWindow
    if (!window || event.sender !== window.webContents || process.platform !== 'darwin' || typeof hovered !== 'boolean') return
    const interaction = interactionFor(window)
    interaction.hovered = hovered
    updateSubtitleInput(ctx, window, interaction)
  })

  // The floating window's hover toolbar: quick appearance changes, and close,
  // which turns subtitle translation off (capture stops, nothing shows).
  // The App's capture asks whether to listen to the whole Mac or a browser's video player.
  ipcMain.handle('capture-input', () => captureInput(ctx))
  ipcMain.on('floating-window-adjust', (event, change: unknown) => {
    const window = ctx.subtitleWindow
    if (!window || event.sender !== window.webContents) return
    const next = adjustFloatingSettings(store.get('subtitleSettings'), change)
    if (!next) return
    store.set('subtitleSettings', next)
    for (const target of [window, ctx.mainWindow]) {
      if (target && !target.isDestroyed()) target.webContents.send('subtitle-settings-changed', next)
    }
  })
  ipcMain.on('floating-window-close', event => {
    const window = ctx.subtitleWindow
    if (!window || event.sender !== window.webContents) return
    void ctx.setTranslation?.(false).catch(error => log.warn('Turning translation off failed', error))
  })

  ipcMain.on('subtitle-pointer-drag', (event, phase: 'start' | 'move' | 'end', x: number, y: number) => {
    const window = ctx.subtitleWindow
    if (!window || event.sender !== window.webContents || !Number.isFinite(x) || !Number.isFinite(y) ||
        Math.abs(x) > 100_000 || Math.abs(y) > 100_000) return
    const interaction = interactionFor(window)
    if (phase === 'start') {
      if (interaction.mode !== 'edit' && !interaction.resize) {
        interaction.drag = { x, y, bounds: window.getBounds() }
        if (process.platform === 'win32') updateSubtitleInput(ctx, window, interaction)
      }
      return
    }
    const drag = interaction.drag
    if (!drag || (phase !== 'move' && phase !== 'end')) return
    const nextX = toScreenPixel(drag.bounds.x + x - drag.x)
    const nextY = toScreenPixel(drag.bounds.y + y - drag.y)
    const [currentX, currentY] = window.getPosition()
    if (nextX !== currentX || nextY !== currentY) window.setPosition(nextX, nextY)
    if (phase === 'end') {
      interaction.drag = undefined
      if (nextX !== drag.bounds.x || nextY !== drag.bounds.y) rememberSubtitlePosition(ctx, window, false, drag.bounds, { x: nextX, y: nextY })
      updateSubtitleInput(ctx, window, interaction)
    }
  })

  ipcMain.on('subtitle-pointer-resize', (event, phase: 'start' | 'move' | 'end', side: unknown, x: number, y: number) => {
    const window = ctx.subtitleWindow
    if (!window || event.sender !== window.webContents || !Number.isFinite(x) || !Number.isFinite(y) ||
        Math.abs(x) > 100_000 || Math.abs(y) > 100_000) return
    const interaction = interactionFor(window)
    if (phase === 'start') {
      if (interaction.mode !== 'edit' && !interaction.drag && typeof side === 'string' && RESIZE_SIDES.includes(side)) {
        interaction.resize = { side: side as ResizeSide, x, y, bounds: window.getBounds() }
        // Keep input while the pointer leaves the old caption shape.
        interaction.drag = { x, y, bounds: interaction.resize.bounds }
        if (process.platform === 'win32') updateSubtitleInput(ctx, window, interaction)
      }
      return
    }
    const resize = interaction.resize
    if (!resize || (phase !== 'move' && phase !== 'end')) return
    const display = screen.getDisplayMatching(resize.bounds)
    const next = resizeSubtitleBounds(resize.bounds, resize.side, x - resize.x, y - resize.y, display.workArea ?? display.bounds)
    const current = window.getBounds()
    if (next.x !== current.x || next.y !== current.y || next.width !== current.width || next.height !== current.height) {
      window.setBounds(next)
    }
    if (phase === 'end') {
      interaction.resize = undefined
      interaction.drag = undefined
      rememberSubtitlePosition(ctx, window, true)
      updateSubtitleInput(ctx, window, interaction)
    }
  })

  // Reset subtitle position to default for the current display (#509)
  ipcMain.handle('reset-subtitle-position', () => resetSubtitlePosition(ctx))

  ipcMain.handle('toggle-subtitle-edit-mode', (_event, enabled: boolean) => {
    if (typeof enabled === 'boolean') setSubtitleInteractionMode(ctx, 'edit', enabled)
  })

  // Forward translation result to subtitle window (from renderer)
  ipcMain.on('translation-result', (_event, data) => {
    ctx.subtitleWindow?.webContents.send('translation-result', data)
  })
}
