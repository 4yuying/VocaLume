import { expect, it, vi } from 'vitest'
import { macInferenceThreads } from '../inference-resources'
const checks = vi.hoisted(() => ({ verifySpeechFile: vi.fn(), verified: vi.fn(() => true) }))
vi.mock('../speech-files', () => checks)
vi.mock('../model-downloader', () => ({
  isModelDownloaded: () => true, getModelPath: () => 'test.bin',
  WHISPER_VARIANTS: {
    'large-v3-turbo': { bytes: 6, sha256: 'turbo' }, base: { bytes: 3, sha256: 'base' }
  }
}))
vi.mock('@kutalia/whisper-node-addon', () => { throw new Error('Missing native DLL') })
vi.mock('./whisper-worker-client', () => ({WhisperWorkerClient: class {
  async initialize() { await import('@kutalia/whisper-node-addon') }
  async transcribe(options: any) { return (await import('@kutalia/whisper-node-addon')).transcribe(options) }
  dispose() {}
}}))

it('opens the app module without loading optional native Whisper DLLs', async () => {
  const { WhisperLocalEngine } = await import('./WhisperLocalEngine')
  const engine = new WhisperLocalEngine()
  await expect(engine.initialize()).rejects.toThrow()
  expect(await engine.processAudio(new Float32Array(), 16000)).toBeNull()
})

it('keeps recognized speech in its source language instead of English', async () => {
  vi.resetModules()
  const transcribe = vi.fn(async () => ({ transcription: ['今日はいい天気ですね'] }))
  vi.doMock('@kutalia/whisper-node-addon', () => ({ transcribe }))
  const { WhisperLocalEngine } = await import('./WhisperLocalEngine')
  const engine = new WhisperLocalEngine()
  await engine.initialize()
  const result = await engine.processAudio(new Float32Array(16000), 16000)
  expect(transcribe).toHaveBeenCalledWith(expect.objectContaining({ translate: false, language: 'auto' }))
  if (process.platform === 'win32') {
    expect(transcribe).toHaveBeenCalledWith(expect.objectContaining({n_threads:expect.any(Number)}))
  } else if (process.platform === 'darwin' && process.arch === 'arm64') {
    expect(transcribe).toHaveBeenCalledWith(expect.objectContaining({ n_threads: macInferenceThreads().speech }))
  } else {
    expect(transcribe).not.toHaveBeenCalledWith(expect.objectContaining({ n_threads: expect.anything() }))
  }
  expect(result?.language).toBe('ja')
})

it.each([['ja', '東京'], ['fr', 'Bonjour tout le monde']])('honors selected %s for decoding and result language', async (language, text) => {
  vi.resetModules()
  const transcribe = vi.fn(async () => ({ transcription: [text] }))
  vi.doMock('@kutalia/whisper-node-addon', () => ({ transcribe }))
  const { WhisperLocalEngine } = await import('./WhisperLocalEngine')
  const engine = new WhisperLocalEngine()
  await engine.initialize()
  engine.setLanguage(language as 'ja' | 'fr')
  const result = await engine.processAudio(new Float32Array(16000), 16000)
  expect(transcribe).toHaveBeenCalledWith(expect.objectContaining({ language, translate: false }))
  expect(result?.language).toBe(language)
  engine.setLanguage('auto')
  await engine.processAudio(new Float32Array(16000), 16000)
  expect(transcribe).toHaveBeenLastCalledWith(expect.objectContaining({ language: 'auto' }))
})

it('does not restart a disposed worker for queued audio or emit stale recognition', async () => {
  vi.resetModules()
  let complete!: (result: {transcription:string[]}) => void
  const transcribe = vi.fn(() => new Promise<{transcription:string[]}>(resolve => {complete=resolve}))
  vi.doMock('@kutalia/whisper-node-addon',()=>({transcribe}))
  const {WhisperLocalEngine} = await import('./WhisperLocalEngine')
  const engine = new WhisperLocalEngine()
  await engine.initialize()
  const first = engine.processAudio(new Float32Array(16000),16000)
  const queued = engine.processAudio(new Float32Array(16000),16000)
  await vi.waitFor(()=>expect(transcribe).toHaveBeenCalledTimes(1))
  await engine.dispose()
  complete({transcription:['Bonjour tout le monde']})
  expect(await first).toBeNull()
  expect(await queued).toBeNull()
  expect(transcribe).toHaveBeenCalledTimes(1)
})

it('uses the Cantonese token only with the selected v3 model and preserves the downstream Chinese route', async () => {
  vi.resetModules()
  const transcribe = vi.fn(async () => ({ transcription: ['我而家喺度等你。'] }))
  vi.doMock('@kutalia/whisper-node-addon', () => ({ transcribe }))
  const { WhisperLocalEngine } = await import('./WhisperLocalEngine')
  for (const variant of ['large-v3-turbo','base'] as const) {
    const engine = new WhisperLocalEngine({installedOnly:true,modelVariant:variant})
    engine.setLanguage('yue')
    await engine.initialize()
    const result = await engine.processAudio(new Float32Array(16000),16000)
    expect(transcribe).toHaveBeenLastCalledWith(expect.objectContaining({
      language: variant === 'large-v3-turbo' ? 'yue' : 'zh',translate:false
    }))
    expect(result?.language).toBe('zh')
    expect(result?.text).toContain('而家')
    engine.setLanguage('zh')
    await engine.processAudio(new Float32Array(16000),16000)
    expect(transcribe).toHaveBeenLastCalledWith(expect.objectContaining({language:'zh'}))
    await engine.dispose()
  }
})

it('revalidates a selected weight on recovery and rejects a swap during worker initialization', async () => {
  vi.resetModules()
  const transcribe = vi.fn()
  vi.doMock('@kutalia/whisper-node-addon', () => ({ transcribe }))
  const { WhisperLocalEngine } = await import('./WhisperLocalEngine')
  const engine = new WhisperLocalEngine({ installedOnly: true, modelVariant: 'base' })
  try {
    checks.verifySpeechFile.mockRejectedValueOnce(new Error('bad digest'))
    await expect(engine.initialize()).rejects.toThrow('bad digest')
    expect(checks.verifySpeechFile).toHaveBeenLastCalledWith('test.bin', 3, 'base')
    checks.verified.mockReturnValueOnce(false)
    await expect(engine.initialize()).rejects.toThrow(/變更/)
    expect(await engine.processAudio(new Float32Array(16000), 16000)).toBeNull()
    expect(transcribe).not.toHaveBeenCalled()
  } finally { await engine.dispose() }
})
