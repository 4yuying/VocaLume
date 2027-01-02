import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { configureSpeechReceipts, speechPath, usable, verifySpeechFile } from './speech-files'
import { downloadModelAsset, importWeight } from './model-transfer'

const sha = createHash('sha256').update('abc').digest('hex')
const url = 'https://example.invalid/fixture'
let dir: string
const fetchStub = vi.fn()
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'vl-speech-fixture-'))
  fetchStub.mockReset()
  vi.stubGlobal('fetch', fetchStub)
})
afterEach(async () => {
  configureSpeechReceipts()
  vi.unstubAllGlobals()
  await rm(dir, { recursive: true, force: true })
})

it('preserves a same-length invalid file and uses a verified import across restarts', async () => {
  const map = new Map<string, { stamp: string; valid: boolean }>()
  const cache = { read: (k: string) => map.get(k), write: vi.fn((k: string, v: {stamp: string;valid: boolean}) => { map.set(k,v) }) }
  configureSpeechReceipts(cache)
  const file = join(dir, 'model.gguf')
  await writeFile(file, 'bad')
  await expect(verifySpeechFile(file, 3, sha)).rejects.toThrow()
  configureSpeechReceipts(cache)
  expect(usable(file, 3, sha)).toBe(false)
  const recovered = speechPath(file, 3, sha)
  expect(recovered).toBe(join(dir,'model.recovered.gguf'))
  const source = join(dir,'source.gguf')
  await writeFile(source, 'abc')
  await importWeight(source, recovered, { bytes: 3, sha })
  await verifySpeechFile(recovered, 3, sha)
  configureSpeechReceipts(cache)
  expect(speechPath(file, 3, sha)).toBe(recovered)
  await verifySpeechFile(recovered, 3, sha)
  expect(cache.write).toHaveBeenCalledTimes(2)
  expect(await readFile(file, 'utf8')).toBe('bad')
  await rename(recovered, recovered + '.old')
  await writeFile(recovered, 'bad')
  await expect(verifySpeechFile(recovered, 3, sha)).rejects.toThrow()
  expect(fetchStub).not.toHaveBeenCalled()
})

it('resumes the repair sibling with a Range request after cancellation', async () => {
  const original = join(dir,'model.bin')
  await writeFile(original, 'x')
  const path = speechPath(original, 3, sha)
  const part = path + '.partial'
  await writeFile(part, 'a')
  const abort = new AbortController()
  fetchStub.mockImplementationOnce(() => {
    abort.abort()
    return new Response('abc')
  })
  await expect(downloadModelAsset(path,url,'fixture',undefined,sha,{bytes:3,signal:abort.signal})).rejects.toThrow()
  expect(await readFile(part,'utf8')).toBe('a')
  configureSpeechReceipts()
  fetchStub.mockResolvedValueOnce(new Response('bc',{status:206,headers:{'content-range':'bytes 1-2/3'}}))
  await downloadModelAsset(speechPath(original,3,sha),url,'fixture',undefined,sha,{bytes:3})
  expect(fetchStub.mock.calls[1]?.[1].headers.Range).toBe('bytes=1-')
  expect(await readFile(original,'utf8')).toBe('x')
  expect(await readFile(path,'utf8')).toBe('abc')
})

it('finishes an archive without another request even when its length was unknown', async () => {
  const path = join(dir,'model.tar.bz2')
  await writeFile(path + '.partial','abc')
  await downloadModelAsset(path,url,'archive',undefined,sha)
  expect(await readFile(path,'utf8')).toBe('abc')
  expect(fetchStub).not.toHaveBeenCalled()
})

it('leaves two occupied destinations intact on import conflict', async () => {
  const path = join(dir,'model.gguf')
  const source = join(dir,'source.gguf')
  await writeFile(path,'a')
  const sibling = speechPath(path,3,sha)
  await writeFile(sibling,'b')
  await writeFile(source,'abc')
  await expect(importWeight(source,speechPath(path,3,sha),{bytes:3,sha})).rejects.toThrow()
  expect(await readFile(path,'utf8')).toBe('a')
  expect(await readFile(sibling,'utf8')).toBe('b')
})

it('shares simultaneous checks of one unchanged model and reuses the receipt across a restart', async () => {
  const transfer = await import('./model-transfer')
  const counter = vi.spyOn(transfer, 'matches')
  const map = new Map<string, {stamp:string;valid:boolean}>()
  const cache = {read: (k:string)=>map.get(k),write: vi.fn((k:string,v:{stamp:string;valid:boolean})=>{map.set(k,v)})}
  configureSpeechReceipts(cache)
  try {
    const file=join(dir,'model.gguf')
    await writeFile(file,'abc')
    await Promise.all([verifySpeechFile(file,3,sha),verifySpeechFile(file,3,sha)])
    configureSpeechReceipts(cache)
    await verifySpeechFile(file,3,sha)
    expect(counter).toHaveBeenCalledOnce()
    expect(cache.write).toHaveBeenCalledOnce()
    await rename(file,join(dir,'previous.gguf'))
    await writeFile(file,'bad')
    await expect(verifySpeechFile(file,3,sha)).rejects.toThrow()
    expect(counter).toHaveBeenCalledTimes(2)
    expect(fetchStub).not.toHaveBeenCalled()
  } finally { counter.mockRestore() }
})

it('lets startup leave an in-flight chooser verification without a second read or an early receipt', async () => {
  const transfer = await import('./model-transfer')
  const gate = Promise.withResolvers<boolean>()
  const counter = vi.spyOn(transfer, 'matches').mockReturnValue(gate.promise)
  const write = vi.fn()
  configureSpeechReceipts({ read: () => undefined, write })
  try {
    const file = join(dir, 'model.gguf')
    await writeFile(file, 'abc')
    const chooser = verifySpeechFile(file, 3, sha)
    const stop = new AbortController()
    const stale = verifySpeechFile(file, 3, sha, stop.signal)
    const fresh = verifySpeechFile(file, 3, sha, new AbortController().signal)
    stop.abort(new Error('startup cancelled'))
    await expect(stale).rejects.toThrow('startup cancelled')
    expect(counter).toHaveBeenCalledOnce()
    expect(write).not.toHaveBeenCalled()
    gate.resolve(true)
    await Promise.all([chooser, fresh])
    expect(write).toHaveBeenCalledOnce()
  } finally { gate.resolve(false); counter.mockRestore() }
})

it.each([false, true])('shares a startup-owned digest with a later caller (chooser=%s)', async chooser => {
  const transfer = await import('./model-transfer')
  const gate = Promise.withResolvers<boolean>()
  const reads = vi.spyOn(transfer, 'matches').mockReturnValue(gate.promise)
  const write = vi.fn()
  configureSpeechReceipts({ read: () => undefined, write })
  try {
    const path = join(dir, 'model.gguf')
    await writeFile(path, 'abc')
    const first = new AbortController()
    const startup = verifySpeechFile(path, 3, sha, first.signal)
    const next = verifySpeechFile(path, 3, sha, chooser ? undefined : new AbortController().signal)
    first.abort(new Error('capture ended'))
    await expect(startup).rejects.toThrow('capture ended')
    expect(reads).toHaveBeenCalledOnce()
    expect(reads.mock.calls[0]![2]?.aborted).toBe(false)
    expect(write).not.toHaveBeenCalled()
    gate.resolve(true)
    await next
    await verifySpeechFile(path, 3, sha)
    expect(reads).toHaveBeenCalledOnce()
    expect(write).toHaveBeenCalledOnce()
    expect(fetchStub).not.toHaveBeenCalled()
  } finally { gate.resolve(false); reads.mockRestore() }
})

it('stops an abandoned read, ignores its late reply and rechecks a replacement file', async () => {
  const transfer = await import('./model-transfer')
  const old = Promise.withResolvers<boolean>(), current = Promise.withResolvers<boolean>()
  const reads = vi.spyOn(transfer, 'matches').mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
  const write = vi.fn()
  configureSpeechReceipts({ read: () => undefined, write })
  try {
    const path = join(dir, 'model.gguf')
    await writeFile(path, 'abc')
    const stop = new AbortController()
    const request = verifySpeechFile(path, 3, sha, stop.signal)
    stop.abort(new Error('stopped'))
    await expect(request).rejects.toThrow('stopped')
    expect(reads.mock.calls[0]![2]?.aborted).toBe(true)
    const fresh = verifySpeechFile(path, 3, sha, new AbortController().signal)
    old.resolve(true)
    await rename(path, path + '.old')
    await writeFile(path, 'bad')
    current.resolve(true)
    await expect(fresh).rejects.toThrow(/已變更/)
    expect(write).not.toHaveBeenCalled()
    await expect(verifySpeechFile(path, 3, sha)).rejects.toThrow(/損壞/)
    expect(reads).toHaveBeenCalledTimes(3)
    expect(write).toHaveBeenCalledOnce()
    expect(write).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ valid: false }))
    expect(fetchStub).not.toHaveBeenCalled()
  } finally { old.resolve(false); current.resolve(false); reads.mockRestore() }
})
