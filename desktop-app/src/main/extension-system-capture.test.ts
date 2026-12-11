import { it, expect, vi } from 'vitest'
import { EventEmitter } from 'events'
import { ExtensionSystemCapture, SYSTEM_CAPTURE_START_TIMEOUT_MS } from './extension-system-capture'
import { syncFloatingWindow } from './floating-window'
import type { AppContext } from './app-context'

/** A fake App: the renderer starts or stops the pipeline when it receives the shortcut action. */
function fakeApp({ respondAfter = 0, loading = false, overlayVisible = true } = {}) {
  let clock = 0
  const sent: string[] = []
  const pipeline = Object.assign(new EventEmitter(), { active: false })
  const contents = Object.assign(new EventEmitter(), {
    throttled: true,
    isLoading: vi.fn(() => loading),
    isDestroyed: () => false,
    setBackgroundThrottling: vi.fn((value: boolean) => { contents.throttled = value }),
    send: vi.fn((channel: string, action: string) => {
      sent.push(`${channel}:${action}`)
      if (sent.length <= respondAfter) return
      if (action === 'toggle-capture-start') pipeline.active = true
      if (action === 'toggle-capture-stop') pipeline.active = false
    })
  })
  const window = { webContents: contents, isDestroyed: () => false }
  const overlay = { visible: overlayVisible, isDestroyed: () => false,
    isVisible: () => overlay.visible, hide: vi.fn(() => { overlay.visible = false }), showInactive: vi.fn(() => { overlay.visible = true }) }
  const openDesktopRenderer = vi.fn(() => { ctx.mainWindow = window as never; return window as never })
  const ctx = { pipeline, mainWindow: null, subtitleWindow: overlay, openDesktopRenderer } as unknown as AppContext
  const wait = async (ms: number): Promise<void> => { clock += ms }
  const capture = new ExtensionSystemCapture(ctx, wait, () => clock)
  return { ctx, capture, pipeline, contents, overlay, sent, openDesktopRenderer }
}

it('starts App capture in a hidden renderer, keeps it unthrottled, and hides the floating captions', async () => {
  // Arrange
  const app = fakeApp()
  // Act
  await app.capture.start()
  // Assert
  expect(app.openDesktopRenderer).toHaveBeenCalledOnce()
  expect(app.sent).toEqual(['shortcut-action:toggle-capture-start'])
  expect(app.pipeline.active).toBe(true)
  expect(app.contents.throttled).toBe(false)
  expect(app.overlay.visible).toBe(false)
  expect(app.ctx.extensionSystemCapture).toBe(true)
  expect(app.capture.active).toBe(true)
})

it('repeats the start action until a renderer that was still loading settings begins capture', async () => {
  const app = fakeApp({ respondAfter: 2 })
  await app.capture.start()
  expect(app.sent).toEqual(Array(3).fill('shortcut-action:toggle-capture-start'))
  expect(app.pipeline.active).toBe(true)
})

it('waits for a new renderer to load before asking it to capture', async () => {
  const app = fakeApp({ loading: true })
  const starting = app.capture.start()
  await Promise.resolve()
  expect(app.sent).toEqual([])
  app.contents.emit('did-finish-load')
  await starting
  expect(app.sent).toEqual(['shortcut-action:toggle-capture-start'])
})

it('gives up after the start timeout, restores throttling, and shows no floating window for a capture that never ran', async () => {
  const app = fakeApp({ respondAfter: Infinity })
  await expect(app.capture.start()).rejects.toThrow(/did not start/)
  expect(app.sent.length).toBe(Math.ceil(SYSTEM_CAPTURE_START_TIMEOUT_MS / 2000))
  expect(app.capture.active).toBe(false)
  expect(app.overlay.visible).toBe(false)
  expect(app.contents.throttled).toBe(true)
  expect(app.ctx.extensionSystemCapture).toBe(false)
})

it('stops only the capture it started, closes the floating window with it, and the App\'s own next capture shows it', async () => {
  const app = fakeApp()
  // Nothing started here: a capture the user runs in the App is left alone.
  app.pipeline.active = true
  expect(await app.capture.stop()).toEqual({ stopped: false })
  expect(app.sent).toEqual([])
  app.pipeline.active = false
  await app.capture.start()
  expect(await app.capture.stop()).toEqual({ stopped: true })
  expect(app.sent.at(-1)).toBe('shortcut-action:toggle-capture-stop')
  expect(app.pipeline.active).toBe(false)
  // Translation is off: no floating window for a stopped capture.
  expect(app.overlay.showInactive).not.toHaveBeenCalled()
  expect(app.overlay.visible).toBe(false)
  expect(app.contents.throttled).toBe(true)
  expect(app.capture.active).toBe(false)
  // Radio started in the App later: its floating window returns.
  app.pipeline.active = true
  expect(syncFloatingWindow(app.ctx)).toBe(true)
  expect(app.overlay.visible).toBe(true)
})

it('keeps the floating window hidden while a browser starts its own capture', async () => {
  const app = fakeApp()
  await app.capture.start()
  await app.capture.stop()
  // A browser starts its capture again: still the browser's captions.
  await app.capture.start()
  expect(syncFloatingWindow(app.ctx)).toBe(false)
  expect(app.overlay.visible).toBe(false)
})

it('stops the App\'s own capture when translation is turned off, however it started', async () => {
  // Arrange: radio running in the App, floating window showing.
  const app = fakeApp()
  app.pipeline.active = true
  app.ctx.mainWindow = { webContents: app.contents, isDestroyed: () => false } as never
  // Act
  expect(await app.capture.stopApp()).toEqual({ stopped: true })
  // Assert
  expect(app.sent).toEqual(['shortcut-action:toggle-capture-stop'])
  expect(app.overlay.visible).toBe(false)
})

it('does not show an overlay that was already hidden before the extension started', async () => {
  const app = fakeApp({ overlayVisible: false })
  await app.capture.start()
  await app.capture.stop()
  expect(app.overlay.showInactive).not.toHaveBeenCalled()
})

it('releases ownership when the capture is stopped from the App itself', async () => {
  const app = fakeApp()
  await app.capture.start()
  app.pipeline.active = false
  app.capture.onState('idle')
  expect(app.capture.active).toBe(false)
  // A later capture the user starts in the App is not stopped by the extension.
  app.pipeline.active = true
  expect(await app.capture.stop()).toEqual({ stopped: false })
  expect(app.sent.filter(action => action.endsWith('stop'))).toEqual([])
})

it('hands a browser-started capture to the App: capture keeps running, the floating window returns, and the extension can no longer stop it', async () => {
  // Arrange
  const app = fakeApp()
  await app.capture.start()
  // Act
  const moved = app.capture.handBack()
  // Assert
  expect(moved).toBe(true)
  expect(app.pipeline.active).toBe(true)
  expect(app.overlay.visible).toBe(true)
  expect(app.ctx.extensionSystemCapture).toBe(false)
  expect(app.capture.active).toBe(false)
  expect(await app.capture.stop()).toEqual({ stopped: false })
  expect(app.pipeline.active).toBe(true)
  expect(app.sent).toEqual(['shortcut-action:toggle-capture-start'])
})

it('has nothing to hand back for a capture started in the App itself', () => {
  // Arrange: radio captions started from the App, floating window showing.
  const app = fakeApp()
  app.pipeline.active = true
  // Act + Assert
  expect(app.capture.handBack()).toBe(false)
  expect(app.overlay.hide).not.toHaveBeenCalled()
  expect(app.overlay.visible).toBe(true)
})
