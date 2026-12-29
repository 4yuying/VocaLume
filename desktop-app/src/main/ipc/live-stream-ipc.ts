import { prepareRecognizer } from '../stream-recognizer'
import { power } from '../translation-power'
import type { AppContext } from '../app-context'
import { prepareStreamModel } from '../prepare-text-model'
import { app, ipcMain } from 'electron'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import {
  CANNOT_OPEN, decodeLiveStream, LiveStreamError, normalizeStreamUrl, playLiveStream, playlistState, resolveLiveStream, type LiveStream
} from '../live-stream'
import { createLogger } from '../logger'
import { installedStreamTool, installStreamTool } from '../stream-tool'
import { executableFfmpegPath } from './media-file-ipc'

const log = createLogger('ipc:live-stream')

/** The link is checked before the models load. Reuse that answer when capture starts. */
const CHECK_LIFETIME_MS = 5 * 60_000
const FIRST_AUDIO_TIMEOUT_MS = 30_000
const NO_SOUND = 'The livestream did not send any sound.'
const MIN_SAMPLE_RATE = 8_000
const MAX_SAMPLE_RATE = 192_000

function reportedError(error: unknown): { error: string } {
  const known = error instanceof LiveStreamError
  log.warn('Livestream:', known ? error.message : error, known && error.cause ? String(error.cause).trim().slice(-500) : '')
  return { error: known ? error.message : CANNOT_OPEN }
}

/** Caption a livestream from its page link, without playing the page. */
export function registerLiveStreamIpc(ctx: AppContext): void {
  const toolRoot = join(app.getPath('userData'), 'yt-dlp')
  let checked: { page: string; stream: LiveStream; at: number } | undefined
  let current: AbortController | undefined

  async function resolve(input: unknown, signal?: AbortSignal): Promise<{ page: string; stream: LiveStream; at: number }> {
    const page = normalizeStreamUrl(input)
    if (!page) throw new LiveStreamError('Paste a livestream link first.')
    const controls = !signal && power.enabled ? ctx.mainWindow : null
    const turn = power.signal
    const tool = await installedStreamTool(toolRoot)
    if (!tool) throw new LiveStreamError('Download yt-dlp under Sound source first.')
    // Overlap local startup with link resolution. Reconnects never prewarm.
    if (controls) {
      const visible = () => !turn.aborted && controls === ctx.mainWindow && !controls.isDestroyed() && controls.isVisible()
      if (visible()) {
        prepareRecognizer(ctx, visible)
        prepareStreamModel(ctx, visible)
      }
    }
    return { page, stream: await resolveLiveStream(tool.path, page, signal), at: Date.now() }
  }

  ipcMain.handle('live-stream-tool', async () => (await installedStreamTool(toolRoot))?.version ?? null)

  ipcMain.handle('live-stream-tool-install', async event => {
    try {
      const { version } = await installStreamTool(toolRoot, message => {
        if (!event.sender.isDestroyed()) event.sender.send('status-update', message)
      })
      return { version }
    } catch (error) {
      log.error('Could not install yt-dlp:', error)
      return { error: 'Could not download yt-dlp. Check your connection and try again.' }
    }
  })

  ipcMain.handle('live-stream-check', async (_event, input: unknown) => {
    try {
      checked = await resolve(input)
      return {}
    } catch (error) { return reportedError(error) }
  })

  ipcMain.handle('live-stream-open', async (event, input: unknown, sampleRate: unknown) => {
    if (typeof sampleRate !== 'number' || !Number.isInteger(sampleRate) || sampleRate < MIN_SAMPLE_RATE || sampleRate > MAX_SAMPLE_RATE) {
      throw new Error('Invalid sample rate')
    }
    const { sender } = event
    const send = (channel: string, value: unknown): void => { if (!sender.isDestroyed()) sender.send(channel, value) }
    current?.abort()
    const controller = current = new AbortController()
    const { signal } = controller
    const stop = (): void => controller.abort()
    sender.once('destroyed', stop)
    sender.once('render-process-gone', stop)
    signal.addEventListener('abort', () => {
      sender.off('destroyed', stop)
      sender.off('render-process-gone', stop)
    }, { once: true })

    try {
      const recent = checked?.page === normalizeStreamUrl(input) && Date.now() - checked.at < CHECK_LIFETIME_MS ? checked : undefined
      const { stream } = recent ?? await resolve(input, signal)
      let started!: () => void
      const firstAudio = new Promise<undefined>(accept => { started = () => accept(undefined) })
      const finished = playLiveStream(stream, {
        decode: (source, reconnecting) => decodeLiveStream(executableFfmpegPath(), source, sampleRate, reconnecting, samples => {
          started()
          send('live-stream-audio', new Uint8Array(samples))
        }, signal),
        state: playlistState,
        resolve: async () => (await resolve(input, signal)).stream,
        signal
      })
      const failure = await Promise.race([firstAudio, finished, wait(FIRST_AUDIO_TIMEOUT_MS, NO_SOUND, { signal, ref: false })])
      if (failure) throw new LiveStreamError(failure)
      void finished.then(reason => {
        if (reason) send('live-stream-ended', reason)
        stop()
      })
      return {}
    } catch (error) {
      stop()
      return reportedError(error)
    }
  })

  ipcMain.on('live-stream-close', () => current?.abort())
}
