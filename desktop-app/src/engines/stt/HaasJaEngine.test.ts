import {EventEmitter} from 'node:events'
import {beforeEach,afterEach,it,expect,vi} from 'vitest'
const mocks=vi.hoisted(()=>({spawn:vi.fn(),access:vi.fn(),paths:vi.fn(),pressure:vi.fn(),info:vi.fn()}))
vi.mock('../../main/logger',()=>({createLogger:()=>({info:mocks.info,warn:vi.fn()})}))
vi.mock('./haas-library',()=>({haasPaths:mocks.paths,
  haasModels:{haas5:{bytes:428021280},haas8:{bytes:656381472}}}))
vi.mock('../../main/performance-state',()=>({performanceState:mocks.pressure}))
vi.mock('node:child_process',()=>({spawn:mocks.spawn}))
vi.mock('node:fs/promises',()=>({access:mocks.access}))
vi.mock('../inference-resources',()=>({windowsInferenceThreads:()=>({whisper:4}),macInferenceThreads:()=>({speech:2}),lowerInferencePriority:vi.fn()}))
import {HaasJaEngine,isHaasAvailable} from './HaasJaEngine'
let child:any,engine:HaasJaEngine
const platform=process.platform, originalArch=process.arch
const installed = (compact=false) => ({ binary:'mock-haas', model:compact?'haas-q5.gguf':'haas-q8.gguf', ready:true })
beforeEach(()=>{
 Object.defineProperty(process,'platform',{value:'win32'})
 mocks.paths.mockReset().mockImplementation(installed)
 mocks.pressure.mockReset().mockReturnValue({thermalState:'nominal',memoryPressure:'normal'})
 mocks.access.mockReset().mockResolvedValue(undefined);mocks.spawn.mockReset()
 child=Object.assign(new EventEmitter(),{stdout:new EventEmitter(),stderr:new EventEmitter(),kill:vi.fn()})
 mocks.spawn.mockReturnValue(child);engine=new HaasJaEngine(false)
})
afterEach(async()=>{await engine.dispose();vi.useRealTimers();vi.unstubAllGlobals();Object.defineProperty(process,'arch',{value:originalArch});Object.defineProperty(process,'platform',{value:platform})})
async function ready(){const count=mocks.spawn.mock.calls.length;const job=engine.initialize();await vi.waitFor(()=>expect(mocks.spawn).toHaveBeenCalledTimes(count+1));child.stdout.emit('data',Buffer.from('Ready at http://127.0.0.1:34567/\n'));await job}
it('shares initialization and limits the Windows runtime while permitting CPU fallback',async()=>{
 const a=engine.initialize(),b=engine.initialize()
 await vi.waitFor(()=>expect(mocks.spawn).toHaveBeenCalledOnce())
 child.stdout.emit('data',Buffer.from('Ready at http://127.0.0.1:34567/\n'));await Promise.all([a,b])
 expect(mocks.spawn.mock.calls[0][1]).toEqual(expect.arrayContaining(['--device','auto','--threads','4']))
})
it('launches the Windows recognizer from its own folder without passing the app environment', async () => {
 const binary = 'C:\\Example App\\resources\\haas-ja\\speech.exe'
 mocks.paths.mockReturnValue({ ...installed(), binary })
 vi.stubEnv('VOCALUME_TEST_ONLY', 'private')
 try {
  await ready()
  const options = mocks.spawn.mock.calls[0][2]
  expect(options).toMatchObject({ cwd:'C:\\Example App\\resources\\haas-ja', shell:false, windowsHide:true })
  expect(options.env.SPEECH_NO_UPDATE_CHECK).toBe('1')
  expect(options.env.VOCALUME_TEST_ONLY).toBeUndefined()
 } finally { vi.unstubAllEnvs() }
})
it('does not splice Windows stdout progress into a split stderr ready port', async () => {
  vi.stubGlobal('process', Object.create(process, { arch: { value: 'x64' }, env: { value: {} } }))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const request = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ text: '' }) })
  vi.stubGlobal('fetch', request)
  const pending = engine.initialize()
  await vi.advanceTimersByTimeAsync(0)
  child.stderr.emit('data', Buffer.from('Ready at http://127.0.0.1:345'))
  child.stdout.emit('data', Buffer.from('2/3\r\n'))
  child.stderr.emit('data', Buffer.from('67/\r\n'))
  await pending
  await engine.processAudio(new Float32Array(1), 16000)
  expect(request).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledWith('http://127.0.0.1:34567/v1/audio/transcriptions', expect.anything())
})
it('keeps Mac GPU recognition and caps its CPU threads', async () => {
 Object.defineProperty(process, 'platform', { value: 'darwin' })
 await ready()
 expect(mocks.spawn.mock.calls[0][1]).toEqual(expect.arrayContaining(['--device', 'gpu', '--threads', '2']))
})
it.each([
  ['arm64', 'gpu', 'haas-q8.gguf', '1'],
  ['arm64', 'gpu', '/models/haas-q8.recovered.gguf', '1'],
  ['arm64', 'gpu', 'haas-q5.gguf', '2'],
  ['arm64', 'gpu', 'unknown.gguf', '2'],
  ['arm64', 'auto', 'haas-q8.gguf', '2'],
  ['arm64', 'cpu', 'haas-q8.gguf', '2'],
  ['x64', 'gpu', 'haas-q8.gguf', '2'],
] as const)('uses one CPU worker only for live Q8 Metal on Apple Silicon (%s, %s, %s)', async (arch, device, model, threads) => {
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  Object.defineProperty(process, 'arch', { value: arch })
  engine = new HaasJaEngine(false, device)
  mocks.paths.mockReturnValue({ ...installed(), model })
  expect(engine.startDuringCapture(vi.fn(), true)).toBe(true)
  await ready()
  const args = mocks.spawn.mock.calls[0][1]
  expect(args.slice(args.indexOf('--device'), args.indexOf('--device') + 4))
    .toEqual(['--device', device, '--threads', threads])
})
it('uses the GPU default for a live Q8 tab and restores the regular budget after disposal', async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  Object.defineProperty(process, 'arch', { value: 'arm64' })
  expect(engine.startDuringCapture(vi.fn(), true)).toBe(true)
  await ready()
  expect(mocks.spawn.mock.calls[0][1].slice(-4)).toEqual(['--device', 'gpu', '--threads', '1'])
  await engine.dispose()
  await ready()
  expect(mocks.spawn.mock.calls[1][1].slice(-4)).toEqual(['--device', 'gpu', '--threads', '2'])
})
it('rejects a stopped startup promptly and permits another initialization',async()=>{
 const a=engine.initialize();const rejected=expect(a).rejects.toThrow('cancelled')
 await vi.waitFor(()=>expect(mocks.spawn).toHaveBeenCalledOnce());await engine.dispose();await rejected
 expect(child.kill).toHaveBeenCalledOnce();await ready()
})
it('returns null for absent/failed inference and does not send unrequested phrase hints',async()=>{
 expect(await engine.processAudio(new Float32Array(16000),16000)).toBeNull()
 await ready()
 const fetch=vi.fn().mockResolvedValue({ok:true,json:async()=>({text:'今日は良い天気ですね。'})});vi.stubGlobal('fetch',fetch)
 expect((await engine.processAudio(new Float32Array(16000),16000))?.language).toBe('ja')
 expect(fetch.mock.calls[0][1].body.getAll('keywords[]')).toEqual([])
 fetch.mockResolvedValue({ok:false,status:503})
 expect(await engine.processAudio(new Float32Array(16000),16000)).toBeNull()
})
it('sends the glossary in either mode and stops when it is cleared', async () => {
 await ready()
 const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ text: '今日は良い天気ですね。' }) })
 vi.stubGlobal('fetch', fetch)
 engine.setGlossary([{ source: '鹿乃まほろ', target: '鹿乃真幌', misheard: ['かのまほろ'] }])
 await engine.processAudio(new Float32Array(16000), 16000)
 engine.setGlossary([])
 await engine.processAudio(new Float32Array(16000), 16000)
 expect(fetch.mock.calls.map(call => call[1].body.getAll('keywords[]'))).toEqual([['鹿乃まほろ=かのまほろ'], []])
 expect(fetch.mock.calls[1][1].body.has('keywords_alpha')).toBe(false)
})
it('keeps the WAV header and clipped PCM samples byte-for-byte equivalent', async () => {
 await ready()
 const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ text: 'こんにちは。' }) })
 vi.stubGlobal('fetch', fetch)
 await engine.processAudio(new Float32Array([-2, -1, -.5, -.1, 0, .1, .5, 1, 2, NaN]), 16000)
 const file = (fetch.mock.calls[0][1].body as FormData).get('file') as File
 const wave = Buffer.from(await file.arrayBuffer())
 expect(file.name).toBe('audio.wav')
 expect(wave.subarray(0, 44).toString('hex')).toBe('524946463800000057415645666d74201000000001000100803e0000007d0000020010006461746114000000')
 expect(Array.from({ length: 10 }, (_, i) => wave.readInt16LE(44 + i * 2))).toEqual([
  -32768, -32768, -16384, -3277, 0, 3277, 16384, 32767, 32767, 0
 ])
})
it('matches signed PCM rounding at every transition and its Float32 neighbours', async () => {
 await ready()
 const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ text: '' }) })
 vi.stubGlobal('fetch', fetch)
 const input = new Float32Array(3 * 65535)
 const bits = new Uint32Array(input.buffer)
 for (let n = -32768, i = 0; n < 32767; n++, i += 3) {
  input[i + 1] = (n + .5) / (n < 0 ? 32768 : 32767)
  bits[i] = bits[i + 1]! - 1
  bits[i + 2] = bits[i + 1]! + 1
 }
 await engine.processAudio(input, 16000)
 const file = (fetch.mock.calls[0][1].body as FormData).get('file') as File
 const wave = Buffer.from(await file.arrayBuffer())
 const expected = Buffer.alloc(input.length * 2)
 for (let i = 0; i < input.length; i++) {
  const v = input[i]!
  expected.writeInt16LE(Math.round(v * (v < 0 ? 32768 : 32767)), i * 2)
 }
 expect(wave.subarray(44).equals(expected)).toBe(true)
})
it('encodes a fixed lead once and sends the same WAV and word times as a fresh join', async () => {
 Object.defineProperty(process, 'platform', { value: 'darwin' })
 engine = new HaasJaEngine(false)
 const word = 'あい'.repeat(13) // Valid for the combined duration only.
 const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ words: [{ word, start: 0, end: 2 }] }) })
 vi.stubGlobal('fetch', fetch)
 const lead = new Float32Array(32002).subarray(1, 32001)
 lead.set([-2, -.5, -0, .1, .5, 2, NaN, Infinity])
 const joined = new Float32Array(lead.length + 4)
 joined.set(lead)
 const read = engine.prepareWordLead(lead)!
 lead.fill(-1)
 const wave = async () => {
  const form = fetch.mock.calls.at(-1)![1].body as FormData
  expect(form.get('timestamp_granularities[]')).toBe('word')
  return Buffer.from(await (form.get('file') as File).arrayBuffer())
 }
 const loading = ready()
 const audio = Float32Array.of(-2, -1, -.5, .5, 1, 2).subarray(1, 5)
 for (const value of [.25, -.75]) {
  audio[2] = value
  joined.set(audio, lead.length)
  const pending = read(audio, 16000)
  audio[2] = 0
  await loading
  const words = await pending
  const actual = await wave()
  expect(words).toEqual([{ text: word, start: 0, end: 2 }])
  expect(await engine.recognizeWords!(joined, 16000)).toEqual(words)
  expect(actual.equals(await wave())).toBe(true)
 }
 expect(await read(audio, 16000, AbortSignal.abort())).toBeNull()
 expect(fetch).toHaveBeenCalledTimes(4)
})
it('cancels only the selected preview request and keeps the engine available', async () => {
 await ready()
 const fetch = vi.fn().mockImplementationOnce((_url, { signal }: { signal: AbortSignal }) =>
  new Promise((_resolve, reject) => {
   signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }))
  .mockResolvedValueOnce({ ok: true, json: async () => ({ text: '今日は良い天気ですね。' }) })
 vi.stubGlobal('fetch', fetch)
 const preview = new AbortController()
 const audio = new Float32Array(16000)
 const pending = engine.processAudio(audio, 16000, undefined, preview.signal)
 preview.abort()
 await expect(pending).resolves.toBeNull()
 await expect(engine.processAudio(audio, 16000, undefined, preview.signal)).resolves.toBeNull()
 await expect(engine.processAudio(audio, 16000)).resolves.toMatchObject({ text: '今日は良い天気ですね。' })
 expect(fetch).toHaveBeenCalledTimes(2)
 expect(mocks.spawn).toHaveBeenCalledOnce()
})
it('times words on a Mac without sending the phrases the server rejects with them', async () => {
 Object.defineProperty(process, 'platform', { value: 'darwin' })
 engine = new HaasJaEngine(true)
 await ready()
 const words = [{ word: '今日は', start: 0, end: .3 }, { word: '良い天気', start: .3, end: .9 }]
 const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ text: '今日は良い天気', words }) })
 vi.stubGlobal('fetch', fetch)
 expect(await engine.recognizeWords!(new Float32Array(16000), 16000))
  .toEqual([{ text: '今日は', start: 0, end: .3 }, { text: '良い天気', start: .3, end: .9 }])
 const form = fetch.mock.calls[0][1].body as FormData
 expect(form.getAll('keywords[]')).toEqual([])
 expect(form.get('timestamp_granularities[]')).toBe('word')
 expect(engine.correctsNames).toBe(true)
})
it('tells silence and impossible speech from a failed recognition', async () => {
 Object.defineProperty(process, 'platform', { value: 'darwin' })
 engine = new HaasJaEngine(false)
 await ready()
 const fetch = vi.fn()
  .mockResolvedValueOnce({ ok: true, json: async () => ({ text: '' }) })
  .mockResolvedValueOnce({ ok: true, json: async () => ({ words: [{ word: 'ああ'.repeat(60), start: 0, end: 1 }] }) })
  .mockResolvedValueOnce({ ok: false, status: 503 })
 vi.stubGlobal('fetch', fetch)
 const recognize = () => engine.recognizeWords!(new Float32Array(16000), 16000)
 expect(await recognize()).toEqual([])
 expect(await recognize()).toEqual([])
 expect(await recognize()).toBeNull()
 expect(engine.correctsNames).toBe(false)
})
it('leaves word times off where the longer audio has not been measured', () => {
 expect(engine.recognizeWords).toBeUndefined()
})
it('reports missing assets without spawning and recovers after installation',async()=>{
 mocks.access.mockRejectedValue(new Error('missing'))
 expect(await isHaasAvailable()).toBe(false);await expect(engine.initialize()).rejects.toThrow('needs the speech runtime')
 expect(mocks.spawn).not.toHaveBeenCalled();mocks.access.mockResolvedValue(undefined)
 expect(await isHaasAvailable()).toBe(true);await ready()
})
it('holds the first capture until the Mac recognizer is ready and skips cancelled audio', async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  const failed = vi.fn()
  const request = vi.fn(async () => ({ ok: true, json: async () => ({ text: 'これはテストです' }) }))
  vi.stubGlobal('fetch', request)
  expect(engine.startDuringCapture(failed)).toBe(true)
  const stopped = new AbortController()
  const cancelled = engine.processAudio(new Float32Array(16000), 16000, undefined, stopped.signal)
  const first = engine.processAudio(new Float32Array(32000), 16000)
  await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledOnce())
  expect(request).not.toHaveBeenCalled()
  stopped.abort()
  await expect(cancelled).resolves.toBeNull()
  child.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:34567/\n'))
  await expect(first).resolves.toMatchObject({ text: 'これはテストです' })
  expect(request).toHaveBeenCalledOnce()
  expect(failed).not.toHaveBeenCalled()
})

it('hands the first request to local CPU only when Metal is late and retires CPU when ready', async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  const arch = process.arch
  Object.defineProperty(process, 'arch', { value: 'arm64' })
  const cpu = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn() })
  const request = vi.fn(async () => ({ ok: true, json: async () => ({ text: 'お疲れ様です' }) }))
  vi.stubGlobal('fetch', request)
  mocks.spawn.mockReturnValueOnce(child).mockReturnValueOnce(cpu)
  const failed = vi.fn()
  try {
    expect(engine.startDuringCapture(failed)).toBe(true)
    const pending = engine.processAudio(new Float32Array(32000), 16000)
    await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledTimes(2), { timeout: 3000 })
    expect(mocks.spawn.mock.calls[1][1]).toEqual(expect.arrayContaining(['--device', 'cpu', '--no-warmup']))
    cpu.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:35000/\n'))
    await expect(pending).resolves.toMatchObject({ text: 'お疲れ様です' })
    expect(request).toHaveBeenCalledWith('http://127.0.0.1:35000/v1/audio/transcriptions', expect.anything())
    expect(cpu.kill).not.toHaveBeenCalled()
    child.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:35001/\n'))
    await engine.initialize()
    expect(cpu.kill).toHaveBeenCalledOnce()
    await engine.processAudio(new Float32Array(32000), 16000)
    expect(request).toHaveBeenLastCalledWith('http://127.0.0.1:35001/v1/audio/transcriptions', expect.anything())
    expect(failed).not.toHaveBeenCalled()
  } finally { Object.defineProperty(process, 'arch', { value: arch }) }
})

function macCapture() {
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  Object.defineProperty(process, 'arch', { value: 'arm64' })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const request = vi.fn(async () => ({ ok: true, json: async () => ({ text: '今日は良い天気ですね。' }) }))
  vi.stubGlobal('fetch', request)
  return request
}

it('recognizes a split port before a long progress burst in the same chunk', async () => {
  const request = macCapture()
  const pending = engine.initialize()
  await vi.advanceTimersByTimeAsync(0)
  child.stderr.emit('data', Buffer.from('Ready at http://127.0.0.1:345'))
  child.stderr.emit('data', Buffer.from('67/\n' + 'x'.repeat(8192)))
  const later = Buffer.from('Ready at http://127.0.0.1:34568/\n')
  child.stdout.emit('data', later)
  await pending
  await engine.processAudio(new Float32Array(16000), 16000)
  expect(request).toHaveBeenCalledWith('http://127.0.0.1:34567/v1/audio/transcriptions', expect.anything())
})

it.each(['0', '65536'])('rejects an invalid Windows speech port %s before sending audio', async port => {
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  const pending = engine.initialize()
  await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledOnce())
  child.stderr.emit('data', Buffer.from('Ready at http://127.0.0.1:' + port + '/\n'))
  await expect(pending).rejects.toThrow(/invalid port/)
  expect(request).not.toHaveBeenCalled()
  expect(child.kill).toHaveBeenCalledOnce()
})

it('drains both pipes without decoding after the first complete ready endpoint', async () => {
  const request = macCapture()
  const pending = engine.initialize()
  await vi.advanceTimersByTimeAsync(0)
  child.stdout.emit('data', Buffer.from('Ready at http://127.0.0.2:34000/\n'))
  child.stderr.emit('data', Buffer.from('Ready at http://127.0.0.1:345'))
  child.stderr.emit('data', Buffer.from('67/\n'))
  const later = Buffer.from('Ready at http://127.0.0.1:34568/\n')
  const decode = vi.spyOn(later, 'toString')
  expect(child.stdout.emit('data', later)).toBe(true)
  await pending
  expect(child.stderr.emit('data', later)).toBe(true)
  expect(decode).not.toHaveBeenCalled()
  await engine.processAudio(new Float32Array(16000), 16000)
  expect(request).toHaveBeenCalledWith('http://127.0.0.1:34567/v1/audio/transcriptions', expect.anything())
})

it('reports missing assets once and retries with the normal weights', async () => {
  macCapture()
  const failed = vi.fn()
  mocks.paths.mockReturnValue({ ...installed(), ready: false })
  expect(await isHaasAvailable()).toBe(false)
  engine.startDuringCapture(failed, true)
  await vi.advanceTimersByTimeAsync(0)
  expect(failed).toHaveBeenCalledOnce()
  expect(mocks.spawn).not.toHaveBeenCalled()
  mocks.paths.mockImplementation(installed)
  engine.startDuringCapture(failed, true)
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.spawn.mock.calls[0][1][1]).toBe('haas-q8.gguf')
  child.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:34567/'))
  await engine.initialize()
  expect(failed).toHaveBeenCalledOnce()
})

it.each(['startup','ready','error','timeout'])('reports a failed capture once and allows retry (%s)', async phase => {
  macCapture()
  const failed = vi.fn()
  engine.startDuringCapture(failed)
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.spawn.mock.calls[0][1][1]).toBe('haas-q5.gguf')
  if (phase === 'ready') {
    child.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:34567/'))
    await engine.initialize()
  }
  if (phase === 'error') {
    child.emit('error', new Error('spawn failed'))
    await vi.advanceTimersByTimeAsync(0)
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ message:'spawn failed' }))
  }
  if (phase === 'timeout') await vi.advanceTimersByTimeAsync(60000)
  child.emit('exit', 1)
  await vi.advanceTimersByTimeAsync(0)
  expect(failed).toHaveBeenCalledOnce()
  expect(engine.warming).toBe(false)
  const next = Object.assign(new EventEmitter(), { stdout:new EventEmitter(), stderr:new EventEmitter(), kill:vi.fn() })
  mocks.spawn.mockReturnValue(next)
  engine.startDuringCapture(failed)
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.spawn).toHaveBeenCalledTimes(2)
  next.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:34568/'))
  await engine.initialize()
  await engine.dispose()
  next.emit('exit', 0)
  expect(failed).toHaveBeenCalledOnce()
})

it('ignores a disposed startup and late exit across sessions', async () => {
  const request = macCapture()
  const failed = vi.fn()
  engine.startDuringCapture(failed)
  await vi.advanceTimersByTimeAsync(0)
  await engine.dispose()
  const next = Object.assign(new EventEmitter(), { stdout:new EventEmitter(), stderr:new EventEmitter(), kill:vi.fn() })
  mocks.spawn.mockReturnValue(next)
  engine.startDuringCapture(failed, true)
  await vi.advanceTimersByTimeAsync(0)
  const stale = Buffer.from('Ready at http://127.0.0.1:34567/\n')
  const decode = vi.spyOn(stale, 'toString')
  expect(child.stderr.emit('data', stale)).toBe(true)
  expect(decode).not.toHaveBeenCalled()
  child.emit('exit', 1)
  next.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:34568/'))
  await engine.initialize()
  await engine.processAudio(new Float32Array(16000), 16000)
  expect(request).toHaveBeenCalledWith('http://127.0.0.1:34568/v1/audio/transcriptions', expect.anything())
  expect(failed).not.toHaveBeenCalled()
})

it.each([false,true])('cancels a Metal wait without launching CPU (low power: %s)', async lowPowerMode => {
  const request = macCapture()
  mocks.pressure.mockReturnValue({ lowPowerMode })
  engine.startDuringCapture(vi.fn(), true)
  const stop = new AbortController()
  const pending = engine.processAudio(new Float32Array(16000), 16000, undefined, stop.signal)
  await vi.advanceTimersByTimeAsync(lowPowerMode ? 1000 : 100)
  stop.abort()
  await expect(pending).resolves.toBeNull()
  await vi.advanceTimersByTimeAsync(1500)
  expect(mocks.spawn).toHaveBeenCalledOnce()
  expect(request).not.toHaveBeenCalled()
})

it('cancels only one CPU waiter and preserves normal weights for both backends', async () => {
  const request = macCapture()
  const cpu = Object.assign(new EventEmitter(), { stdout:new EventEmitter(), stderr:new EventEmitter(), kill:vi.fn() })
  mocks.spawn.mockReturnValueOnce(child).mockReturnValueOnce(cpu)
  engine.startDuringCapture(vi.fn(), true)
  const stop = new AbortController(), audio = new Float32Array(16000)
  const pending = engine.processAudio(audio, 16000, undefined, stop.signal)
  const other = engine.processAudio(audio, 16000)
  await vi.advanceTimersByTimeAsync(1000)
  expect(mocks.spawn.mock.calls.map(call => call[1][1])).toEqual(['haas-q8.gguf','haas-q8.gguf'])
  stop.abort()
  await expect(pending).resolves.toBeNull()
  expect(request).not.toHaveBeenCalled()
  cpu.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:34568/'))
  await expect(other).resolves.toMatchObject({ language:'ja' })
  expect(request).toHaveBeenCalledOnce()
})

it.each([true,false])('reports a post-ready exit only while the serial recognizer is owned (%s)',async live=>{
 const fail=vi.fn()
 await ready()
 engine.watchRuntimeFailure(fail)
 if (!live) await engine.dispose()
 child.emit('exit', 1)
 expect(fail).toHaveBeenCalledTimes(live ? 1 : 0)
 expect(()=>engine.watchRuntimeFailure(fail)).toThrow(/stopped/)
})

it.each([
  ['haas-q5.gguf', 'Q5_K'], ['haas-q5.recovered.gguf', 'Q5_K'],
  ['haas-q8.gguf', 'Q8_0'], ['haas-q8.recovered.gguf', 'Q8_0']
])('reports the precision of the actual runtime argument %s', async (model, precision) => {
  mocks.paths.mockReturnValue({ ...installed(), model })
  mocks.info.mockClear()
  vi.stubEnv('VOCALUME_CAPTION_TIMING', '1')
  try {
    await ready()
    expect(mocks.spawn.mock.calls[0][1][1]).toBe(model)
    expect(mocks.info).toHaveBeenCalledWith('Live startup: speech weights', precision)
  } finally { vi.unstubAllEnvs() }
})

it.each(['cancel', 'warning', 'shared'])('rechecks demand and pressure before the CPU spawn (%s)', async mode => {
  const request = macCapture()
  const failed = vi.fn(), stop = new AbortController()
  const cpu = Object.assign(new EventEmitter(), { stdout:new EventEmitter(), stderr:new EventEmitter(), kill:vi.fn() })
  mocks.spawn.mockReturnValueOnce(child).mockReturnValueOnce(cpu)
  engine.startDuringCapture(failed, true)
  await vi.advanceTimersByTimeAsync(0)
  const access = Promise.withResolvers<void>()
  mocks.access.mockReturnValueOnce(access.promise)
  const audio = new Float32Array(16000)
  const first = engine.processAudio(audio, 16000, undefined, stop.signal)
  const other = mode === 'shared' ? engine.processAudio(audio, 16000) : undefined
  await vi.advanceTimersByTimeAsync(1000)
  expect(mocks.access).toHaveBeenCalledTimes(4)
  expect(mocks.spawn).toHaveBeenCalledOnce()
  if (mode === 'warning') mocks.pressure.mockReturnValue({ memoryPressure:'warning' })
  else {
    stop.abort()
    await expect(first).resolves.toBeNull()
  }
  access.resolve()
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.spawn).toHaveBeenCalledTimes(mode === 'shared' ? 2 : 1)
  if (mode === 'cancel') {
    // A cancelled preflight is not a failed CPU launch. A new utterance can still use it.
    const next = engine.processAudio(audio, 16000)
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.spawn).toHaveBeenCalledTimes(2)
    cpu.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:35000/'))
    await expect(next).resolves.toMatchObject({ language:'ja' })
  } else if (mode === 'shared') {
    cpu.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:35000/'))
    await expect(other).resolves.toMatchObject({ language:'ja' })
  }
  child.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:35001/'))
  await engine.initialize()
  if (mode === 'warning') await expect(first).resolves.toMatchObject({ language:'ja' })
  const port = mode === 'warning' ? '35001' : '35000'
  expect(request).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledWith('http://127.0.0.1:' + port + '/v1/audio/transcriptions', expect.anything())
  expect(failed).not.toHaveBeenCalled()
})

// Simulate the desktop APIs without consulting the test machine's memory.
function stubStartupBudget(readFree: (() => number) | undefined, purgeable = 0) {
  vi.stubGlobal('process', Object.create(process, {
    // General available memory can count inactive pages that are still in use.
    availableMemory: { value: () => 4 * 1024 ** 3 },
    getSystemMemoryInfo: { value: readFree && (() => ({
      total: 16 * 1024 * 1024, free: readFree() / 1024, purgeable
    })) }
  }))
}

it('keeps the pending Q8 primary, its glossary and surviving audio without repeated CPU probes', async () => {
  macCapture()
  // Enough for one copy, not both. The compact preference fell back to Q8.
  stubStartupBudget(() => 900 * 1024 ** 2)
  mocks.paths.mockReturnValue({ ...installed(), model: '/weights/haas-q8.recovered.gguf' })
  const request = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ text:'今日は良い天気ですね。' }) })
  vi.stubGlobal('fetch', request)
  const failed = vi.fn(), cancel = new AbortController()
  engine.setGlossary([{ source: '図書館', target: '圖書館' }])
  engine.startDuringCapture(failed)
  const audio = new Float32Array(16000)
  const stopped = engine.processAudio(audio, 16000, undefined, cancel.signal)
  await vi.advanceTimersByTimeAsync(1000)
  const next = engine.processAudio(audio, 16000)
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.paths).toHaveBeenCalledOnce()
  expect(mocks.access).toHaveBeenCalledTimes(2)
  expect(mocks.spawn).toHaveBeenCalledOnce()
  expect(request).not.toHaveBeenCalled()
  cancel.abort()
  await expect(stopped).resolves.toBeNull()
  child.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:35001/'))
  await expect(next).resolves.toMatchObject({ language:'ja' })
  expect(request).toHaveBeenCalledOnce()
  expect(request.mock.calls[0][0]).toBe('http://127.0.0.1:35001/v1/audio/transcriptions')
  expect(request.mock.calls[0][1].body.getAll('keywords[]')).toEqual(['図書館'])
  expect(child.kill).not.toHaveBeenCalled()
  expect(failed).not.toHaveBeenCalled()
})

it.each([
  { name:'actual Q5 fits', model:'haas-q5.recovered.gguf', read:() => 900 * 1024 ** 2 },
  { name:'immediately free memory fits both weights', read:() => 2 * 1024 ** 3 },
  { name:'purgeable KiB count', read:() => 64 * 1024 ** 2, purgeable: 1300 * 1024 },
  { name:'no API', read:undefined },
  { name:'invalid negative free', read:() => -1024 },
  { name:'more free than installed', read:() => 18 * 1024 ** 3 },
  { name:'invalid value', read:() => NaN },
  { name:'invalid system snapshot', read:() => 64 * 1024 ** 2, purgeable:-1 },
  { name:'API throws', read:() => { throw new Error('unavailable') } },
  { name:'unknown file size', model:'future.gguf', read:() => 64 * 1024 ** 2 }
])('keeps the CPU race and falls back to the primary on helper failure ($name)', async entry => {
  const request = macCapture()
  stubStartupBudget(entry.read, 'purgeable' in entry ? entry.purgeable : undefined)
  if ('model' in entry && entry.model) mocks.paths.mockReturnValue({ ...installed(), model:entry.model })
  const cpu = Object.assign(new EventEmitter(), { stdout:new EventEmitter(), stderr:new EventEmitter(), kill:vi.fn() })
  mocks.spawn.mockReturnValueOnce(child).mockReturnValueOnce(cpu)
  const failed = vi.fn()
  engine.startDuringCapture(failed, true)
  const first = engine.processAudio(new Float32Array(16000), 16000)
  await vi.advanceTimersByTimeAsync(1000)
  expect(mocks.spawn).toHaveBeenCalledTimes(2)
  cpu.emit('error', new Error('optional helper failed'))
  await vi.advanceTimersByTimeAsync(0)
  child.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:35001/'))
  await expect(first).resolves.toMatchObject({ language:'ja' })
  expect(request).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledWith('http://127.0.0.1:35001/v1/audio/transcriptions', expect.anything())
  expect(failed).not.toHaveBeenCalled()
})

it('rechecks after access and permits a later helper when room returns', async () => {
  const request = macCapture()
  let bytes = 2 * 1024 ** 3
  stubStartupBudget(() => bytes)
  const cpu = Object.assign(new EventEmitter(), { stdout:new EventEmitter(), stderr:new EventEmitter(), kill:vi.fn() })
  mocks.spawn.mockReturnValueOnce(child).mockReturnValueOnce(cpu)
  const failed = vi.fn()
  engine.startDuringCapture(failed, true)
  await vi.advanceTimersByTimeAsync(0)
  const gate = Promise.withResolvers<void>()
  mocks.access.mockReturnValueOnce(gate.promise)
  const audio = new Float32Array(16000)
  const first = engine.processAudio(audio, 16000)
  await vi.advanceTimersByTimeAsync(1000)
  expect(mocks.access).toHaveBeenCalledTimes(4)
  bytes = 128 * 1024 ** 2
  gate.resolve()
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.spawn).toHaveBeenCalledOnce()
  bytes = 2 * 1024 ** 3
  const next = engine.processAudio(audio, 16000)
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.spawn).toHaveBeenCalledTimes(2)
  cpu.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:35000/'))
  await expect(next).resolves.toMatchObject({ language:'ja' })
  child.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:35001/'))
  await expect(first).resolves.toMatchObject({ language:'ja' })
  expect(request).toHaveBeenCalledTimes(2)
  expect(cpu.kill).toHaveBeenCalledOnce()
  expect(failed).not.toHaveBeenCalled()
})

it('does not post stale audio when a single pending primary is disposed and replaced', async () => {
  const request = macCapture()
  stubStartupBudget(() => 64 * 1024 ** 2)
  const failed = vi.fn()
  engine.startDuringCapture(failed, true)
  const old = engine.processAudio(new Float32Array(16000), 16000)
  await vi.advanceTimersByTimeAsync(1000)
  expect(mocks.spawn).toHaveBeenCalledOnce()
  await engine.dispose()
  const next = Object.assign(new EventEmitter(), { stdout:new EventEmitter(), stderr:new EventEmitter(), kill:vi.fn() })
  mocks.spawn.mockReturnValueOnce(next)
  engine.startDuringCapture(failed, true)
  await vi.advanceTimersByTimeAsync(0)
  child.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:35000/'))
  next.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:35001/'))
  await engine.initialize()
  await expect(old).resolves.toBeNull()
  expect(request).not.toHaveBeenCalled()
  await expect(engine.processAudio(new Float32Array(16000), 16000)).resolves.toMatchObject({ language:'ja' })
  expect(request).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledWith('http://127.0.0.1:35001/v1/audio/transcriptions', expect.anything())
  expect(failed).not.toHaveBeenCalled()
})

it.each([
  ['arm64', 'gpu', 'haas-q8.gguf', false, '1'],
  ['arm64', 'gpu', 'haas-q5.gguf', false, '2'],
  ['arm64', 'cpu', 'haas-q8.gguf', false, '2'],
  ['arm64', 'auto', 'haas-q8.gguf', false, '2'],
  ['x64', 'gpu', 'haas-q8.gguf', false, '2'],
  ['arm64', 'gpu', 'haas-q8.gguf', true, '2']
] as const)('keeps tab weights during serial startup (%s %s %s, phrases=%s)', async (arch, device, model, phrases, threads) => {
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  Object.defineProperty(process, 'arch', { value: arch })
  engine = new HaasJaEngine(phrases, device)
  mocks.paths.mockReturnValue({ ...installed(), model })
  const job = engine.initializeForTab()
  await ready()
  await job
  expect(mocks.paths).toHaveBeenCalledWith(false)
  expect(mocks.spawn).toHaveBeenCalledOnce()
  const args = mocks.spawn.mock.calls[0][1]
  expect(args.slice(0, 2)).toEqual(['serve', model])
  expect(args.slice(args.indexOf('--device'), args.indexOf('--device') + 4))
    .toEqual(['--device', device, '--threads', threads])
})

it('does not carry the tab budget into a retry after a failed serial load', async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  Object.defineProperty(process, 'arch', { value: 'arm64' })
  engine = new HaasJaEngine(false)
  mocks.access.mockRejectedValueOnce(new Error('unavailable'))
  await expect(engine.initializeForTab()).rejects.toThrow('needs the speech runtime')
  await ready()
  expect(mocks.spawn.mock.calls[0][1].slice(-4)).toEqual(['--device', 'gpu', '--threads', '2'])
})
