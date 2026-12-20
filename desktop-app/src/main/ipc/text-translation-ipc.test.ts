import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTextTranslator, registerTextTranslationIpc } from './text-translation-ipc'
import type { AppContext } from '../app-context'
import { LiveWorkScheduler } from '../live-work'

const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  downloadModel: vi.fn(),
  initialize: vi.fn(),
  translate: vi.fn(),
  dispose: vi.fn(),
  create: vi.fn(),
  settings: vi.fn(),
  run: vi.fn()
}))

vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle } }))
vi.mock('../store', () => ({ store: { get: mocks.settings } }))
vi.mock('../live-work', async (importOriginal) => ({
  ...await importOriginal<typeof import('../live-work')>(),
  liveWork: () => ({ run: mocks.run })
}))
vi.mock('../../engines/translator/PLaMo3Translator', () => ({
  PLaMo3Translator: class {
    constructor(options: unknown) { mocks.create(options) }
    downloadModel = mocks.downloadModel
    initialize = mocks.initialize
    translate = mocks.translate
    dispose = mocks.dispose
  }
}))

type Translate = (event: unknown, text: unknown, from: unknown, to: unknown) => Promise<string>
let translate: Translate
let ctx: AppContext

beforeEach(() => {
  vi.resetAllMocks()
  mocks.settings.mockImplementation(key => key.endsWith('Terms') ? [] : undefined)
  mocks.translate.mockResolvedValue('translation')
  mocks.run.mockImplementation((_priority, operation) => operation(new AbortController().signal))
  ctx = { pipeline: null } as AppContext
  registerTextTranslationIpc(ctx)
  expect(mocks.handle).toHaveBeenCalledWith('translate-text', expect.any(Function))
  // Most cases check release behaviour, so they use a translator that keeps nothing loaded.
  const unkept = createTextTranslator(ctx)
  translate = (_event, text, from, to) => unkept(text, from, to)
})

describe('desktop text translation', () => {
  it('keeps an opted-in model loaded between requests, then releases it when idle', async () => {
    vi.useFakeTimers()
    try {
      const keep = createTextTranslator(ctx, undefined, { keepLoadedMs: 1000 })
      await expect(keep('明天下午開會吧', 'zh', 'ja')).resolves.toBe('translation')
      await expect(keep('好的沒問題', 'zh', 'ja')).resolves.toBe('translation')
      expect(mocks.create).toHaveBeenCalledOnce()
      expect(mocks.initialize).toHaveBeenCalledOnce()
      expect(mocks.dispose).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1000)
      expect(mocks.dispose).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the model loaded between messages from the text tab', async () => {
    const handler = mocks.handle.mock.calls[0][1] as Translate
    await handler(null, '明天下午開會吧', 'zh', 'ja')
    await handler(null, '好的沒問題', 'zh', 'ja')
    expect(mocks.initialize).toHaveBeenCalledOnce()
    expect(mocks.dispose).not.toHaveBeenCalled()
  })

  it('offers stream terminology for speech recognized with 臺', async () => {
    await translate(null, '明天晚上開臺記得來看', 'zh', 'ja')
    expect(mocks.translate.mock.calls[0][0]).toBe('明天晚上開台記得來看')
    expect(mocks.translate.mock.calls[0][3].glossary).toContainEqual({ source: '開台', target: '配信を始める' })
  })

  it('translates common phrases and preserves emoji without loading a model', async () => {
    await expect(translate(null, '謝謝今天的直播', 'zh', 'ja')).resolves.toBe('今日の配信ありがとうございました！')
    await expect(translate(null, 'こんばんは', 'ja', 'zh')).resolves.toBe('晚上好！')
    await expect(translate(null, '😊', 'ko', 'en')).resolves.toBe('😊')
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('rejects blank and oversized text and unsupported language pairs before inference', async () => {
    await expect(translate(null, ' ', 'ja', 'zh')).rejects.toThrow('Invalid text length')
    await expect(translate(null, 'a'.repeat(3001), 'en', 'ja')).rejects.toThrow('Invalid text length')
    await expect(translate(null, 'hello', 'auto', 'ja')).rejects.toThrow('Invalid translation languages')
    await expect(translate(null, 'hello', 'en', 'en')).rejects.toThrow('Invalid translation languages')
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('uses the custom glossary and releases its default shared model reference', async () => {
    const personal = { source: '直播', target: '生放送' }
    const managed = { source: '直播', target: 'ライブ配信' }
    const settings: Record<string, unknown> = {
      glossaryTerms: [personal],
      orgGlossaryTerms: [managed],
      slmKvCacheQuant: true,
      slmSpeculativeDecoding: false
    }
    mocks.settings.mockImplementation(key => settings[key])
    mocks.translate.mockResolvedValue('今日のライブ配信ありがとうございました！')
    await expect(translate(null, '謝謝今天的直播', 'zh', 'ja')).resolves.toBe('今日のライブ配信ありがとうございました！')
    expect(mocks.create).toHaveBeenCalledWith({ kvCacheQuant: true })
    expect(mocks.translate).toHaveBeenCalledWith('謝謝今天的直播', 'zh', 'ja', expect.objectContaining({
      previousSegments: [],
      glossary: expect.arrayContaining([managed]),
      writingStyle: 'general'
    }))
    expect(mocks.dispose).toHaveBeenCalledOnce()
  })

  it('bounds long requests and preserves blank lines', async () => {
    const sentence = '같은 문장을 여러 번 읽어요. '.repeat(30)
    await expect(translate(null, sentence + '\n\n고마워요', 'ko', 'en')).resolves.toBe('translation translation\n\ntranslation')
    expect(mocks.translate.mock.calls.every(([text]) => text.length <= 400)).toBe(true)
    expect(mocks.initialize).toHaveBeenCalledOnce()
    expect(mocks.dispose).toHaveBeenCalledOnce()
    expect(mocks.run).toHaveBeenCalledTimes(4)
    expect(mocks.run).toHaveBeenCalledWith('background', expect.any(Function), expect.any(AbortSignal))
  })

  it('borrows the live translator without loading or disposing another model', async () => {
    ctx.pipeline = {
      active: true,
      getTranslatorForBackgroundText: () => ({ id: 'hunyuan-mt-15', translate: mocks.translate })
    } as unknown as AppContext['pipeline']
    await expect(translate(null, '답장을 보내 주세요.', 'ko', 'en')).resolves.toBe('translation')
    expect(mocks.translate).toHaveBeenCalledWith('답장을 보내 주세요.', 'ko', 'en', expect.objectContaining({
      previousSegments: [], signal: expect.any(AbortSignal)
    }))
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.initialize).not.toHaveBeenCalled()
    expect(mocks.dispose).not.toHaveBeenCalled()
  })

  it('does not replace an incompatible live model', async () => {
    ctx.pipeline = {
      active: true,
      getTranslatorForBackgroundText: () => null
    } as unknown as AppContext['pipeline']
    await expect(translate(null, '답장을 보내 주세요.', 'ko', 'en')).rejects.toThrow('Stop live translation')
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.translate).not.toHaveBeenCalled()
  })

  it('checks for a live translator again after the idle download', async () => {
    mocks.downloadModel.mockImplementationOnce(async () => {
      ctx.pipeline = {
        active: true,
        getTranslatorForBackgroundText: () => ({ id: 'hunyuan-mt-15', translate: mocks.translate })
      } as unknown as AppContext['pipeline']
    })
    await expect(translate(null, '답장을 보내 주세요.', 'ko', 'en')).resolves.toBe('translation')
    expect(mocks.downloadModel).toHaveBeenCalledOnce()
    expect(mocks.initialize).not.toHaveBeenCalled()
  })

  it.each([1, 2, 3])('retries a written draft after %i live final interruptions within its retry limit', async interruptions => {
    const scheduler = new LiveWorkScheduler()
    mocks.run.mockImplementation(scheduler.run.bind(scheduler))
    ctx.pipeline = {
      active: true,
      getTranslatorForBackgroundText: () => ({ id: 'hunyuan-mt-15', translate: mocks.translate })
    } as unknown as AppContext['pipeline']
    const order: string[] = []
    for (let attempt = 0; attempt < interruptions; attempt++) {
      mocks.translate.mockImplementationOnce((_text, _from, _to, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          order.push('draft')
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          void scheduler.run('final', async () => { order.push('final') })
        }))
    }
    mocks.translate.mockImplementation(async () => {
      order.push('completed')
      return '明日は近くの公園に行くかもしれません。'
    })
    const request = translate(null, '我明天可能會去附近的公園。', 'zh', 'ja')
    if (interruptions < 3) {
      await expect(request).resolves.toBe('明日は近くの公園に行くかもしれません。')
    } else {
      await expect(request).rejects.toThrow('Live captions took priority')
    }
    expect(order).toEqual([
      ...Array.from({ length: interruptions }, () => ['draft', 'final']).flat(),
      ...(interruptions < 3 ? ['completed'] : [])
    ])
    expect(mocks.dispose).not.toHaveBeenCalled()
  })

  it('does not retry a translation error', async () => {
    mocks.translate.mockRejectedValueOnce(new Error('Model output was invalid'))
    await expect(translate(null, '답장을 보내 주세요.', 'ko', 'en')).rejects.toThrow('Model output was invalid')
    expect(mocks.translate).toHaveBeenCalledOnce()
  })

  it.each(['queued', 'running'])('releases %s background text work when the caller aborts', async state => {
    const scheduler = new LiveWorkScheduler()
    mocks.run.mockImplementation(scheduler.run.bind(scheduler))
    ctx.pipeline = {
      active: true,
      getTranslatorForBackgroundText: () => ({ id: 'plamo-3', translate: mocks.translate })
    } as unknown as AppContext['pipeline']
    const controller = new AbortController()
    let releaseFinal!: () => void
    const final = state === 'queued'
      ? scheduler.run('final', () => new Promise<void>(resolve => { releaseFinal = resolve }))
      : undefined
    let didStart!: () => void
    const started = new Promise<void>(resolve => { didStart = resolve })
    mocks.translate.mockImplementationOnce((_text, _from, _to, { signal }: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        didStart()
      }))
    const pending = createTextTranslator(ctx)('답장을 보내 주세요.', 'ko', 'en', controller.signal)
    if (state === 'running') await started
    controller.abort()
    await expect(pending).rejects.toHaveProperty('name', 'AbortError')
    releaseFinal?.()
    await final
    expect(mocks.translate).toHaveBeenCalledTimes(state === 'queued' ? 0 : 1)
    await expect(scheduler.run('final', async () => 'next caption')).resolves.toBe('next caption')
  })

  it('bounds concurrent model work and allows retry after a failed initialization', async () => {
    let fail: (error: Error) => void = () => {}
    const initializing = new Promise<void>(resolve => {
      mocks.initialize.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { fail = reject; resolve() }))
    })
    const pending = translate(null, '답장을 보내 주세요.', 'ko', 'en')
    await initializing
    await expect(translate(null, '다른 문장입니다.', 'ko', 'en')).rejects.toThrow('already running')
    fail(new Error('Model unavailable'))
    await expect(pending).rejects.toThrow('Model unavailable')
    await expect(translate(null, '다른 문장입니다.', 'ko', 'en')).resolves.toBe('translation')
    expect(mocks.dispose).toHaveBeenCalledTimes(2)
  })
})

it('preserves blank lines across provisional chunks and returns the full text', async () => {
  const previews: string[] = []
  mocks.translate.mockImplementation(async (input, _from, _to, ctx) => {
    ctx.onPartial(input.slice(0, 3))
    return input + '!'
  })
  const result = await createTextTranslator(ctx)('第一行です。\r\n\r\n第二行です。', 'ja', 'zh', undefined, value => previews.push(value))
  expect(previews).toEqual(['第一行', '第一行です。!', '第一行です。!\n\n第二行'])
  expect(result).toBe('第一行です。!\n\n第二行です。!')
})

it('rejects a cancelled response and drops later preview events even if inference resolves', async () => {
  const controller = new AbortController()
  const preview = vi.fn()
  mocks.translate.mockImplementation(async (_input, _from, _to, ctx) => {
    ctx.onPartial('前面的文字')
    controller.abort()
    ctx.onPartial('過期的文字')
    return '過期結果'
  })
  await expect(createTextTranslator(ctx)('話を続けましょう。', 'ja', 'zh', controller.signal, preview)).rejects.toMatchObject({name:'AbortError'})
  expect(preview).toHaveBeenCalledOnce()
  expect(preview).toHaveBeenCalledWith('前面的文字')
})

it('switches a warm text panel to Hy-MT3 and releases the previous lease before use', async () => {
  let mode = 'offline-plamo3'
  mocks.settings.mockImplementation(key => key.endsWith('Terms') ? [] : key === 'translationEngine' ? mode : undefined)
  const factory = vi.fn((id: string) => ({
    downloadModel: async () => '', initialize: async () => {}, dispose: mocks.dispose, translate: async () => id
  }))
  const request = createTextTranslator(ctx, factory, { keepLoadedMs: 1000 })
  for (const id of ['plamo-3','hunyuan-mt-3','hunyuan-mt-3','plamo-3']) {
    mode = id === 'plamo-3' ? 'offline-plamo3' : 'offline-hymt3'
    await expect(request('明日の配信は夜八時からです。', 'ja', 'zh')).resolves.toBe(id)
  }
  expect(factory.mock.calls.map(([id]) => id)).toEqual(['plamo-3','hunyuan-mt-3','plamo-3'])
  expect(mocks.dispose).toHaveBeenCalledTimes(2)
})

it('aborts a draft, rejects new text while disabled and never replays on resume', async () => {
  const { power } = await import('../translation-power')
  const pending = Promise.withResolvers<string>()
  const entered = Promise.withResolvers<void>()
  mocks.translate.mockImplementationOnce(() => { entered.resolve(); return pending.promise })
  const active = translate(null, '昨日の旅行はとても楽しかったです。', 'ja', 'zh')
  try {
    await entered.promise
    power.set(false)
    expect(mocks.translate.mock.calls[0][3].signal.aborted).toBe(true)
    await expect(translate(null, '謝謝', 'zh', 'ja')).rejects.toThrow('TRANSLATION_DISABLED')
    power.set(true)
    pending.resolve('late answer')
    await expect(active).rejects.toThrow('TRANSLATION_DISABLED')
    expect(mocks.translate).toHaveBeenCalledOnce()
    await expect(translate(null, '今天的行程有変更。', 'zh', 'ja')).resolves.toBe('translation')
    expect(mocks.translate).toHaveBeenCalledTimes(2)
  } finally { pending.resolve('late'); power.set(true) }
})
