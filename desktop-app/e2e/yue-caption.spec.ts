import { test, expect } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { resolve } from 'node:path'
import { mkdtempSync, symlinkSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'

test('select Cantonese and display mixed Cantonese and English in the caption window', async () => {
  test.setTimeout(180_000)
  const profile = mkdtempSync(resolve(tmpdir(), 'vocalume-yue-'))
  symlinkSync(resolve(process.env.YUE_MODELS!), resolve(profile, 'models'), process.platform === 'win32' ? 'junction' : 'dir')
  const app = await electron.launch({
    args: [resolve('e2e/isolated-bootstrap.cjs'), ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : [])],
    env: { ...process.env, JTL_UI_PROFILE: profile, ELECTRON_DISABLE_GPU: '1', SKIP_ONBOARDING: '1' }
  })
  try {
    await expect.poll(() => app.windows().some(page => page.url().includes('#/subtitle'))).toBe(true)
    const overlay = app.windows().find(page => page.url().includes('#/subtitle'))!
    const settings = app.windows().find(page => !page.url().includes('#/subtitle'))!
    const overlayWindow = await app.browserWindow(overlay)
    await overlayWindow.evaluate(window => window.showInactive())
    const language = settings.locator('select').filter({ has: settings.locator('option[value="yue"]') }).first()
    await language.selectOption('yue')
    await expect(language).toHaveValue('yue')
    const sourceLanguage = await language.inputValue()
    const obs = await settings.evaluate(async () => {
      await window.api.configureObsCaptionTransport('file', '')
      return window.api.configureObsCaptions('bilingual')
    })
    const { readWave } = createRequire(resolve('package.json'))('sherpa-onnx-node')
    const audio = Array.from(readWave(resolve('samples/0001489609.wav')).samples as Float32Array)
    const result = await settings.evaluate(async ({ samples, sourceLanguage }) => {
      await window.api.saveSettings({ sourceLanguage, targetLanguage: 'zh' })
      const started = await window.api.pipelineStart({ mode: 'cascade', sttEngineId: 'whisper-local', translatorEngineId: 'google-public-translate' }, true)
      if (!started.success) throw new Error(JSON.stringify(started))
      return window.api.processAudio(samples)
    }, { samples: audio, sourceLanguage })
    expect(result).toBeTruthy()
    await expect(overlay.getByText(/今個\s*video|今个\s*video/i).first()).toBeVisible()
    await expect.poll(() => readFileSync(obs.path, 'utf8')).toMatch(/今個\s*video|今个\s*video/i)
    await app.evaluate(async ({ BrowserWindow }, url) => {
      const browser = new BrowserWindow({ show: false })
      await browser.loadURL(url)
    }, obs.browserUrl)
    await expect.poll(() => app.windows().some(page => page.url() === obs.browserUrl)).toBe(true)
    const browser = app.windows().find(page => page.url() === obs.browserUrl)!
    await expect(browser.locator('#caption')).toHaveText(/今個\s*video|今个\s*video/i)
    console.log('OBS UTF-8 file and live Browser Source page passed')
    console.log('Verified spoken-language selection and mixed Cantonese/English caption in the real overlay')
  } finally {
    await app.close()
  }
})
