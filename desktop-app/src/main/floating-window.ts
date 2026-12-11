import type { AppContext } from './app-context'
import type { SubtitleSettings } from './store'

import { FLOATING_FONT_MAX, FLOATING_FONT_MIN, FLOATING_OPACITY_MAX, FLOATING_OPACITY_MIN } from '../floating-window-limits'

/**
 * Whether the App is capturing. Recovery briefly leaves the running states
 * without ending the session, so an open session also counts.
 */
export function appCapturing(ctx: AppContext): boolean {
  const pipeline = ctx.pipeline
  return !!ctx.pipelineStarting || !!pipeline?.active || (pipeline?.sessionStartTime ?? null) !== null
}

/**
 * The floating caption window shows exactly when the App is capturing and no
 * browser is showing the captions: YouTube CC and the floating window are never
 * on screen together, and nothing shows while translation is off.
 */
export function floatingWindowWanted(ctx: AppContext): boolean {
  if (ctx.floatingWindowPositioning) return true
  return appCapturing(ctx) && !ctx.floatingWindowHiddenByUser &&
    !ctx.browserShowsCaptions && !ctx.extensionSystemCapture && !ctx.extensionConnected
}

/** Shows or hides the floating window to match floatingWindowWanted. Returns whether it shows. */
export function syncFloatingWindow(ctx: AppContext): boolean {
  // Hiding lasts for one session: the next capture shows the window again.
  if (!appCapturing(ctx)) ctx.floatingWindowHiddenByUser = false
  const window = ctx.subtitleWindow
  if (!window || window.isDestroyed()) return false
  const wanted = floatingWindowWanted(ctx)
  if (wanted && !window.isVisible()) window.showInactive()
  else if (!wanted && window.isVisible()) window.hide()
  return wanted
}

/** A change from the floating window's toolbar: font size, background opacity, bilingual or translation only. */
export interface FloatingAdjustment { fontSize?: number; backgroundOpacity?: number; translationOnly?: boolean }

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(value)))

/** Applies a toolbar change to the saved settings, or null when it holds nothing valid. */
export function adjustFloatingSettings(previous: SubtitleSettings, change: unknown): SubtitleSettings | null {
  if (!change || typeof change !== 'object') return null
  const { fontSize, backgroundOpacity, translationOnly } = change as Record<string, unknown>
  const next: SubtitleSettings = { ...previous }
  let changed = false
  if (typeof fontSize === 'number' && Number.isFinite(fontSize)) {
    next.fontSize = clamp(fontSize, FLOATING_FONT_MIN, FLOATING_FONT_MAX); changed = true
  }
  if (typeof backgroundOpacity === 'number' && Number.isFinite(backgroundOpacity)) {
    next.backgroundOpacity = clamp(backgroundOpacity, FLOATING_OPACITY_MIN, FLOATING_OPACITY_MAX); changed = true
  }
  if (typeof translationOnly === 'boolean') { next.translationOnly = translationOnly; changed = true }
  return changed ? next : null
}
