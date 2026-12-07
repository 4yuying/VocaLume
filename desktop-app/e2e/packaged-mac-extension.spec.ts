import { expect, test } from '@playwright/test'
import { chromium } from 'playwright'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const appPath = process.env.QA_APP
const extension = process.env.QA_EXTENSION

// Writes the native host registration into the home folder: for CI runners only.
test('Mac extension ZIP translates through the packaged app', async () => {
  test.skip(!process.env.CI || !appPath || !extension || process.platform !== 'darwin', 'CI Mac only')
  test.setTimeout(600_000)
  const profile = mkdtempSync(join(tmpdir(), 'vl-chromium-'))
  const args = ['--disable-extensions-except=' + resolve(extension!), '--load-extension=' + resolve(extension!)]
  let context = await chromium.launchPersistentContext(profile, { channel: 'chromium', args })
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker')
  const id = new URL(worker.url()).host
  await context.close()
  const { installMac } = createRequire(resolve('package.json'))(resolve(extension!, 'desktop/install-mac.cjs'))
  await installMac({ extensionId: id, app: resolve(appPath!) })
  const chrome = join(homedir(), 'Library/Application Support/Google/Chrome/NativeMessagingHosts')
  expect(existsSync(chrome), 'installer registered no Chrome host').toBe(true)
  for (const target of [join(profile, 'NativeMessagingHosts'), join(homedir(), 'Library/Application Support/Chromium/NativeMessagingHosts')]) {
    mkdirSync(target, { recursive: true })
    for (const file of readdirSync(chrome)) cpSync(join(chrome, file), join(target, file))
  }
  context = await chromium.launchPersistentContext(profile, { channel: 'chromium', args })
  try {
    const popup = await context.newPage()
    popup.on('console', message => console.log('popup', message.text()))
    await popup.goto('chrome-extension://' + id + '/popup.html')
    const result = await popup.evaluate(async () => {
      const runtime = Reflect.get(window, 'chrome').runtime
      const { NativeClient } = await import(runtime.getURL('native-client.mjs'))
      const client = new NativeClient(runtime)
      let last = ''
      for (let attempt = 0; attempt < 6; attempt++) {
        try { return await client.request('translate', { text: '明日は雨が降ります。', direction: 'ja-zh' }, 45_000) }
        catch (error) { last = String(error); console.log(last); await new Promise(done => setTimeout(done, 5000)) }
      }
      return { text: '', error: last }
    })
    console.log(JSON.stringify(result))
    expect(result.text).toContain('雨')
  } finally {
    // The native host started the app; Chromium cannot close while it is running.
    spawnSync('pkill', ['-f', resolve(appPath!)])
    await context.close()
  }
})
