import { describe, it, expect, vi } from 'vitest'
import { adjustFloatingSettings, floatingWindowWanted, syncFloatingWindow } from './floating-window'
import { FLOATING_FONT_MAX, FLOATING_FONT_MIN } from '../floating-window-limits'
import type { AppContext } from './app-context'
import type { SubtitleSettings } from './store'

function context(capturing: boolean, extra: Partial<AppContext> = {}) {
  const overlay = { visible: false, isDestroyed: () => false, isVisible: () => overlay.visible,
    hide: vi.fn(() => { overlay.visible = false }), showInactive: vi.fn(() => { overlay.visible = true }) }
  const ctx = { pipeline: { active: capturing, sessionStartTime: capturing ? 1 : null }, subtitleWindow: overlay, ...extra } as unknown as AppContext
  return { ctx, overlay }
}

describe('floating window visibility', () => {
  it('shows while translation is on and no browser shows the captions', () => {
    const { ctx, overlay } = context(true)
    expect(syncFloatingWindow(ctx)).toBe(true)
    expect(overlay.visible).toBe(true)
  })

  it('hides while YouTube CC shows the captions, and returns when it stops, without restarting anything', () => {
    const { ctx, overlay } = context(true)
    syncFloatingWindow(ctx)
    ctx.browserShowsCaptions = true
    expect(syncFloatingWindow(ctx)).toBe(false)
    expect(overlay.visible).toBe(false)
    ctx.browserShowsCaptions = false
    expect(syncFloatingWindow(ctx)).toBe(true)
    expect(overlay.visible).toBe(true)
  })

  it('stays closed while translation is off', () => {
    const { ctx, overlay } = context(false)
    overlay.visible = true
    expect(floatingWindowWanted(ctx)).toBe(false)
    syncFloatingWindow(ctx)
    expect(overlay.visible).toBe(false)
  })

  it('counts a session in recovery as still capturing', () => {
    const { ctx } = context(false)
    ;(ctx.pipeline as unknown as { sessionStartTime: number }).sessionStartTime = 5
    expect(floatingWindowWanted(ctx)).toBe(true)
  })
})

describe('floating window kept as the viewer left it', () => {
  it('stays hidden for the rest of the session once the viewer hides it, and returns with the next session', () => {
    // Arrange: hidden with the shortcut while capturing.
    const { ctx, overlay } = context(true)
    ctx.floatingWindowHiddenByUser = true
    // Act: recovery passes through its states and syncs again.
    syncFloatingWindow(ctx)
    // Assert
    expect(overlay.visible).toBe(false)
    // The session ends, then a new one starts.
    ;(ctx.pipeline as unknown as { active: boolean; sessionStartTime: number | null }).active = false
    ;(ctx.pipeline as unknown as { sessionStartTime: number | null }).sessionStartTime = null
    syncFloatingWindow(ctx)
    ;(ctx.pipeline as unknown as { active: boolean }).active = true
    expect(syncFloatingWindow(ctx)).toBe(true)
    expect(overlay.visible).toBe(true)
  })

  it('stays on screen while being moved or edited, even before capture starts', () => {
    const { ctx, overlay } = context(false)
    ctx.floatingWindowPositioning = true
    expect(syncFloatingWindow(ctx)).toBe(true)
    expect(overlay.visible).toBe(true)
    ctx.floatingWindowPositioning = false
    syncFloatingWindow(ctx)
    expect(overlay.visible).toBe(false)
  })
})

describe('floating window toolbar settings', () => {
  const saved = { fontSize: 30, backgroundOpacity: 78, sourceTextColor: '#fff', translatedTextColor: '#7dd3fc', position: 'bottom' } as SubtitleSettings

  it('switches between bilingual and translation only, keeping every other setting', () => {
    expect(adjustFloatingSettings(saved, { translationOnly: true })).toEqual({ ...saved, translationOnly: true })
  })

  it('keeps font size and background opacity within the settings panel ranges', () => {
    expect(adjustFloatingSettings(saved, { fontSize: 99 })?.fontSize).toBe(FLOATING_FONT_MAX)
    expect(adjustFloatingSettings(saved, { fontSize: 1 })?.fontSize).toBe(FLOATING_FONT_MIN)
    expect(adjustFloatingSettings(saved, { backgroundOpacity: 140 })?.backgroundOpacity).toBe(100)
    expect(adjustFloatingSettings(saved, { backgroundOpacity: -3 })?.backgroundOpacity).toBe(0)
  })

  it('ignores anything that is not a toolbar change', () => {
    expect(adjustFloatingSettings(saved, null)).toBeNull()
    expect(adjustFloatingSettings(saved, { fontSize: 'big', position: 'top' })).toBeNull()
  })
})
