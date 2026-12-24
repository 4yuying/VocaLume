import { expect, test } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtempSync, symlinkSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { openObsRelease } from './obs-release-render'
import type { TranslationResult } from '../src/engines/types'

test('Intel DMG starts and writes Japanese desktop and OBS captions', async () => {
  test.skip(!process.env.QA_INTEL_APP || !process.env.QA_MODELS, 'Requires a mounted Intel DMG and SenseVoice model')
  test.setTimeout(180_000)
  const profile = mkdtempSync(join(tmpdir(), 'vocalume-intel-'))
  symlinkSync(process.env.QA_MODELS!, join(profile, 'models'), 'dir')
  const fromDesktop = createRequire(resolve('package.json'))
  const { readWave } = fromDesktop('sherpa-onnx-node')
  const audio = Array.from(readWave(resolve('../extension/tests/japanese-fixture.wav')).samples as Float32Array)
  const app = await electron.launch({
    executablePath: process.env.QA_INTEL_APP,
    args: ['--user-data-dir=' + profile],
    env: { ...process.env, SKIP_ONBOARDING: '1' }
  })
  let obs: Awaited<ReturnType<typeof openObsRelease>> | undefined
  try {
    expect(await app.evaluate(({ app }) => ({
      arch: process.arch, version: app.getVersion(), packaged: app.getAppPath().endsWith('app.asar')
    }))).toEqual({ arch: 'x64', version: '4.6.9', packaged: true })
    await expect.poll(() => app.windows().some(page => page.url().includes('#/subtitle')), { timeout: 30_000 }).toBe(true)
    const overlay = app.windows().find(page => page.url().includes('#/subtitle'))!
    const settings = app.windows().find(page => page.url().endsWith('/index.html'))!
    await (await app.browserWindow(overlay)).evaluate(window => window.showInactive())
    await settings.waitForFunction(() => !!window.api?.pipelineStart)
    const status = await settings.evaluate(async () => {
      await window.api.configureObsCaptionTransport('file', '')
      return window.api.configureObsCaptions('bilingual')
    })
    if (process.env.QA_OBS_BINARY) obs = await openObsRelease(process.env.QA_OBS_BINARY, status)
    const result = await settings.evaluate(async samples => {
      await window.api.saveSettings({ sourceLanguage: 'ja', targetLanguage: 'ja' })
      const start = await window.api.pipelineStart({ mode: 'cascade', sttEngineId: 'sensevoice-sherpa', translatorEngineId: 'google-public-translate' }, true)
      if (!start.success) throw Error(JSON.stringify(start))
      return window.api.finalizeStreaming(samples) as Promise<TranslationResult | null>
    }, audio)
    expect(result?.sourceText).toMatch(/[\u3040-\u30ff]/)
    await expect(overlay.getByText(result!.translatedText, { exact: true }).first()).toBeVisible()
    await expect.poll(() => readFileSync(status.path, 'utf8').replace(/\s/g, '')).toContain(result!.translatedText.replace(/\s/g, ''))
    await obs?.assertFrame('caption', true)
    await settings.evaluate(() => window.api.pipelineStop())
    await expect.poll(() => readFileSync(status.path, 'utf8')).toBe('')
    await obs?.assertFrame('cleared', false)
    console.log('Intel DMG, desktop overlay and OBS caption file passed')
  } finally {
    obs?.close()
    await app.close()
  }
})
