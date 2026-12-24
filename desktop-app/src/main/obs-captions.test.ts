import { mkdir, mkdtemp, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { WebSocketServer } from 'ws'
import { pushObsBrowserCaption } from './obs-browser-caption'
import { clearObsCaption, configureObsCaptions, configureObsCaptionTransport, obsCaptionStatus, publishObsCaption, setObsCaptionRecordMode, setObsCaptionTimeout } from './obs-captions'

const profile = vi.hoisted(() => ({ path: '', mode: 'bilingual', hideDesktopOverlay: true, timeout: 0 }))
vi.mock('electron', () => ({ app: { getPath: () => profile.path } }))
vi.mock('./obs-browser-caption', () => ({ startObsBrowserCaption: async () => '', pushObsBrowserCaption: vi.fn() }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return { ...fs, rename: vi.fn(fs.rename) }
})

vi.mock('./store', () => ({
  store: {
    get: (key: string) => {
      if (key === 'obsCaptionTimeout') return profile.timeout
      if (key === 'obsCaptionMode') return profile.mode
      if (key === 'obsHideDesktopOverlay') return profile.hideDesktopOverlay
      return undefined
    },
    set: (key: string, value: unknown) => {
      if (key === 'obsCaptionMode' && typeof value === 'string') profile.mode = value
      if (key === 'obsCaptionTimeout' && typeof value === 'number') profile.timeout = value
    }
  }
}))

it('restores the selected OBS output mode on application startup', () => {
  expect(obsCaptionStatus()).toMatchObject({ mode: 'bilingual', hideDesktopOverlay: true, timeoutSeconds: 0 })
})

it('restores the original-only choice and rejects unknown modes', async () => {
  const previous = profile.mode
  try {
    profile.mode = 'source'
    vi.resetModules()
    const restored = await import('./obs-captions')
    expect(restored.obsCaptionStatus().mode).toBe('source')
    expect(() => restored.configureObsCaptions('other')).toThrow('Invalid OBS caption mode')
    expect(profile.mode).toBe('source')
    profile.mode = 'other'
    vi.resetModules()
    expect((await import('./obs-captions')).obsCaptionStatus().mode).toBe('off')
  } finally {
    profile.mode = previous
  }
})

it('keeps only completed original lines in browser and file output, including revisions', async () => {
  profile.path = await mkdtemp(join(tmpdir(), 'vocalume-obs-original-'))
  const browser = vi.mocked(pushObsBrowserCaption)
  try {
    const { path } = await configureObsCaptions('bilingual')
    browser.mockClear()
    publishObsCaption({ sourceText: '失敗時の原文', translatedText: '' })
    expect(browser).not.toHaveBeenCalled()
    publishObsCaption({ sourceText: '前回', translatedText: '上次' })
    await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toBe('前回\n上次'))
    await configureObsCaptions('source')
    expect(profile.mode).toBe('source')
    expect(await readFile(path, 'utf8')).toBe('')
    expect(browser).toHaveBeenLastCalledWith('')
    browser.mockClear()
    await configureObsCaptions('bilingual')
    publishObsCaption({ sourceText: '只轉錄', translatedText: '', transcriptionOnly: true })
    expect(browser).toHaveBeenLastCalledWith('只轉錄')
    await configureObsCaptions('translation')
    browser.mockClear()
    publishObsCaption({ sourceText: '原文', translatedText: '', transcriptionOnly: true })
    expect(browser).not.toHaveBeenCalled()
    await configureObsCaptions('source')
    browser.mockClear()
    setObsCaptionRecordMode(true)
    publishObsCaption({ sourceText: '未確定', translatedText: '草稿', isInterim: true })
    publishObsCaption({ sourceText: ' \n\t', translatedText: '只有譯文' })
    expect(browser).not.toHaveBeenCalled()
    publishObsCaption({ timestamp: 1, sourceText: ' こんにちは \r\n \n みんな ', translatedText: '大家好' })
    expect(browser).toHaveBeenLastCalledWith('こんにちは\nみんな')
    publishObsCaption({ timestamp: 2, sourceText: '次の文', translatedText: '' })
    publishObsCaption({ timestamp: 1, captionRevision: 1, sourceText: 'こんにちは、みんな', translatedText: '大家好！' })
    expect(browser).toHaveBeenLastCalledWith('こんにちは、みんな\n次の文')
    await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toBe('こんにちは、みんな\n次の文'))
    for (const sourceText of ['三', '四', '五']) publishObsCaption({ sourceText, translatedText: '譯文' })
    expect(browser).toHaveBeenLastCalledWith('次の文\n三\n四\n五')
    setObsCaptionRecordMode(false)
    expect(browser).toHaveBeenLastCalledWith('五')
    await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toBe('五'))
    await configureObsCaptions('translation')
    expect(await readFile(path, 'utf8')).toBe('')
    publishObsCaption({ sourceText: '次の文', translatedText: '' })
    expect(browser).toHaveBeenLastCalledWith('')
    publishObsCaption({ sourceText: 'ただいま', translatedText: '我回來了' })
    expect(browser).toHaveBeenLastCalledWith('我回來了')
  } finally {
    setObsCaptionRecordMode(false)
    await configureObsCaptions('off')
    await rm(profile.path, { recursive: true, force: true })
  }
})

it.skipIf(process.platform !== 'win32' && process.platform !== 'darwin')('pushes authenticated final captions to the chosen OBS source and keeps file mode selectable', async () => {
  profile.path = await mkdtemp(join(tmpdir(), 'vocalume-obs-push-'))
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise<void>(resolve => server.once('listening', resolve))
  const address = server.address()
  if (typeof address === 'string' || !address) throw new Error('Missing OBS fixture port')
  const folder = join(profile.path, 'obs-studio', 'plugin_config', 'obs-websocket')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'config.json'), JSON.stringify({
    server_enabled: true, auth_required: true, server_port: address.port, server_password: 'test-password'
  }))
  const hash = (input: string) => createHash('sha256').update(input).digest('base64')
  const captions: string[] = []
  const updates: unknown[] = []
  let connectionCount = 0
  let holdNextUpdate = false
  let acknowledge: (() => void) | undefined
  server.on('connection', socket => {
    connectionCount++
    socket.send(JSON.stringify({ op: 0, d: { authentication: { salt: 'salt', challenge: 'challenge' } } }))
    socket.on('message', data => {
      const { op, d } = JSON.parse(data.toString())
      if (op === 1) {
        if (d.authentication === hash(hash('test-passwordsalt') + 'challenge') && d.eventSubscriptions === 0) {
          socket.send(JSON.stringify({ op: 2, d: {} }))
        } else socket.close()
        return
      }
      const isLookup = d.requestType === 'GetInputSettings'
      if (!isLookup) {
        updates.push(d.requestData)
        captions.push(d.requestData.inputSettings.text)
      }
      const reply = () => socket.send(JSON.stringify({ op: 7, d: { requestId: d.requestId, requestStatus: { result: true },
        responseData: isLookup ? { inputKind: process.platform === 'darwin' ? 'text_ft2_source_v2' : 'text_gdiplus',
          inputSettings: { [process.platform === 'darwin' ? 'from_file' : 'read_from_file']: d.requestData.inputName === 'File source' } } : undefined } }))
      if (!isLookup && holdNextUpdate) {
        holdNextUpdate = false
        acknowledge = reply
      } else reply()
    })
  })
  try {
    const file = await configureObsCaptions('bilingual')
    const invalid = await configureObsCaptionTransport('push', 'File source')
    expect(invalid.transport).toBe('file')
    expect(invalid.error).toMatch(/Read from file/)
    const selected = await configureObsCaptionTransport('push', 'Live source')
    expect(selected).toMatchObject({ transport: 'push', mode: 'bilingual', error: '', hideDesktopOverlay: true })
    publishObsCaption({ sourceText: '暫定', translatedText: '草稿', isInterim: true })
    publishObsCaption({ sourceText: 'こんにちは', translatedText: '你好' })
    await vi.waitFor(() => expect(captions).toEqual(['こんにちは\n你好']))
    expect(updates[0]).toEqual({ inputName: 'Live source', inputSettings: { text: 'こんにちは\n你好' }, overlay: true })
    expect(await readFile(file.path, 'utf8')).toBe('')
    publishObsCaption({ sourceText: 'こんにちは', translatedText: '你好' })
    publishObsCaption({ sourceText: 'またね', translatedText: '再見' })
    await vi.waitFor(() => expect(captions).toEqual(['こんにちは\n你好', 'またね\n再見']))
    for (const socket of server.clients) socket.terminate()
    await vi.waitFor(() => expect(server.clients.size).toBe(0))
    publishObsCaption({ sourceText: 'またね', translatedText: '再見' })
    await vi.waitFor(() => expect(captions).toEqual(['こんにちは\n你好', 'またね\n再見', 'またね\n再見']))
    expect(connectionCount).toBe(3)
    holdNextUpdate = true
    publishObsCaption({ sourceText: '一', translatedText: '第一筆' })
    await vi.waitFor(() => expect(acknowledge).toBeDefined())
    publishObsCaption({ sourceText: '二', translatedText: '中間字幕' })
    publishObsCaption({ sourceText: '三', translatedText: '最新字幕' })
    acknowledge!()
    await vi.waitFor(() => expect(captions.at(-1)).toBe('三\n最新字幕'))
    expect(captions).not.toContain('二\n中間字幕')
    setObsCaptionRecordMode(true)
    await vi.waitFor(() => expect(captions.at(-1)).toBe('またね\n再見\n一\n第一筆\n二\n中間字幕\n三\n最新字幕'))
    publishObsCaption({ sourceText: '四', translatedText: '第四筆' })
    await vi.waitFor(() => expect(captions.at(-1)).toBe('一\n第一筆\n二\n中間字幕\n三\n最新字幕\n四\n第四筆'))
    setObsCaptionRecordMode(false)
    await vi.waitFor(() => expect(captions.at(-1)).toBe('四\n第四筆'))
    await configureObsCaptions('source')
    expect(captions.at(-1)).toBe('')
    publishObsCaption({ sourceText: ' ただいま ', translatedText: '我回來了' })
    await vi.waitFor(() => expect(captions.at(-1)).toBe('ただいま'))
    vi.useFakeTimers()
    try {
      setObsCaptionTimeout(3)
      publishObsCaption({ sourceText: '次の字幕', translatedText: '下一句' })
      await vi.waitFor(() => expect(captions.at(-1)).toBe('次の字幕'))
      vi.advanceTimersByTime(3000)
      await vi.waitFor(() => expect(captions.at(-1)).toBe(''))
    } finally {
      setObsCaptionTimeout(0)
      vi.useRealTimers()
    }
    await configureObsCaptionTransport('file', '')
    expect(captions.at(-1)).toBe('')
    await configureObsCaptions('bilingual')
    publishObsCaption({ sourceText: 'さようなら', translatedText: '再會' })
    await vi.waitFor(async () => expect(await readFile(file.path, 'utf8')).toBe('さようなら\n再會'))
  } finally {
    setObsCaptionRecordMode(false)
    await configureObsCaptionTransport('file', '')
    await configureObsCaptions('off')
    for (const socket of server.clients) socket.terminate()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(profile.path, { recursive: true, force: true })
  }
})

it('exports only final translations, supports bilingual output, and clears on disable', async () => {
  profile.path = await mkdtemp(join(tmpdir(), 'vocalume-obs-test-'))
  try {
    const { path } = await configureObsCaptions('translation')
    publishObsCaption({ sourceText: 'こんにちは', translatedText: '你好' })
    publishObsCaption({ sourceText: '暫定', translatedText: '草稿', isInterim: true })
    await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toBe('你好'))
    const previous = new Date('2024-01-01T00:00:00Z')
    await utimes(path, previous, previous)
    publishObsCaption({ sourceText: '別の原文', translatedText: '你好' })
    await new Promise(resolve => setImmediate(resolve))
    expect((await stat(path)).mtimeMs).toBe(previous.getTime())
    const longCaption = '中文'.repeat(30)
    publishObsCaption({ sourceText: '', translatedText: longCaption })
    await vi.waitFor(async () => {
      const lines = (await readFile(path, 'utf8')).split('\n')
      expect(lines.join('')).toBe(longCaption)
      expect(lines.every(line => line.length <= 21)).toBe(true)
    })
    await configureObsCaptions('bilingual')
    expect(profile.mode).toBe('bilingual')
    publishObsCaption({ sourceText: ' 워싱턴 ', translatedText: '워싱턴' })
    await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toBe('워싱턴'))
    publishObsCaption({ sourceText: 'またね', translatedText: '再見' })
    await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toBe('またね\n再見'))
    publishObsCaption({ sourceText: 'さようなら', translatedText: '再會' })
    await clearObsCaption()
    expect(await readFile(path, 'utf8')).toBe('')
    expect(obsCaptionStatus().mode).toBe('bilingual')
    publishObsCaption({ sourceText: 'こんにちは', translatedText: '你好' })
    await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toBe('こんにちは\n你好'))
    await configureObsCaptions('off')
    expect(profile.mode).toBe('off')
    publishObsCaption({ sourceText: 'こんにちは', translatedText: '你好' })
    expect(await readFile(path, 'utf8')).toBe('')
  } finally {
    await configureObsCaptions('off')
    await rm(profile.path, { recursive: true, force: true })
  }
})

it('deduplicates consecutive successful captions while preserving clear and retry', async () => {
  profile.path = await mkdtemp(join(tmpdir(), 'vocalume-obs-test-'))
  const atomicRename = vi.mocked(rename)
  try {
    const { path } = await configureObsCaptions('translation')
    atomicRename.mockClear()
    const first = { sourceText: 'こんにちは', translatedText: '你好' }
    publishObsCaption(first)
    await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toBe('你好'))
    publishObsCaption({ sourceText: '翻訳対象外', translatedText: '你好' })
    await new Promise(resolve => setImmediate(resolve))
    expect(atomicRename).toHaveBeenCalledOnce()
    publishObsCaption({ sourceText: '中間字幕', translatedText: '略過這筆' })
    publishObsCaption({ sourceText: 'またね', translatedText: '再見' })
    await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toBe('再見'))
    expect(atomicRename).toHaveBeenCalledTimes(2)

    atomicRename.mockRejectedValueOnce(new Error('temporary rename failure'))
    publishObsCaption(first)
    await vi.waitFor(() => expect(obsCaptionStatus().error).toBeTruthy())
    publishObsCaption(first)
    await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toBe('你好'))
    expect(obsCaptionStatus().error).toBe('')

    await clearObsCaption()
    expect(await readFile(path, 'utf8')).toBe('')
    publishObsCaption(first)
    await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toBe('你好'))
  } finally {
    await configureObsCaptions('off')
    await rm(profile.path, { recursive: true, force: true })
  }
})

it('wraps only the latest queued caption before writing the file', async () => {
  profile.path = await mkdtemp(join(tmpdir(), 'vocalume-obs-test-'))
  const { path } = await configureObsCaptions('translation')
  const segment = vi.spyOn(Intl.Segmenter.prototype, 'segment')
  try {
    const latest = '最新字幕'.repeat(13)
    publishObsCaption({ sourceText: '', translatedText: '短暫譯文'.repeat(13) })
    publishObsCaption({ sourceText: '', translatedText: latest })
    await vi.waitFor(async () => expect((await readFile(path, 'utf8')).replaceAll('\n', '')).toBe(latest))
    expect(segment).not.toHaveBeenCalledWith('短暫譯文'.repeat(13))
    expect(segment.mock.calls.filter(([text]) => text === latest)).toHaveLength(1)
  } finally {
    segment.mockRestore()
    await configureObsCaptions('off')
    await rm(profile.path, { recursive: true, force: true })
  }
})

it('persists supported delays, rejecting invalid requests and falling back safely on startup', async () => {
  try {
    for (const seconds of [0, 3, 5, 10]) {
      expect(setObsCaptionTimeout(seconds).timeoutSeconds).toBe(seconds)
      expect(profile.timeout).toBe(seconds)
    }
    for (const invalid of [-1, 1, 3.5, '3', null, NaN, Infinity]) {
      expect(() => setObsCaptionTimeout(invalid)).toThrow('Invalid OBS caption timeout')
    }
    vi.resetModules()
    expect((await import('./obs-captions')).obsCaptionStatus().timeoutSeconds).toBe(10)
    profile.timeout = -1
    vi.resetModules()
    expect((await import('./obs-captions')).obsCaptionStatus().timeoutSeconds).toBe(0)
  } finally {
    setObsCaptionTimeout(0)
  }
})

it('clears the browser, file and history together without letting drafts or revisions extend a cue', async () => {
  profile.path = await mkdtemp(join(tmpdir(), 'vocalume-obs-timeout-'))
  const browser = vi.mocked(pushObsBrowserCaption)
  try {
    const { path } = await configureObsCaptions('source')
    setObsCaptionRecordMode(true)
    setObsCaptionTimeout(3)
    vi.useFakeTimers()
    publishObsCaption({ sourceText: '一', translatedText: '', timestamp: 1 })
    vi.advanceTimersByTime(2500)
    publishObsCaption({ sourceText: '二', translatedText: '', timestamp: 2 })
    vi.advanceTimersByTime(2000)
    publishObsCaption({ sourceText: '修訂', translatedText: '', timestamp: 2, captionRevision: 1 })
    publishObsCaption({ sourceText: '草稿', translatedText: '', isInterim: true })
    vi.advanceTimersByTime(999)
    expect(browser).toHaveBeenLastCalledWith('一\n修訂')
    vi.advanceTimersByTime(1)
    expect(browser).toHaveBeenLastCalledWith('')
    vi.useRealTimers()
    await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toBe(''))
    browser.mockClear()
    publishObsCaption({ sourceText: '遲到', translatedText: '', timestamp: 2, captionRevision: 2 })
    expect(browser).not.toHaveBeenCalled()
    publishObsCaption({ sourceText: '三', translatedText: '', timestamp: 3 })
    expect(browser).toHaveBeenLastCalledWith('三')
    await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toBe('三'))
  } finally {
    vi.useRealTimers()
    setObsCaptionTimeout(0)
    setObsCaptionRecordMode(false)
    await configureObsCaptions('off')
    await rm(profile.path, { recursive: true, force: true })
  }
})

it('keeps the original behavior by default and cancels pending expiry on mode or delay changes', async () => {
  profile.path = await mkdtemp(join(tmpdir(), 'vocalume-obs-delay-'))
  const browser = vi.mocked(pushObsBrowserCaption)
  try {
    await configureObsCaptions('translation')
    vi.useFakeTimers()
    const cue = { sourceText: 'こんばんは', translatedText: '晚安' }
    publishObsCaption(cue)
    vi.advanceTimersByTime(30_000)
    expect(browser).toHaveBeenLastCalledWith('晚安')
    setObsCaptionTimeout(5)
    vi.advanceTimersByTime(1)
    expect(browser).toHaveBeenLastCalledWith('')
    publishObsCaption(cue)
    vi.advanceTimersByTime(4000)
    setObsCaptionTimeout(0)
    vi.advanceTimersByTime(6000)
    expect(browser).toHaveBeenLastCalledWith('晚安')
    setObsCaptionTimeout(3)
    await configureObsCaptions('source')
    browser.mockClear()
    vi.advanceTimersByTime(10_000)
    expect(browser).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
    setObsCaptionTimeout(0)
    await configureObsCaptions('off')
    await rm(profile.path, { recursive: true, force: true })
  }
})
