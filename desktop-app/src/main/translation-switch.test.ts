import { it, expect, vi } from 'vitest'
import { EventEmitter } from 'events'
import { ExtensionSystemCapture } from './extension-system-capture'
import { createTranslationSwitch } from './translation-switch'
import type { AppContext } from './app-context'

/** A fake App whose renderer starts and stops capture on the shortcut actions. */
function fakeApp() {
  const sent: string[] = []
  const pipeline = Object.assign(new EventEmitter(), { active: false, sessionStartTime: null as number | null })
  const contents = Object.assign(new EventEmitter(), {
    isLoading: () => false, isDestroyed: () => false, setBackgroundThrottling: vi.fn(),
    send: vi.fn((channel: string, action: string) => {
      if (channel !== 'shortcut-action') return
      sent.push(action)
      pipeline.active = action === 'toggle-capture-start'
      pipeline.sessionStartTime = pipeline.active ? 1 : null
    })
  })
  const window = { webContents: contents, isDestroyed: () => false }
  const overlay = { visible: false, isDestroyed: () => false, isVisible: () => overlay.visible,
    hide: vi.fn(() => { overlay.visible = false }), showInactive: vi.fn(() => { overlay.visible = true }) }
  const ctx = { pipeline, mainWindow: null, subtitleWindow: overlay } as unknown as AppContext
  ctx.openDesktopRenderer = vi.fn(() => { ctx.mainWindow = window as never; return window as never })
  const capture = new ExtensionSystemCapture(ctx, async () => {}, () => 0)
  return { ctx, sent, pipeline, overlay, setTranslation: createTranslationSwitch(ctx, capture), capture }
}

it('on: the App captures system audio as its own session and the floating window shows', async () => {
  const app = fakeApp()
  expect(await app.setTranslation(true)).toBe(true)
  expect(app.sent).toEqual(['toggle-capture-start'])
  expect(app.overlay.visible).toBe(true)
  expect(app.ctx.extensionSystemCapture).toBe(false)
  // A browser can no longer stop it: only the switch can.
  expect(await app.capture.stop()).toEqual({ stopped: false })
  expect(app.pipeline.active).toBe(true)
})

it('on again while capturing changes nothing; audio is never restarted', async () => {
  const app = fakeApp()
  await app.setTranslation(true)
  await app.setTranslation(true)
  expect(app.sent).toEqual(['toggle-capture-start'])
})

it('off (toolbar button or the floating window close button): capture stops and nothing shows', async () => {
  const app = fakeApp()
  await app.setTranslation(true)
  expect(await app.setTranslation(false)).toBe(false)
  expect(app.sent).toEqual(['toggle-capture-start', 'toggle-capture-stop'])
  expect(app.pipeline.active).toBe(false)
  expect(app.overlay.visible).toBe(false)
})

it('applies quick clicks in order', async () => {
  const app = fakeApp()
  const results = await Promise.all([app.setTranslation(true), app.setTranslation(false), app.setTranslation(true)])
  expect(results).toEqual([true, false, true])
  expect(app.sent).toEqual(['toggle-capture-start', 'toggle-capture-stop', 'toggle-capture-start'])
})

it('leaves a media file transcription alone: the close button does not stop it', async () => {
  // Arrange: a file is being transcribed, so the pipeline is active.
  const app = fakeApp()
  app.pipeline.active = true
  app.ctx.pipelineInputOwner = 'file'
  // Act
  const on = await app.setTranslation(false)
  // Assert
  expect(on).toBe(true)
  expect(app.sent).toEqual([])
})
