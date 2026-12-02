const cacheName = 'vocalume-pinned-models-v1'
const metadata = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'generation_config.json']

export async function prepareModelCache(env, models, weights, report) {
  // Transformers.js writes the assembled weight buffer again when its browser
  // cache is enabled. Save the network response first and only read it there.
  env.useBrowserCache = false
  try {
    const cache = await caches.open(cacheName)
    env.customCache = {
      match: key => cache.match(key).catch(() => undefined),
      put: async () => {}
    }
    env.useCustomCache = true

    for (const model of models) {
      const { id, revision, extraFiles = [] } = model
      const root = new URL(env.remotePathTemplate
        .replaceAll('{model}', id)
        .replaceAll('{revision}', encodeURIComponent(revision)), env.remoteHost)
      for (const file of [...weights, ...metadata, ...extraFiles]) {
        const url = new URL(file, root)
        const saved = await cache.match(url.href)
        if (saved) continue
        report(model, { status: 'saving', file })
        const response = await fetch(url)
        if (response.status !== 200) {
          await response.body?.cancel()
          continue
        }
        await cache.put(url.href, response)
      }
    }
  } catch (error) {
    // Keep completed downloads available even if the browser runs out of space.
    console.warn('VocaLume model cache unavailable', error)
    report({}, { status: 'cache-unavailable' })
  }
}
