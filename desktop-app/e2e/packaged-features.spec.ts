import { expect, test } from '@playwright/test'
import { _electron as electron, chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const appPath = process.env.QA_APP
const extension = process.env.QA_EXTENSION

/** 16 kHz mono speech from the Mac's own voice, as WAV path and float samples. */
function speak(voice: string, text: string): { path: string; samples: number[] } {
  const dir = mkdtempSync(join(tmpdir(), 'vl-say-'))
  const aiff = join(dir, 'a.aiff'), path = join(dir, 'a.wav')
  execFileSync('say', ['-v', voice, '-o', aiff, text])
  execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', aiff, path])
  const wav = readFileSync(path), start = wav.indexOf('data') + 8
  const samples = Array.from({ length: (wav.length - start) >> 1 }, (_, i) => wav.readInt16LE(start + i * 2) / 32768)
  return { path, samples }
}

test.describe('packaged app', () => {
  test.skip(!appPath || process.platform !== 'darwin', 'Requires a packaged Mac app')
  test.setTimeout(900_000)

  async function open() {
    const profile = mkdtempSync(join(tmpdir(), 'vl-qa-'))
    if (process.env.QA_MODELS) symlinkSync(process.env.QA_MODELS, join(profile, 'models'), 'dir')
    const app = await electron.launch({ executablePath: appPath!, args: ['--user-data-dir=' + profile],
      env: { ...process.env, SKIP_ONBOARDING: '1' } })
    await expect.poll(() => app.windows().some(page => page.url().endsWith('/index.html')), { timeout: 60_000 }).toBe(true)
    const page = app.windows().find(window => window.url().endsWith('/index.html'))!
    await page.waitForFunction(() => !!window.api?.pipelineStart)
    return { app, page, profile }
  }

  test('phone connection pairs, rejects a wrong code and translates', async () => {
    const { app, page } = await open()
    try {
      const status = await page.evaluate(() => window.api.setMobileCompanion(true, false)) as { url: string; pairingCode: string }
      const base = new URL(status.url).origin
      const post = (path: string, body: unknown, token?: string) => fetch(base + path, { method: 'POST',
        headers: { 'content-type': 'application/json', origin: base, ...(token && { authorization: 'Bearer ' + token }) },
        body: JSON.stringify(body) })
      expect((await fetch(base + '/')).status).toBe(200)
      expect((await post('/pair', { code: status.pairingCode === '00000000' ? '11111111' : '00000000' })).status).toBe(401)
      const paired = await post('/pair', { code: status.pairingCode })
      expect(paired.status).toBe(200)
      const { token } = await paired.json() as { token: string }
      const translated = await post('/translate', { text: '明日は雨が降ります。', from: 'ja', to: 'zh' }, token)
      const body = await translated.text()
      console.log('phone', translated.status, body)
      expect(translated.status).toBe(200)
      expect(body).toContain('雨')
      await page.evaluate(() => window.api.setMobileCompanion(false, false))
      await expect(fetch(base + '/')).rejects.toThrow()
    } finally { await app.close() }
  })

  test('voice reply recognises Chinese, translates to Japanese and returns audio', async () => {
    test.skip(!!process.env.CI, 'GitHub macOS VMs have no Apple speech assets; run on a real Mac')
    const { app, page } = await open()
    try {
      const { samples } = speak('Meijia', '我明天晚上會回來看直播。')
      const reply = await page.evaluate(async data => {
        const result = await window.api.voiceReply(new Float32Array(data), 'zh', 'ja') as unknown as Record<string, unknown>
        return { ...result, audio: (result.audio as Float32Array | undefined)?.length }
      }, samples)
      console.log('voice reply', JSON.stringify(reply))
      expect(JSON.stringify(reply)).toMatch(/[\u3040-\u30ff]/)
      expect(reply.audio as number).toBeGreaterThan(8000)
    } finally { await app.close() }
  })

  test('file subtitles: translate, replay, edit and export SRT', async () => {
    const { app, page, profile } = await open()
    const logs: string[] = []
    app.process().stdout?.on('data', chunk => logs.push(String(chunk)))
    app.process().stderr?.on('data', chunk => logs.push(String(chunk)))
    try {
      const media = speak('Kyoko', '皆さんこんにちは。今日は東京で雨が降っています。明日は晴れるでしょう。').path
      const srt = join(profile, 'out.srt')
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as typeof dialog.showSaveDialog
      }, srt)
      if (process.env.CI) {
        // The VM has no Apple speech assets, so recognise with the bundled Whisper.
        await page.evaluate(() => window.api.saveSettings({ sttEngine: 'whisper-local', translationEngine: 'offline-plamo3' }))
        await page.reload()
        await page.waitForFunction(() => !!window.api?.pipelineStart)
      }
      await page.locator('.interface-language select').selectOption('en')
      await page.getByRole('tab', { name: 'Live translation', exact: true }).click()
      await page.locator('[aria-label="Source language"]').selectOption('ja')
      await page.locator('[aria-label="Target language"]').selectOption('zh')
      await page.locator('#settings-tab-files').click()
      await page.locator('#media-file').setInputFiles(media)
      const editor = page.locator('details.file-transcript')
      await expect(editor).toBeVisible({ timeout: 420_000 }).catch(async error => {
        console.log('ERR', String(error).slice(0, 600)); console.log('UI', await page.locator('body').innerText().then(text => text.replace(/\n+/g, ' | ').slice(0, 1500), String))
        console.log('APPLOG', logs.join('').split('\n').filter(line => !/frames\/s|control|special_|memory\]/.test(line)).slice(-40).join('\n'))
        throw error
      })
      if ((await editor.getAttribute('open')) === null) await editor.locator('summary').click()
      const exportButton = editor.locator('button.file-transcript-primary')
      await expect(exportButton).toBeEnabled({ timeout: 300_000 })
      await editor.locator('button.file-transcript-seek').first().click()
      await expect.poll(() => page.evaluate(() => {
        const player = document.querySelector<HTMLMediaElement>('audio, video')
        return player ? player.currentTime : -1
      }), { timeout: 20_000 }).toBeGreaterThan(0)
      await editor.locator('textarea').first().fill('QA 修改過的譯文')
      await exportButton.click()
      await expect.poll(() => existsSync(srt)).toBe(true)
      const text = readFileSync(srt, 'utf8')
      console.log(text)
      expect(text).toContain('QA 修改過的譯文')
      expect(text).toMatch(/\d\d:\d\d:\d\d,\d{3} --> /)
    } finally { await app.close() }
  })
})

test.describe('extension reading tools', () => {
  test.skip(!extension, 'Requires an unpacked extension')
  test.setTimeout(600_000)

  async function open() {
    const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'vl-ext-')), {
      channel: 'chromium', args: ['--disable-extensions-except=' + resolve(extension!), '--load-extension=' + resolve(extension!)]
    })
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker')
    return { context, root: 'chrome-extension://' + new URL(worker.url()).host }
  }

  test('manga OCR reads vertical Japanese on the device', async () => {
    const { context, root } = await open()
    try {
      const page = await context.newPage()
      await page.goto(root + '/popup.html')
      const result = await page.evaluate(async () => {
        const engine = await import('/reader/ocr-engine.mjs' as string)
        const canvas = Object.assign(document.createElement('canvas'), { width: 500, height: 600 })
        const draw = canvas.getContext('2d')!
        draw.fillStyle = '#fff'; draw.fillRect(0, 0, 500, 600)
        draw.fillStyle = '#000'; draw.font = '48px "Hiragino Sans", "Yu Gothic", "Noto Sans CJK JP", sans-serif'
        ;[...'今日はいい天気'].forEach((char, i) => draw.fillText(char, 300, 90 + i * 58))
        return JSON.stringify(await engine.recognize(draw.getImageData(0, 0, 500, 600)))
      })
      console.log('ocr', result)
      expect(result).toContain('天気')
    } finally { await context.close() }
  })

  test('PDF reader translates a Japanese PDF', async () => {
    const { context, root } = await open()
    try {
      const maker = await chromium.launch()
      const source = await maker.newPage()
      await source.setContent('<meta charset="utf-8"><p style="font-size:28px">明日は雨が降るので、傘を持って行きます。</p>')
      const pdf = await source.pdf()
      await maker.close()
      const page = await context.newPage()
      await page.goto(root + '/reader/pdf.html')
      await page.locator('#file').setInputFiles({ name: 'qa.pdf', mimeType: 'application/pdf', buffer: pdf })
      await expect(page.locator('#pages')).toContainText(/[伞傘]/, { timeout: 120_000 }).catch(async error => {
        console.log('pdf state', await page.locator('#status').innerText(), (await page.locator('#pages').innerText()).slice(0, 300))
        throw error
      })
      await expect(page.locator('#pages')).toContainText(/[帶带會会]/, { timeout: 300_000 })
      console.log('pdf', (await page.locator('#pages').innerText()).slice(0, 200), await page.locator('#status').innerText())
    } finally { await context.close() }
  })
})
