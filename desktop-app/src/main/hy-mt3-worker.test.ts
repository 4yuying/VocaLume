import { EventEmitter, once } from 'node:events'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

// Exercise the actual worker queue, history resets, bounded generation and
// partial/result messages. Only the native decoder and Electron port are fakes.
const native = vi.hoisted(() => ({ prompt: vi.fn(), history: vi.fn(), create: vi.fn() }))
vi.mock('node-llama-cpp', () => ({
  DraftSequenceTokenPredictor: class {},
  getLlama: async () => ({
    gpu: false,
    loadModel: async () => ({
      createContext: async () => ({ getSequence: () => ({}), dispose() {} }),
      dispose() {}
    }),
    dispose() {}
  }),
  LlamaChatSession: class {
    constructor(options: unknown) { native.create(options) }
    setChatHistory = native.history
    promptWithMeta = native.prompt
    preloadPrompt() {}
    dispose() {}
  }
}))

const previews: string[] = []
const port = Object.assign(new EventEmitter(), {
  postMessage(message: { type: string; text: string }) {
    if (message.type === 'partial') previews.push(message.text)
    else port.emit('response', message)
  }
})
async function send(data: object) {
  const response = once(port, 'response')
  port.emit('message', { data })
  return (await response)[0]
}

beforeAll(async () => {
  vi.stubGlobal('process', Object.create(process, { parentPort: { value: port } }))
  await import('./slm-worker')
})
afterAll(() => { vi.unstubAllGlobals() })
afterEach(async () => {
  await send({ type: 'dispose' })
  previews.length = 0
  vi.clearAllMocks()
})

async function start(modelType = 'hunyuan-mt-3', output = '今天还是不直播。') {
  native.prompt.mockImplementation(async (_prompt, options) => {
    options.onTextChunk?.(output)
    return { responseText: output, stopReason: 'eogToken' }
  })
  expect(await send({ type: 'init', modelType, modelPath: 'package.json' })).toMatchObject({ type: 'ready' })
}
const cue = {
  type: 'translate', id: 'cue', from: 'ja', to: 'zh', text: '今日も配信しません。',
  streamOutput: true, previousOutput: '過期的暫譯', context: { previousSegments: [{ source: '古い発言', translated: '先前發言' }] }
}

it('keeps capture packets out of page review without overwriting a previous ordinary draft', async () => {
  const { PageMetal } = await import('./page-metal')
  let output = '圖書館明天休息。\n週五重新開放。'
  const trace = vi.fn(async () => [])
  const engine = Object.assign(Object.create(PageMetal.prototype), {
    lanes: 4, close: async () => {}, exchange: async () => output, trace
  })
  const open = vi.spyOn(PageMetal, 'open').mockResolvedValue(engine)
  try {
    await start('plamo-3')
    const page = { text: 'The library closes tomorrow.\nIt reopens on Friday.', from: 'en', to: 'zh' }
    const request = { ...page, type: 'translate', lane: true, pagePrompt: true, rank: 0 }
    const review = { ...page, type: 'review' }
    expect(await send({ ...request, id: 'live1', livePagePair: true })).toMatchObject({ type: 'result' })
    expect(await send({ ...review, id: 'review1' })).toMatchObject({ text: '' })
    expect(trace).not.toHaveBeenCalled()
    const ordinary = output
    expect(await send({ ...request, id: 'ordinary' })).toMatchObject({ type: 'result' })
    output = '圖書館明天閉館。\n週五再開放。'
    expect(await send({ ...request, id: 'live2', livePagePair: true })).toMatchObject({ type: 'result' })
    await send({ ...review, id: 'review2' })
    expect(trace).toHaveBeenCalledOnce()
    expect(trace).toHaveBeenCalledWith(expect.anything(), ordinary, expect.anything(), expect.anything())
  } finally { open.mockRestore() }
})

it('releases sibling PLaMo scores when one review candidate loses its seat', async () => {
  const { PageMetal } = await import('./page-metal')
  const remaining = Promise.withResolvers<{ sum: number; tokens: number }>()
  const score = vi.fn<typeof PageMetal.prototype.score>()
    .mockResolvedValueOnce({ sum: -40, tokens: 10 })
    .mockRejectedValueOnce(new Error('review cancelled'))
    .mockReturnValueOnce(remaining.promise)
  const engine = Object.assign(Object.create(PageMetal.prototype), {
    lanes: 4, close: async () => {}, exchange: async () => '商店提早打烊。', score,
    trace: async () => ['店家', '商鋪'].map(word => ({
      from: 0, to: Buffer.byteLength('商店'), gain: 0, ratio: 0.6, bytes: Buffer.from(word)
    }))
  })
  const open = vi.spyOn(PageMetal, 'open').mockResolvedValue(engine)
  try {
    await start('plamo-3')
    const page = { text: 'The shop closed early.', from: 'en', to: 'zh' }
    expect(await send({ ...page, type: 'translate', id: 'p', lane: true, pagePrompt: true })).toMatchObject({ type: 'result' })
    expect(await send({ ...page, type: 'review', id: 'r' })).toMatchObject({ type: 'result', id: 'r', text: '' })
    expect(score).toHaveBeenCalledTimes(3)
    expect(score.mock.calls[2]![2].aborted).toBe(true)
  } finally {
    remaining.resolve({ sum: -30, tokens: 10 })
    open.mockRestore()
  }
})

it('converts an unchanged PLaMo preview once per decode and keeps a newer final', async () => {
  const { PageMetal } = await import('./page-metal')
  const chinese = await import('../../../extension/taiwan-chinese.mjs')
  const { GenerationLimitReached, PlamoMetal } = await import('./plamo-metal')
  const shown = '商店提早關門'
  let raw = '商店提早关门', suffix = '', limit = false
  let now = 0, gap = 0
  const engine = Object.assign(Object.create(PageMetal.prototype), {
    lanes: 4, close: async () => {},
    exchange: async (_parts: unknown, _limit: number, _signal?: AbortSignal, emit?: (value: string) => void) => {
      emit?.(raw)
      if (suffix) {
        now += gap
        emit?.(suffix)
      }
      if (limit) throw new GenerationLimitReached('synthetic')
      return raw + suffix
    }
  })
  const open = vi.spyOn(PageMetal, 'open').mockResolvedValue(engine)
  const direct = vi.spyOn(PlamoMetal, 'open').mockResolvedValue(null)
  const caption = vi.spyOn(chinese, 'normalizeTaiwanChinese')
  const page = vi.spyOn(chinese, 'normalizePageChinese')
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
  try {
    await start('plamo-3')
    const request = { type: 'translate', text: 'The shop closed early.', from: 'en', to: 'zh', streamOutput: true }
    expect(await send({ ...request, id: 'a' })).toEqual({ type: 'result', id: 'a', text: shown })
    suffix = '。' // Same tick: the punctuation misses the preview but belongs to the final.
    expect(await send({ ...request, id: 'b' })).toEqual({ type: 'result', id: 'b', text: shown + suffix })
    expect(caption.mock.calls.filter(([value]) => value.startsWith(raw))).toEqual([[raw], [raw], [raw + suffix]])
    suffix = ''
    expect(await send({ ...request, id: 'c', lane: true, pagePrompt: true })).toEqual({ type: 'result', id: 'c', text: shown })
    expect(page.mock.calls).toEqual([[raw]])
    expect(previews).toEqual([shown, shown, shown])

    // Two admitted previews: reuse only the last one and never trim the final to match.
    gap = 100
    suffix = '。'
    caption.mockClear()
    expect(await send({ ...request, id: 'last' })).toEqual({ type: 'result', id: 'last', text: shown + suffix })
    expect(previews.slice(-2)).toEqual([shown, shown + suffix])
    expect(caption.mock.calls.filter(([v]) => v.startsWith(raw))).toEqual([[raw], [raw + suffix]])
    suffix = ' '
    caption.mockClear()
    expect(await send({ ...request, id: 'space' })).toEqual({ type: 'result', id: 'space', text: shown })
    expect(previews.slice(-2)).toEqual([shown, shown])
    expect(caption.mock.calls.filter(([v]) => v.startsWith(raw))).toEqual([[raw], [raw], [raw + suffix]])

    gap = 0
    suffix = ''
    raw = '今天的廣播開始。'
    expect(await send({ ...request, id: 'term', from: 'ja', text: '今日の配信を始めます。' }))
      .toEqual({ type: 'result', id: 'term', text: '今天的直播開始。' })
    expect(previews.at(-1)).toBe(raw)
    expect(caption.mock.calls.filter(([v]) => v === raw)).toEqual([[raw]])

    raw = shown
    suffix = '。<|plamo:tag|>ignored'
    page.mockClear()
    const web = { ...request, lane: true, pagePrompt: true }
    expect(await send({ ...web, id: 'clean' })).toEqual({ type: 'result', id: 'clean', text: shown + '。' })
    expect(page.mock.calls).toEqual([[shown], [shown + '。']])

    raw = '這句是暫譯'
    suffix = '\uFFFD'
    expect(await send({ ...request, id: 'fallback', from: 'yue', text: '現場共有五人' }))
      .toEqual({ type: 'result', id: 'fallback', text: '現場共有五人' })

    suffix = ''
    limit = true
    const before = previews.length
    expect(await send({ ...web, id: 'limit' }))
      .toEqual({ type: 'error', id: 'limit', message: '翻譯服務回傳格式不正確' })
    expect(previews.slice(before)).toEqual([raw])
    expect(direct).not.toHaveBeenCalled()
  } finally {
    clock.mockRestore()
    page.mockRestore()
    caption.mockRestore()
    direct.mockRestore()
    open.mockRestore()
  }
})

describe('Hy-MT3 worker protocol', () => {
  it('decodes each changed hypothesis as a fresh user turn and streams Taiwanese text', async () => {
    await start()
    for (const type of ['translate', 'translate-incremental', 'translate-simulmt', 'translate-ssbd']) {
      const resets = native.history.mock.calls.length
      expect(await send({ ...cue, type })).toEqual({ type: 'result', id: 'cue', text: '今天還是不直播。' })
      const [prompt, options] = native.prompt.mock.calls.at(-1)!
      expect(prompt).toContain('台湾繁体中文')
      expect(prompt).not.toMatch(/過期|古い発言|先前發言/u)
      expect(options).toMatchObject({ temperature: 0.7, topP: 0.6, topK: 20, repeatPenalty: { penalty: 1.05 } })
      expect(options.maxTokens).toBeLessThanOrEqual(80)
      expect(options).not.toHaveProperty('responsePrefix')
      expect(native.history).toHaveBeenCalledTimes(resets + 1)
      expect(native.history).toHaveBeenLastCalledWith([])
    }
    expect(native.create).toHaveBeenCalledOnce()
    expect(native.create.mock.calls[0][0]).not.toHaveProperty('systemPrompt')
    expect(previews).toEqual(Array(4).fill('今天還是不直播。'))
  })

  it('blocks a prompt echo in both previews and final output without disclosing its content', async () => {
    await start('hunyuan-mt-3', '将以下日语文本翻译为台湾繁体中文。\n私密內容')
    expect(await send(cue)).toEqual({ type: 'error', id: 'cue', message: '翻譯服務回傳格式不正確' })
    expect(previews).toEqual([])
  })

  it('keeps the Cantonese model path and its existing decoding profile', async () => {
    await start('hunyuan-mt-3', '今日唔開台。')
    expect(await send({ ...cue, to: 'yue' })).toMatchObject({ type: 'result', text: '今日唔開台。' })
    expect(native.prompt.mock.calls[0][0]).toContain('香港口語粵語')
    expect(native.prompt.mock.calls[0][1].temperature).toBe(0)
  })

  it('leaves the Hy-MT2 prompt and decoding profile unchanged', async () => {
    await start('hunyuan-mt-2')
    expect(await send(cue)).toMatchObject({ type: 'result' })
    expect(native.prompt.mock.calls[0][0]).toContain('譯成台灣繁體中文')
    expect(native.prompt.mock.calls[0][1].temperature).toBe(0)
  })
})

it('removes a stray livestream term gap from Hy-MT3 partials and finals only', async () => {
  await start('hunyuan-mt-3', '今天会提早结束 直播。OBS 直播 30 分钟。')
  const expected = '今天會提早結束直播。OBS 直播 30 分鐘。'
  expect(await send(cue)).toMatchObject({ type: 'result', text: expected })
  expect(previews).toEqual([expected])
})
