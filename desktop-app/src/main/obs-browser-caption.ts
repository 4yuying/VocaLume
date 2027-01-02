import { createServer, type ServerResponse } from 'node:http'

const host = '127.0.0.1'
const port = 17648
const heartbeatIntervalMs = 2000
const streamTimeoutMs = 5000
const clients = new Set<ServerResponse>()
let latest = ''
let started: Promise<string> | undefined
const page = `<!doctype html>
<meta charset="utf-8">
<style>
  html, body { margin: 0; overflow: hidden; background: transparent }
  #caption {
    position: absolute;
    inset: auto 0 0;
    padding: 0 min(4vw, 1em) min(3vh, .6em);
    color: white;
    font: 600 clamp(12px, min(5vw, 16vh), 36px)/1.2 sans-serif;
    text-align: center;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    text-shadow: 0 2px 4px black;
  }
</style>
<div id="caption"></div>
<script src="/caption.js"></script>`
const script = `
const output = document.getElementById('caption')
let receivedAt = 0
let streamActivity = -Infinity
let revision = 0
const stream = typeof EventSource === 'function' ? new EventSource('/events') : null

function showCaption(text) {
  output.textContent = text
  receivedAt = performance.now()
  revision++
}

if (stream) {
  stream.onmessage = event => {
    streamActivity = performance.now()
    showCaption(JSON.parse(event.data))
  }
  stream.addEventListener('heartbeat', () => { streamActivity = performance.now() })
  stream.onerror = () => { streamActivity = -Infinity }
}

function streamIsHealthy() {
  return performance.now() - streamActivity < ${streamTimeoutMs}
}

async function refresh() {
  if (streamIsHealthy()) {
    setTimeout(refresh, 200)
    return
  }
  const startedAt = revision
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 1500)
  try {
    const response = await fetch('/caption.json', { signal: controller.signal })
    if (!response.ok) throw new Error('Caption unavailable')
    const text = await response.json()
    if (!streamIsHealthy() && revision === startedAt) showCaption(text)
  } catch {
    if (!streamIsHealthy() && performance.now() - receivedAt > 3000) output.textContent = ''
  } finally {
    clearTimeout(timeout)
    setTimeout(refresh, 200)
  }
}
refresh()
`

export function startObsBrowserCaption(): Promise<string> {
  return started ??= new Promise(resolve => {
    let heartbeat: ReturnType<typeof setInterval> | undefined
    const stopHeartbeat = (): void => {
      clearInterval(heartbeat)
      heartbeat = undefined
    }
    const server = createServer((req, res) => {
      if (req.method !== 'GET' || req.headers.host !== host + ':' + port || (req.headers.origin && req.headers.origin !== 'http://' + host + ':' + port)) {
        res.writeHead(403).end()
        return
      }
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'")
      if (req.url === '/events' && clients.size < 16) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        clients.add(res)
        if (!heartbeat) {
          heartbeat = setInterval(() => sendEvent('event: heartbeat\ndata: 1\n\n'), heartbeatIntervalMs)
          heartbeat.unref()
        }
        res.once('close', () => {
          if (clients.delete(res) && !clients.size) stopHeartbeat()
        })
        res.write(`data: ${JSON.stringify(latest)}\n\n`)
      } else if (req.url === '/caption.json') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(latest))
      } else if (req.url === '/caption.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' }).end(script)
      } else if (req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page)
      } else {
        res.writeHead(404).end()
      }
    })
    server.once('error', () => { started = undefined; resolve('') })
    server.listen(port, host, () => {
      server.once('close', stopHeartbeat)
      server.unref()
      resolve('http://' + host + ':' + port + '/')
    })
  })
}

export function pushObsBrowserCaption(text: string): void {
  if (text === latest) return
  latest = text
  sendEvent(`data: ${JSON.stringify(text)}\n\n`)
}

function sendEvent(event: string): void {
  for (const client of clients) {
    if (client.writableLength > 8192) client.destroy()
    else client.write(event)
  }
}
