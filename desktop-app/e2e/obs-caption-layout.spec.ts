import { chromium, expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { startObsBrowserCaption, pushObsBrowserCaption } from '../src/main/obs-browser-caption'

test('the imported OBS source can be moved and retains the newest line in a small viewport', async () => {
  const scene = JSON.parse(readFileSync('src/renderer/components/settings/obs-browser-scene.json', 'utf8'))
  const source = scene.sources.find((source: { id: string }) => source.id === 'browser_source')
  const item = scene.sources.find((source: { id: string }) => source.id === 'scene').settings.items[0]
  expect(scene.preview_locked).toBe(false)
  expect(item.locked).toBe(false)
  expect(item.source_uuid).toBe(source.uuid)
  expect(item.pos.x + source.settings.width / 2).toBe(item.scale_ref.x / 2)
  expect(item.pos.y + source.settings.height).toBeLessThan(item.scale_ref.y)

  const url = await startObsBrowserCaption()
  expect(url).toBe(source.settings.url)
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL })
  try {
    const page = await browser.newPage({ viewport: { width: source.settings.width, height: source.settings.height } })
    await page.goto(url)
    const output = page.locator('#caption')
    pushObsBrowserCaption('第一行\n最後一行')
    await expect(output).toHaveText('第一行\n最後一行')
    await expect(output).toHaveCSS('font-size', '36px')

    await page.setViewportSize({ width: 220, height: 70 })
    const latest = '最後一行'
    const caption = ('需要換行的字幕'.repeat(18) + '\n').repeat(3) + latest
    pushObsBrowserCaption(caption)
    await expect(output).toHaveText(caption)
    const rect = await output.evaluate(node => {
      const range = document.createRange()
      const text = node.firstChild!
      range.setStart(text, text.textContent!.length - 1)
      range.setEnd(text, text.textContent!.length)
      const { top, bottom, left, right } = range.getBoundingClientRect()
      return { top, bottom, left, right }
    })
    expect(rect.top).toBeGreaterThanOrEqual(0)
    expect(rect.bottom).toBeLessThanOrEqual(70)
    expect(rect.left).toBeGreaterThanOrEqual(0)
    expect(rect.right).toBeLessThanOrEqual(220)
    pushObsBrowserCaption('')
    await expect(output).toBeEmpty()
  } finally {
    await browser.close()
  }
})
