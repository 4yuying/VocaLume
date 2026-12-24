import { test, expect } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { resolve } from 'node:path'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { openObsRelease } from './obs-release-render'
import type { TranslationResult } from '../src/engines/types'

test('desktop starts and displays Korean captions from Zipformer', async () => {
  test.setTimeout(360_000)
  const profile = mkdtempSync(resolve(tmpdir(), 'vocalume-ko-'))
  const packaged = process.env.KOREAN_PACKAGED_APP
  const app = await electron.launch({
    ...(packaged ? { executablePath: resolve(packaged) } : {}),
    args: [...(packaged ? ['--user-data-dir=' + profile] : [resolve('e2e/isolated-bootstrap.cjs')]), ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : [])],
    env: { ...process.env, JTL_UI_PROFILE: profile, ELECTRON_DISABLE_GPU: '1', SKIP_ONBOARDING: '1' }
  })
  let obs: Awaited<ReturnType<typeof openObsRelease>> | undefined
  try {
    if (process.env.KOREAN_REQUIRE_FUSE === '1') {
      const { appPath, mount } = await app.evaluate(({ app }) => {
        const appPath = app.getAppPath()
        const entries = process.getBuiltinModule('node:fs')!.readFileSync('/proc/self/mountinfo', 'utf8')
        const mount = entries.split('\n').find(line => {
          const [fields, fsType] = line.split(' - ')
          const point = fields.split(' ')[4]
          return point && appPath.startsWith(point + '/') && fsType?.startsWith('fuse')
        })
        return { appPath, mount }
      })
      expect(mount, `No FUSE mount for ${appPath}`).toBeTruthy()
      console.log(`Verified FUSE mount: ${mount}`)
    }
    await expect.poll(() => app.windows().some(page => page.url().includes('#/subtitle'))).toBe(true)
    const overlay = app.windows().find(page => page.url().includes('#/subtitle'))!
    const settings = app.windows().find(page => !page.url().includes('#/subtitle'))!
    const overlayWindow = await app.browserWindow(overlay)
    await overlayWindow.evaluate(window => window.showInactive())
    await settings.waitForFunction(() => !!window.api?.pipelineStart)
    await settings.evaluate(() => {
      const statuses: string[] = []
      Object.assign(window, { koreanSmokeStatuses: statuses })
      window.api.onStatusUpdate(message => statuses.push(message))
    })
    if (process.env.CHECK_VIRTUAL_MIC === '1') {
      const status = await settings.evaluate(() => window.api.virtualMicGetStatus())
      const device = status.availableDevices.find(({ name }) => /loopback/i.test(name))
      expect(device, JSON.stringify(status)).toBeDefined()
      expect(await settings.evaluate(id => window.api.virtualMicEnable(id), device!.id)).toEqual({ success: true })
      expect((await settings.evaluate(() => window.api.virtualMicGetStatus())).enabled).toBe(true)
      expect(await settings.evaluate(() => window.api.virtualMicDisable())).toEqual({ success: true })
      await app.evaluate(async ({ app }, id) => {
        const path = process.getBuiltinModule('node:path')!
        const load = process.getBuiltinModule('node:module')!.createRequire(path.join(app.getAppPath(), 'package.json'))
        const pa = load('naudiodon')
        const device = pa.getDevices().find((item: { id: number }) => item.id === id)
        const output = new pa.AudioIO({ outOptions: {
          channelCount: 1, sampleFormat: pa.SampleFormatFloat32, sampleRate: device.defaultSampleRate,
          deviceId: id, closeOnError: false
        } })
        output.start()
        const signal = Float32Array.from({ length: Math.round(device.defaultSampleRate / 4) },
          (_, i) => 0.25 * Math.sin(2 * Math.PI * 440 * i / device.defaultSampleRate))
        await new Promise<void>((resolve, reject) => output.write(Buffer.from(signal.buffer), (error?: Error | null) => error ? reject(error) : resolve()))
        await new Promise(resolve => setTimeout(resolve, 600))
        output.quit()
      }, device!.id)
      expect(readFileSync('/tmp/vocalume-loopback.raw').some(byte => byte !== 0)).toBe(true)
    }
    const obsStatus = process.env.QA_OBS_BINARY ? await settings.evaluate(async () => {
      await window.api.configureObsCaptionTransport('file', '')
      return window.api.configureObsCaptions('bilingual')
    }) : undefined
    if (obsStatus) obs = await openObsRelease(process.env.QA_OBS_BINARY!, obsStatus)
    const audio = Array.from(readFileSync(process.env.KOREAN_PCM!).reduce<number[]>((samples, _value, index, buffer) => {
      if (index % 2 === 0) samples.push(buffer.readInt16LE(index) / 32768)
      return samples
    }, []))
    const result = await settings.evaluate(async (samples) => {
      await window.api.saveSettings({ sourceLanguage: 'ko', targetLanguage: 'ko' })
      const started = await window.api.pipelineStart({ mode: 'cascade', sttEngineId: 'whisper-local', translatorEngineId: 'google-public-translate' }, true)
      if (!started.success) throw new Error(JSON.stringify(started))
      return window.api.processAudio(samples) as Promise<TranslationResult | null>
    }, audio)
    expect(result).toBeTruthy()
    expect(await settings.evaluate(() => Reflect.get(window, 'koreanSmokeStatuses'))).toContain('Korean Zipformer ready')
    await expect(overlay.getByText(/안녕하십니까|워싱턴/).first()).toBeVisible()
    if (obs && obsStatus) {
      await expect.poll(() => readFileSync(obsStatus.path, 'utf8').replace(/\s/g, '')).toContain(result!.translatedText.replace(/\s/g, ''))
      await obs.assertFrame('caption', true)
      await settings.evaluate(() => window.api.pipelineStop())
      await expect.poll(() => readFileSync(obsStatus.path, 'utf8')).toBe('')
      await obs.assertFrame('cleared', false)
    }
  } finally {
    obs?.close()
    await app.close()
  }
})
