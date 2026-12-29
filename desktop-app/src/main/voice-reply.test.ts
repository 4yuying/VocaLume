import { describe, expect, it, vi } from 'vitest'
import type { STTEngine } from '../engines/types'
import { createVoiceReply, VOICE_REPLY_SAMPLE_RATE } from './voice-reply'

vi.mock('./logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))

const speech = new Float32Array(VOICE_REPLY_SAMPLE_RATE).fill(0.01)

function setup(heard: string | null = '明天見', voice = vi.fn(async () => ({ audio: new Float32Array([0.1, 0.2]), sampleRate: 24000 }))) {
  const stt = {
    id: 'test', name: 'test', isOffline: true,
    initialize: vi.fn(async () => undefined),
    dispose: vi.fn(async () => undefined),
    setLanguage: vi.fn(),
    processAudio: vi.fn(async (_audio: Float32Array, _sampleRate: number) =>
      heard === null ? null : { text: heard, language: 'zh' as const, isFinal: true, timestamp: 1 })
  } satisfies STTEngine
  const translate = vi.fn(async () => 'また明日')
  const createSTT = vi.fn(async () => stt)
  const reply = createVoiceReply({ sttEngineId: () => 'test', createSTT, translate, synthesize: voice })
  return { reply, stt, translate, createSTT, voice }
}

describe('voice reply', () => {
  it('sets a recognizer locale for every language, never keeping the previous one', async () => {
    const { reply, stt } = setup()
    const locales: string[] = []
    Object.assign(stt, { setLocale: (locale: string) => locales.push(locale) })
    stt.initialize.mockImplementationOnce(async () => {
      expect(locales).toEqual(['zh-TW'])
    })
    await reply.reply(speech, 'zh', 'ja')
    await reply.reply(speech, 'ru', 'ja')
    expect(locales).toEqual(['zh-TW', 'ru-RU'])
    await reply.dispose()
  })

  it('recognizes in my language, translates, and voices the translation', async () => {
    const { reply, stt, translate, voice } = setup()
    const result = await reply.reply(speech, 'zh', 'ja')
    expect(stt.setLanguage).toHaveBeenCalledWith('zh')
    expect(stt.processAudio.mock.calls[0][0]).toBe(speech)
    expect(translate).toHaveBeenCalledWith('明天見', 'zh', 'ja')
    expect(voice).toHaveBeenCalledWith('また明日', 'ja')
    expect(result).toMatchObject({ original: '明天見', translation: 'また明日', sampleRate: 24000 })
    expect(result.audio).toHaveLength(2)
    expect(result.audio).toBe((await voice.mock.results[0].value).audio)
    await reply.dispose()
  })

  it('keeps the recognizer loaded between replies', async () => {
    const { reply, createSTT } = setup()
    await reply.reply(speech, 'zh', 'ja')
    await reply.reply(speech, 'zh', 'ja')
    expect(createSTT).toHaveBeenCalledTimes(1)
    await reply.dispose()
  })

  it('still returns the translated text when no voice exists for the language', async () => {
    const { reply } = setup('明天見', vi.fn(async () => { throw new Error('no voice') }))
    const result = await reply.reply(speech, 'zh', 'ja')
    expect(result.translation).toBe('また明日')
    expect(result.voiceError).toBe('No voice is available for this language.')
    await reply.dispose()
  })

  it('reports silence instead of translating nothing', async () => {
    const { reply, translate } = setup(null)
    await expect(reply.reply(speech, 'zh', 'ja')).rejects.toThrow('No speech was heard.')
    expect(translate).not.toHaveBeenCalled()
    await reply.dispose()
  })

  it('disposes a partially initialized recognizer and lets the next reply retry', async () => {
    const { reply, stt, createSTT } = setup()
    stt.initialize.mockRejectedValueOnce(new Error('speech model unavailable'))
    await expect(reply.reply(speech, 'zh', 'ja')).rejects.toThrow('speech model unavailable')
    expect(stt.dispose).toHaveBeenCalledTimes(1)
    await expect(reply.reply(speech, 'zh', 'ja')).resolves.toMatchObject({ original: '明天見' })
    expect(createSTT).toHaveBeenCalledTimes(2)
    await reply.dispose()
  })

  it('rejects bad input before loading any model', async () => {
    const { reply, createSTT } = setup()
    await expect(reply.reply(speech, 'zh', 'zh')).rejects.toThrow('Choose two different languages.')
    await expect(reply.reply(['x'], 'zh', 'ja')).rejects.toThrow('Invalid recording')
    const nonFinite = speech.slice()
    nonFinite[0] = Number.NaN
    await expect(reply.reply(nonFinite, 'zh', 'ja')).rejects.toThrow('Invalid recording')
    await expect(reply.reply(new Float32Array([0.1]), 'zh', 'ja')).rejects.toThrow('No speech was heard.')
    expect(createSTT).not.toHaveBeenCalled()
    await reply.dispose()
  })
})

it('does not load a cancelled reply and distinguishes aborted speech from silence', async () => {
  const { reply, stt, createSTT, translate, voice } = setup(null)
  const turn = new AbortController()
  try {
    await expect(reply.reply(speech, 'zh', 'ja', AbortSignal.abort(new Error('cancelled')))).rejects.toThrow('cancelled')
    expect(createSTT).not.toHaveBeenCalled()
    stt.processAudio.mockImplementationOnce(async () => {
      turn.abort(new Error('cancelled'))
      return null
    })
    await expect(reply.reply(speech, 'zh', 'ja', turn.signal)).rejects.toThrow('cancelled')
    expect(stt.processAudio).toHaveBeenCalledWith(speech, VOICE_REPLY_SAMPLE_RATE, undefined, turn.signal)
    expect(translate).not.toHaveBeenCalled()
    expect(voice).not.toHaveBeenCalled()
  } finally { await reply.dispose() }
})
