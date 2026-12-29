import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { pushObsBrowserCaption, startObsBrowserCaption } from './obs-browser-caption'

const http = vi.hoisted(() => ({ createServer: vi.fn() }))
vi.mock('node:http', () => http)

it('runs one shared heartbeat only while OBS event streams are open', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    const server = Object.assign(new EventEmitter(), {
      listen: (_port: number, _host: string, ready: () => void) => ready(),
      unref: vi.fn()
    })
    http.createServer.mockReturnValue(server)
    const address = await startObsBrowserCaption()
    expect(await startObsBrowserCaption()).toBe(address)
    expect(http.createServer).toHaveBeenCalledTimes(1)
    const dispatch = http.createServer.mock.calls[0][0]
    const request = (url: string, host = new URL(address).host) => {
      const res = Object.assign(new EventEmitter(), {
        writableLength: 0, setHeader: vi.fn(), writeHead: vi.fn().mockReturnThis(), write: vi.fn(), end: vi.fn()
      })
      dispatch({ method: 'GET', url, headers: { host } }, res)
      return res
    }
    expect(request('/events', 'invalid').writeHead).toHaveBeenCalledWith(403)
    expect(request('/caption.json').end).toHaveBeenCalledWith('""')
    expect(vi.getTimerCount()).toBe(0)

    const first = request('/events')
    expect(first.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store')
    expect(first.write).toHaveBeenCalledWith('data: ""\n\n')
    vi.advanceTimersByTime(1000)
    const second = request('/events')
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(1000)
    const beat = 'event: heartbeat\ndata: 1\n\n'
    expect(first.write).toHaveBeenLastCalledWith(beat)
    expect(second.write).toHaveBeenLastCalledWith(beat)
    first.emit('close')
    expect(vi.getTimerCount()).toBe(1)
    pushObsBrowserCaption('字幕')
    expect(first.write).toHaveBeenCalledTimes(2)
    expect(second.write).toHaveBeenLastCalledWith('data: "字幕"\n\n')
    second.emit('close')
    expect(vi.getTimerCount()).toBe(0)

    pushObsBrowserCaption('更新')
    vi.advanceTimersByTime(60_000)
    expect(request('/caption.json').end).toHaveBeenCalledWith('"更新"')
    expect(vi.getTimerCount()).toBe(0)
    const again = request('/events')
    expect(again.write).toHaveBeenCalledWith('data: "更新"\n\n')
    vi.advanceTimersByTime(1999)
    expect(again.write).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(again.write).toHaveBeenLastCalledWith(beat)
    server.emit('close')
    expect(vi.getTimerCount()).toBe(0)
    again.emit('close')
  } finally {
    vi.useRealTimers()
  }
})
