import { createHash } from 'node:crypto'
import { constants, createReadStream, createWriteStream, lstatSync, statSync } from 'node:fs'
import { copyFile, link, unlink, mkdtemp, rmdir, lstat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'

export type TransferOptions = {
  bytes?: number
  signal?: AbortSignal
  verifyExisting?: boolean
  /** A readable fallback for a denied original must never promote a partial or start a download. */
  existingOnly?: boolean
  /** Fresh archives are for a single private extractor. Keep the original resume path. */
  archiveSink?: string
  /** Original catalog path when an explicit repair targets a different file. */
  repairFrom?: string
  /** Explicit multi-file repair may reuse an intact sibling from the original set. */
  reuseOriginal?: boolean
}
type Progress = (message: string) => void
const inFlight = new Map<string, { signature: string; verifyExisting: boolean; result: Promise<string> }>()
const retryDelay = [3000, 10000, 30000]
class InvalidAsset extends Error {}

// A joining caller may leave immediately without cancelling the owner's work.
export async function waitForTransfer<T>(job: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return job
  signal.throwIfAborted()
  let cancel!: () => void
  const stopped = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
  })
  try {
    const result = await Promise.race([job, stopped])
    signal.throwIfAborted()
    return result
  } finally { signal.removeEventListener('abort', cancel) }
}

function readSize(path: string, partial = false): number | undefined {
  try {
    const file = partial ? lstatSync(path) : statSync(path)
    // Never append to a symbolic link or truncate another file through a hard link.
    if (!file.isFile() || (partial && file.nlink !== 1)) throw new InvalidAsset('Invalid model file')
    return file.size
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export async function matches(path: string, expected: string, signal?: AbortSignal): Promise<boolean> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk)
  return hash.digest('hex') === expected
}

// A verified file and its target are on the same volume. Never replace an older file.
async function publishWeight(part: string, path: string): Promise<void> {
  try { await link(part, path) } catch (error) {
    if (!['EPERM','ENOSYS','EOPNOTSUPP','ENOTSUP'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
    // FAT volumes do not support hard links.
    await copyFile(part, path, constants.COPYFILE_EXCL)
  }
}

/** Source must come from the native file picker or a catalog-owned checkpoint.
 * Copy into a fresh private folder and validate the copy, never the changing source. */
export async function importWeight(
  source: string, path: string, spec: {bytes: number; sha: string}, signal?: AbortSignal
): Promise<void> {
  signal?.throwIfAborted()
  const input = await lstat(source)
  if (!input.isFile() || input.size !== spec.bytes) throw new InvalidAsset('Unexpected model source')
  const temp = await mkdtemp(join(dirname(path), '.import-'))
  const staged = join(temp, 'weights')
  try {
    signal?.throwIfAborted()
    await copyFile(source, staged, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL)
    if (readSize(staged, true) !== spec.bytes || !(await matches(staged, spec.sha, signal))) {
      throw new InvalidAsset('SHA256 mismatch')
    }
    signal?.throwIfAborted()
    await publishWeight(staged, path)
  } finally {
    // This folder is unique to this import. Preserve prior partial downloads.
    await unlink(staged).catch(() => {})
    await rmdir(temp).catch(() => {})
  }
}

async function transfer(
  path: string, url: string, label: string, progress: Progress | undefined, sha: string | undefined,
  { signal, bytes, verifyExisting, repairFrom, reuseOriginal, archiveSink, existingOnly }: TransferOptions
): Promise<string> {
  signal?.throwIfAborted()
  const part = path + '.partial'
  const size = readSize(path)
  if (size !== undefined) {
    if (!size || (bytes && size !== bytes) || (sha && verifyExisting && !(await matches(path, sha, signal)))) {
      // A damaged shared archive may coexist with a complete checkpoint. Leave
      // both in place. The extractor copies and rechecks this source privately.
      if (archiveSink && archiveSink !== part && verifyExisting && sha) {
        const saved = readSize(part, true)
        if (saved && (bytes === undefined || saved === bytes) && await matches(part, sha, signal)) {
          signal?.throwIfAborted()
          return part
        }
      }
      throw new InvalidAsset('The installed file is incomplete or damaged. Original file preserved.')
    }
    return path
  }
  if (existingOnly) {
    signal?.throwIfAborted()
    throw Object.assign(new InvalidAsset('The local fallback is no longer available.'), { code: 'EACCES' })
  }
  const finish = async (source = part): Promise<string> => {
    signal?.throwIfAborted()
    // An existing catalog archive is read-only. A new one can go straight to
    // the current private extraction folder without leaving a second model on disk.
    const destination = archiveSink ?? path
    await publishWeight(source, destination)
    await unlink(part)
    // The private extractor reports completion once it owns the checkpoint.
    if (!archiveSink) progress?.(label + ' download complete')
    return destination
  }
  let restart = false, failures = 0
  for (let request = 0; ; request++) {
    signal?.throwIfAborted()
    let offset = readSize(part, true) ?? 0
    // Cancellation during verification can leave a complete archive without a length.
    if (!request && offset && !bytes && sha && await matches(part, sha, signal)) return finish()
    if (bytes && offset === bytes && sha && await matches(part, sha, signal)) return finish()
    // A bad full-size repair checkpoint must not hide a good original checkpoint.
    // Only copy complete catalog files, never splice prefixes from different paths.
    if (!request && repairFrom && bytes && sha) {
      const sources = [repairFrom + '.partial']
      if (reuseOriginal) sources.unshift(repairFrom)
      for (const source of sources) {
        const saved = lstatSync(source, { throwIfNoEntry: false })
        if (!saved?.isFile() || saved.nlink !== 1 || saved.size !== bytes) continue
        try {
          await importWeight(source, path, { bytes, sha }, signal)
          return path
        } catch (error) {
          if (!(error instanceof InvalidAsset)) throw error
        }
      }
    }
    if (bytes && offset >= bytes) {
      await unlink(part)
      offset = 0
    }
    const initialOffset = offset
    if (restart) offset = 0
    const abort = new AbortController()
    const stop = signal ? AbortSignal.any([signal, abort.signal]) : abort.signal
    // A slow link can take hours. Reject only stalls, not a transfer that is still making progress.
    const stall = setTimeout(() => abort.abort(), 90_000)
    let replacement: string | undefined
    let publishing = false
    try {
      const headers: Record<string, string> = {}
      if (offset) {
        headers.Range = 'bytes=' + offset + '-'
        progress?.('Resuming ' + label + ' at ' + Math.floor(offset / 1048576) + ' MB')
      }
      const res = await fetch(url, { redirect: 'follow', headers, signal: stop })
      signal?.throwIfAborted()
      if (res.status === 416 && offset) {
        if (sha && (!bytes || bytes === offset) && await matches(part, sha, signal)) return finish()
        // Keep the prefix until a replacement response is available.
        restart = true
        throw new Error('Stale download range')
      }
      if (res.status !== 200 && res.status !== 206) {
        if ([400, 401, 403, 404, 410].includes(res.status)) throw new InvalidAsset('Unavailable download ' + res.status)
        throw new Error('Download failed ' + res.status)
      }
      if (res.status === 200) offset = 0
      const count = Number(res.headers.get('content-length')) || 0
      let total = count || bytes || 0
      let end: number | undefined
      if (res.status === 206) {
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('content-range') || '')
        if (!range || Number(range[1]) !== offset || Number(range[2]) < offset ||
          Number(range[2]) >= Number(range[3]) || (count && Number(range[2]) + 1 !== offset + count)) {
          throw new InvalidAsset('Unexpected range in model download')
        }
        total = Number(range[3])
        end = Number(range[2]) + 1
      }
      if (!Number.isSafeInteger(total) || total < 0 || (bytes && total !== bytes)) throw new InvalidAsset('Model size mismatch')
      const reader = res.body?.getReader()
      if (!reader) throw new Error('No download body')
      let received = offset, lastAt = 0, lastPercent = -1
      async function* chunks(): AsyncGenerator<Uint8Array> {
        for (;;) {
          const { done, value } = await reader!.read()
          if (done) break
          stall.refresh()
          received += value.byteLength
          if (end !== undefined && received > end) throw new InvalidAsset('Model exceeds declared range')
          if (total && received > total) throw new InvalidAsset('Model exceeds expected size')
          yield value
          const percent = total ? Math.min(99, Math.floor(100 * received / total)) : -1
          const now = Date.now()
          if (percent < 0 || lastPercent === percent || now - lastAt < 250) continue
          lastPercent = percent
          lastAt = now
          progress?.('Downloading ' + label + '... ' + percent + '% (' + (received / 1048576).toFixed(1) +
            '/' + Math.round(total / 1048576) + ' MB)')
        }
      }
      signal?.throwIfAborted()
      if ((readSize(part, true) ?? 0) !== initialOffset) throw new InvalidAsset('Partial file changed')
      restart = false
      // A 200 response to Range (also a restart after 416) can itself fail.
      // Never truncate the saved prefix just because headers have arrived.
      if (initialOffset && !offset) replacement = await mkdtemp(join(dirname(path), '.restart-'))
      const output = replacement ? join(replacement, 'weights') : part
      const writer = createWriteStream(output, { flags: offset ? 'a' : replacement ? 'wx' : 'w', mode: 0o600 })
      await pipeline(Readable.from(chunks(), { objectMode: false }), writer, { signal: stop })
      clearTimeout(stall)
      // A server may cap a valid open-ended Range. Keep fetching the next
      // contiguous slice without spending the retry budget or rehashing each prefix.
      if (!replacement && end !== undefined && received === end && end < total) {
        if (readSize(part, true) !== end) throw new InvalidAsset('Partial file changed')
        bytes ??= total
        continue
      }
      if (!received || (total && received !== total)) throw new Error('Transfer interrupted')
      if (sha) {
        progress?.('Verifying file integrity...')
        if (!(await matches(output, sha, signal))) {
          if (!replacement) await unlink(part)
          throw new InvalidAsset('SHA256 mismatch')
        }
      }
      if (replacement && readSize(part, true) !== initialOffset) throw new InvalidAsset('Partial file changed')
      // A local publication failure must not start another network transfer.
      publishing = true
      return await finish(output)
    } catch (error) {
      signal?.throwIfAborted()
      const code = (error as NodeJS.ErrnoException).code
      const ms = retryDelay[failures++]
      if (publishing || !ms || error instanceof InvalidAsset ||
          ['ENOSPC', 'EDQUOT', 'EFBIG', 'EACCES', 'EROFS', 'EIO', 'EPERM', 'EMFILE', 'ENFILE',
            'ENOENT', 'ENOTDIR', 'EISDIR'].includes(code ?? '')) throw error
      clearTimeout(stall)
      abort.abort()
      progress?.('Download interrupted. Retrying in ' + ms / 1000 + 's...')
      await delay(ms, undefined, { signal })
    } finally {
      clearTimeout(stall)
      abort.abort()
      if (replacement) {
        await unlink(join(replacement, 'weights')).catch(() => {})
        await rmdir(replacement).catch(() => {})
      }
    }
  }
}

export async function downloadModelAsset(
  path: string, url: string, label: string, progress?: Progress, sha?: string, options: TransferOptions = {}
): Promise<string> {
  options.signal?.throwIfAborted()
  if (options.archiveSink !== undefined && (!options.archiveSink || !sha || !options.verifyExisting || options.repairFrom)) {
    throw new InvalidAsset('Invalid archive request')
  }
  const signature = JSON.stringify([url, sha, options.bytes, options.archiveSink, !!options.existingOnly])
  const existing = inFlight.get(path)
  if (existing) {
    if (existing.signature !== signature) throw new InvalidAsset('Conflicting download')
    progress?.('Waiting for model download in progress...')
    const ready = await waitForTransfer(existing.result, options.signal)
    options.signal?.throwIfAborted()
    // A size-only lookup cannot satisfy a concurrent strict caller.
    if (options.verifyExisting && !existing.verifyExisting && sha && !(await matches(ready, sha, options.signal))) {
      throw new InvalidAsset('The installed file is incomplete or damaged. Original file preserved.')
    }
    return ready
  }
  const result = transfer(path, url, label, progress, sha, options)
  inFlight.set(path, { signature, result, verifyExisting: !!options.verifyExisting })
  try { return await result } finally { inFlight.delete(path) }
}
