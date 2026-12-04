import { get } from 'node:http'
import { networkInterfaces } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getMobileCompanionStatus, publishMobileCaption, setMobileCaptioning, startMobileCompanion, stopMobileCompanion
} from './mobile-companion'

function fetchCompanion(url: URL | string, options?: RequestInit) {
  // These tests repeatedly restart the same port. Keep Node 22's fetch pool
  // from handing the next test a socket from the previous server instance.
  const headers = new Headers(options?.headers)
  headers.set('Connection', 'close')
  return fetch(url, { ...options, headers })
}

function post(base: string, path: string, body: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) {
  return fetchCompanion(new URL(path, base), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal
  })
}

async function pair(base: string, code: string, headers: Record<string, string> = {}): Promise<string> {
  const response = await post(base, 'pair', { code }, headers)
  expect(response.status).toBe(200)
  return (await response.json()).token
}

function auth(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` }
}

afterEach(() => {
  stopMobileCompanion()
  setMobileCaptioning(false)
  vi.restoreAllMocks()
})

describe('mobile companion', () => {
  it('starts on loopback, serves the phone page and requires pairing for translation', async () => {
    expect(getMobileCompanionStatus()).toBeNull()
    const translate = vi.fn(async () => '晚上好')
    const status = await startMobileCompanion(translate)
    expect(status.url).toBe('http://127.0.0.1:17649/')
    expect(status.pairingCode).toMatch(/^\d{8}$/)
    expect(getMobileCompanionStatus()).toEqual(status)
    expect(await startMobileCompanion(async () => '')).toEqual(status)
    expect((await fetchCompanion(status.url)).status).toBe(200)
    expect((await fetchCompanion(new URL('mobile.js', status.url))).headers.get('Content-Type')).toMatch(/^text\/javascript/)
    expect((await post(status.url, 'pair', { code: 'wrong' })).status).toBe(401)
    const token = await pair(status.url, status.pairingCode)
    expect((await post(status.url, 'translate', { text: 'こんばんは', from: 'ja', to: 'zh' })).status).toBe(401)
    const response = await post(status.url, 'translate', { text: ' こんばんは ', from: 'ja', to: 'zh' }, auth(token))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ text: '晚上好' })
    expect(translate).toHaveBeenCalledExactlyOnceWith('こんばんは', 'ja', 'zh', expect.any(AbortSignal))
  })

  it('rejects untrusted hosts and origins and confines private Serve sessions to their identity', async () => {
    const status = await startMobileCompanion(async () => '晚上好')
    const invalidHostStatus = await new Promise<number | undefined>((resolve, reject) => {
      get(status.url, { headers: { Host: 'other.example.com' } }, response => {
        response.resume()
        resolve(response.statusCode)
      }).on('error', reject)
    })
    expect(invalidHostStatus).toBe(403)
    expect((await post(status.url, 'pair', { code: status.pairingCode }, { Origin: 'https://other.example.com' })).status).toBe(403)
    const remoteHost = 'my-mac.my-tailnet.ts.net'
    const forwarded = {
      Host: remoteHost,
      'X-Forwarded-Host': remoteHost,
      'X-Forwarded-Proto': 'https',
      Origin: `https://${remoteHost}`
    }
    expect((await post(status.url, 'pair', { code: status.pairingCode }, forwarded)).status).toBe(403)
    const privateServe = { ...forwarded, 'Tailscale-User-Login': 'test@example.com' }
    const token = await pair(status.url, status.pairingCode, privateServe)
    const body = { text: 'こんばんは', from: 'ja', to: 'ko' }
    expect((await post(status.url, 'translate', body, auth(token))).status).toBe(401)
    expect((await post(status.url, 'translate', body, {
      ...privateServe, ...auth(token), 'Tailscale-User-Login': 'another@example.com'
    })).status).toBe(401)
    expect((await post(status.url, 'translate', body, { ...privateServe, ...auth(token) })).status).toBe(200)
  })

  const wifiAddress = Object.values(networkInterfaces()).flatMap(list => list ?? [])
    .find(({ address, family }) => family === 'IPv4' && /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(address))?.address

  it.skipIf(!wifiAddress)('answers the same Wi-Fi only when allowed, and still requires pairing', async () => {
    const wifiUrl = `http://${wifiAddress}:17649/`
    await startMobileCompanion(async () => '晚上好')
    await expect(fetchCompanion(wifiUrl)).rejects.toThrow()
    stopMobileCompanion()

    const status = await startMobileCompanion(async () => '晚上好', true)
    expect(status.wifiUrls).toContain(wifiUrl)
    expect((await fetchCompanion(wifiUrl)).status).toBe(200)
    const body = { text: 'こんばんは', from: 'ja', to: 'zh' }
    expect((await post(wifiUrl, 'translate', body)).status).toBe(401)
    const token = await pair(wifiUrl, status.pairingCode)
    expect((await post(wifiUrl, 'translate', body, auth(token))).status).toBe(200)
    expect((await post(status.url, 'translate', body, auth(token))).status).toBe(401)
    for (const spoofed of ['127.0.0.1:17649', 'other.example.com']) {
      const code = await new Promise<number | undefined>((resolve, reject) => {
        get(wifiUrl, { headers: { Host: spoofed } }, response => {
          response.resume()
          resolve(response.statusCode)
        }).on('error', reject)
      })
      expect(code).toBe(403)
    }
  })

  it('streams authenticated captions, applies corrections, and clears after stop', async () => {
    const status = await startMobileCompanion(async () => 'unused')
    const token = await pair(status.url, status.pairingCode)
    const eventsUrl = new URL('events', status.url)
    expect((await fetchCompanion(eventsUrl)).status).toBe(401)
    expect((await fetchCompanion(new URL(`events?token=${token}`, status.url))).status).toBe(404)
    const controller = new AbortController()
    const response = await fetchCompanion(eventsUrl, { headers: auth(token), signal: controller.signal })
    expect(response.headers.get('Content-Type')).toMatch(/^text\/event-stream/)
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    async function next() {
      return decoder.decode((await reader.read()).value)
    }
    try {
      const event = (value: object) => `data: ${JSON.stringify(value)}\n\n`
      expect(await next()).toBe(event({ live: false, captions: [] }))
      setMobileCaptioning(true)
      expect(await next()).toBe(event({ live: true, captions: [] }))
      const result = { sourceText: 'ありがとう', translatedText: '謝謝', timestamp: 123, confidence: 0.9 }
      publishMobileCaption(result)
      expect(await next()).toBe(event({ live: true, captions: [{ id: 123, source: 'ありがとう', target: '謝謝' }] }))
      publishMobileCaption({ ...result, timestamp: 99, captionRevision: 1 })
      publishMobileCaption({ ...result, translatedText: '謝謝你', captionRevision: 1 })
      const corrected = { id: 123, source: 'ありがとう', target: '謝謝你' }
      expect(await next()).toBe(event({ live: true, captions: [corrected] }))
      setMobileCaptioning(false)
      expect(await next()).toBe(event({ live: false, captions: [] }))
      const reconnected = await fetchCompanion(eventsUrl, { headers: auth(token), signal: controller.signal })
      expect(decoder.decode((await reconnected.body!.getReader().read()).value)).toBe(event({ live: false, captions: [corrected] }))
      stopMobileCompanion()
      expect(getMobileCompanionStatus()).toBeNull()
      const restarted = await startMobileCompanion(async () => 'unused')
      expect((await fetchCompanion(new URL('events', restarted.url), { headers: auth(token) })).status).toBe(401)
    } finally {
      controller.abort()
    }
  })

  it('bounds pairing attempts, input and simultaneous translations', async () => {
    let resolveTranslation!: (text: string) => void
    const translate = vi.fn(() => new Promise<string>(resolve => { resolveTranslation = resolve }))
    const status = await startMobileCompanion(translate)
    const token = await pair(status.url, status.pairingCode)
    const request = { text: 'こんにちは', from: 'ja', to: 'zh' }
    expect((await post(status.url, 'translate', { ...request, to: 'ja' }, auth(token))).status).toBe(400)
    expect((await post(status.url, 'translate', { ...request, text: '字'.repeat(3001) }, auth(token))).status).toBe(400)
    expect((await post(status.url, 'translate', { ...request, text: '字'.repeat(24_001) }, auth(token))).status).toBe(413)
    const pending = post(status.url, 'translate', request, auth(token))
    await vi.waitFor(() => expect(translate).toHaveBeenCalledOnce())
    expect((await post(status.url, 'translate', request, auth(token))).status).toBe(429)
    resolveTranslation('你好')
    expect((await pending).status).toBe(200)
    for (let i = 0; i < 11; i++) {
      expect((await post(status.url, 'pair', { code: 'wrong' })).status).toBe(401)
    }
    expect((await post(status.url, 'pair', { code: status.pairingCode })).status).toBe(429)
  })

  it('cancels inference when the phone drops its request and lets the next request run', async () => {
    const translate = vi.fn(async (text: string, _from: string, _to: string, signal: AbortSignal) => {
      if (text !== '古い依頼') return '新的請求'
      return new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    })
    const status = await startMobileCompanion(translate)
    const token = await pair(status.url, status.pairingCode)
    const controller = new AbortController()
    const body = { text: '古い依頼', from: 'ja', to: 'zh' }
    const pending = post(status.url, 'translate', body, auth(token), controller.signal)
    await vi.waitFor(() => expect(translate).toHaveBeenCalledOnce())
    const inferenceSignal = translate.mock.calls[0][3]
    expect(inferenceSignal).toBeDefined()
    expect(inferenceSignal.aborted).toBe(false)
    controller.abort()
    await expect(pending).rejects.toHaveProperty('name', 'AbortError')
    await vi.waitFor(() => expect(inferenceSignal.aborted).toBe(true))
    const reply = await post(status.url, 'translate', { ...body, text: '新しい依頼' }, auth(token))
    expect(reply.status).toBe(200)
    expect(await reply.json()).toEqual({ text: '新的請求' })
  })
})
