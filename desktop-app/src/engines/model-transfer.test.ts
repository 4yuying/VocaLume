import { beforeEach, afterEach, vi, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadModelAsset, importWeight } from './model-transfer'

const url = 'https://example.invalid/test.bin'
const sha = createHash('sha256').update('012345').digest('hex')
let folder: string, path: string
const install = (signal?: AbortSignal) => downloadModelAsset(path, url, 'fixture', undefined, sha,
  { signal, bytes: 6, verifyExisting: true })
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(),'vl-test-transfer-'))
  path = join(folder,'network-test.bin')
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('Unexpected request'))))
})
afterEach(() => {
  vi.unstubAllGlobals()
  rmSync(folder, { recursive: true, force: true })
})

it('resumes a new archive directly into a private folder without a second permanent copy',async () => {
  const sink = join(mkdtempSync(join(folder,'extract-')), 'archive')
  writeFileSync(path+'.partial','012')
  vi.mocked(fetch).mockResolvedValueOnce(new Response('345', { status: 206,
    headers: { 'Content-Range': 'bytes 3-5/6', 'Content-Length': '3' } }))
  const options = { verifyExisting: true, archiveSink: sink }
  await expect(downloadModelAsset(path,url,'fixture',undefined,sha,options)).resolves.toBe(sink)
  expect(readFileSync(sink,'utf8')).toBe('012345')
  expect(existsSync(path)).toBe(false)
  expect(existsSync(path+'.partial')).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(1)
  writeFileSync(path,'012345')
  await expect(downloadModelAsset(path,url,'fixture',undefined,sha,options)).resolves.toBe(path)
  expect(readFileSync(path,'utf8')).toBe('012345')
  expect(fetch).toHaveBeenCalledTimes(1)
})

it.each(['', 'broken'])('reuses a verified checkpoint beside a damaged shared archive (%s)', async archive => {
  const archiveSink = join(folder, 'private')
  const part = path + '.partial'
  writeFileSync(path, archive)
  writeFileSync(part, '012345')
  await expect(downloadModelAsset(path, url, 'fixture', undefined, sha,
    { verifyExisting: true, archiveSink })).resolves.toBe(part)
  expect(readFileSync(path, 'utf8')).toBe(archive)
  expect(readFileSync(part, 'utf8')).toBe('012345')
  expect(existsSync(archiveSink)).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
})

it.each(['', '012', 'abcdef'])('preserves an invalid archive and unusable checkpoint (%s)', async saved => {
  const archiveSink = join(folder, 'private')
  writeFileSync(path, 'broken')
  writeFileSync(path + '.partial', saved)
  await expect(downloadModelAsset(path, url, 'fixture', undefined, sha,
    { verifyExisting: true, archiveSink })).rejects.toThrow(/preserved/)
  expect(readFileSync(path, 'utf8')).toBe('broken')
  expect(readFileSync(path + '.partial', 'utf8')).toBe(saved)
  expect(existsSync(archiveSink)).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
})

it('keeps the installed weight rule and explicit archive size check with a matching checkpoint', async () => {
  const archiveSink = join(folder, 'private')
  writeFileSync(path, 'broken')
  writeFileSync(path + '.partial', '012345')
  await expect(install()).rejects.toThrow(/preserved/)
  await expect(downloadModelAsset(path, url, 'fixture', undefined, sha,
    { verifyExisting: true, archiveSink, bytes: 7 })).rejects.toThrow(/preserved/)
  expect(readFileSync(path, 'utf8')).toBe('broken')
  expect(readFileSync(path + '.partial', 'utf8')).toBe('012345')
  expect(existsSync(archiveSink)).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
})

it('hands a completed checkpoint to the extractor before the completion listener can throw', async () => {
  const archiveSink = join(folder, 'private')
  writeFileSync(path + '.partial', '012345')
  const progress = (message: string) => {
    if (message.endsWith('download complete')) throw new Error('window closed')
  }
  await expect(downloadModelAsset(path, url, 'fixture', progress, sha,
    { verifyExisting: true, archiveSink })).resolves.toBe(archiveSink)
  expect(readFileSync(archiveSink, 'utf8')).toBe('012345')
  expect(existsSync(path + '.partial')).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
})

it('does not overwrite an occupied private sink or forfeit a completed checkpoint',async () => {
  const archiveSink = join(folder, 'occupied')
  writeFileSync(archiveSink,'other')
  writeFileSync(path+'.partial','012345')
  await expect(downloadModelAsset(path,url,'fixture',undefined,sha,{ verifyExisting:true, archiveSink })).rejects.toBeTruthy()
  expect(readFileSync(archiveSink,'utf8')).toBe('other')
  expect(readFileSync(path+'.partial','utf8')).toBe('012345')
  expect(fetch).not.toHaveBeenCalled()
})

it('shares one copy for concurrent users, then opens it offline in a fresh module', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response('012345'))
  const files = await Promise.all([install(), install(), install()])
  expect(files).toEqual([path,path,path])
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(existsSync(path+'.partial')).toBe(false)
  vi.resetModules()
  const loaded = await import('./model-transfer')
  await expect(loaded.downloadModelAsset(path,url,'fixture',undefined,sha,{bytes:6,verifyExisting:true})).resolves.toBe(path)
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('does not let a concurrent size-only lookup bypass requested SHA verification', async () => {
  writeFileSync(path, 'broken')
  const lookup = downloadModelAsset(path, url, 'fixture', undefined, sha, { bytes: 6 })
  const strict = install()
  await expect(strict).rejects.toThrow(/damaged/)
  expect(await lookup).toBe(path)
  expect(readFileSync(path, 'utf8')).toBe('broken')
  expect(fetch).not.toHaveBeenCalled()
})

it('does not join a download when only a local permission fallback is permitted', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response('012345'))
  const owner = install()
  const local = { bytes: 6, verifyExisting: true, existingOnly: true }
  await expect(downloadModelAsset(path, url, 'fixture', undefined, sha, local)).rejects.toThrow(/conflicting/i)
  await expect(owner).resolves.toBe(path)
  expect(fetch).toHaveBeenCalledOnce()
  await expect(downloadModelAsset(path, url, 'fixture', undefined, sha, local)).resolves.toBe(path)
  expect(fetch).toHaveBeenCalledOnce()
})

it('rejects conflicts with an active request without making a second one', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response('012345'))
  const pending=install()
  await expect(downloadModelAsset(path,url,'other',undefined,'bad')).rejects.toThrow(/conflicting/i)
  await pending
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('resumes a partial after restart, using the exact missing byte range',async () => {
  writeFileSync(path+'.partial','012')
  vi.mocked(fetch).mockResolvedValueOnce(new Response('345',{status:206,
    headers:{'content-range':'bytes 3-5/6','content-length':'3'}}))
  await install()
  expect(fetch).toHaveBeenCalledWith(url,expect.objectContaining({headers:{Range:'bytes=3-'}}))
  expect(readFileSync(path,'utf8')).toBe('012345')
})

it('keeps a previously completed download across an exit before its rename', async () => {
  writeFileSync(path+'.partial','012345')
  await install()
  expect(fetch).not.toHaveBeenCalled()
  expect(readFileSync(path,'utf8')).toBe('012345')
})

it.each(['012345', 'broken'])('checks an original component before reusing it in a repaired set (%s)', async original => {
  const source = join(folder, 'original.bin')
  writeFileSync(source, original)
  writeFileSync(path + '.partial', '012')
  vi.mocked(fetch).mockResolvedValueOnce(new Response('345', {
    status: 206, headers: { 'content-range': 'bytes 3-5/6' }
  }))
  await downloadModelAsset(path, url, 'fixture', undefined, sha, {
    bytes: 6, repairFrom: source, reuseOriginal: true
  })
  expect(readFileSync(path, 'utf8')).toBe('012345')
  expect(readFileSync(source, 'utf8')).toBe(original)
  expect(fetch).toHaveBeenCalledTimes(original === '012345' ? 0 : 1)
  if (original === 'broken') expect(vi.mocked(fetch).mock.calls[0]?.[1]?.headers).toEqual({ Range: 'bytes=3-' })
})

it('replaces only the partial when the server ignores a range', async () => {
  writeFileSync(path+'.partial','abcd')
  vi.mocked(fetch).mockResolvedValueOnce(new Response('012345'))
  await install()
  expect(readFileSync(path,'utf8')).toBe('012345')
})

it('does not append mismatching ranges or overwrite the earlier prefix',async () => {
  writeFileSync(path+'.partial','01')
  vi.mocked(fetch).mockResolvedValueOnce(new Response('234',{status:206,headers:{'content-range':'bytes 3-5/6'}}))
  await expect(install()).rejects.toThrow(/range/i)
  expect(readFileSync(path+'.partial','utf8')).toBe('01')
  expect(existsSync(path)).toBe(false)
})

it('aborts a stalled request, releases its lock, and resumes', async () => {
  const control=new AbortController()
  writeFileSync(path+'.partial','0')
  vi.mocked(fetch).mockImplementationOnce(async (_url,options)=>new Promise<Response>((_resolve,reject)=>{
    options?.signal?.addEventListener('abort',()=>reject(new Error('stopped')), {once:true})
  }))
  const pending=install(control.signal)
  control.abort()
  await expect(pending).rejects.toThrow()
  expect(readFileSync(path+'.partial','utf8')).toBe('0')
  vi.mocked(fetch).mockResolvedValueOnce(new Response('12345',{status:206,headers:{'content-range':'bytes 1-5/6'}}))
  await install()
  expect(readFileSync(path,'utf8')).toBe('012345')
})

it.each(['0','abcdef'])('reports a broken existing file without removing or replacing it (%s)', async content => {
  writeFileSync(path,content)
  await expect(install()).rejects.toThrow(/preserved/)
  expect(fetch).not.toHaveBeenCalled()
  expect(readFileSync(path,'utf8')).toBe(content)
})

it('does not publish a bad digest or retry an entire corrupt model repeatedly',async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response('abcdef'))
  await expect(install()).rejects.toThrow(/SHA256/)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(existsSync(path)).toBe(false)
  expect(existsSync(path+'.partial')).toBe(false)
  vi.mocked(fetch).mockResolvedValueOnce(new Response('012345'))
  await install()
  expect(readFileSync(path,'utf8')).toBe('012345')
})

it('imports an offline weight by digest without reusing a stale partial or writing to the old app', async () => {
  const source = join(folder, 'old.gguf')
  writeFileSync(source, '012345')
  writeFileSync(path + '.partial', '012')
  await importWeight(source, path, { bytes: 6, sha })
  expect(readFileSync(path, 'utf8')).toBe('012345')
  expect(readFileSync(source, 'utf8')).toBe('012345')
  expect(readFileSync(path + '.partial', 'utf8')).toBe('012')
  writeFileSync(source, '654321')
  expect(readFileSync(path, 'utf8')).toBe('012345')
  expect(fetch).not.toHaveBeenCalled()
})

it('rejects swapped, truncated or cancelled imports and preserves an existing destination', async () => {
  const source = join(folder, 'other.gguf')
  const load = (signal?: AbortSignal) => importWeight(source, path, { bytes: 6, sha }, signal)
  writeFileSync(source, '012')
  await expect(load()).rejects.toThrow(/source/i)
  writeFileSync(source, '123456')
  await expect(load()).rejects.toThrow(/sha256/i)
  writeFileSync(source, '012345')
  await expect(load(AbortSignal.abort())).rejects.toThrow()
  expect(existsSync(path)).toBe(false)
  writeFileSync(path, 'mine')
  await expect(load()).rejects.toThrow()
  expect(readFileSync(path,'utf8')).toBe('mine')
  expect(readdirSync(folder).filter(name => name.startsWith('.import-'))).toEqual([])
  expect(fetch).not.toHaveBeenCalled()
})

it('lets a paused waiter leave a stalled shared download while the owner keeps its lock', async () => {
  let resume!: (response: Response) => void
  vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>(resolve => { resume = resolve }))
  const owner = install()
  const control = new AbortController()
  const waiter = install(control.signal)
  const cancelled = expect(waiter).rejects.toThrow('pause waiter')
  control.abort(new Error('pause waiter'))
  try {
    await cancelled
    expect(existsSync(path)).toBe(false)
    await expect(downloadModelAsset(path, url, 'other', undefined, 'different')).rejects.toThrow(/conflict/i)
  } finally {
    resume(new Response('012345'))
    await owner
  }
  expect(fetch).toHaveBeenCalledOnce()
  expect(readFileSync(path, 'utf8')).toBe('012345')
})

it('rejects a 206 body longer than its range even without Content-Length', async () => {
  writeFileSync(path + '.partial', '012')
  vi.mocked(fetch).mockResolvedValueOnce(new Response('345', {
    status: 206, headers: { 'content-range': 'bytes 3-3/6' }
  }))
  await expect(install()).rejects.toThrow(/range/i)
  expect(readFileSync(path + '.partial', 'utf8')).toBe('012')
  expect(existsSync(path)).toBe(false)
})

it('keeps a checkpoint if a server ignores Range and returns damaged replacement bytes', async () => {
  writeFileSync(path + '.partial', '012')
  vi.mocked(fetch).mockResolvedValueOnce(new Response('broken'))
  await expect(install()).rejects.toThrow(/SHA256/)
  expect(readFileSync(path + '.partial', 'utf8')).toBe('012')
  expect(readdirSync(folder)).toEqual(['network-test.bin.partial'])
  vi.mocked(fetch).mockResolvedValueOnce(new Response('345', {
    status: 206, headers: { 'content-range': 'bytes 3-5/6' }
  }))
  await install()
  expect(readFileSync(path, 'utf8')).toBe('012345')
})

it('keeps the earlier checkpoint if a replacement is paused at verification', async () => {
  writeFileSync(path + '.partial', '012')
  vi.mocked(fetch).mockResolvedValueOnce(new Response('012345'))
  const controller = new AbortController()
  const job = downloadModelAsset(path, url, 'fixture', update => {
    if (update.startsWith('Verifying')) controller.abort()
  }, sha, { bytes: 6, signal: controller.signal })
  await expect(job).rejects.toThrow()
  expect(readFileSync(path + '.partial', 'utf8')).toBe('012')
  expect(readdirSync(folder)).toEqual(['network-test.bin.partial'])
})

it('follows more than four complete 206 slices without retry delays, including an unknown release size', async () => {
  writeFileSync(path + '.partial', '0')
  for (let i = 1; i < 6; i++) {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(String(i), {
      status: 206, headers: { 'content-range': 'bytes ' + i + '-' + i + '/6' }
    }))
  }
  const progress = vi.fn()
  await downloadModelAsset(path, url, 'fixture', progress, sha)
  expect(vi.mocked(fetch).mock.calls.map(([, init]) => new Headers(init?.headers).get('range')))
    .toEqual(['bytes=1-', 'bytes=2-', 'bytes=3-', 'bytes=4-', 'bytes=5-'])
  expect(progress).not.toHaveBeenCalledWith(expect.stringContaining('Retrying'))
  expect(readFileSync(path, 'utf8')).toBe('012345')
  expect(existsSync(path + '.partial')).toBe(false)
})

it('refuses a changed total between complete 206 slices and keeps the last consistent prefix', async () => {
  writeFileSync(path + '.partial', '0')
  vi.mocked(fetch).mockResolvedValueOnce(new Response('12', {status:206, headers:{'content-range':'bytes 1-2/6'}}))
    .mockResolvedValueOnce(new Response('3456', {status:206, headers:{'content-range':'bytes 3-6/7'}}))
  await expect(downloadModelAsset(path, url, 'fixture', undefined, sha)).rejects.toThrow(/size mismatch/)
  expect(readFileSync(path + '.partial', 'utf8')).toBe('012')
  expect(existsSync(path)).toBe(false)
})

it.each(['EDQUOT', 'EFBIG'])('stops on %s without retrying or truncating the checkpoint', async code => {
  writeFileSync(path + '.partial', '012')
  const failure = Object.assign(new Error('local limit'), { code })
  vi.mocked(fetch).mockRejectedValueOnce(failure)
  await expect(install()).rejects.toBe(failure)
  expect(fetch).toHaveBeenCalledOnce()
  expect(readFileSync(path + '.partial', 'utf8')).toBe('012')
})
