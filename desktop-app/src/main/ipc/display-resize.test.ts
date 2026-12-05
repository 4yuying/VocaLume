import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ screen: {}, ipcMain: { on: vi.fn(), handle: vi.fn() } }))
vi.mock('../store', () => ({ store: { get: vi.fn(), set: vi.fn() } }))
vi.mock('../window-manager', () => ({
  MIN_SUBTITLE_WIDTH: 240, MIN_SUBTITLE_HEIGHT: 120,
  getSavedSubtitleBounds: vi.fn(), getSubtitleBounds: vi.fn(), isRecordCaptionLayout: vi.fn(), raiseSubtitleWindow: vi.fn(),
  toScreenPixel: (value: number) => Math.round(value) + 0
}))
vi.mock('../logger', () => ({ createLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }) }))
import { resizeSubtitleBounds } from './display-ipc'

const area = { x: 0, y: 25, width: 1536, height: 800 }
const start = { x: 400, y: 600, width: 600, height: 200 }

describe('resizeSubtitleBounds', () => {
  it('moves only the dragged edges', () => {
    expect(resizeSubtitleBounds(start, 'e', 100, 50, area)).toEqual({ x: 400, y: 600, width: 700, height: 200 })
    expect(resizeSubtitleBounds(start, 'w', -100, 50, area)).toEqual({ x: 300, y: 600, width: 700, height: 200 })
    expect(resizeSubtitleBounds(start, 'n', 30, -100, area)).toEqual({ x: 400, y: 500, width: 600, height: 300 })
    expect(resizeSubtitleBounds(start, 'se', 50, 20, area)).toEqual({ x: 400, y: 600, width: 650, height: 220 })
    expect(resizeSubtitleBounds(start, 'nw', -50, -20, area)).toEqual({ x: 350, y: 580, width: 650, height: 220 })
  })

  it('keeps a minimum size with the opposite edge fixed', () => {
    expect(resizeSubtitleBounds(start, 'w', 1000, 0, area)).toEqual({ x: 760, y: 600, width: 240, height: 200 })
    expect(resizeSubtitleBounds(start, 's', 0, -1000, area)).toEqual({ x: 400, y: 600, width: 600, height: 120 })
  })

  it('stops at the edges of the work area', () => {
    expect(resizeSubtitleBounds(start, 'e', 5000, 0, area)).toEqual({ x: 400, y: 600, width: 1136, height: 200 })
    expect(resizeSubtitleBounds(start, 'nw', -5000, -5000, area)).toEqual({ x: 0, y: 25, width: 1000, height: 775 })
  })
})

it('never hands Electron a negative zero near the screen origin', () => {
  const bounds = resizeSubtitleBounds({ x: 0, y: 0, width: 600, height: 200 }, 'nw', -0.3, -0.3, { x: -100, y: -100, width: 2000, height: 1000 })
  expect(Object.is(bounds.x, -0)).toBe(false)
  expect(Object.is(bounds.y, -0)).toBe(false)
})
