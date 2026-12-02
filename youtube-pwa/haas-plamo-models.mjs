const host = 'https://huggingface.co/'
const modelCache = 'vocalume-haas-plamo-v1'
export const haasURL = host + 'sakasegawa/Haas-ja-v1.0-GGUF/resolve/6b965d5007ba780585de51549d57a8c1c0d67c7e/Haas-616M-ja-v1.0-Q8_0.gguf'
export const haasCompactURL = haasURL.replace('-Q8_0.gguf', '-Q4_K.gguf')
export const plamoURL = host + 'pfnet/plamo-3-translate-0.8b-GGUF/resolve/7de4409f84a9d70e3a5e87b81e84883d49f77b58/plamo-3-translate-0.8b-Q4_K_M.gguf'
export const plamoCompactURL = plamoURL.replace('-Q4_K_M.gguf', '-Q2_K.gguf')
export const tokenizerURL = host + 'pfnet/plamo-3-translate-0.8b/resolve/c5a33c561bc6a4fbac38c3460bbb384e15c0b231/tokenizer.jsonl'

const modelSizes = new Map([
  [haasURL, 656381472],
  [haasCompactURL, 351901216],
  [plamoURL, 573126848],
  [plamoCompactURL, 410138816],
  [tokenizerURL, 3526723]
])

export async function savedModel(url, report) {
  const root = await navigator.storage.getDirectory()
  const directory = await root.getDirectoryHandle(modelCache, { create: true })
  const file = url.split('/').at(-1)
  const handle = await directory.getFileHandle(file, { create: true })
  const expectedSize = modelSizes.get(url)
  let model = await handle.getFile()
  if (model.size !== expectedSize) {
    report({ status: 'saving', file })
    const access = await handle.createSyncAccessHandle()
    let reader
    try {
      let received = access.getSize()
      if (received >= expectedSize) received = 0
      let download = await fetch(url, received ? { headers: { Range: `bytes=${received}-` } } : undefined)
      const expectedRange = `bytes ${received}-${expectedSize - 1}/${expectedSize}`
      if (download.status === 206 && download.headers.get('Content-Range') !== expectedRange) {
        await download.body?.cancel()
        download = await fetch(url)
      }
      if (download.status === 200) {
        received = 0
        access.truncate(0)
      } else if (download.status !== 206 || !received) {
        await download.body?.cancel()
        throw new Error(`Model download failed (HTTP ${download.status})`)
      }
      if (!download.body) throw new Error('Empty model download')
      reader = download.body.getReader()
      report({ status: 'saving', file, progress: 100 * received / expectedSize })
      let reported = received
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (received + value.byteLength > expectedSize) throw new Error('Model download is larger than expected')
        const written = access.write(value, { at: received })
        if (written !== value.byteLength) throw new Error('Model storage is full')
        received += written
        if (received - reported >= 4 * 1024 * 1024) {
          access.flush()
          reported = received
          report({ status: 'saving', file, progress: 100 * received / expectedSize })
        }
      }
      if (received !== expectedSize) throw new Error('Incomplete model download')
      access.flush()
    } finally {
      access.close()
      await reader?.cancel().catch(() => {})
    }
    model = await handle.getFile()
  }
  report({ status: 'initializing', file })
  return model
}
