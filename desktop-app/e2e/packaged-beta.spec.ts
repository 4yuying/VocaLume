import { expect, test } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { mkdtempSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createConnection } from 'node:net'
import { createInterface } from 'node:readline'
import { once } from 'node:events'

test('the packaged beta opens its desktop UI', async () => {
  const executable = process.env.BETA_EXECUTABLE
  test.skip(!executable, 'Requires the beta package')
  test.setTimeout(360_000)
  const profile = mkdtempSync(join(tmpdir(), 'vl-beta-'))
  const linux = process.platform === 'linux'
  const app = await electron.launch({
    executablePath: resolve(executable!),
    args: ['--user-data-dir=' + profile, ...(linux ? ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] : [])],
    env: { ...process.env, SKIP_ONBOARDING: '1' },
    timeout: 60_000
  })
  try {
    expect(await app.evaluate(({ app }) => ({ version: app.getVersion(), packaged: app.isPackaged })))
      .toEqual({ version: '4.7.0', packaged: true })
    await expect.poll(() => app.windows().some(page => page.url().includes('#/subtitle')), { timeout: 30_000 }).toBe(true)
    const settings = app.windows().find(page => !page.url().includes('#/subtitle'))
    expect(settings).toBeDefined()
    await settings!.waitForFunction(() => Boolean(window.api?.pipelineStart))
    if (process.env.BETA_EXTENSION_NATIVE_CLIENT) {
      const { NativeClient } = await import(pathToFileURL(process.env.BETA_EXTENSION_NATIVE_CLIENT).href)
      const socket = createConnection(join(homedir(), 'Library/Application Support/JapaneseLiveCaption/desktop.sock'))
      await once(socket, 'connect')
      const lines = createInterface({ input: socket })
      // The extension client sends the production companion protocol over a
      // test adapter in place of the browser-managed native messaging port.
      const client = new NativeClient({
        connectNative: () => ({
          onMessage: { addListener: (listener: (reply: unknown) => void) => lines.on('line', line => listener(JSON.parse(line))) },
          onDisconnect: { addListener: (listener: () => void) => socket.once('close', listener) },
          postMessage: (request: unknown) => socket.write(JSON.stringify(request) + '\n'),
          disconnect: () => socket.destroy()
        })
      })
      try {
        const answer = await client.request('translate', { text: 'I installed two mods for the game.', direction: 'en-zh' }, 240_000)
        expect(answer.text).toContain('模組')
        expect(answer.text).not.toContain('管理員')
        const greeting = await client.request('translate', { text: 'Good thur', direction: 'en-zh' })
        expect(greeting.text).toBe('星期四愉快！')
      } finally {
        client.close()
        lines.close()
        socket.destroy()
      }
    }
  } finally {
    await app.close()
  }
})
