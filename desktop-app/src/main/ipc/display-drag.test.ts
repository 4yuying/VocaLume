import { expect, it, vi } from 'vitest'
const handlers = new Map<string, (...args: unknown[]) => void>()
const display = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 25, width: 1920, height: 1055 } }
vi.mock('electron', () => ({
  screen: { getDisplayMatching: () => display, getAllDisplays: () => [display] },
  ipcMain: { on: (name: string, fn: (...args: unknown[]) => void) => handlers.set(name, fn), handle: vi.fn() }
}))
const saved: Record<string, unknown> = {}
vi.mock('../store', () => ({ store: { get: (key: string) => saved[key], set: (key: string, value: unknown) => { saved[key] = value } } }))
vi.mock('../window-manager', () => ({
  MIN_SUBTITLE_WIDTH: 240, MIN_SUBTITLE_HEIGHT: 120,
  getSavedSubtitleBounds: vi.fn(),
  // Keeps the placement as given, like a drop well inside the display.
  getSubtitleBounds: (_d: unknown, p: { x: number; y: number; width?: number; height?: number }) =>
    ({ x: p.x, y: p.y, width: p.width ?? 1235, height: p.height ?? 923 }),
  isRecordCaptionLayout: () => false, raiseSubtitleWindow: vi.fn(),
  toScreenPixel: (value: number) => Math.round(value) + 0
}))
vi.mock('../logger', () => ({ createLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }) }))
import { registerDisplayIpc } from './display-ipc'

it('keeps a dropped caption where it was dropped when getBounds still reports the old position', () => {
  // As on macOS during the preview test: setPosition moved the window, getBounds() lags behind.
  const start = { x: 235, y: 33, width: 1235, height: 923 }
  const window = {
    webContents: {}, getBounds: () => ({ ...start }), getPosition: () => [start.x, start.y],
    setPosition: vi.fn(), setBounds: vi.fn(), setIgnoreMouseEvents: vi.fn(), setShape: vi.fn(),
    on: vi.fn(), once: vi.fn(), isVisible: () => true, setIgnoreMouseEventsForced: vi.fn()
  }
  registerDisplayIpc({ subtitleWindow: window } as never)
  const drag = handlers.get('subtitle-pointer-drag')!
  const event = { sender: window.webContents }
  drag(event, 'start', 600, 600)
  drag(event, 'move', 673, 641)
  drag(event, 'end', 694, 656)
  expect(window.setPosition).toHaveBeenLastCalledWith(329, 89)
  expect(window.setBounds).not.toHaveBeenCalledWith(expect.objectContaining({ x: 235, y: 33 }))
  expect((saved.subtitlePositions as Record<string, { x: number; y: number }>)['1']).toMatchObject({ x: 329, y: 89 })

  drag(event, 'start', 600, 600)
  drag(event, 'move', 364.7, 566.7)
  expect(window.setPosition).toHaveBeenLastCalledWith(0, 0)
})

it('saves the new dimensions when getBounds has not caught up with setBounds', () => {
  const start = { x: 100, y: 100, width: 600, height: 200 }
  const window = {
    webContents: {}, getBounds: () => ({ ...start }),
    setBounds: vi.fn(), setIgnoreMouseEvents: vi.fn(), setShape: vi.fn(),
    on: vi.fn(), once: vi.fn(), isVisible: () => true
  }
  registerDisplayIpc({ subtitleWindow: window } as never)
  const resize = handlers.get('subtitle-pointer-resize')!
  const event = { sender: window.webContents }
  resize(event, 'start', 'nw', 105, 105)
  resize(event, 'end', 'nw', 140, 130)
  const expected = { x: 135, y: 125, width: 565, height: 175 }
  expect(window.setBounds).toHaveBeenLastCalledWith(expected)
  expect(saved.subtitlePositions).toMatchObject({ '1': expected })
})
