import { expect, it, vi } from 'vitest'
import { HunyuanMT3Translator } from './HunyuanMT3Translator'
import { CantoneseCaptionTranslator } from './CantoneseCaptionTranslator'
import { downloadGGUF, isGGUFDownloaded, HY_MT3_VARIANTS } from '../model-downloader'
import type { WorkerPool } from '../../main/worker-pool'

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() } }))
vi.mock('../model-downloader', async importOriginal => ({
  ...await importOriginal<typeof import('../model-downloader')>(),
  getGGUFDir: () => '/models', isGGUFDownloaded: vi.fn(() => false),
  downloadGGUF: vi.fn(async (name: string) => '/models/.recovered/' + name)
}))

it('shares one pinned, checksum-verified model with Cantonese while keeping distinct route IDs', async () => {
  const pool = { acquire: vi.fn(), release: vi.fn() }
  const options = { pool: pool as unknown as WorkerPool }
  const engine = new HunyuanMT3Translator(options)
  const cantonese = new CantoneseCaptionTranslator(options)
  expect([engine.id, cantonese.id]).toEqual(['hunyuan-mt-3', 'hunyuan-mt-3-cantonese'])
  expect(engine.startDuringCapture(vi.fn())).toBe(false)
  expect(downloadGGUF).not.toHaveBeenCalled()
  for (const model of [engine, cantonese]) {
    await Promise.all([model.initialize(), model.initialize()])
    await model.dispose()
  }
  expect(downloadGGUF).toHaveBeenCalledTimes(2)
  const file = 'Hy-MT3-1.8B-Q4_K_M.gguf'
  expect(HY_MT3_VARIANTS.Q4_K_M.url).toContain('02969629feae5b30a9c084179517a5de188f8862/' + file)
  for (const args of vi.mocked(downloadGGUF).mock.calls) {
    expect(args).toEqual([file, HY_MT3_VARIANTS.Q4_K_M.url, undefined, 'bae6e591103654ff43ef0de7d1492f6e6df1f955505f6bb2cc52e86fc399a942', { bytes: 1348432160 }])
  }
  expect(pool.acquire.mock.calls[0][0]).toMatchObject({
    modelType: 'hunyuan-mt-3', modelPath: '/models/.recovered/' + file
  })
  expect(pool.acquire.mock.calls[0][0]).toEqual(pool.acquire.mock.calls[1][0])
  expect(pool.release).toHaveBeenCalledTimes(2)
})

it('isolates subtitle history, matches real word boundaries and discards obsolete prefixes', async () => {
  const pool = { acquire: vi.fn(), release: vi.fn(), sendRequest: vi.fn(async () => '我今天會搭 TRAIN 去機場。') }
  const engine = new HunyuanMT3Translator({ pool: pool as unknown as WorkerPool })
  const failed = vi.fn()
  vi.mocked(isGGUFDownloaded).mockReturnValueOnce(true)
  expect(engine.startDuringCapture(failed)).toBe(true)
  await engine.translateIncremental('今日はTRAINで空港まで行きます。', '上一句', 'ja', 'zh', {
    previousSegments: [{ source: '行き先は？', translated: '去哪裡？' }],
    glossary: [{ source: 'AI', target: '人工智慧' }, { source: '空港', target: '機場' }]
  })
  expect(pool.sendRequest).toHaveBeenCalledWith(expect.objectContaining({
    type: 'translate', context: { previousSegments: [], glossary: [{ source: '空港', target: '機場' }] }
  }), 'translate', expect.objectContaining({modelType:'hunyuan-mt-3'}), expect.any(AbortSignal), undefined)
  expect(failed).not.toHaveBeenCalled()
  await engine.dispose()
})

it('ignores a stale PLaMo page group after changing the browser engine', async () => {
  const sendRequest = vi.fn(async (_message: unknown) => '明天不會直播。')
  const pool = { acquire: vi.fn(), release: vi.fn(), sendRequest }
  const engine = new HunyuanMT3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  try {
    for (const webGroup of ['previous-page', undefined]) {
      await expect(engine.translate('明日は配信しません。', 'ja', 'zh', { previousSegments: [], webGroup }))
        .resolves.toBe('明天不會直播。')
    }
    expect(sendRequest).toHaveBeenCalledOnce()
    expect(sendRequest.mock.calls[0][0]).not.toHaveProperty('webGroup')
    expect(sendRequest.mock.calls[0][0]).not.toHaveProperty('context.webGroup')
  } finally { await engine.dispose() }
})

it('converts recognized spoken Cantonese to written Chinese only when requested', async () => {
  const pool = { acquire: vi.fn(), release: vi.fn(), sendRequest: vi.fn(async () => '我今天不去。') }
  const engine = new HunyuanMT3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const source = '我今日唔去。'
  expect(await engine.translate(source, 'zh', 'zh')).toBe(source)
  expect(pool.sendRequest).not.toHaveBeenCalled()
  expect(await engine.translate(source, 'zh', 'zh', {previousSegments: [], cantoneseToWrittenChinese: true})).toBe('我今天不去。')
  expect(pool.sendRequest).toHaveBeenCalledWith(expect.objectContaining({from: 'yue', to: 'zh'}), 'translate',
    expect.objectContaining({modelType:'hunyuan-mt-3'}), expect.any(AbortSignal), undefined)
  await engine.dispose()
})

it('clarifies kana volume checks in the model input and respects the personal glossary', async () => {
  const pool = { acquire: vi.fn(), release: vi.fn(), sendRequest: vi.fn(async () => '聲音太小請告訴我。') }
  const engine = new HunyuanMT3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const source = 'おとがちいさかったら教えてください。'
  try {
    await engine.translateIncremental(source, '', 'ja', 'zh')
    expect(pool.sendRequest).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: '音が小さかったら教えてください。' }),
      'translate', expect.any(Object), expect.any(AbortSignal), undefined)
    await engine.translate(source, 'ja', 'zh', { previousSegments: [],
      glossary: [{ source: 'おとがちいさかったら', target: '聲音太小' }] })
    expect(pool.sendRequest).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: source }), 'translate', expect.any(Object), expect.any(AbortSignal), undefined)
  } finally { await engine.dispose() }
})

it('answers complete volume checks locally unless the user supplied a matching term', async () => {
  const pool = { acquire: vi.fn(), release: vi.fn(), sendRequest: vi.fn(async () => '我的收音是不是太小了？') }
  const engine = new HunyuanMT3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  try {
    const source = 'マイクの音が小さくないですか。'
    expect(await engine.translate(source, 'ja', 'zh')).toBe('麥克風的聲音是不是太小了？')
    expect(pool.sendRequest).not.toHaveBeenCalled()
    expect(await engine.translate(source, 'ja', 'zh', {
      previousSegments: [], glossary: [{ source: 'マイクの音', target: '我的收音' }]
    })).toBe('我的收音是不是太小了？')
    expect(pool.sendRequest).toHaveBeenCalledOnce()
  } finally { await engine.dispose() }
})
