import { createServer, type ServerResponse } from 'node:http'

const host = '127.0.0.1'
const port = 17648
const clients = new Set<ServerResponse>()
let latest = ''
let started: Promise<string> | undefined
const page = '<!doctype html><meta charset="utf-8"><style>body{margin:0;background:transparent;display:flex;align-items:flex-end;justify-content:center;height:100vh}#caption{min-width:0;overflow-wrap:anywhere;white-space:pre-wrap;text-align:center;color:white;font:600 36px sans-serif;text-shadow:0 2px 4px black;padding:0 1em 1em}</style><div id="caption"></div><script src="/caption.js"></script>'
const script = `
const output = document.getElementById('caption')
let receivedAt = 0
let connected = false
const stream = typeof EventSource === 'function' ? new EventSource('/events') : null

function showCaption(text) {
  output.textContent = text
  receivedAt = Date.now()
}

if (stream) {
  stream.onmessage = event => {
    connected = true
    showCaption(JSON.parse(event.data))
  }
  stream.onerror = () => { connected = false }
}

async function refresh() {
  if (connected) {
    setTimeout(refresh, 200)
    return
  }
  const startedAt = receivedAt
  try {
    const response = await fetch('/caption.json', { signal: AbortSignal.timeout(1500) })
    if (!response.ok) throw new Error('Caption unavailable')
    const text = await response.json()
    if (!connected && receivedAt === startedAt) showCaption(text)
  } catch {
    if (!connected && Date.now() - receivedAt > 3000) output.textContent = ''
  } finally {
    setTimeout(refresh, 200)
  }
}
refresh()
`

export function startObsBrowserCaption(): Promise<string> {
  return started ??= new Promise(resolve => {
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
        res.once('close', () => clients.delete(res))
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
      server.unref()
      resolve('http://' + host + ':' + port + '/')
    })
  })
}

export function pushObsBrowserCaption(text: string): void {
  if (text === latest) return
  latest = text
  const event = `data: ${JSON.stringify(text)}\n\n`
  for (const client of clients) {
    if (client.writableLength > 8192) client.destroy()
    else client.write(event)
  }
}
