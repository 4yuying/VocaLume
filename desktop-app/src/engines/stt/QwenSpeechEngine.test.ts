import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { QwenSpeechEngine } from './QwenSpeechEngine'
import { windowsSpeechLaunchOptions } from './windows-speech'
import { StreamingRecognition } from '../../pipeline/StreamingRecognition'
import { verifySpeechFile } from '../speech-files'
import { lowerInferencePriority } from '../inference-resources'

vi.mock('../speech-files', () => ({ verifySpeechFile: vi.fn() }))
const files = vi.hoisted(() => ({ lstatSync: vi.fn(), realpathSync: vi.fn() }))
vi.mock('node:fs', () => ({
  constants: { R_OK: 4 }, accessSync: vi.fn(),
  lstatSync: (name: string) => ({ nlink: 1, size: 1, ...files.lstatSync(name) }),
  realpathSync: { native: files.realpathSync }
}))
vi.mock('../inference-resources', () => ({
  macInferenceThreads: () => ({ speech: 2 }), windowsInferenceThreads: () => ({ whisper: 4, llama: 6 }),
  lowerInferencePriority: vi.fn()
}))

const options = { binary: '/mock/speech', model: '/mock/q.gguf', language: 'ja' as const, validate: () => {} }
const app = 'C:\\Mock App'
const windows = { ...options, binary: app + '\\resources\\haas-ja\\speech.exe', model: 'D:\\語音 & test\\q.gguf' }
function host(platform: string, arch: string, env: NodeJS.ProcessEnv, root = app, exe = root + '\\VocaLume.exe') {
  vi.stubGlobal('process', Object.create(process, {
    platform: { value: platform }, arch: { value: arch }, env: { value: env },
    resourcesPath: { value: root + '\\resources' }, execPath: { value: exe }
  }))
}
const audio = new Float32Array([0.5])
const ready = { type: 'ready', protocol: 4, version: '0.10.1' }
const end = (id: string, text = '音声') => ({ type: 'end', id, text, stop: 'complete' })
const engines: QwenSpeechEngine[] = []

function worker() {
  const writes: Record<string, unknown>[] = []
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, kill: vi.fn()
  })
  child.stdin.on('data', (chunk: Buffer) => writes.push(JSON.parse(chunk.toString())))
  return { child, writes, emit: (m: object) => child.stdout.write(JSON.stringify(m) + '\n') }
}

function trial(validate = options.validate) {
  const workers: ReturnType<typeof worker>[] = []
  const launch = vi.fn(() => {
    const w = worker()
    workers.push(w)
    return w.child as unknown as ChildProcessWithoutNullStreams
  })
  const engine = new QwenSpeechEngine({ ...(process.platform === 'win32' ? windows : options), validate }, launch)
  engines.push(engine)
  async function boot() {
    const previous = workers.length
    const loading = engine.initialize()
    await vi.waitFor(() => expect(workers.length).toBeGreaterThan(previous))
    const w = workers.at(-1)!
    w.emit(ready)
    await loading
    return w
  }
  return { engine, launch, workers, boot }
}

beforeEach(() => { vi.mocked(verifySpeechFile).mockReset().mockResolvedValue(undefined) })
afterEach(async () => {
  for (const e of engines.splice(0)) await e.dispose()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.mocked(lowerInferencePriority).mockClear()
  files.lstatSync.mockReset()
  files.realpathSync.mockReset()
})

it('requires local absolute paths and verifies the pinned artifact before spawning', async () => {
  host('darwin', 'arm64', { HOME: '/mock', TMPDIR: '/tmp', LANG: 'ja', LC_ALL: 'C', PATH: '/ignored' })
  expect(() => new QwenSpeechEngine({ ...options, binary: 'speech' })).toThrow()
  expect(() => new QwenSpeechEngine({ ...options, model: 'q.gguf' })).toThrow()
  const h = trial()
  vi.mocked(verifySpeechFile).mockRejectedValueOnce(new Error('private path'))
  await expect(h.engine.initialize()).rejects.toThrow(/^Speech worker unavailable$/)
  expect(h.launch).not.toHaveBeenCalled()
  await h.boot()
  expect(verifySpeechFile).toHaveBeenCalledWith(options.model, 841502336,
    '416e10c15b4a3d9002bd337d18fc450233fdf68502b6e10d1379d2789838afd0', expect.any(AbortSignal))
  expect(h.launch).toHaveBeenCalledWith(options.binary,
    ['worker', options.model, '--device', 'auto', '--threads', '2'],
    { env: { HOME: '/mock', TMPDIR: '/tmp', LANG: 'ja', LC_ALL: 'C', SPEECH_NO_UPDATE_CHECK: '1' } })
})

it('uses only the Windows speech budget, pinned paths and a minimal worker environment', async () => {
  host('win32', 'x64', {
    sYsTeMrOoT: 'C:\\Windows', Windir: 'Z:\\Other', TeMp: 'D:\\Temp', tmp: 'D:\\Tmp',
    Path: 'Z:\\Tools', LOCALAPPDATA: 'Z:\\Legacy', NODE_OPTIONS: '--inspect', TEST_SECRET: 'fake',
    SPEECH_NO_UPDATE_CHECK: '0'
  })
  files.lstatSync.mockReturnValue({ isFile: () => true })
  files.realpathSync.mockImplementation(path => path)
  const h = trial(), loading = h.engine.initialize()
  await vi.waitFor(() => expect(h.launch).toHaveBeenCalledOnce())
  expect(h.launch).toHaveBeenCalledWith(windows.binary,
    ['worker', windows.model, '--device', 'auto', '--threads', '4'],
    { cwd: app + '\\resources\\haas-ja', windowsHide: true, shell: false, env: {
      SystemRoot: 'C:\\Windows', WINDIR: 'C:\\Windows', TEMP: 'D:\\Temp', TMP: 'D:\\Tmp', SPEECH_NO_UPDATE_CHECK: '1'
    } })
  expect(files.lstatSync).toHaveBeenCalledExactlyOnceWith('C:\\Windows\\System32\\vulkan-1.dll')
  const w = h.workers[0]!, pid = process.pid + 1
  expect(lowerInferencePriority).not.toHaveBeenCalled()
  Object.assign(w.child, { pid })
  w.child.emit('spawn')
  expect(lowerInferencePriority).toHaveBeenCalledExactlyOnceWith(pid)
  w.child.stdout.write(JSON.stringify(ready) + '\r\n')
  await loading
  const failed = vi.fn()
  h.engine.watchRuntimeFailure(failed)
  vi.useFakeTimers()
  await h.engine.dispose()
  expect(w.child.stdin.writableEnded).toBe(true)
  w.child.emit('exit', 0)
  await vi.advanceTimersByTimeAsync(1500)
  expect(w.child.kill).not.toHaveBeenCalled()
  expect(failed).not.toHaveBeenCalled()
})

it('does not inherit the parent environment without a Windows root or adjust an unknown PID', async () => {
  host('win32', 'x64', { PATH: 'D:\\Ignored', HOME: '/ignored' })
  const h = trial(), w = await h.boot()
  expect(h.launch).toHaveBeenCalledWith(windows.binary, expect.any(Array),
    expect.objectContaining({ env: { SPEECH_NO_UPDATE_CHECK: '1' } }))
  w.child.emit('spawn')
  expect(lowerInferencePriority).not.toHaveBeenCalled()
  vi.useFakeTimers()
  await h.engine.dispose()
  await vi.advanceTimersByTimeAsync(1500)
  expect(w.child.kill).toHaveBeenCalledExactlyOnceWith('SIGKILL')
})

it('uses only a verified sibling Vulkan loader when the system loader is absent', () => {
  const env = { windir: 'C:\\Windows', Path: 'D:\\Ignored' }
  host('win32', 'x64', env)
  const system = 'C:\\Windows\\System32\\vulkan-1.dll'
  const loader = app + '\\vulkan-1.dll'
  files.lstatSync.mockImplementation(path => ({ isFile: () => path !== system }))
  files.realpathSync.mockImplementation(path => path)
  const launch = (binary = windows.binary) => windowsSpeechLaunchOptions(binary).env
  expect(launch()).toEqual({ SystemRoot: env.windir, WINDIR: env.windir, PATH: app, SPEECH_NO_UPDATE_CHECK: '1' })
  expect(launch('C:\\Mock App\\resources2\\speech.exe').PATH).toBeUndefined()
  expect(launch('D:\\other\\speech.exe').PATH).toBeUndefined()
  expect(launch('speech.exe').PATH).toBeUndefined()
  expect(launch(app + '\\resources\\other\\speech.exe').PATH).toBeUndefined()
  expect(launch(app + '\\resources\\..\\resources\\speech.exe').PATH).toBeUndefined()
  files.realpathSync.mockImplementation(path => path === loader ? 'D:\\outside.dll' : path)
  expect(launch().PATH).toBeUndefined()
  files.realpathSync.mockImplementation(path => path)
  files.lstatSync.mockImplementation(path => ({ isFile: () => path !== system && path !== loader }))
  expect(launch().PATH).toBeUndefined()
  files.lstatSync.mockImplementation(path => ({ isFile: () => path !== system && !path.endsWith('VocaLume.exe') }))
  expect(launch().PATH).toBeUndefined()
  files.lstatSync.mockImplementation(path => ({ isFile: () => path !== system }))
  host('win32', 'x64', env, app, 'D:\\Other\\VocaLume.exe')
  expect(launch().PATH).toBeUndefined()
  for (const root of ['relative', 'C:\\App;Injected']) {
    host('win32', 'x64', env, root)
    expect(launch(root + '\\resources\\haas-ja\\speech.exe').PATH).toBeUndefined()
  }
})

it('rejects drive-relative, network or shell paths and unsupported Windows architectures', () => {
  host('win32', 'x64', {})
  for (const binary of ['C:speech.exe', '\\speech.exe', '\\\\server\\share\\speech.exe', 'C:\\speech.cmd']) {
    expect(() => new QwenSpeechEngine({ ...windows, binary })).toThrow()
  }
  expect(() => new QwenSpeechEngine({ ...windows, model: 'q.gguf' })).toThrow()
  host('win32', 'arm64', {})
  expect(() => new QwenSpeechEngine(windows)).toThrow()
})

it('shares a cold start, removes cancelled audio and snapshots queued language and PCM', async () => {
  const h = trial()
  const load = h.engine.initialize()
  expect(h.engine.initialize()).toBe(load)
  const cancel = new AbortController()
  const old = h.engine.processAudio(audio, 16000, undefined, cancel.signal)
  const samples = new Float32Array(16001)
  samples.set([-2, -0.5, 0, 0.5, 2])
  samples[16000] = 1
  const result = h.engine.processAudio(samples, 16000)
  samples.fill(0)
  h.engine.setLanguage('ko')
  cancel.abort()
  expect(await old).toBeNull()
  await vi.waitFor(() => expect(h.workers).toHaveLength(1))
  const w = h.workers[0]!
  expect(w.writes).toHaveLength(0)
  w.child.stdout.write('{"type":"rea')
  expect(h.engine.warming).toBe(true)
  w.child.stdout.write('dy","protocol":4,"version":"0.10.1"}\n')
  await load
  await vi.waitFor(() => expect(w.writes).toHaveLength(3))
  const id = String(w.writes[0]!.id)
  expect(w.writes[0]).toMatchObject({ type: 'chunk', id, seq: 0 })
  expect(w.writes[1]).toMatchObject({ type: 'chunk', id, seq: 1, pcm: '/38=' })
  expect(w.writes[2]).toEqual({ type: 'transcribe', sample_rate: 16000, language: 'ja', id })
  const bytes = Buffer.from(String(w.writes[0]!.pcm), 'base64')
  expect(bytes.length).toBe(32000)
  expect([0,2,4,6,8].map(i => bytes.readInt16LE(i))).toEqual([-32767,-16383,0,16384,32767])
  const lines = Buffer.from(JSON.stringify({ type: 'progress', id }) + '\n' + JSON.stringify(end(id)) + '\n')
  const split = lines.indexOf(Buffer.from('音')) + 1
  w.child.stdout.write(lines.subarray(0, split))
  w.child.stdout.write(lines.subarray(split))
  expect(await result).toMatchObject({ text: '音声', language: 'ja', isFinal: true })
  expect(h.launch).toHaveBeenCalledOnce()
})

it.each(['zh','yue','ja','ko','en','auto'] as const)('passes %s to an independent request', async language => {
  const h = trial(), w = await h.boot()
  h.engine.setLanguage(language)
  const p = h.engine.processAudio(audio, 24000)
  await vi.waitFor(() => expect(w.writes[1]).toMatchObject({ language, sample_rate: 24000 }))
  w.emit({ ...end('1'), languages: ['ko'] })
  expect((await p)?.language).toBe(language === 'auto' ? 'ko' : language)
})

it('rejects invalid input and skips empty or pre-aborted audio', async () => {
  const h = trial()
  expect(() => h.engine.setLanguage('fr')).toThrow()
  await expect(h.engine.processAudio(audio, 0)).rejects.toThrow()
  await expect(h.engine.processAudio(new Float32Array([NaN]), 16000)).rejects.toThrow()
  expect(await h.engine.processAudio(new Float32Array(), 16000)).toBeNull()
  expect(await h.engine.processAudio(audio, 16000, undefined, AbortSignal.abort())).toBeNull()
  expect(h.launch).not.toHaveBeenCalled()
})

it('skips an all-zero second before checking the model or launching a worker', async () => {
  const h = trial()
  const silent = h.engine.processAudio(new Float32Array(16000), 16000)
  expect(verifySpeechFile).not.toHaveBeenCalled()
  expect(h.engine.warming).toBe(false)
  await expect(silent).resolves.toBeNull()
  expect(h.launch).not.toHaveBeenCalled()
})

it('checks the actual PCM, including sub-quantum values, and still validates every sample', async () => {
  const h = trial(), w = await h.boot()
  const silent = h.engine.processAudio(new Float32Array([0, -0, 1e-6, -1e-6]), 16000)
  expect(w.writes).toHaveLength(0)
  await expect(silent).resolves.toBeNull()
  await expect(h.engine.processAudio(new Float32Array([0, Infinity]), 16000)).rejects.toThrow('Invalid speech sample')
  await expect(h.engine.processAudio(new Float32Array([0.2, NaN]), 16000)).rejects.toThrow('Invalid speech sample')
  await expect(h.engine.processAudio(new Float32Array(32), 0)).rejects.toThrow('Invalid speech rate')
  expect(w.writes).toHaveLength(0)
})

it('preserves the smallest signed PCM values after silence and leaves an active job alone', async () => {
  const h = trial(), w = await h.boot()
  const samples = new Float32Array(16002)
  samples.set([1 / 32767, -1 / 32767], 16000)
  const first = h.engine.processAudio(samples, 16000)
  await vi.waitFor(() => expect(w.writes).toHaveLength(3))
  expect(Buffer.from(String(w.writes[0]!.pcm), 'base64')).toEqual(Buffer.alloc(32000))
  expect(w.writes[1]).toMatchObject({ type: 'chunk', id: '1', seq: 1, pcm: 'AQD//w==' })
  const ctl = new AbortController()
  const silent = h.engine.processAudio(new Float32Array(16000), 16000, undefined, ctl.signal)
  ctl.abort()
  await expect(silent).resolves.toBeNull()
  expect(w.writes).toHaveLength(3)
  w.emit(end('1'))
  expect((await first)?.text).toBe('音声')
  const next = h.engine.processAudio(audio, 16000)
  await vi.waitFor(() => expect(w.writes.at(-1)).toMatchObject({ type: 'transcribe', id: '2' }))
  w.emit(end('2'))
  expect((await next)?.text).toBe('音声')
})

it('serializes requests, sends cancel, ignores late terminals and preserves repeated speech', async () => {
  const h = trial(), w = await h.boot()
  const controller = new AbortController()
  const first = h.engine.processAudio(audio, 16000, undefined, controller.signal)
  const second = h.engine.processAudio(audio, 16000)
  await vi.waitFor(() => expect(w.writes).toHaveLength(2))
  controller.abort()
  expect(await first).toBeNull()
  expect(w.writes.at(-1)).toEqual({ type: 'cancel', id: '1' })
  w.emit({ type: 'cancelled', id: '1' })
  w.emit(end('1', 'old'))
  await vi.waitFor(() => expect(w.writes.at(-1)).toMatchObject({ type: 'transcribe', id: '2' }))
  w.emit(end('2'))
  expect((await second)?.text).toBe('音声')
})

it.each([{ ...end('1'), stop: 'model_limit' }, { type: 'error', id: '1', message: 'private' }])(
  'never promotes a failed request to a final', async terminal => {
    const h = trial(), w = await h.boot()
    const p = h.engine.processAudio(audio, 16000)
    await vi.waitFor(() => expect(w.writes).toHaveLength(2))
    w.emit(terminal)
    await expect(p).rejects.toThrow(/^Speech recognition incomplete$/)
  })

it.each([{ ...ready, version: '0.10.0' }, { ...ready, protocol: 3 }, { type: 'fatal', detail: 'private' }])(
  'refuses incompatible or failed startup', async message => {
    const h = trial(), p = h.engine.initialize()
    await vi.waitFor(() => expect(h.workers.length).toBeGreaterThan(0))
    h.workers[0]!.emit(message)
    await expect(p).rejects.toThrow(/^Speech worker unavailable$/)
  })

it('invalid JSON fails all work, a retired worker cannot affect the next session', async () => {
  const h = trial(), w = await h.boot()
  const both = Promise.allSettled([h.engine.processAudio(audio, 16000), h.engine.processAudio(audio, 16000)])
  w.child.stdout.write('private invalid json\n')
  expect((await both).map(r => r.status)).toEqual(['rejected', 'rejected'])
  expect(w.child.stdin.writableEnded).toBe(true)
  const fresh = await h.boot()
  w.child.emit('exit', 1)
  const p = h.engine.processAudio(audio, 16000)
  fresh.child.emit('error', new Error('private'))
  await expect(p).rejects.toThrow(/^Speech worker unavailable$/)
})

it('dispose during verification cannot spawn late or retire a new process', async () => {
  const gate = Promise.withResolvers<void>()
  vi.mocked(verifySpeechFile).mockReturnValueOnce(gate.promise)
  const h = trial()
  const old = h.engine.initialize()
  await h.engine.dispose()
  await expect(old).rejects.toThrow('closed')
  const w = await h.boot()
  gate.resolve()
  await Promise.resolve()
  expect(h.launch).toHaveBeenCalledOnce()
  const p = h.engine.processAudio(audio, 16000)
  await h.engine.dispose()
  expect(await p).toBeNull()
  expect(w.child.stdin.writableEnded).toBe(true)
})

it('bounds a silent startup and reaps a child ignoring EOF', async () => {
  vi.useFakeTimers()
  const h = trial()
  const rejected = expect(h.engine.initialize()).rejects.toThrow('unavailable')
  await vi.advanceTimersByTimeAsync(60000)
  await rejected
  await vi.waitFor(() => expect(h.workers).toHaveLength(1))
  const w = h.workers[0]!
  expect(w.child.stdin.writableEnded).toBe(true)
  await vi.advanceTimersByTimeAsync(1500)
  expect(w.child.kill).toHaveBeenCalledWith('SIGKILL')
})

it('cancels between chunks without submitting the discarded transcription', async () => {
  const h = trial(), w = await h.boot()
  const controller = new AbortController()
  const task = h.engine.processAudio(new Float32Array(32000).fill(0.5, 0, 1), 16000, undefined, controller.signal)
  controller.abort()
  expect(await task).toBeNull()
  expect(w.writes.map(m => m.type)).toEqual(['chunk', 'cancel'])
  w.emit({ type: 'cancelled', id: '1' })
})

it('does not guess the language of an automatic transcript', async () => {
  const h = trial(), w = await h.boot()
  h.engine.setLanguage('auto')
  const p = h.engine.processAudio(audio, 16000)
  await vi.waitFor(() => expect(w.writes).toHaveLength(2))
  w.emit(end('1'))
  await expect(p).rejects.toThrow('Unknown speech language')
})

it('rejects an active job on unexpected exit, even without an error line', async () => {
  const h = trial(), w = await h.boot()
  const p = h.engine.processAudio(audio, 16000)
  w.child.emit('exit', 1)
  await expect(p).rejects.toThrow('unavailable')
})

it('abandons a lone implicit hash check without spawning when it finishes late', async () => {
  const gate = Promise.withResolvers<void>()
  vi.mocked(verifySpeechFile).mockReturnValueOnce(gate.promise)
  const h = trial(), ctl = new AbortController()
  const first = h.engine.processAudio(audio, 16000, undefined, ctl.signal)
  const verification = vi.mocked(verifySpeechFile).mock.calls[0]![3]
  ctl.abort()
  expect(await first).toBeNull()
  expect(verification?.aborted).toBe(true)
  const w = await h.boot()
  gate.resolve()
  await Promise.resolve()
  expect(h.launch).toHaveBeenCalledOnce()
  expect(w.child.stdin.writableEnded).toBe(false)
})

it('retires an abandoned implicit startup before ready', async () => {
  const h = trial(), ctl = new AbortController()
  const p = h.engine.processAudio(audio, 16000, undefined, ctl.signal)
  await vi.waitFor(() => expect(h.workers).toHaveLength(1))
  const stale = h.workers[0]!
  ctl.abort()
  expect(await p).toBeNull()
  expect(stale.child.stdin.writableEnded).toBe(true)
  const fresh = await h.boot()
  stale.emit(ready)
  expect(fresh.child.stdin.writableEnded).toBe(false)
})

it('bounds a stalled verification and rejects late completion', async () => {
  vi.useFakeTimers()
  const gate = Promise.withResolvers<void>()
  vi.mocked(verifySpeechFile).mockReturnValueOnce(gate.promise)
  const h = trial()
  const rejected = expect(h.engine.initialize()).rejects.toThrow('unavailable')
  await vi.advanceTimersByTimeAsync(60000)
  await rejected
  gate.resolve()
  await Promise.resolve()
  expect(h.launch).not.toHaveBeenCalled()
})

for (const stage of ['chunk', 'transcribe']) it('recovers unsent work after missing cancel ack at ' + stage, async () => {
  const h = trial(), w = await h.boot()
  vi.useFakeTimers()
  const ctl = new AbortController(), queued = new AbortController()
  const first = h.engine.processAudio(new Float32Array(32001).fill(0.5, 0, 1), 16000, undefined, ctl.signal)
  if (stage === 'transcribe') {
    await vi.waitFor(() => expect(w.writes.at(-1)?.type).toBe('transcribe'))
  }
  h.engine.setLanguage('yue')
  const second = h.engine.processAudio(audio, 16000)
  const third = h.engine.processAudio(audio, 16000, undefined, queued.signal)
  ctl.abort()
  expect(await first).toBeNull()
  expect(w.writes.at(-1)).toEqual({ type: 'cancel', id: '1' })
  await vi.advanceTimersByTimeAsync(999)
  expect(h.launch).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1)
  expect(w.child.stdin.writableEnded).toBe(true)
  expect(h.launch).toHaveBeenCalledTimes(2)
  const fresh = h.workers[1]!
  queued.abort()
  expect(await third).toBeNull()
  w.emit(end('1', 'stale'))
  w.child.emit('exit', 1)
  fresh.emit(ready)
  await vi.waitFor(() => expect(fresh.writes.at(-1)).toMatchObject({ type: 'transcribe', id: '2', language: 'yue' }))
  fresh.emit(end('2'))
  expect(await second).toMatchObject({ text: '音声', language: 'yue' })
  expect(fresh.writes).toHaveLength(2)
})

it('a terminal just before the cancellation deadline releases the next job on the same worker', async () => {
  const h = trial(), w = await h.boot()
  vi.useFakeTimers()
  const ctl = new AbortController()
  const p = h.engine.processAudio(audio, 16000, undefined, ctl.signal)
  const q = h.engine.processAudio(audio, 16000)
  ctl.abort()
  await vi.advanceTimersByTimeAsync(999)
  w.emit({ type: 'cancelled', id: '1' })
  await vi.advanceTimersByTimeAsync(2)
  await vi.waitFor(() => expect(w.writes.at(-1)).toMatchObject({ type: 'transcribe', id: '2' }))
  w.emit(end('2'))
  expect(await p).toBeNull()
  expect((await q)?.text).toBe('音声')
  expect(h.launch).toHaveBeenCalledOnce()
})

for (const action of ['abort', 'dispose']) it('suppresses a completed result before promise delivery on ' + action, async () => {
  const h = trial(), w = await h.boot(), ctl = new AbortController()
  const p = h.engine.processAudio(audio, 16000, undefined, ctl.signal)
  await vi.waitFor(() => expect(w.writes).toHaveLength(2))
  w.emit(end('1'))
  if (action === 'abort') ctl.abort()
  else void h.engine.dispose()
  expect(await p).toBeNull()
  expect(w.writes).toHaveLength(2)
})

it('dispose during cancellation never resubmits queued audio', async () => {
  const h = trial(), w = await h.boot(), ctl = new AbortController()
  vi.useFakeTimers()
  const p = h.engine.processAudio(audio, 16000, undefined, ctl.signal)
  const q = h.engine.processAudio(audio, 16000)
  ctl.abort()
  await h.engine.dispose()
  await vi.advanceTimersByTimeAsync(2000)
  expect(await Promise.all([p, q])).toEqual([null, null])
  expect(h.launch).toHaveBeenCalledOnce()
  expect(w.child.stdin.writableEnded).toBe(true)
})

it('leaves an explicit initializer alive when its only queued job is cancelled', async () => {
  const h = trial(), ctl = new AbortController()
  const p = h.engine.processAudio(audio, 16000, undefined, ctl.signal)
  const readyPromise = h.engine.initialize()
  ctl.abort()
  expect(await p).toBeNull()
  await vi.waitFor(() => expect(h.workers).toHaveLength(1))
  const w = h.workers[0]!
  w.emit(ready)
  await readyPromise
  expect(w.writes).toHaveLength(0)
  expect(w.child.stdin.writableEnded).toBe(false)
})

it('does not extend the original request deadline when aborting near timeout', async () => {
  const h = trial(), w = await h.boot(), ctl = new AbortController()
  vi.useFakeTimers()
  const p = h.engine.processAudio(audio, 16000, undefined, ctl.signal)
  await vi.advanceTimersByTimeAsync(59990)
  ctl.abort()
  expect(await p).toBeNull()
  await vi.advanceTimersByTimeAsync(10)
  expect(w.child.stdin.writableEnded).toBe(true)
  expect(h.launch).toHaveBeenCalledOnce()
})

it('does not launch on a revoked route or send audio after revocation during startup', async () => {
  let allowed = false
  const h = trial(() => { if (!allowed) throw new Error('revoked') })
  await expect(h.engine.initialize()).rejects.toThrow('unavailable')
  expect(h.launch).not.toHaveBeenCalled()
  allowed = true
  const pending = h.engine.processAudio(audio, 16000)
  await vi.waitFor(() => expect(h.workers).toHaveLength(1))
  allowed = false
  const child = h.workers[0]!
  child.emit(ready)
  await expect(pending).rejects.toThrow('unavailable')
  expect(child.writes).toHaveLength(0)
  expect(child.child.stdin.writableEnded).toBe(true)
})

it('revalidates a cancelled worker replacement before sending queued audio', async () => {
  let allowed = true
  const h = trial(() => { if (!allowed) throw new Error('revoked') })
  const old = await h.boot()
  const failed = vi.fn()
  h.engine.watchRuntimeFailure(failed)
  const ctl = new AbortController()
  const first = h.engine.processAudio(audio, 16000, undefined, ctl.signal)
  const queued = h.engine.processAudio(audio, 16000)
  ctl.abort()
  allowed = false
  old.child.emit('exit', 1)
  await expect(queued).rejects.toThrow('unavailable')
  expect(await first).toBeNull()
  expect(verifySpeechFile).toHaveBeenCalledTimes(2)
  expect(h.launch).toHaveBeenCalledOnce()
  expect(failed).toHaveBeenCalledOnce()
})

it('reports a lost ready worker once, never for disposal and ignores stale audio', async () => {
  const h = trial(), w = await h.boot(), failed = vi.fn()
  h.engine.watchRuntimeFailure(failed)
  w.child.emit('exit', 1)
  w.child.emit('close', 1)
  expect(failed).toHaveBeenCalledOnce()
  expect(() => h.engine.watchRuntimeFailure(failed)).toThrow('stopped')
  const next = await h.boot()
  h.engine.watchRuntimeFailure(failed)
  await h.engine.dispose()
  next.child.emit('exit', 0)
  await expect(h.engine.processAudio(audio, 16000)).resolves.toBeNull()
  expect(h.launch).toHaveBeenCalledTimes(2)
  expect(failed).toHaveBeenCalledOnce()
})

for (const owner of ['new', 'same']) it.each([
  { platform: 'win32', terminal: 'exit' },
  { platform: 'darwin', terminal: 'close' },
  { platform: 'win32', terminal: 'timeout' },
  { platform: 'darwin', terminal: 'timeout' }
])('isolates a quick restart on the ' + owner + ' engine from $platform worker $terminal', async ({ platform, terminal }) => {
  host(platform, platform === 'win32' ? 'x64' : 'arm64', {})
  vi.useFakeTimers()
  const failed = vi.fn()
  async function open(h: ReturnType<typeof trial>) {
    const loading = h.engine.initialize()
    await vi.advanceTimersByTimeAsync(0)
    const w = h.workers.at(-1)!
    w.emit(ready)
    await loading
    h.engine.watchRuntimeFailure(failed)
    return w
  }

  const first = trial(), old = await open(first)
  const eof = vi.spyOn(old.child.stdin, 'end')
  const pending = first.engine.processAudio(audio, 16000)
  await vi.advanceTimersByTimeAsync(0)
  expect(old.writes[1]).toMatchObject({ type: 'transcribe', id: '1' })
  await first.engine.dispose()
  await first.engine.dispose()
  expect(await pending).toBeNull()
  expect(old.child.stdin.writableEnded).toBe(true)

  // The pipeline factory creates a new engine (request 1 again). Reopening
  // the same instance also exercises its session guard against the old child.
  const next = owner === 'new' ? trial() : first
  next.engine.setLanguage('ko')
  const fresh = await open(next), id = owner === 'new' ? '1' : '2'
  expect(fresh.child).not.toBe(old.child)
  const result = next.engine.processAudio(audio, 16000)
  const settled = vi.fn()
  void result.then(settled, settled)
  await vi.advanceTimersByTimeAsync(0)
  expect(fresh.writes[1]).toMatchObject({ type: 'transcribe', id, language: 'ko' })
  old.emit(end('1', 'stale'))

  await vi.advanceTimersByTimeAsync(1499)
  expect(old.child.kill).not.toHaveBeenCalled()
  if (terminal !== 'timeout') old.child.emit('exit', 0)
  if (terminal === 'close') old.child.emit('close', 0)
  await vi.advanceTimersByTimeAsync(1)
  if (terminal === 'timeout') {
    expect(old.child.kill).toHaveBeenCalledExactlyOnceWith('SIGKILL')
    old.child.emit('exit', null, 'SIGKILL')
    old.child.emit('close', null, 'SIGKILL')
  } else if (terminal === 'exit') {
    old.child.emit('close', 0)
  }
  await vi.advanceTimersByTimeAsync(1500)
  expect(old.child.kill).toHaveBeenCalledTimes(terminal === 'timeout' ? 1 : 0)
  expect(eof).toHaveBeenCalledOnce()
  expect(fresh.child.kill).not.toHaveBeenCalled()
  expect(fresh.child.stdin.writableEnded).toBe(false)
  expect(settled).not.toHaveBeenCalled()
  fresh.emit(end(id, 'fresh'))
  expect(await result).toMatchObject({ text: 'fresh', language: 'ko', isFinal: true })
  expect(first.launch).toHaveBeenCalledTimes(first === next ? 2 : 1)
  if (next !== first) expect(next.launch).toHaveBeenCalledOnce()
  expect(fresh.writes).toHaveLength(2)

  await next.engine.dispose()
  fresh.child.emit('exit', 0)
  fresh.child.emit('close', 0)
  expect(failed).not.toHaveBeenCalled()
})

it('stops a cancelled explicit startup immediately without cancelling a later session', async () => {
  const h = trial(), ctl = new AbortController()
  const pending = h.engine.initialize(ctl.signal)
  await vi.waitFor(() => expect(h.workers).toHaveLength(1))
  ctl.abort()
  await expect(pending).rejects.toThrow('closed')
  expect(h.workers[0]!.child.stdin.writableEnded).toBe(true)
  await expect(h.engine.initialize(ctl.signal)).rejects.toThrow()
  expect(h.launch).toHaveBeenCalledOnce()
  const next = new AbortController()
  const loading = h.engine.initialize(next.signal)
  await vi.waitFor(() => expect(h.workers).toHaveLength(2))
  h.workers[1]!.emit(ready)
  await loading
  next.abort()
  expect(h.workers[1]!.child.stdin.writableEnded).toBe(false)
})

it('keeps repeated streaming finals across a silent second on Windows', async () => {
  host('win32', 'x64', {})
  const h = trial(), w = await h.boot()
  const recognition = new StreamingRecognition(() => 'ja')
  const rate = 16000
  const spoken = Float32Array.from({ length: rate }, (_, i) => i % 32 < 16 ? .25 : -.25)
  const phrase = 'また明日。'
  // Even a silent request would get a plausible, repeated sentence from this worker.
  w.child.stdin.on('data', () => {
    const message = w.writes.at(-1)!
    if (message.type === 'transcribe') queueMicrotask(() => w.emit(end(String(message.id), phrase)))
  })
  const final = (pcm: Float32Array, index: number, speechSeconds: number) =>
    recognition.process(h.engine, pcm, rate, {
      segment: 'win:' + index, captureStartSample: index * rate, captureEndSample: (index + 1) * rate,
      speechSeconds, speechEndSample: speechSeconds * rate
    }, true)

  const expected = { text: phrase, language: 'ja', isFinal: true }
  const first = await final(spoken, 0, 1)
  expect(first).toMatchObject(expected)
  expect(await final(new Float32Array(rate), 1, 0)).toBeNull()
  expect(w.writes.length).toBe(2)
  const repeated = await final(spoken, 2, 1)
  expect(repeated).toMatchObject(expected)
  expect(repeated).not.toBe(first)
  expect(first).toMatchObject(expected)
  expect(w.writes.map(({ type, id }) => [type, id])).toEqual([
    ['chunk', '1'], ['transcribe', '1'], ['chunk', '2'], ['transcribe', '2']
  ])
  expect(h.launch).toHaveBeenCalledOnce()
})

it('retires a streaming final on context reset without restarting or replaying it', async () => {
  const h = trial(), w = await h.boot()
  const recognition = new StreamingRecognition(() => 'ja')
  const stale = recognition.process(h.engine, audio, 16000, undefined, true)
  await vi.waitFor(() => expect(w.writes.at(-1)).toMatchObject({ type: 'transcribe', id: '1' }))
  recognition.clearContext()
  expect(w.writes.at(-1)).toEqual({ type: 'cancel', id: '1' })
  expect(await stale).toBeNull()
  const fresh = recognition.process(h.engine, audio, 16000, undefined, true)
  w.emit({ type: 'cancelled', id: '1' })
  w.emit(end('1', '舊字幕'))
  await vi.waitFor(() => expect(w.writes.at(-1)).toMatchObject({ type: 'transcribe', id: '2' }))
  w.emit(end('2', '新字幕'))
  expect(await fresh).toMatchObject({ text: '新字幕', language: 'ja', isFinal: true })
  expect(h.launch).toHaveBeenCalledOnce()
})
