import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { STTResult, TranslationResult } from '../../engines/types'
import type { FileSegmentOptions } from '../../pipeline/TranslationPipeline'
import type { AppContext } from '../app-context'
import { executableFfmpegPath, registerMediaFileIpc } from './media-file-ipc'

const { handlers, spawn, fileStat, showSaveDialog, writeFile, setMediaPlaybackSource } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  spawn: vi.fn(),
  fileStat: vi.fn(),
  showSaveDialog: vi.fn(),
  writeFile: vi.fn(),
  setMediaPlaybackSource: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn) },
  dialog: { showSaveDialog }
}))
vi.mock('node:child_process', () => ({ spawn }))
const decoderPath = vi.hoisted(() => ({ value: 'ffmpeg' }))
vi.mock('ffmpeg-static', () => ({ get default() { return decoderPath.value } }))
vi.mock('../interface-language', () => ({ getUiLanguageState: () => ({ locale: 'en' }) }))
vi.mock('../media-playback', () => ({ setMediaPlaybackSource }))
vi.mock('node:fs/promises', () => ({ stat: fileStat, writeFile }))

it.each([
  ['C:\\app.asar 測試\\resources\\app.asar\\node_modules\\ffmpeg-static\\ffmpeg.exe',
    'C:\\app.asar 測試\\resources\\app.asar.unpacked\\node_modules\\ffmpeg-static\\ffmpeg.exe'],
  ['/opt/app.asar/foo/app.asar/node_modules/ffmpeg-static/ffmpeg',
    '/opt/app.asar/foo/app.asar.unpacked/node_modules/ffmpeg-static/ffmpeg'],
  ['/tmp/app.asar.unpacked/node_modules/ffmpeg-static/ffmpeg', '/tmp/app.asar.unpacked/node_modules/ffmpeg-static/ffmpeg'],
  ['/opt/app.asar-local/bin/ffmpeg', '/opt/app.asar-local/bin/ffmpeg']
])('only rewrites the bundled decoder path in %s', (input, expected) => {
  try {
    decoderPath.value = input
    expect(executableFfmpegPath()).toBe(expected)
  } finally {
    decoderPath.value = 'ffmpeg'
  }
})

const rate = 16_000
function source(text: string): STTResult { return { text, language: 'ja', timestamp: 0, isFinal: true } }

function fileSender() {
  return Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() })
}

function filePipeline(process: (audio: Float32Array, rate: number, options: FileSegmentOptions) => unknown) {
  return Object.assign(new EventEmitter(), { running: true, sessionStartTime: 0, process })
}

function processFile(seconds: number, replies: { stt: STTResult; translated?: string }[], review = false, gaps: number[][] = []) {
  const decoder = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(),
    killed: false, kill: vi.fn() })
  spawn.mockImplementationOnce(() => {
    queueMicrotask(() => {
      const pcm = new Float32Array(seconds * rate).fill(.1)
      for (const [start, end] of gaps) pcm.fill(0, start * rate, end * rate)
      decoder.stdout.write(Buffer.from(pcm.buffer))
      decoder.emit('close', 0)
    })
    return decoder
  })
  const sender = fileSender()
  const calls: { length: number; sourceText: string; published: boolean }[] = []
  const process = vi.fn(async (audio: Float32Array, _rate: number, options: FileSegmentOptions): Promise<TranslationResult | null> => {
    const { stt, translated } = replies.shift()!
    const sourceText = options.prepareSource(stt)
    if (!sourceText) return null
    calls.push({ length: audio.length, sourceText, published: options.publish() })
    const result: TranslationResult = { sourceText, translatedText: translated ?? '',
      sourceLanguage: 'ja', targetLanguage: 'zh', timestamp: 0 }
    if (translated) return result
    options.onTranslationFailure(result)
    return null
  })
  registerMediaFileIpc({ pipeline: filePipeline(process), pipelineInputOwner: 'file' } as unknown as AppContext)
  const done = handlers.get('process-media-file')!({ sender }, 'short.wav', 'job-1', review)
  return { done, calls, events: () => sender.send.mock.calls }
}

describe('streaming file import', () => {
  beforeEach(() => {
    handlers.clear()
    spawn.mockReset()
    setMediaPlaybackSource.mockReset()
    fileStat.mockReset().mockResolvedValue({ isFile: () => true })
  })

  it('shows the first result, then revises its source and timestamps across a hard cut', async () => {
    const job = processFile(27, [
      { stt: source('雇用統計は市場の予測'), translated: '就業統計與市場預測' },
      { stt: source('市場の予測を上回りました。'), translated: '就業統計超出市場預測' }
    ])
    expect(await job.done).toEqual({ processedSeconds: 27, cancelled: false, cueMessages: 2 })
    expect(setMediaPlaybackSource).toHaveBeenCalledExactlyOnceWith(
      expect.any(EventEmitter), 'job-1', expect.stringMatching(/short\.wav$/u), expect.any(Function)
    )
    expect(job.calls.map(call => call.sourceText)).toEqual(['雇用統計は市場の予測', '雇用統計は市場の予測を上回りました。'])
    expect(job.calls.map(call => call.published)).toEqual([true, false])
    expect(job.calls[0]!.length + job.calls[1]!.length).toBe(rate * 28.1)
    const cues = job.events().filter(([channel]) => channel === 'media-file-cue').map(([, cue]) => cue)
    expect(cues).toMatchObject([
      { jobId: 'job-1', cueId: 1, revision: 0, startSeconds: 0, translatedText: '就業統計與市場預測' },
      { jobId: 'job-1', cueId: 1, revision: 1, startSeconds: 0, endSeconds: 27, translatedText: '就業統計超出市場預測' }
    ])
  })

  it('keeps original timecodes for pauses in the last recognition chunk, including a failed translation', async () => {
    const job = processFile(18, [
      { stt: source('おはようございます。'), translated: '早安。' },
      { stt: source('次の話です。') },
      { stt: source('また明日。'), translated: '明天見。' }
    ], false, [[4, 6], [10, 12]])
    expect(await job.done).toEqual({ processedSeconds: 18, cancelled: false, cueMessages: 3 })
    const cues = job.events().filter(([channel]) => channel === 'media-file-cue').map(([, cue]) => cue)
    expect(cues).toMatchObject([
      { cueId: 1, startSeconds: 0, endSeconds: 5, sourceText: 'おはようございます。' },
      { cueId: 2, startSeconds: 5, endSeconds: 11, sourceText: '次の話です。', status: 'translation-failed' },
      { cueId: 3, startSeconds: 11, endSeconds: 18, sourceText: 'また明日。' }
    ])
  })

  it('keeps a failed source in the initial result and revises only with opted-in review', async () => {
    const original = source('短い失敗した文です。')
    const job = processFile(3, [{ stt: original }, { stt: original, translated: '短句' }], true)
    expect(await job.done).toEqual({ processedSeconds: 3, cancelled: false, cueMessages: 2 })
    expect(job.calls.map(call => call.published)).toEqual([true, false])
    const cues = job.events().filter(([channel]) => channel === 'media-file-cue').map(([, cue]) => cue)
    expect(cues).toMatchObject([
      { jobId: 'job-1', cueId: 1, revision: 0, startSeconds: 0, endSeconds: 3, sourceText: original.text,
        status: 'translation-failed' },
      { jobId: 'job-1', cueId: 1, revision: 1, startSeconds: 0, endSeconds: 3, status: 'translated' }
    ])
  })

  it('rejects file work on the live-caption pipeline before starting a decoder', async () => {
    registerMediaFileIpc({ pipeline: filePipeline(vi.fn()), pipelineInputOwner: 'app' } as unknown as AppContext)
    await expect(handlers.get('process-media-file')!({ sender: fileSender() }, 'short.wav', 'job-2'))
      .rejects.toThrow('Start a file translation session')
    expect(spawn).not.toHaveBeenCalled()
    expect(setMediaPlaybackSource).not.toHaveBeenCalled()
  })

  it('cancels a job when its pipeline stops while a segment is still running', async () => {
    const sender = fileSender()
    const decoder = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(),
      killed: false, kill: vi.fn() })
    spawn.mockImplementationOnce(() => {
      queueMicrotask(() => {
        decoder.stdout.write(Buffer.from(new Float32Array(rate).fill(.1).buffer))
        decoder.emit('close', 0)
      })
      return decoder
    })
    let receivedSignal!: (signal: AbortSignal) => void
    const processing = new Promise<AbortSignal>(resolve => { receivedSignal = resolve })
    const pipeline = filePipeline((_audio: Float32Array, _rate: number, options: FileSegmentOptions) => {
      receivedSignal(options.signal)
      return new Promise(resolve => options.signal.addEventListener('abort', () => resolve(null), { once: true }))
    })
    registerMediaFileIpc({ pipeline, pipelineInputOwner: 'file' } as unknown as AppContext)
    const done = handlers.get('process-media-file')!({ sender }, 'short.wav', 'job-3')
    const signal = await processing
    Reflect.set(pipeline, 'sessionStartTime', null)
    pipeline.emit('state-change', 'idle')
    expect(await done).toEqual({ processedSeconds: 0, cancelled: true, cueMessages: 0 })
    expect(signal.aborted).toBe(true)
    expect(decoder.kill).toHaveBeenCalledWith('SIGKILL')
    expect(sender.send).not.toHaveBeenCalled()
  })

  it('allows cancellation before the file path finishes resolving', async () => {
    const sender = fileSender()
    const pendingStat = Promise.withResolvers<{ isFile: () => boolean }>()
    fileStat.mockReturnValueOnce(pendingStat.promise)
    registerMediaFileIpc({ pipeline: filePipeline(vi.fn()), pipelineInputOwner: 'file' } as unknown as AppContext)
    const done = handlers.get('process-media-file')!({ sender }, 'short.wav', 'job-4')
    expect(handlers.get('cancel-media-file')!({ sender }, 'job-4')).toEqual({ cancelled: true })
    pendingStat.resolve({ isFile: () => true })
    expect(await done).toEqual({ processedSeconds: 0, cancelled: true, cueMessages: 0 })
    expect(spawn).not.toHaveBeenCalled()
  })

  it('caps the legacy complete-PCM IPC at four minutes and leaves streamed imports separate', async () => {
    const decoder = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() })
    spawn.mockImplementationOnce(() => {
      queueMicrotask(() => {
        const block = Buffer.alloc(512 * 1024)
        for (let i = 0; i < 31; i++) decoder.stdout.emit('data', block)
        decoder.emit('close', 0)
      })
      return decoder
    })
    registerMediaFileIpc({ pipeline: null } as AppContext)
    await expect(handlers.get('decode-media-file')!({ sender: fileSender() }, 'long.wav'))
      .rejects.toThrow('longer than four minutes')
    expect(spawn.mock.calls[0]![1]).toEqual(expect.arrayContaining(['-t', '241']))
    expect(decoder.kill).toHaveBeenCalledWith('SIGKILL')
  })
})

describe('file subtitle save dialog', () => {
  const subtitles = '1\n00:00:00,000 --> 00:00:02,000\n繁體中文\n'

  beforeEach(() => {
    handlers.clear()
    showSaveDialog.mockReset()
    writeFile.mockReset()
    registerMediaFileIpc({ pipeline: null } as AppContext)
  })

  it('saves subtitles as UTF-8 through the native SRT dialog', async () => {
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/fixtures/subtitles.srt' })
    await expect(handlers.get('export-file-subtitles')!({}, subtitles)).resolves.toBe(true)
    expect(showSaveDialog).toHaveBeenCalledWith(expect.objectContaining({
      defaultPath: 'VocaLume-subtitles.srt', filters: [{ name: 'SRT', extensions: ['srt'] }]
    }))
    expect(writeFile).toHaveBeenCalledWith('/fixtures/subtitles.srt', subtitles, 'utf8')
  })

  it('rejects empty subtitles and reports cancellation without writing', async () => {
    const exportSubtitles = handlers.get('export-file-subtitles')!
    await expect(exportSubtitles({}, '   ')).rejects.toThrow('Invalid subtitles')
    expect(showSaveDialog).not.toHaveBeenCalled()
    showSaveDialog.mockResolvedValue({ canceled: true })
    await expect(exportSubtitles({}, subtitles)).resolves.toBe(false)
    expect(writeFile).not.toHaveBeenCalled()
  })
})
