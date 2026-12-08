import { test, expect } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { resolve } from 'node:path'
import { existsSync, mkdtempSync, symlinkSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'

test('select Cantonese and display mixed Cantonese and English in the caption window', async () => {
  const packaged = process.env.YUE_PACKAGED_APP
  test.setTimeout(packaged ? 600_000 : 180_000)
  const profile = mkdtempSync(resolve(tmpdir(), 'vocalume-yue-'))
  if (packaged) {
    expect(existsSync(resolve(profile, 'models'))).toBe(false)
  } else {
    symlinkSync(resolve(process.env.YUE_MODELS!), resolve(profile, 'models'), process.platform === 'win32' ? 'junction' : 'dir')
  }
  const app = await electron.launch({
    ...(packaged ? { executablePath: resolve(packaged) } : {}),
    args: [packaged ? '--user-data-dir=' + profile : resolve('e2e/isolated-bootstrap.cjs'), ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : [])],
    env: { ...process.env, JTL_UI_PROFILE: profile, ELECTRON_DISABLE_GPU: '1', SKIP_ONBOARDING: '1' }
  })
  try {
    if (packaged) {
      expect(await app.evaluate(({ app }) => app.getVersion())).toBe('4.7.0')
      expect(existsSync(resolve(profile, 'models', 'sherpa-onnx'))).toBe(false)
      if (process.platform === 'win32') {
        const bundled7Zip = await app.evaluate(() => process.resourcesPath + '/7zip/7za.exe')
        expect(existsSync(bundled7Zip)).toBe(true)
      }
      if (process.platform === 'linux') {
        const fuse = await app.evaluate(({ app }) => {
          const mountInfo = process.getBuiltinModule('node:fs')!.readFileSync('/proc/self/mountinfo', 'utf8')
          return mountInfo.split('\n').some(line => {
            const [fields, fs] = line.split(' - ')
            const point = fields.split(' ')[4]
            return point && app.getAppPath().startsWith(point + '/') && fs?.startsWith('fuse')
          })
        })
        expect(fuse, 'AppImage must run from its FUSE mount').toBe(true)
      }
    }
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
    await settings.evaluate(() => {
      const messages: string[] = []
      Reflect.set(window, 'yueSmokeStatus', messages)
      window.api.onStatusUpdate(message => messages.push(message))
    })
    const result = await settings.evaluate(async ({ samples, sourceLanguage }) => {
      await window.api.saveSettings({ sourceLanguage, targetLanguage: 'zh' })
      const started = await window.api.pipelineStart({ mode: 'cascade', sttEngineId: 'whisper-local', translatorEngineId: 'google-public-translate' }, true)
      if (!started.success) throw new Error(JSON.stringify(started))
      return window.api.processAudio(samples)
    }, { samples: audio, sourceLanguage })
    if (packaged) {
      const statuses: string[] = await settings.evaluate(() => Reflect.get(window, 'yueSmokeStatus'))
      expect(statuses.some(message => message.includes('Downloading SenseVoice'))).toBe(true)
      expect(statuses).toContain('Extracting SenseVoice model...')
      expect(statuses).toContain('SenseVoice Small (sherpa-onnx) ready')
      const model = resolve(profile, 'models', 'sherpa-onnx', 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17')
      expect(existsSync(resolve(model, 'model.int8.onnx'))).toBe(true)
      expect(existsSync(resolve(model, 'tokens.txt'))).toBe(true)
      console.log('Verified first-run download and extraction from the packaged app')
    }
    expect(result?.sourceText).toMatch(/今個\s*video/i)
    expect(result?.sourceText).not.toContain('今个')
    if (packaged) console.log('Cantonese caption:', result?.sourceText)
    await expect(overlay.getByText(/今個\s*video/i).first()).toBeVisible()
    await expect.poll(() => readFileSync(obs.path, 'utf8')).toMatch(/今個\s*video/i)
    await app.evaluate(async ({ BrowserWindow }, url) => {
      const browser = new BrowserWindow({ show: false })
      await browser.loadURL(url)
    }, obs.browserUrl)
    await expect.poll(() => app.windows().some(page => page.url() === obs.browserUrl)).toBe(true)
    const browser = app.windows().find(page => page.url() === obs.browserUrl)!
    await expect(browser.locator('#caption')).toHaveText(/今個\s*video/i)
    console.log('OBS UTF-8 file and live Browser Source page passed')
    console.log('Verified spoken-language selection and mixed Cantonese/English caption in the real overlay')
  } finally {
    await app.close()
  }
})
