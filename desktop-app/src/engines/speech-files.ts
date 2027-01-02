import { createHash } from 'node:crypto'
import { accessSync, constants, lstatSync, statSync } from 'node:fs'
import { matches, waitForTransfer } from './model-transfer'

type RecordEntry = { stamp: string; valid: boolean }
type Receipts = {
  read: (key: string) => RecordEntry | undefined
  write: (key: string, record: RecordEntry) => void
}
let receipts: Receipts | undefined
const recent = new Map<string, RecordEntry>()
type Verification = { read: Promise<boolean>; controller: AbortController; users: number }
const verifying = new Map<string, Verification>()

// Either the chooser or startup can arrive first. One caller leaving must
// not stop another's digest, but the last cancelled startup can close the file.
async function verifyOnce(path: string, sha: string, stamp: string, signal?: AbortSignal): Promise<boolean> {
  signal?.throwIfAborted()
  const key = JSON.stringify([path, sha, stamp])
  let job = verifying.get(key)
  if (!job) {
    const controller = new AbortController()
    job = { controller, read: matches(path, sha, controller.signal), users: 0 }
    verifying.set(key, job)
  }
  job.users++
  try {
    return signal ? await waitForTransfer(job.read, signal) : await job.read
  } finally {
    if (--job.users === 0) {
      verifying.delete(key)
      if (signal?.aborted) job.controller.abort()
    }
  }
}
export function configureSpeechReceipts(cache?: Receipts): void {
  receipts = cache
  recent.clear()
}

// This is an invalidation cache, not a trust boundary. Never accept paths from it.
function inspect(path: string, bytes: number, sha: string) {
  try {
    const f = statSync(path, { bigint: true })
    if (!f.isFile() || f.size !== BigInt(bytes)) return
    // A receipt records contents, not the current account's permission to read them.
    accessSync(path, constants.R_OK)
    const stamp = [f.dev, f.ino, f.size, f.birthtimeNs, f.mtimeNs, f.ctimeNs, sha].join(':')
    const key = createHash('sha256').update(path).digest('hex')
    let entry = recent.get(key)
    if (!entry && receipts) {
      try { entry = receipts.read(key) } catch { /* recheck on explicit use */ }
      recent.set(key, entry ?? { stamp: '', valid: false })
    }
    const valid = entry?.stamp === stamp && typeof entry.valid === 'boolean' ? entry.valid : undefined
    return { key, stamp, valid }
  } catch { return }
}

export function verified(path: string, bytes: number, sha: string): boolean {
  return inspect(path, bytes, sha)?.valid === true
}

export function usable(path: string, bytes: number, sha: string): boolean {
  const file = inspect(path, bytes, sha)
  return !!file && file.valid !== false
}

// The caller already saw an exact-size file. A failed inspection is not
// evidence of damage or absence. Polling must not trigger a digest.
export function pinnedReadiness(path: string, bytes: number, sha: string): 'ready' | 'unreadable' | 'mismatch' {
  const file = inspect(path, bytes, sha)
  if (!file) return 'unreadable'
  return file.valid === false ? 'mismatch' : 'ready'
}

export async function verifyModelFile(path: string, bytes: number, sha: string, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  const file = inspect(path, bytes, sha)
  if (!file) throw new Error('模型不存在或大小不符，請回模型庫重試。')
  if (file.valid === true) return
  const valid = file.valid ?? await verifyOnce(path, sha, file.stamp, signal)
  signal?.throwIfAborted()
  if (inspect(path, bytes, sha)?.stamp !== file.stamp) throw new Error('驗證期間模型已變更，請重試。')
  const current = recent.get(file.key)
  if (current?.stamp !== file.stamp || current.valid !== valid) {
    const entry = { stamp: file.stamp, valid }
    recent.set(file.key, entry)
    try { receipts?.write(file.key, entry) } catch { /* read-only profile */ }
  }
  if (!valid) throw new Error('模型檔損壞，已保留原檔。請回模型庫重新安裝。')
}

export { verifyModelFile as verifySpeechFile }

export function occupied(path: string): boolean {
  try { lstatSync(path); return true } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw err
  }
}

// A fixed sibling keeps the file extension and the same Range checkpoint across restarts.
export function speechPath(path: string, bytes: number, sha: string): string {
  const alternate = path.replace(/\.(bin|gguf)$/, '.recovered.$1')
  if (usable(alternate, bytes, sha)) return alternate
  if (usable(path, bytes, sha)) return path
  if (occupied(path)) return alternate
  if (!occupied(alternate) && occupied(alternate + '.partial')) return alternate
  return path
}
