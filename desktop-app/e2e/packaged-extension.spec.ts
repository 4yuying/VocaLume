import { expect, test } from '@playwright/test'
import { _electron as electron, chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('packaged Chromium extension translates with the installed beta and the browser offline', async () => {
  const executable = process.env.BETA_EXECUTABLE
  const extension = process.env.BETA_EXTENSION_DIR
  test.skip(!executable || !extension || process.platform !== 'win32', 'Requires installed Windows beta and unpacked extension artifact')
  test.setTimeout(360_000)
  const app = await electron.launch({
    executablePath: executable!,
    args: ['--user-data-dir=' + mkdtempSync(join(tmpdir(), 'vl-app-'))],
    env: { ...process.env, SKIP_ONBOARDING: '1' }
  })
  try {
    const settings = await app.firstWindow()
    await settings.waitForFunction(() => Boolean(window.api?.pipelineStart))
    await settings.evaluate(() => window.api.saveSettings({ translationEngine: 'offline-plamo3' }))
    const browser = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'vl-chromium-')), {
      channel: 'chromium',
      args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension]
    })
    try {
      const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker')
      const id = new URL(worker.url()).host
      execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
        join(extension!, 'desktop/install-windows.ps1'), '-ExtensionId', id, '-App', executable!])
      // Chromium and Chrome use separate registry roots for native host discovery.
      execFileSync('reg.exe', ['copy',
        'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\org.jtl.companion',
        'HKCU\\Software\\Chromium\\NativeMessagingHosts\\org.jtl.companion', '/f'])
      const popup = await browser.newPage()
      await popup.goto('chrome-extension://' + id + '/popup.html')
      await browser.setOffline(true)
      const translated = await popup.evaluate(async () => {
        const runtime = Reflect.get(window, 'chrome').runtime
        const { NativeClient } = await import(runtime.getURL('native-client.mjs'))
        const client = new NativeClient(runtime)
        try {
          const status = await client.request('status')
          const result = await client.request('translate', { text: 'I installed two mods for the game.', direction: 'en-zh' }, 240_000)
          return { status, result }
        } finally { client.close() }
      })
      expect(translated.status.desktopUI).toBe(true)
      expect(translated.result.text).toContain('模組')
      expect(translated.result.text).not.toContain('管理員')
    } finally { await browser.close() }
  } finally { await app.close() }
})
