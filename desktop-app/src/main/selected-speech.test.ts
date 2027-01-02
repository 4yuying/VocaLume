import { describe, it, expect, vi } from 'vitest'
import { requireSpeechChoice } from './local-models'
import { KoreanZipformerEngine } from '../engines/stt/KoreanZipformerEngine'
import { isModelDownloaded, downloadModel } from '../engines/model-downloader'
import { WhisperLocalEngine } from '../engines/stt/WhisperLocalEngine'
import { isSenseVoiceModelInstalled } from '../engines/stt/SenseVoiceSherpaEngine'
import type { STTEngine } from '../engines/types'

vi.mock('electron', () => ({ app: {} }))
vi.mock('./logger', () => ({ createLogger: () => ({ warn: vi.fn(), error: vi.fn() }) }))
vi.mock('../engines/model-downloader', () => ({
  PLAMO_3_VARIANTS: {}, HY_MT3_VARIANTS: {}, isModelDownloaded: vi.fn(), downloadModel: vi.fn()
}))
vi.mock('../engines/stt/haas-library', () => ({ haasBinaryAvailable: () => false, bundledSpeechBinary: () => undefined }))
vi.mock('../engines/stt/SenseVoiceSherpaEngine', () => ({ isSenseVoiceModelInstalled: vi.fn() }))

describe('saved speech selection at session start', () => {
  it('preserves missing and unsupported choices for retry', () => {
    const saved = Object.freeze({ ja: 'haas8', en: 'base', ko: 'kotoba' } as const)
    for (const source of ['ja', 'en-US', 'ko']) {
      expect(() => requireSpeechChoice(saved, source, false)).toThrow(/模型庫/)
    }
    expect(requireSpeechChoice(saved, 'ja', true)).toBeUndefined()
    expect(requireSpeechChoice(saved, 'auto', false)).toBeUndefined()
    expect(requireSpeechChoice({}, 'ja', false)).toBeUndefined()
    vi.mocked(isModelDownloaded).mockReturnValueOnce(true)
    expect(requireSpeechChoice(saved, 'en', false)).toBe('base')
    expect(isModelDownloaded).toHaveBeenLastCalledWith('base')
  })

  it.each(['yue', 'yue-HK'])('reports a missing managed model for %s without changing the personal choice', source => {
    const saved = Object.freeze({ yue: 'sense' } as const)
    vi.mocked(isModelDownloaded).mockReturnValueOnce(false)
    expect(() => requireSpeechChoice(saved, source, 'whisper-local', 'large-v3-turbo'))
      .toThrow('管理設定指定的語音模型缺檔或本機不支援，請聯絡管理員。')
    vi.mocked(isModelDownloaded).mockReturnValueOnce(true)
    expect(requireSpeechChoice(saved, source, 'whisper-local', 'large-v3-turbo')).toBe('turbo')
    expect(saved.yue).toBe('sense')
  })

  it('honors existing SenseVoice resolution for zh and yue', () => {
    const saved = { zh: 'sense', yue: 'sense' } as const
    for (const lang of ['zh-TW', 'yue']) {
      vi.mocked(isSenseVoiceModelInstalled).mockReturnValueOnce(true)
      expect(requireSpeechChoice(saved, lang, false)).toBe('sense')
      expect(() => requireSpeechChoice(saved, lang, false)).toThrow(/模型庫/)
    }
  })

  it('does not download Whisper if removed after the preflight', async () => {
    const engine = new WhisperLocalEngine({ modelVariant: 'base', installedOnly: true })
    await expect(engine.initialize()).rejects.toThrow(/模型庫/)
    expect(downloadModel).not.toHaveBeenCalled()
  })

  it.each([true, false])('allows Korean fallback only on auto (installedOnly=%s)', async installedOnly => {
    const initialize = vi.fn(async () => {})
    const fallback = { initialize, dispose: async () => {} } as unknown as STTEngine
    const engine = new KoreanZipformerEngine({
      installedOnly, fallback, prepareModel: async () => { throw new Error('missing') }
    })
    if (installedOnly) await expect(engine.initialize()).rejects.toThrow(/模型庫/)
    else await engine.initialize()
    expect(initialize).toHaveBeenCalledTimes(installedOnly ? 0 : 1)
    await engine.dispose()
  })
})

it('applies the Cantonese speech lock to locale aliases before consulting personal choices', () => {
  const saved = { yue: 'sense', zh: 'base' } as const
  expect(() => requireSpeechChoice(saved, 'yue-HK', 'whisper-local', 'base')).toThrow(/廣東話/)
  expect(requireSpeechChoice(saved, 'zh-HK', 'whisper-local', 'base')).toBeUndefined()
  vi.mocked(isModelDownloaded).mockReturnValueOnce(true)
  expect(requireSpeechChoice(saved, 'YUE-HK', 'whisper-local', 'large-v3-turbo')).toBe('turbo')
  expect(isModelDownloaded).toHaveBeenLastCalledWith('large-v3-turbo')
})

it('rejects incompatible managed recognizers before a fixed-language session starts', () => {
  const saved = Object.freeze({ zh: 'sense', ko: 'sense', ja: 'sense', en: 'sense' } as const)
  for (const source of ['zh', 'zh-TW', 'zh-Hant', 'en', 'ko']) {
    for (const lock of ['haas-ja-fast', 'haas-ja-recommended', 'kotoba-whisper']) {
      expect(() => requireSpeechChoice(saved, source, lock)).toThrow(/管理設定/)
    }
    for (const variant of ['kotoba-v2.0', undefined]) {
      expect(() => requireSpeechChoice(saved, source, 'whisper-local', variant)).toThrow(/管理設定/)
    }
    expect(requireSpeechChoice(saved, source, 'whisper-local', 'large-v3-turbo')).toBeUndefined()
  }
  for (const source of ['zh-TW', 'ja', 'en']) {
    expect(() => requireSpeechChoice(saved, source, 'korean-zipformer')).toThrow(/管理設定/)
  }
  expect(requireSpeechChoice(saved, 'ko-KR', 'korean-zipformer')).toBeUndefined()
  expect(requireSpeechChoice(saved, 'ja', 'haas-ja-fast')).toBeUndefined()
  expect(requireSpeechChoice(saved, 'ja', 'whisper-local', 'kotoba-v2.0')).toBeUndefined()
  expect(requireSpeechChoice(saved, 'auto', 'kotoba-whisper')).toBeUndefined()
})
