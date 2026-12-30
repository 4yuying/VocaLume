import { expect, it, vi } from 'vitest'
import { importHaas, installModel, modelStatus, pauseModel, requireSpeechChoice, validChoice } from './local-models'
import { haasBinaryAvailable } from '../engines/stt/haas-library'
import { downloadModel, isModelDownloaded } from '../engines/model-downloader'

vi.mock('../engines/model-downloader', () => ({
  PLAMO_3_VARIANTS: { Q4_K_M: {} }, HY_MT3_VARIANTS: { Q4_K_M: {} },
  getModelsDir: () => { throw new Error('No writable directory') },
  isGGUFDownloaded: () => false, isModelDownloaded: vi.fn(() => false), downloadModel: vi.fn()
}))
vi.mock('../engines/stt/haas-library', () => ({
  haasBinaryAvailable: vi.fn(() => false), bundledSpeechBinary: () => undefined,
  haasFile: () => undefined, haasModels: { haas8: {} }
}))
vi.mock('../engines/stt/SenseVoiceSherpaEngine', () => ({ isSenseVoiceModelInstalled: () => false }))
vi.mock('../engines/stt/KoreanZipformerEngine', () => ({ isKoreanZipformerModelInstalled: () => false }))

it('shares pause semantics and waits for cancellation before an immediate retry', async () => {
  let finish!: () => void
  vi.mocked(downloadModel).mockImplementationOnce((_progress, _variant, signal) => new Promise<string>((_, reject) => {
    signal!.addEventListener('abort', () => { finish = () => reject(new Error('paused')) }, { once: true })
  })).mockImplementationOnce(async () => {
    vi.mocked(isModelDownloaded).mockImplementation(variant => variant === 'base')
    return 'fixture'
  })
  const first = installModel('base')
  const second = installModel('base')
  const paused = pauseModel('base')
  const retry = installModel('base')
  expect(downloadModel).toHaveBeenCalledTimes(1)
  finish()
  await Promise.all([first, second, paused, retry])
  expect(downloadModel).toHaveBeenCalledTimes(2)
  expect(modelStatus().busy).toBeUndefined()
  expect(modelStatus().failure).toBeUndefined()
  expect(validChoice('zh','base')).toBe(true)
})

it('keeps model paths out of install rejections and the status even when the file cannot be opened', async () => {
  for (const path of ['/synthetic/private/model', 'D:\\synthetic\\private\\model', '\\\\synthetic\\private\\model']) {
    vi.mocked(downloadModel).mockRejectedValueOnce(Object.assign(new Error('open ' + path), { code: 'EACCES', path }))
    const job = installModel('turbo')
    await expect(job).rejects.toMatchObject({ code: 'EACCES', message: 'Model transfer failed' })
    await expect(job).rejects.not.toHaveProperty('path')
    expect(modelStatus().failure).toBe('turbo')
    expect(JSON.stringify(modelStatus())).not.toContain('synthetic')
  }
})

it('preserves path-free download, verification and interruption errors', async () => {
  const messages = ['Unavailable download 403', 'SHA256 mismatch', 'Transfer interrupted',
    'HTTP/1.1 403 Forbidden', 'I/O error']
  for (const message of messages) {
    const error = new Error(message)
    vi.mocked(downloadModel).mockRejectedValueOnce(error)
    await expect(installModel('turbo')).rejects.toBe(error)
    expect(modelStatus().failureReason).toBe(message === 'Unavailable download 403' ? 'downloadAccess' : undefined)
  }
  vi.mocked(downloadModel).mockRejectedValueOnce(new Error('HTTP/1.1 403 /synthetic/private/model'))
  await expect(installModel('turbo')).rejects.toThrow('Model transfer failed')
})

it('distinguishes a failed local import from a download through the next status poll', async () => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'win32' }, arch: { value: 'x64' } }))
  vi.mocked(haasBinaryAvailable).mockReturnValue(true)
  try {
    const pending = importHaas('haas8', 'fixture.gguf')
    expect(modelStatus()).toMatchObject({ busy: 'haas8', localImport: true })
    await expect(pending).rejects.toThrow('No writable directory')
    expect(modelStatus()).toMatchObject({ failure: 'haas8', localImport: true })
    vi.mocked(downloadModel).mockRejectedValueOnce(new Error('Offline'))
    await expect(installModel('turbo')).rejects.toThrow('Offline')
    expect(modelStatus()).toMatchObject({ failure: 'turbo', localImport: false })
    const previous = vi.mocked(isModelDownloaded).getMockImplementation()
    vi.mocked(isModelDownloaded).mockImplementation(variant => variant === 'large-v3-turbo')
    try { expect(modelStatus().failure).toBeUndefined() }
    finally { vi.mocked(isModelDownloaded).mockImplementation(previous ?? (() => false)) }
  } finally {
    vi.mocked(haasBinaryAvailable).mockReturnValue(false)
    vi.mocked(downloadModel).mockClear()
    vi.unstubAllGlobals()
  }
})

it('keeps a temporarily unavailable saved choice visible without making it usable', () => {
  const saved = Object.freeze({ja: 'haas8'} as const)
  const status = modelStatus(saved)
  expect(status.active.ja).toBe('haas8')
  expect(status.supported).not.toContain('haas8')
  expect(status.installed).not.toContain('haas8')
  expect(validChoice('ja', 'auto')).toBe(true)
  expect(() => requireSpeechChoice(saved, 'ja', false)).toThrow()
})
