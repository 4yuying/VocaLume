import { execFile } from 'child_process'
import { beforeEach, expect, it, vi } from 'vitest'
import { AppleSpeechTranscriberEngine } from './AppleSpeechTranscriberEngine'

vi.mock('child_process', () => ({ execFile: vi.fn() }))
vi.mock('fs', () => ({ existsSync: () => true, writeFileSync: vi.fn(), unlinkSync: vi.fn() }))
vi.mock('../SubprocessBridge', () => ({ resolveBridgeScript: () => '/test/apple-stt' }))

const apple = vi.mocked(execFile)
const audio = new Float32Array(16000)
const result = { text: '안녕하세요', language: 'ko' as const, isFinal: true, timestamp: 1 }

function respond(error: Error | null, text = '') {
  apple.mockImplementationOnce((...args) => {
    const callback = args.at(-1)
    if (typeof callback === 'function') callback(error, text, '')
    return {} as ReturnType<typeof execFile>
  })
}

function fixture() {
  const fallback = {
    id: 'sensevoice-sherpa', name: 'SenseVoice', isOffline: true,
    initialize: vi.fn(async () => {}), processAudio: vi.fn(async () => result),
    dispose: vi.fn(async () => {}), setLanguage: vi.fn()
  }
  const engine = new AppleSpeechTranscriberEngine({ fallback })
  engine.setLanguage('ko')
  return { engine, fallback }
}

beforeEach(() => apple.mockReset())

it('initializes the Korean locale and treats a blank result as silence', async () => {
  respond(null)
  respond(null, result.text)
  respond(null)
  const { engine, fallback } = fixture()
  await engine.initialize()
  expect(await engine.processAudio(audio, 16000)).toMatchObject({ text: result.text, language: 'ko' })
  expect(await engine.processAudio(audio, 16000)).toBeNull()
  expect(apple.mock.calls.map(call => (call[1] as string[]).slice(-2))).toEqual(
    Array.from({ length: 3 }, () => ['--locale', 'ko-KR'])
  )
  expect(fallback.initialize).not.toHaveBeenCalled()
})

it('uses SenseVoice if Apple cannot initialize the Korean speech model', async () => {
  respond(new Error('locale assets unavailable'))
  const { engine, fallback } = fixture()
  await engine.initialize()
  expect(fallback.setLanguage).toHaveBeenCalledWith('ko')
  expect(await engine.processAudio(audio, 16000)).toEqual(result)
  expect(apple).toHaveBeenCalledTimes(1)
  await engine.dispose()
  expect(fallback.dispose).toHaveBeenCalledOnce()
})

it('retries the failed audio on SenseVoice and reuses it for subsequent audio', async () => {
  respond(null)
  respond(new Error('recognizer unavailable'))
  const { engine, fallback } = fixture()
  await engine.initialize()
  const evidence = { speechSeconds: 0.8 }
  expect(await engine.processAudio(audio, 16000, evidence)).toEqual(result)
  expect(await engine.processAudio(audio, 16000, evidence)).toEqual(result)
  expect(fallback.initialize).toHaveBeenCalledOnce()
  expect(fallback.processAudio).toHaveBeenCalledWith(audio, 16000, evidence)
  expect(apple).toHaveBeenCalledTimes(2)
})

it('can recover on the next chunk when fallback initialization fails once', async () => {
  respond(null)
  respond(new Error('system recognizer disconnected'))
  respond(new Error('system recognizer still unavailable'))
  const { engine, fallback } = fixture()
  fallback.initialize.mockRejectedValueOnce(new Error('SenseVoice temporarily unavailable'))
  await engine.initialize()
  expect(await engine.processAudio(audio, 16000)).toBeNull()
  expect(await engine.processAudio(audio, 16000)).toEqual(result)
  expect(fallback.initialize).toHaveBeenCalledTimes(2)
})
