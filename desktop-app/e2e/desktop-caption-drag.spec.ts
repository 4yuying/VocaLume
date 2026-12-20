import { expect, test } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

test('the desktop caption window keeps its new position and size', async () => {
  test.setTimeout(120_000)
  const profile = mkdtempSync(join(tmpdir(), 'vocalume-caption-drag-'))
  const app = await electron.launch({
    args: [
      resolve('e2e/isolated-bootstrap.cjs'),
      ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : [])
    ],
    env: { ...process.env, JTL_UI_PROFILE: profile, ELECTRON_DISABLE_GPU: '1', SKIP_ONBOARDING: '1' }
  })
  try {
    const overlayPage = () => app.windows().find(page => page.url().endsWith('#/subtitle'))
    // Match the packaged OBS startup budget on cold Mac runners.
    await expect.poll(() => Boolean(overlayPage()), { timeout: 30_000 }).toBe(true)
    const overlay = overlayPage()!
    const overlayWindow = await app.browserWindow(overlay)
    await expect(overlay.locator('[data-caption-box]')).toBeAttached({ timeout: 15_000 })
    await overlay.evaluate(() => window.api.toggleSubtitleDragMode(true))
    await expect(overlay.locator('[data-resize="nw"]')).toBeAttached()
    const start = await app.evaluate(({ screen }) => {
      const { x, y } = screen.getPrimaryDisplay().workArea
      return { x: x + 100, y: y + 140, width: 460, height: 180 }
    })
    const rendererBounds = () => overlay.evaluate(() => ({ x: screenX, y: screenY, width: innerWidth, height: innerHeight }))
    // CDP turns local mouse coordinates into screen coordinates in the renderer.
    // On cold runners, initial display metrics can restore saved bounds after
    // the window attaches. Establish the test geometry before sending input.
    await expect.poll(async () => {
      await overlayWindow.evaluate((win, bounds) => win.setBounds(bounds), start)
      return rendererBounds()
    }, { timeout: 20_000, intervals: [250, 500, 1_000] }).toEqual(start)
    // The north-west grip moves the window origin while changing both dimensions.
    const grip = overlay.locator('[data-resize="nw"]')
    await grip.hover()
    const corner = (await grip.boundingBox())!
    const x = corner.x + corner.width / 2
    const y = corner.y + corner.height / 2
    await overlay.mouse.down()
    await overlay.mouse.move(x + 35, y + 25)
    const resized = { x: start.x + 35, y: start.y + 25, width: start.width - 35, height: start.height - 25 }
    await expect.poll(() => overlayWindow.evaluate(win => win.getBounds())).toEqual(resized)
    await overlay.mouse.up()
    await expect.poll(rendererBounds).toEqual(resized)

    await overlay.mouse.move(85, 65)
    await overlay.mouse.down()
    await overlay.mouse.move(130, 80)
    const moved = { ...resized, x: resized.x + 45, y: resized.y + 15 }
    await expect.poll(() => overlayWindow.evaluate(win => win.getBounds())).toEqual(moved)
    await overlay.mouse.up()
    await overlay.getByRole('button').click()
    await expect.poll(() => overlay.evaluate(() => window.api.getSubtitleInteractionMode())).toBe('view')

    await expect.poll(() => overlayWindow.evaluate(win => win.getBounds())).toEqual(moved)

    // Reapply the saved display placement after moving the native window away.
    const display = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().id)
    await overlayWindow.evaluate((win, bounds) => win.setBounds(bounds), start)
    await overlay.evaluate(id => window.api.moveSubtitleToDisplay(id), display)
    await expect.poll(() => overlayWindow.evaluate(win => win.getBounds())).toEqual(moved)
  } finally {
    await app.close()
    rmSync(profile, { force: true, recursive: true })
  }
})
