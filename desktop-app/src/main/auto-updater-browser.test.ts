import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AppContext } from './app-context'

const mocks = vi.hoisted(() => ({
  channel: 'beta',
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  events: new Map<string, (...args: unknown[]) => void>(),
  check: vi.fn(), fetch: vi.fn(), download: vi.fn(), open: vi.fn()
}))
vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => '5.0.0' },
  ipcMain: { handle: (name: string, fn: (...args: unknown[]) => unknown) => mocks.handlers.set(name, fn) },
  shell: { openExternal: mocks.open }
}))
vi.mock('electron-updater', () => ({
  autoUpdater: {
    on: (name: string, fn: (...args: unknown[]) => void) => mocks.events.set(name, fn),
    checkForUpdates: mocks.check, downloadUpdate: mocks.download, removeAllListeners: () => mocks.events.clear()
  }
}))
vi.mock('fs', () => ({ existsSync: () => true }))
vi.mock('./mdm-config', () => ({ getMdmConfig: () => ({ autoUpdateDisabled: false }) }))
vi.mock('./store', () => ({ store: {
  get: () => mocks.channel, set: (_key: string, channel: string) => { mocks.channel = channel }
} }))
vi.mock('./logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))

const status = () => mocks.handlers.get('update-get-status')?.()
const release = (version: string, prerelease = false) => ({
  tag_name: 'v' + version, html_url: 'https://example.invalid/v' + version, draft: false, prerelease
})

const host = {
  platform: Object.getOwnPropertyDescriptor(process, 'platform')!,
  resourcesPath: Object.getOwnPropertyDescriptor(process, 'resourcesPath')
}
async function setup(platform: string) {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  Object.defineProperty(process, 'resourcesPath', { value: '/fixture', configurable: true })
  const ctx = { mainWindow: { webContents: { send: vi.fn() } } } as unknown as AppContext
  const api = await import('./auto-updater')
  api.registerUpdateHandlers(ctx)
  api.initAutoUpdater(ctx)
  return ctx.mainWindow!.webContents.send
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.resetModules()
  mocks.channel = 'beta'
  mocks.handlers.clear()
  mocks.events.clear()
  vi.stubGlobal('fetch', mocks.fetch)
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  Object.defineProperty(process, 'platform', host.platform)
  if (host.resourcesPath) Object.defineProperty(process, 'resourcesPath', host.resourcesPath)
  else Reflect.deleteProperty(process, 'resourcesPath')
})

it('ends the initial browser check on a network error and allows retry', async () => {
  const send = await setup('darwin')
  mocks.fetch.mockRejectedValueOnce(new Error('offline'))
  await vi.advanceTimersByTimeAsync(10_000)
  expect(status()).toMatchObject({ state: 'error', channel: 'beta', installMode: 'browser', error: 'offline' })
  expect(send).toHaveBeenLastCalledWith('update-status', expect.objectContaining({ state: 'error' }))
  mocks.fetch.mockResolvedValueOnce({ ok: true, json: async () => [release('4.9.2'), release('5.1.0')] })
  await mocks.handlers.get('update-check')?.()
  expect(status()).toMatchObject({ state: 'available', version: '5.1.0' })
})

it('uses the browser in an extracted Linux directory even with update metadata', async () => {
  mocks.channel = 'stable'
  vi.stubEnv('APPIMAGE', undefined)
  await setup('linux')
  mocks.fetch.mockResolvedValueOnce({ ok: true, json: async () => [release('6.0.0', true), release('5.0.1')] })
  await mocks.handlers.get('update-check')?.()
  expect(status()).toMatchObject({ state: 'available', version: '5.0.1', channel: 'stable', installMode: 'browser' })
  await mocks.handlers.get('update-download')?.()
  expect(mocks.open).toHaveBeenCalledWith('https://example.invalid/v5.0.1')
  expect(mocks.check).not.toHaveBeenCalled()
  expect(mocks.download).not.toHaveBeenCalled()
})

it('keeps a browser result when earlier native status events arrive late', async () => {
  mocks.channel = 'stable'
  await setup('win32')
  mocks.fetch.mockResolvedValueOnce({ ok: true, json: async () => [release('5.1.0', true)] })
  await mocks.handlers.get('update-set-channel')?.(null, 'beta')
  mocks.events.get('update-not-available')?.({ version: '5.0.0' })
  expect(status()).toMatchObject({ state: 'available', channel: 'beta', version: '5.1.0', installMode: 'browser' })
})

it.each(['linux', 'win32', 'darwin'])('retains native stable updates and ignores a stale beta result on %s', async platform => {
  vi.stubEnv('APPIMAGE', '/fixture/VocaLume.AppImage')
  const send = await setup(platform)
  let finish!: (value: unknown) => void
  mocks.fetch.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const pending = mocks.handlers.get('update-check')?.()
  await mocks.handlers.get('update-set-channel')?.(null, 'stable')
  expect(mocks.check).toHaveBeenCalledTimes(1)
  mocks.events.get('update-available')?.({ version: '5.0.2' })
  finish({ ok: true, json: async () => [release('6.0.0', true)] })
  await pending
  const expected = { state: 'available', version: '5.0.2', currentVersion: '5.0.0', channel: 'stable', installMode: 'automatic' }
  expect(status()).toMatchObject(expected)
  expect(send).toHaveBeenLastCalledWith('update-status', expect.objectContaining(expected))
})
