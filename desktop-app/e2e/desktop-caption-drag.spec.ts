import { expect, test } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

test('a pointer drag moves the actual desktop caption window', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'vocalume-caption-drag-'))
  const app = await electron.launch({
    args: [resolve('e2e/isolated-bootstrap.cjs')],
    env: { ...process.env, JTL_UI_PROFILE: profile, ELECTRON_DISABLE_GPU: '1', SKIP_ONBOARDING: '1' }
  })
  try {
    const overlayPage = () => app.windows().find(page => page.url().endsWith('#/subtitle'))
    await expect.poll(() => Boolean(overlayPage())).toBe(true)
    const overlay = overlayPage()!
    const window = await app.browserWindow(overlay)
    await overlay.evaluate(() => window.api.toggleSubtitleDragMode(true))
    await expect(overlay.getByText('拖曳以調整位置').or(overlay.getByText('Drag to reposition'))).toBeAttached()
    await window.evaluate(win => { win.setBounds({ x: 100, y: 180, width: 600, height: 200 }); win.showInactive() })
    const before = await window.evaluate(win => win.getPosition())
    await overlay.mouse.move(85, 25)
    await overlay.mouse.down()
    await overlay.mouse.move(130, 40)
    await expect.poll(() => window.evaluate(win => win.getPosition())).toEqual([before[0] + 45, before[1] + 15])
    // CDP mouse input uses window-local coordinates. Keep the release at the
    // same screen point after the real BrowserWindow has moved.
    const cdp = await overlay.context().newCDPSession(overlay)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', x: 85, y: 25, clickCount: 1 })
    await expect.poll(() => window.evaluate(win => win.getPosition())).toEqual([before[0] + 45, before[1] + 15])
  } finally {
    await app.close()
    rmSync(profile, { force: true, recursive: true })
  }
})
