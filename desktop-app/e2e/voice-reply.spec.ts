import { test, expect } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'

test('the first voice shortcut opens the tab, records once, and sends typed PCM over IPC', async () => {
  const profile = mkdtempSync(resolve(tmpdir(), 'vocalume-voice-reply-'))
  const app = await electron.launch({
    args: [resolve(__dirname, 'isolated-bootstrap.cjs')],
    env: { ...process.env, JTL_UI_PROFILE: profile, ELECTRON_DISABLE_GPU: '1', SKIP_ONBOARDING: '1' }
  })
  try {
    const find = () => app.windows().find(window => window.url().endsWith('/index.html'))
    await expect.poll(() => Boolean(find()), { timeout: 20_000 }).toBe(true)
    const page = find()!
    await page.locator('.interface-language select').selectOption('en')
    const tab = page.getByRole('tab', { name: 'Text translation', exact: true })
    await expect(tab).toHaveAttribute('aria-selected', 'false')

    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('voice-reply')
      ipcMain.handle('voice-reply', (_event, audio: unknown, from: string, to: string) => {
        if (!(audio instanceof Float32Array) || audio.length !== 16_000 || audio[100] !== 0.25 || from !== 'zh' || to !== 'ja') {
          throw new Error('Incorrect voice reply input')
        }
        return { original: '明天見', translation: 'また明日', audio: new Float32Array([0.125, 0.25]), sampleRate: 24_000 }
      })
    })

    await page.evaluate(() => {
      const fixture = {
        requests: 0,
        tracksStopped: 0,
        playbackSample: 0,
        allowMicrophone: (): void => {},
      }
      Object.assign(window, { voiceFixture: fixture })
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        value: () => {
          fixture.requests++
          return new Promise(resolve => {
            fixture.allowMicrophone = () => resolve({ getTracks: () => [{ stop: () => { fixture.tracksStopped++ } }] })
          })
        },
      })
      Object.assign(window, {
        MediaRecorder: class {
          state = 'inactive'
          mimeType = 'audio/webm'
          ondataavailable: ((event: { data: Blob }) => void) | null = null
          onstop: (() => void) | null = null
          constructor(readonly stream: MediaStream) {}
          start() { this.state = 'recording' }
          stop() {
            this.state = 'inactive'
            this.ondataavailable?.({ data: new Blob(['recording']) })
            queueMicrotask(() => this.onstop?.())
          }
        },
        AudioContext: class {
          destination = {}
          async decodeAudioData() {
            return { getChannelData: () => new Float32Array(16_000).fill(0.25) }
          }
          createBuffer() {
            return { copyToChannel: (samples: Float32Array) => { fixture.playbackSample = samples[1] } }
          }
          createGain() { return { gain: { value: 0 }, connect() {} } }
          createBufferSource() {
            return { onended: null as (() => void) | null, connect() {}, start() { this.onended?.() } }
          }
          async close() {}
        },
      })
    })

    const shortcut = () => app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/index.html'))
        ?.webContents.send('shortcut-action', 'voice-reply-toggle')
    })
    const stats = () => page.evaluate(() => {
      const { requests, tracksStopped, playbackSample } = (window as unknown as {
        voiceFixture: { requests: number; tracksStopped: number; playbackSample: number }
      }).voiceFixture
      return { requests, tracksStopped, playbackSample }
    })
    await shortcut()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    await expect.poll(async () => (await stats()).requests).toBe(1)
    await expect(page.getByRole('button', { name: 'Start speaking', exact: true })).toBeDisabled()
    await page.evaluate(() => {
      (window as unknown as { voiceFixture: { allowMicrophone: () => void } }).voiceFixture.allowMicrophone()
    })
    await expect(page.getByRole('button', { name: 'Stop and translate', exact: true })).toBeEnabled()
    await shortcut()
    const voice = page.locator('.voice-reply')
    await expect(voice.getByLabel('You said', { exact: true })).toHaveValue('明天見')
    await expect(voice.getByLabel('Translated message', { exact: true })).toHaveValue('また明日')
    await expect.poll(stats).toEqual({ requests: 1, tracksStopped: 1, playbackSample: 0.25 })
  } finally {
    try {
      await app.close()
    } finally {
      rmSync(profile, { recursive: true, force: true })
    }
  }
})
