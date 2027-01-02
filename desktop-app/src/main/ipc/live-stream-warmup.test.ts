import { expect, it, vi } from 'vitest'
import { registerLiveStreamIpc } from './live-stream-ipc'
import { power } from '../translation-power'
import type { AppContext } from '../app-context'

const f = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  tool: vi.fn(), speech: vi.fn(), text: vi.fn(), resolve: vi.fn()
}))
vi.mock('electron', () => ({ app: { getPath: () => 'fixture' }, ipcMain: {
  handle: (id: string, callback: (...args: unknown[]) => Promise<unknown>) => f.handlers.set(id, callback),
  on: vi.fn()
} }))
vi.mock('../stream-recognizer', () => ({ prepareRecognizer: f.speech }))
vi.mock('../prepare-text-model', () => ({ prepareStreamModel: f.text }))
vi.mock('../stream-tool', () => ({ installedStreamTool: f.tool }))
vi.mock('../live-stream', () => ({ normalizeStreamUrl: () => 'fixture', resolveLiveStream: f.resolve }))
vi.mock('../logger', () => ({ createLogger: () => ({ warn: vi.fn() }) }))
vi.mock('./media-file-ipc', () => ({ executableFfmpegPath: vi.fn() }))

it.each(['hidden', 'replaced', 'new turn', 'foreground'])('only overlaps a foreground stream check in its own turn (%s)', async state => {
  vi.clearAllMocks()
  const gate = Promise.withResolvers<{path: string}>()
  f.tool.mockReturnValueOnce(gate.promise)
  let visible = true
  const controls = { isVisible: () => visible, isDestroyed: () => false }
  const ctx = { mainWindow: controls } as unknown as AppContext
  registerLiveStreamIpc(ctx)
  const check = f.handlers.get('live-stream-check')!({}, 'fixture')
  if (state === 'hidden') visible = false
  if (state === 'replaced') ctx.mainWindow = null
  if (state === 'new turn') { power.set(false); power.set(true) }
  gate.resolve({ path: 'tool' })
  await expect(check).resolves.toEqual({})
  expect(f.resolve).toHaveBeenCalledOnce()
  expect(f.speech).toHaveBeenCalledTimes(state === 'foreground' ? 1 : 0)
  expect(f.text).toHaveBeenCalledTimes(state === 'foreground' ? 1 : 0)
  if (state === 'foreground') {
    const eligible = f.text.mock.calls[0]![1]
    expect(eligible()).toBe(true)
    visible = false
    expect(eligible()).toBe(false)
  }
})
