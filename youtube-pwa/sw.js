const shellCache = 'vocalume-youtube-shell-v25'
const shell = [
  './', './index.html', './styles.css?v=25', './app.mjs?v=24', './captions.mjs',
  './translator.mjs?v=22', './translation-worker.mjs?v=22', './manifest.webmanifest',
  './apple-touch-icon.png', './icon-192.png', './icon-512.png', './sample-ja.vtt', './plamo-tokenizer-v1.jsonl',
  './watch-settings.mjs?v=24', './model-cache.mjs', './microphone.mjs?v=22', './mic-audio-worklet.js?v=22', './speech-recognizer.mjs?v=22', './speech-worker.mjs?v=22'
]
const shellURLs = new Set(shell.map(path => new URL(path, self.registration.scope).href))
const runtimePrefixes = [
  '/npm/onnxruntime-web@1.22.0-dev.20250409-89f8206ba4/dist/',
  '/npm/@huggingface/transformers@3.8.1/dist/',
  '/npm/opencc-js@1.4.2/dist/esm/',
  '/npm/@wllama/wllama@4.0.0/esm/',
  '/npm/@wllama/wllama-compat@4.0.0/wasm/'
]

self.addEventListener('install', event => {
  event.waitUntil(caches.open(shellCache).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    self.clients.claim(),
    caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('vocalume-youtube-shell-') && key !== shellCache).map(key => caches.delete(key))))
  ]))
})

self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET') return
  const requestURL = new URL(request.url)
  if (requestURL.origin === 'https://cdn.jsdelivr.net' &&
      runtimePrefixes.some(prefix => requestURL.pathname.startsWith(prefix))) {
    // Pin the runtime version and cache it after first use. Model weights use
    // the translator's own cache and are never part of installation.
    event.respondWith((async () => {
      const cache = await caches.open(shellCache)
      const saved = await cache.match(request)
      if (saved) return saved
      const response = await fetch(request)
      if (response.ok && response.type === 'cors') {
        event.waitUntil(cache.put(request, response.clone()).catch(() => {}))
      }
      return response
    })())
    return
  }
  const scope = new URL(self.registration.scope)
  scope.pathname += 'index.html'
  const appPage = request.mode === 'navigate' && requestURL.origin === scope.origin &&
    [scope.pathname, new URL(self.registration.scope).pathname].includes(requestURL.pathname)
  if (appPage) {
    event.respondWith(fetch(request).catch(async () => (await caches.open(shellCache)).match('./index.html')))
  } else if (shellURLs.has(request.url)) {
    event.respondWith(caches.open(shellCache).then(async cache => (await cache.match(request)) ?? fetch(request)))
  }
})
