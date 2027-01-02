/** An interrupted engine is finished: it neither loads nor sends any more work. */
import { expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() } }))
vi.mock('../model-downloader', () => ({
  getGGUFDir: () => '/models', isGGUFDownloaded: () => true, downloadGGUF: vi.fn(async () => ''),
  HY_MT3_VARIANTS: { Q4_K_M: { filename: 'hy-mt3.gguf', url: 'https://example.invalid/hy-mt3.gguf' } },
  PLAMO_3_VARIANTS: { Q4_K_M: { filename: 'plamo-3.gguf', url: 'https://example.invalid/plamo-3.gguf' } }
}))

import { HunyuanMT3Translator } from './HunyuanMT3Translator'
import { buildHyMt3Prompt } from '../../main/hy-mt3-prompt'
import { HunyuanMT2Translator } from './HunyuanMT2Translator'
import { CaptionLoopError } from './caption-loop'
import { PLaMo3Translator } from './PLaMo3Translator'
import { WorkerTerminatedError, type WorkerPool } from '../../main/worker-pool'
import type { TranslateContext } from '../types'

it('rejects invalid local output before caching so the same spoken sentence can recover', async () => {
  for (const [to, bad, good] of [
    ['zh', '🎉', '明天沒有直播。'], ['en', '明天沒有直播。', 'No stream tomorrow.'],
    ['ko', 'Translation: 내일 방송이 없습니다.', '내일 방송이 없습니다.'],
    ['ar', '', 'لن يكون هناك بث غداً.'], ['nl', '🎉', 'Morgen is er geen livestream.'],
    ['pl', '🎉', 'Jutro nie będzie transmisji.']
  ] as const) {
    const {pool}=fakePool(), engine=new HunyuanMT2Translator({pool:pool as unknown as WorkerPool})
    await engine.initialize()
    pool.sendRequest.mockResolvedValueOnce(bad).mockResolvedValue(good)
    await expect(engine.translate('明日は配信を休みます。','ja',to)).rejects.toThrow()
    expect(await engine.translate('明日は配信を休みます。','ja',to)).toBe(good)
    expect(await engine.translate('明日は配信を休みます。','ja',to)).toBe(good)
    expect(pool.sendRequest).toHaveBeenCalledTimes(2)
    await engine.dispose()
  }
})

it('does not reuse invalid incremental, speculative or simultaneous translations as a final caption', async () => {
  const {pool}=fakePool(), engine=new HunyuanMT2Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize();pool.sendRequest.mockResolvedValue('🎉')
  const text='明日は配信を休みます。'
  await expect(engine.translateIncremental(text,'','ja','ko')).rejects.toThrow()
  await expect(engine.translateSSBD(text,'','ja','ko')).rejects.toThrow()
  await expect(engine.translateSimulMt(text,'','ja','ko',true)).rejects.toThrow()
  pool.sendRequest.mockResolvedValue('내일 방송이 없습니다.')
  expect(await engine.translate(text,'ja','ko')).toBe('내일 방송이 없습니다.')
  expect(pool.sendRequest).toHaveBeenCalledTimes(4)
  await engine.dispose()
})

it('retries a rejected PLaMo caption once without caption history', async () => {
  const {pool}=fakePool(), engine=new PLaMo3Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize()
  pool.sendRequest.mockResolvedValueOnce('🎉').mockResolvedValueOnce('明天沒有直播。')
  const history = [{ source: '今日も来てくれてありがとう。', translated: '謝謝大家今天也來。' }]
  expect(await engine.translate('明日は配信を休みます。', 'ja', 'zh', { previousSegments: history })).toBe('明天沒有直播。')
  const sent = pool.sendRequest.mock.calls.map(call => (call[0] as { context?: TranslateContext }).context?.previousSegments)
  expect(sent).toEqual([history, []])
  await engine.dispose()
})

it('does not repeat a rejected PLaMo request that had no caption history', async () => {
  const {pool}=fakePool(), engine=new PLaMo3Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize()
  pool.sendRequest.mockResolvedValueOnce('🎉')
  await expect(engine.translate('明日は配信を休みます。', 'ja', 'zh', { previousSegments: [] })).rejects.toThrow()
  expect(pool.sendRequest).toHaveBeenCalledOnce()
  await engine.dispose()
})

it('answers known English chat phrases in PLaMo while preserving glossary overrides and longer messages', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await expect(engine.translate('Good thur', 'en', 'zh')).resolves.toBe('星期四愉快！')
  await expect(engine.translate('That was soooo good!', 'en', 'zh')).resolves.toBe('剛剛太棒了！')
  expect(pool.acquire).not.toHaveBeenCalled()
  expect(pool.sendRequest).not.toHaveBeenCalled()

  await engine.initialize()
  const glossary = [{ source: 'thur', target: '瑟爾' }]
  pool.sendRequest.mockResolvedValueOnce('瑟爾，很好。').mockResolvedValueOnce('週四見！')
  await expect(engine.translate('Good thur', 'en', 'zh', { previousSegments: [], glossary })).resolves.toBe('瑟爾，很好。')
  await expect(engine.translate('See you on Thurs!', 'en', 'zh')).resolves.toBe('週四見！')
  expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({ context: { glossary } })
  expect(pool.sendRequest).toHaveBeenCalledTimes(2)
  await engine.dispose()
})

function fakePool() {
  const order: string[] = []
  const pool = {
    acquire: vi.fn(async () => {}),
    release: vi.fn(async () => {}),
    terminate: vi.fn(() => { order.push('terminate') }),
    review: vi.fn(async (_message: unknown, _options: unknown, _signal: AbortSignal) => ''),
    sendRequest: vi.fn((_message: unknown, _type: string, _options: unknown, signal?: AbortSignal, _onPartial?: (value:string)=>void) =>
      new Promise<string>((resolve, reject) => {
        signal?.addEventListener('abort', () => { order.push('abort'); reject(signal.reason) }, { once: true })
        if (!signal) resolve('')
      }))
  }
  return { pool, order }
}

it('keeps live page admission out of the model context, headings and cache key', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const text = 'The ferry is delayed.\nTickets are still valid.'
  const value = '渡輪誤點。\n船票仍然有效。'
  const context = { previousSegments: [], pagePrompt: true }
  pool.sendRequest.mockResolvedValue(value)
  expect(await engine.translate(text, 'en', 'zh', { ...context, rank: 0, livePagePair: true })).toBe(value)
  const packet = pool.sendRequest.mock.calls[0][0]
  expect(packet).toMatchObject({ text, rank: 0, pagePrompt: true, livePagePair: true, context: { previousSegments: [] } })
  expect(packet).not.toHaveProperty('webGroup')
  expect(packet).not.toHaveProperty('pageHeading')
  expect(packet).not.toHaveProperty('context.livePagePair')
  expect(packet).not.toHaveProperty('context.rank')
  expect(await engine.translate(text, 'en', 'zh', context)).toBe(value)
  expect(pool.sendRequest).toHaveBeenCalledOnce()
  await engine.dispose()
})

it('releases a retiring draft only once while PLaMo 3 still owns the shared worker', async () => {
  const { pool } = fakePool()
  const shared = pool as unknown as WorkerPool
  const draft = new HunyuanMT2Translator({ pool: shared, variant: '7B-Q4_K_M' })
  const caption = new PLaMo3Translator({ pool: shared })
  await draft.initialize()
  await caption.initialize()
  const released = Promise.withResolvers<void>()
  pool.release.mockReturnValueOnce(released.promise)
  const first = draft.dispose()
  const second = draft.dispose()
  expect(second).toBe(first)
  released.resolve()
  await Promise.all([first, second])
  expect(pool.acquire).toHaveBeenCalledTimes(2)
  expect(pool.release).toHaveBeenCalledOnce()
  expect(pool.terminate).not.toHaveBeenCalled()
  await caption.dispose()
  expect(pool.release).toHaveBeenCalledTimes(2)
})

it('waits for a retiring worker reference before reinitializing the same translator', async () => {
  const { pool } = fakePool()
  const draft = new HunyuanMT2Translator({ pool: pool as unknown as WorkerPool })
  await draft.initialize()
  const released = Promise.withResolvers<void>()
  pool.release.mockReturnValueOnce(released.promise)
  const retirement = draft.dispose()
  const restarted = draft.initialize()
  expect(pool.acquire).toHaveBeenCalledOnce()
  released.resolve()
  await Promise.all([retirement, restarted])
  expect(pool.acquire).toHaveBeenCalledTimes(2)
  await draft.dispose()
  expect(pool.release).toHaveBeenCalledTimes(2)
})

it('retires a secondary load before acquisition without killing a shared primary', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  const file = Promise.withResolvers<string>()
  vi.spyOn(engine, 'downloadModel').mockReturnValueOnce(file.promise)
  const pending = engine.initialize()
  engine.cancelPendingLoad()
  file.resolve('/models/plamo-3.gguf')
  await expect(pending).rejects.toThrow(/abort/i)
  await engine.dispose()
  expect(pool.acquire).not.toHaveBeenCalled()
  expect(pool.release).not.toHaveBeenCalled()
  expect(pool.terminate).not.toHaveBeenCalled()
})

it('does not acquire the worker after an interrupt that arrived before the load began', async () => {
  const { pool } = fakePool()
  const engine = new HunyuanMT2Translator({ variant: '7B-Q4_K_M', pool: pool as unknown as WorkerPool })
  engine.interrupt('Live captions started')
  await expect(engine.initialize()).rejects.toBeInstanceOf(WorkerTerminatedError)
  expect(pool.acquire).not.toHaveBeenCalled()
})

it('translates known greetings without a GPU call and preserves names in longer input', async () => {
  const { pool } = fakePool()
  const engine = new HunyuanMT2Translator({ pool: pool as unknown as WorkerPool })
  await expect(engine.translate('こんまほ', 'ja', 'zh')).resolves.toBe('你好！')
  await expect(engine.translate('おつかの～🐾', 'ja', 'zh')).resolves.toBe('辛苦了～🐾')
  expect(pool.acquire).not.toHaveBeenCalled()
  expect(pool.sendRequest).not.toHaveBeenCalled()
  await engine.initialize()
  pool.sendRequest.mockResolvedValueOnce('你好，[NAME0]今天要玩遊戲。')
  await expect(engine.translate('こんまほ、鹿乃まほろです。今日はゲームします。', 'ja', 'zh')).resolves.toBe('你好，鹿乃まほろ今天要玩遊戲。')
  expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({ text: 'こんにちは、[NAME0]です。今日はゲームします。' })
})

it('preserves a short personal name in both directions and restores safe partial captions', async () => {
  const {pool}=fakePool(), engine=new HunyuanMT2Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize()
  pool.sendRequest.mockImplementationOnce(async (_request, _type, _options, _signal, onPartial) => {
    onPartial?.('[NA'); onPartial?.('[NAME0]明天不會'); return '[NAME0]明天不會來。'
  })
  const partials:string[]=[]
  await expect(engine.translate('まほろちゃんは明日来ません。','ja','zh',{previousSegments:[],onPartial:t=>partials.push(t)})).resolves.toBe('まほろちゃん明天不會來。')
  expect(partials).toEqual(['まほろちゃん明天不會'])
  pool.sendRequest.mockResolvedValueOnce('[NAME0]、明日もまた来ます。')
  await expect(engine.translate('まほろ，我明天還會來。','zh','ja')).resolves.toBe('まほろ、明日もまた来ます。')
  pool.sendRequest.mockResolvedValueOnce('[NAME0]今天休息。')
  await expect(engine.translate('まほろは今日休みです。','ja','zh',{previousSegments:[],glossary:[{source:'まほろ',target:'真幌'}]})).resolves.toBe('真幌今天休息。')
})

it('keeps already-Chinese content and name-only messages out of the model', async () => {
  const {pool}=fakePool(), engine=new HunyuanMT2Translator({pool:pool as unknown as WorkerPool})
  for(const text of ['這是中文','まほろちゃん今天辛苦了','鹿乃まほろ','まほろ']) await expect(engine.translate(text,'ja','zh')).resolves.toBe(text)
  expect(pool.acquire).not.toHaveBeenCalled();expect(pool.sendRequest).not.toHaveBeenCalled()
})

it('preserves literal-only input across decoding modes without loading a model', async () => {
  const {pool}=fakePool(), engine=new HunyuanMT2Translator({pool:pool as unknown as WorkerPool})
  for (const text of ['🎉🎉', '7/14', 'https://example.invalid/live/123', '@viewer #123']) {
    for (const run of [
      ()=>engine.translate(text,'ja','zh'),
      ()=>engine.translate(text,'zh','ja'),
      ()=>engine.translateIncremental(text,'','ja','zh'),
      ()=>engine.translateSSBD(text,'','ja','zh'),
      ()=>engine.translateSimulMt(text,'','ja','zh',true)
    ]) await expect(run()).resolves.toBe(text)
  }
  expect(pool.acquire).not.toHaveBeenCalled(); expect(pool.sendRequest).not.toHaveBeenCalled()
  const cancelled=new AbortController(); cancelled.abort(new Error('Cancelled'))
  await expect(engine.translate('🎉','ja','zh',{previousSegments:[],signal:cancelled.signal})).rejects.toThrow('Cancelled')
  await engine.initialize(); pool.sendRequest.mockResolvedValueOnce('七月十四日')
  await expect(engine.translate('7/14','ja','zh',{previousSegments:[],glossary:[{source:'7/14',target:'七月十四日'}]})).resolves.toBe('七月十四日')
  expect(pool.sendRequest).toHaveBeenCalledTimes(1)
  engine.interrupt('Stopped')
  await expect(engine.translate('🎉','ja','zh')).rejects.toBeInstanceOf(WorkerTerminatedError)
})

it('skips already-target Korean, Russian, Arabic and Thai while respecting glossary overrides', async () => {
  const {pool}=fakePool(), engine=new HunyuanMT2Translator({pool:pool as unknown as WorkerPool})
  for(const [to,text] of [['ko','내일은 방송을 쉬겠습니다.'],['ru','Завтра трансляции не будет.'],['ar','لن يكون هناك بث غداً.'],['th','พรุ่งนี้ไม่มีการถ่ายทอดสด']] as const){
    await expect(engine.translate(text,'ja',to)).resolves.toBe(text)
    await expect(engine.translateIncremental(text,'','ja',to)).resolves.toBe(text)
    await expect(engine.translateSSBD(text,'','ja',to)).resolves.toBe(text)
    await expect(engine.translateSimulMt(text,'','ja',to,true)).resolves.toBe(text)
  }
  expect(pool.acquire).not.toHaveBeenCalled();expect(pool.sendRequest).not.toHaveBeenCalled()
  const cancelled=new AbortController();cancelled.abort(new Error('Cancelled'))
  await expect(engine.translate('안녕하세요','ja','ko',{previousSegments:[],signal:cancelled.signal})).rejects.toThrow('Cancelled')
  await engine.initialize();pool.sendRequest.mockResolvedValue('방송')
  await expect(engine.translate('방송','ja','ko',{previousSegments:[],glossary:[{source:'방송',target:'방송'}]})).resolves.toBe('방송')
  // Preserve-as-written glossary entries resolve exactly; ordinary explicit
  // replacements still reach the translator and are not blocked by the shortcut.
  await engine.translate('방송','ja','ko',{previousSegments:[],glossary:[{source:'방송',target:'라이브'}]})
  expect(pool.sendRequest).toHaveBeenCalledTimes(1)
})

it('rejects lost names and protects alternate decoding paths without leaking internal tokens', async () => {
  const {pool}=fakePool(), engine=new HunyuanMT2Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize()
  pool.sendRequest.mockResolvedValueOnce('真弘明天不來。')
  await expect(engine.translate('まほろは明日来ません。','ja','zh')).rejects.toThrow('遺漏人名')
  pool.sendRequest.mockResolvedValue('[NAME0]明天不來。')
  for(const run of [
    ()=>engine.translateIncremental('まほろは明日来ません。','','ja','zh'),
    ()=>engine.translateSSBD('まほろは明日来ません。','','ja','zh'),
    ()=>engine.translateSimulMt('まほろは明日来ません。','','ja','zh',true)
  ]) await expect(run()).resolves.toBe('まほろ明天不來。')
})

it('uses exact game names cheaply and forwards only applicable contextual terms', async () => {
  const {pool}=fakePool()
  const engine=new HunyuanMT2Translator({pool:pool as unknown as WorkerPool})
  await expect(engine.translate('ピカチュウ','ja','zh')).resolves.toBe('皮卡丘')
  await expect(engine.translate('皮卡丘','zh','ja')).resolves.toBe('ピカチュウ')
  expect(pool.sendRequest).not.toHaveBeenCalled()
  await engine.initialize()
  pool.sendRequest.mockResolvedValue('翻譯')
  await engine.translate('VALORANTでリコイル制御を練習','ja','zh')
  expect(pool.sendRequest.mock.calls.at(-1)?.[0]).toMatchObject({context:{glossary:[{source:'VALORANT',target:'特戰英豪'},{source:'リコイル制御',target:'壓槍'}]}})
  await engine.translate('皮卡丘','zh','ja',{previousSegments:[],glossary:[{source:'皮卡丘',target:'ピカちゃん'}]})
  expect(pool.sendRequest.mock.calls.at(-1)?.[0]).toMatchObject({context:{glossary:[{source:'皮卡丘',target:'ピカちゃん'}]}})
})

it('answers verified short Japanese without loading, queueing or starting model inference', async () => {
  const { pool } = fakePool()
  const engine = new HunyuanMT2Translator({ pool: pool as unknown as WorkerPool })
  await expect(engine.translate('本当に？', 'ja', 'zh')).resolves.toBe('真的？')
  await expect(engine.translate('明日は？', 'ja', 'zh')).resolves.toBe('明天呢？')
  await expect(engine.translate('ません。', 'ja', 'zh')).resolves.toBe('不……')
  expect(pool.acquire).not.toHaveBeenCalled()
  expect(pool.sendRequest).not.toHaveBeenCalled()
  const cancelled = new AbortController(); cancelled.abort(new Error('Cancelled'))
  await expect(engine.translate('本当に？', 'ja', 'zh', { previousSegments: [], signal: cancelled.signal })).rejects.toThrow('Cancelled')
  engine.interrupt('Stopped')
  await expect(engine.translate('本当に？', 'ja', 'zh')).rejects.toBeInstanceOf(WorkerTerminatedError)
})

it('uses an adjacent question for narrow incomplete replies without another model request', async () => {
  const {pool}=fakePool(), engine=new HunyuanMT2Translator({pool:pool as unknown as WorkerPool})
  await expect(engine.translate('まだです。','ja','zh',{previousSegments:[],sourceContext:'準備はできましたか？'})).resolves.toBe('還沒準備好。')
  await expect(engine.translate('還沒。','zh','ja',{previousSegments:[],sourceContext:'結束了嗎？'})).resolves.toBe('まだ終わっていません。')
  expect(pool.acquire).not.toHaveBeenCalled()
  expect(pool.sendRequest).not.toHaveBeenCalled()
  await engine.initialize();pool.sendRequest.mockResolvedValueOnce('自訂譯文')
  await expect(engine.translate('まだです。','ja','zh',{previousSegments:[],sourceContext:'準備はできましたか？',glossary:[{source:'まだ',target:'自訂'}]})).resolves.toBe('自訂譯文')
  expect(pool.sendRequest).toHaveBeenCalledOnce()
})

it('does not let the short path bypass user terminology, other languages or contextual full input', async () => {
  const { pool } = fakePool()
  const engine = new HunyuanMT2Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize(); pool.sendRequest.mockImplementation(async request => (request as {to:string}).to === 'en' ? 'Model translation' : '模型譯文')
  const glossary = [{ source: 'ありがとう', target: '感恩' }]
  const custom: TranslateContext = { previousSegments: [], glossary }
  for (const [text, from, to, context] of [
    ['ありがとうございます！', 'ja', 'zh', custom],
    ['本当に？', 'ja', 'en', undefined], ['真的嗎？', 'zh', 'ja', undefined],
    ['薬は飲みません。', 'ja', 'zh', undefined], ['大丈夫。', 'ja', 'zh', undefined],
    ['明日は何曜日？', 'ja', 'zh', undefined]
  ] as const) await expect(engine.translate(text, from, to, context)).resolves.toBe(to === 'en' ? 'Model translation' : '模型譯文')
  expect(pool.sendRequest).toHaveBeenCalledTimes(6)
  expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({ context: { glossary } })
})

it('respects custom terminology, cancellation and the reverse translation direction', async () => {
  const { pool } = fakePool()
  const engine = new HunyuanMT2Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  pool.sendRequest.mockResolvedValueOnce('自訂招呼')
  await engine.translate('こんまほ', 'ja', 'zh', { previousSegments: [], glossary: [{ source:'こんまほ',target:'自訂招呼' }] })
  expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({ text:'こんまほ' })
  pool.sendRequest.mockResolvedValueOnce('こんばんは')
  await engine.translate('晚上好', 'zh', 'ja')
  expect(pool.sendRequest.mock.calls[1][0]).toMatchObject({ text:'晚上好',from:'zh',to:'ja' })
  const cancelled = new AbortController(); cancelled.abort(new Error('Cancelled'))
  await expect(engine.translate('こんまほ','ja','zh',{signal:cancelled.signal,previousSegments:[]})).rejects.toThrow('Cancelled')
  engine.interrupt('Stopped')
  await expect(engine.translate('こんまほ','ja','zh')).rejects.toBeInstanceOf(WorkerTerminatedError)
})

it('passes an interruption signal to acquire, so an acquire still waiting in the pool gives up', async () => {
  const { pool } = fakePool()
  let seen: AbortSignal | undefined
  pool.acquire.mockImplementation(async (...args: unknown[]) => { seen = args[2] as AbortSignal })
  const engine = new HunyuanMT2Translator({ variant: '7B-Q4_K_M', pool: pool as unknown as WorkerPool })
  await engine.initialize()
  expect(seen?.aborted).toBe(false)
  engine.interrupt('Live captions started')
  expect(seen?.aborted).toBe(true)
})

it('fails work in progress as terminated and refuses new work after an interrupt', async () => {
  const { pool, order } = fakePool()
  const engine = new HunyuanMT2Translator({ variant: '7B-Q4_K_M', pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const caller = new AbortController()
  const running = engine.translate('你好', 'zh', 'ja', { signal: caller.signal, previousSegments: [] })
  engine.interrupt('Live captions started')
  await expect(running).rejects.toBeInstanceOf(WorkerTerminatedError)
  // The pool is stopped before in-flight work is told to abort.
  expect(order).toEqual(['terminate', 'abort'])
  await expect(engine.translate('再見', 'zh', 'ja')).rejects.toBeInstanceOf(WorkerTerminatedError)
  expect(pool.sendRequest).toHaveBeenCalledTimes(1)
  await engine.dispose()
  expect(pool.release).toHaveBeenCalledTimes(1)
})

it('reuses identical complete translations but isolates directions, register, terms and disposal', async () => {
  const {pool}=fakePool(), engine=new HunyuanMT2Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize();pool.sendRequest.mockImplementation(async request => (request as {to:string}).to === 'en' ? 'Complete translation' : '完整譯文')
  const text='今日はもう遊べません。'
  await engine.translate(text,'ja','zh')
  await engine.translate(text,'ja','zh')
  expect(pool.sendRequest).toHaveBeenCalledTimes(1)
  await engine.translate(text,'ja','en')
  await engine.translate(text,'ja','zh',{previousSegments:[],glossary:[{source:'遊べ',target:'遊玩'}]})
  await engine.translate('今天不能來','zh','ja',{previousSegments:[],writingStyle:'general'})
  await engine.translate('今天不能來','zh','ja',{previousSegments:[],writingStyle:'polite'})
  expect(pool.sendRequest).toHaveBeenCalledTimes(5)
  await engine.dispose();await engine.initialize();await engine.translate(text,'ja','zh')
  expect(pool.sendRequest).toHaveBeenCalledTimes(6)
  await engine.dispose()
})

it('snapshots terminology before queued inference, so later edits cannot poison the cached request', async () => {
  const {pool}=fakePool(),engine=new HunyuanMT2Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize();pool.sendRequest.mockResolvedValue('阿光')
  const context={previousSegments:[],glossary:[{source:'ひかり',target:'阿光'}]}
  const first=engine.translate('ひかりが来ました。','ja','zh',context)
  context.glossary[0].target='光'
  expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({context:{glossary:[{source:'ひかり',target:'阿光'}]}})
  await first;await engine.translate('ひかりが来ました。','ja','zh',context)
  expect(pool.sendRequest).toHaveBeenCalledTimes(2)
  await engine.dispose()
})

it('locks card abbreviations in sentences without changing a separate personal name', async () => {
 const {pool}=fakePool(), engine=new HunyuanMT2Translator({pool:pool as unknown as WorkerPool})
 await engine.initialize()
 pool.sendRequest.mockImplementation(async (message:any)=> {
  expect(message.text).toBe('ポチさんも[NAME0]が好きだよ')
  return '波奇也喜歡[NAME0]。'
 })
 expect(await engine.translate('ポチさんもポケカが好きだよ','ja','zh')).toBe('波奇也喜歡寶可夢卡。')
 await engine.dispose()
})
it('keeps a personal card-term override ahead of the built-in protected term', async () => {
 const {pool}=fakePool(), engine=new HunyuanMT2Translator({pool:pool as unknown as WorkerPool})
 await engine.initialize();pool.sendRequest.mockResolvedValue('喜歡[NAME0]。')
 await engine.translate('ポケカが好き','ja','zh',{previousSegments:[],glossary:[{source:'ポケカ',target:'自訂卡牌'}]})
 expect((pool.sendRequest.mock.calls[0][0] as any).text).toBe('[NAME0]が好き')
 await engine.dispose()
})

it('answers こん + a known name as a time-neutral hello and normalizes it before other targets', async () => {
  const { pool } = fakePool()
  const engine = new HunyuanMT2Translator({ pool: pool as unknown as WorkerPool })
  const glossary = [{ source: '星街すいせい', target: '星街彗星' }]
  await expect(engine.translate('こんすい～', 'ja', 'zh', { previousSegments: [], glossary })).resolves.toBe('你好～')
  await expect(engine.translate('こんマリ！', 'ja', 'zh')).resolves.toBe('你好!')
  expect(pool.sendRequest).not.toHaveBeenCalled()
  await engine.initialize()
  pool.sendRequest.mockResolvedValueOnce('Hi~ I came again today')
  await engine.translate('こんすい～今日も来たよ', 'ja', 'en', { previousSegments: [], glossary })
  expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({ text: 'こんにちは～今日も来たよ' })
  // Without the name, こんすい may be 昏睡 (a coma): it goes to the model as written.
  pool.sendRequest.mockResolvedValueOnce('昏睡')
  await engine.translate('こんすい', 'ja', 'zh')
  expect(pool.sendRequest.mock.calls[1][0]).toMatchObject({ text: 'こんすい' })
})

it('shares verified PFML3 results between caption modes while separating personal glossaries', async () => {
  const {pool} = fakePool(), engine = new PLaMo3Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize()
  const text = '明日は配信を休みます。'
  pool.sendRequest.mockResolvedValue('明天沒有直播。')
  await engine.translateIncremental(text, '', 'ja', 'zh')
  await engine.translateSSBD(text, '', 'ja', 'zh')
  await engine.translateSimulMt(text, '', 'ja', 'zh', true)
  expect(await engine.translate(text, 'ja', 'zh')).toBe('明天沒有直播。')
  expect(pool.sendRequest).toHaveBeenCalledOnce()
  await engine.translate(text, 'ja', 'zh', {previousSegments:[], glossary:[{source:'配信',target:'實況'}]})
  expect(pool.sendRequest).toHaveBeenCalledTimes(2)
  await engine.dispose()
})

const livePair = [{ source: '音が大きくなったよ。', translated: '聲音變大了。' }]
const spoken = '川を渡る前に橋の位置を確認しよう。'
const looped = '在河邊，找橋找橋找橋找橋。'
const recovered = '過河之前，先確認橋的位置。'

it('recovers a repeated live translation once, hiding the loop and caching only the repair', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const previews: string[] = []
  const glossary = [{ source: '小川', target: '小溪' }]
  const ctx = { previousSegments: livePair, glossary, onPartial: (s: string) => previews.push(s) }
  pool.sendRequest.mockImplementationOnce(async (_m, _t, _o, _s, partial) => {
    partial?.('在河邊，')
    partial?.(looped)
    return looped
  }).mockResolvedValueOnce(recovered)
  expect(await engine.translate(spoken, 'ja', 'zh', ctx)).toBe(recovered)
  expect(await engine.translate(spoken, 'ja', 'zh', ctx)).toBe(recovered)
  expect(previews).toEqual(['在河邊，'])
  expect(pool.sendRequest).toHaveBeenCalledTimes(2)
  expect(pool.sendRequest.mock.calls[1][0]).toMatchObject({ text: spoken, context: { previousSegments: [], glossary } })
  await engine.dispose()
})

it('preserves intentional repetition, laughter and repeated names in the source', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  for (const [source, value] of [
    ['早く、早く、早く、早く！', '快點快點快點快點！'],
    ['ユナ、ユナ、ユナ、ユナ、こっちだ！', '優奈優奈優奈優奈，這邊！'],
    ['この話、面白過ぎるよ。', '哈哈哈哈哈哈哈哈，太好笑了。'],
    ['走って走って！', '快跑快跑！']
  ]) {
    pool.sendRequest.mockResolvedValueOnce(value)
    expect(await engine.translate(source, 'ja', 'zh', { previousSegments: livePair })).toBe(value)
  }
  expect(pool.sendRequest).toHaveBeenCalledTimes(4)
  await engine.dispose()
})

it('does not repeat a decode when the place list has already suppressed caption examples', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const previousSegments = [{ source: '根室市や浜中町、', translated: '根室市與濱中町，' }]
  const current = '中標津町などで強い揺れを観測しました。'
  const valid = '在中標津町等地觀測到強烈搖晃。'
  pool.sendRequest.mockResolvedValueOnce('強烈搖晃強烈搖晃強烈搖晃強烈搖晃。').mockResolvedValueOnce(valid)
  try {
    await expect(engine.translate(current, 'ja', 'zh', { previousSegments })).rejects.toBeInstanceOf(CaptionLoopError)
    expect(pool.sendRequest).toHaveBeenCalledOnce()
    expect(await engine.translate(current, 'ja', 'zh', { previousSegments })).toBe(valid)
    expect(pool.sendRequest).toHaveBeenCalledTimes(2)
  } finally { await engine.dispose() }
})

it('does not enqueue a recovery behind another request or cache a busy failure', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  pool.sendRequest.mockResolvedValueOnce(looped).mockResolvedValueOnce(recovered)
  Object.assign(pool, { hasPendingRequests: true })
  await expect(engine.translate(spoken,'ja','zh',{previousSegments:livePair})).rejects.toThrow('Repeated translation')
  expect(pool.sendRequest).toHaveBeenCalledOnce()
  Object.assign(pool, { hasPendingRequests: false })
  expect(await engine.translate(spoken,'ja','zh',{previousSegments:livePair})).toBe(recovered)
  await engine.dispose()
})

it('does not retry an already slow first pass', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const now = vi.spyOn(performance, 'now').mockReturnValue(100)
  try {
    pool.sendRequest.mockImplementationOnce(async () => { now.mockReturnValue(1101); return looped })
    await expect(engine.translate(spoken,'ja','zh',{previousSegments:livePair})).rejects.toThrow('Repeated translation')
    expect(pool.sendRequest).toHaveBeenCalledOnce()
  } finally { now.mockRestore(); await engine.dispose() }
})

it('cancels the second pass and refuses a late success or preview', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const controller = new AbortController()
  const onPartial = vi.fn()
  pool.sendRequest.mockResolvedValueOnce(looped).mockImplementationOnce(async (_m,_t,_o,signal,partial) => {
    controller.abort(new Error('left session'))
    expect(signal?.aborted).toBe(true)
    partial?.(recovered)
    return recovered
  })
  await expect(engine.translate(spoken,'ja','zh',{previousSegments:livePair,signal:controller.signal,onPartial})).rejects.toThrow('left session')
  expect(onPartial).not.toHaveBeenCalled()
  pool.sendRequest.mockResolvedValueOnce(recovered)
  expect(await engine.translate(spoken,'ja','zh',{previousSegments:livePair})).toBe(recovered)
  expect(pool.sendRequest).toHaveBeenCalledTimes(3)
  await engine.dispose()
})

it('honors the bounded recovery deadline even when a worker resolves late', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const deadline = new AbortController()
  const timeout = vi.spyOn(AbortSignal,'timeout').mockReturnValue(deadline.signal)
  try {
    pool.sendRequest.mockResolvedValueOnce(looped).mockImplementationOnce(async () => {
      deadline.abort()
      return recovered
    })
    await expect(engine.translate(spoken,'ja','zh',{previousSegments:livePair})).rejects.toThrow('Caption recovery failed')
    expect(timeout).toHaveBeenCalledWith(800)
    expect(pool.sendRequest).toHaveBeenCalledTimes(2)
  } finally { timeout.mockRestore(); await engine.dispose() }
})

it('never nests a third attempt if the second pass still loops or fails validation', async () => {
  const { recoverFinalTranslation } = await import('../../pipeline/FinalTranslationRecovery')
  for (const bad of [looped,'🎉']) {
    const { pool } = fakePool()
    const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
    await engine.initialize()
    pool.sendRequest.mockResolvedValueOnce(looped).mockResolvedValueOnce(bad)
    await expect(recoverFinalTranslation(() => engine.translate(spoken,'ja','zh',{previousSegments:livePair}), () => true)).rejects.toThrow()
    expect(pool.sendRequest).toHaveBeenCalledTimes(2)
    await engine.dispose()
  }
})

for (const method of ['process', 'finalizeStreaming'] as const) {
  it.each(['busy', 'timeout', 'still-looping'])('keeps the next ' + method + ' cue local after %s recovery failure', async reason => {
    const { TranslationPipeline } = await import('../../pipeline/TranslationPipeline')
    const p = new TranslationPipeline()
    const { pool } = fakePool()
    const translator = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
    const other = vi.fn(() => { throw new Error('Unexpected engine switch') })
    const previous = livePair[0]
    let source = previous.source
    const stt = {
      id: 'test-ja', isOffline: true, name: 'isolated STT',
      async initialize() {}, async dispose() {},
      async processAudio() { return { text: source, language: 'ja' as const, isFinal: true, timestamp: Date.now() } }
    }
    const failures = vi.fn(), errors = vi.fn(), finals = vi.fn()
    p.on('translation-failed', failures).on('error', errors).on('result', finals)
    p.registerSTT(stt.id, () => stt)
    p.registerTranslator(translator.id, () => translator)
    p.registerTranslator('unused-cloud', other)
    await p.switchEngine({ mode: 'cascade', sttEngineId: stt.id, translatorEngineId: translator.id })
    p.setLanguageConfig('ja', 'zh')
    p.start()
    const deadline = new AbortController()
    const original = AbortSignal.timeout.bind(AbortSignal)
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms =>
      ms <= 800 && reason === 'timeout' ? deadline.signal : original(ms))
    const audio = new Float32Array(16000)
    const send = () => p[method](audio, 16000)
    try {
      pool.sendRequest.mockResolvedValueOnce(previous.translated)
      expect(await send()).toMatchObject({ translatedText: previous.translated })
      source = spoken
      pool.sendRequest.mockResolvedValueOnce(looped)
      if (reason === 'busy') Object.assign(pool, { hasPendingRequests: true })
      else if (reason === 'timeout') pool.sendRequest.mockImplementationOnce(async () => {
        deadline.abort()
        return recovered
      })
      else pool.sendRequest.mockResolvedValueOnce(looped)
      expect(await send()).toBeNull()
      expect(errors).toHaveBeenCalledOnce()
      expect(failures).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sourceText: spoken, translatedText: '' }))
      expect(finals).toHaveBeenCalledOnce()
      expect(pool.sendRequest).toHaveBeenCalledTimes(reason === 'busy' ? 2 : 3)
      Object.assign(pool, { hasPendingRequests: false })
      // Same input and history require a new inference. Neither cache may
      // retain the failure, and the failed line must never enter the history.
      pool.sendRequest.mockResolvedValueOnce(recovered)
      expect(await send()).toMatchObject({ translatedText: recovered })
      const sent = pool.sendRequest.mock.calls.at(-1)![0] as { context: TranslateContext }
      expect(sent.context.previousSegments).toEqual(livePair)
      source = '少しずつ明るくなってきました。'
      pool.sendRequest.mockResolvedValueOnce('天色漸漸亮了起來。')
      expect(await send()).toMatchObject({ translatedText: '天色漸漸亮了起來。' })
      expect(finals.mock.calls.map(([v]) => v.translatedText)).toEqual([
        previous.translated, recovered, '天色漸漸亮了起來。'
      ])
      expect(failures).toHaveBeenCalledOnce()
      expect(errors).toHaveBeenCalledOnce()
      expect(other).not.toHaveBeenCalled()
      // Session exports consume settled events only. Exercise all formatters.
      const { exportAsText, exportAsSRT, exportAsMarkdown } = await import('../../logger/SessionManager')
      const data = {
        metadata: { id: 'test', engineMode: 'cascade', startedAt: 0, entryCount: finals.mock.calls.length },
        entries: finals.mock.calls.map(([v]) => v)
      }
      for (const render of [exportAsText, exportAsSRT, exportAsMarkdown]) {
        const output = render(data)
        expect(output).not.toContain(looped)
        expect(output.split(recovered)).toHaveLength(2)
        expect(output).toContain('天色漸漸亮了起來。')
      }
    } finally {
      timeout.mockRestore()
      await p.dispose()
    }
  })
}

it('retries a PLaMo caption loop once without history', async () => {
  const {pool}=fakePool(), engine=new PLaMo3Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize()
  pool.sendRequest.mockResolvedValueOnce('緊追緊追緊追緊追').mockResolvedValueOnce('還在追。')
  const history = [{ source: 'あそこにいる。', translated: '就在那裡。' }]
  expect(await engine.translate('まだ追っている。', 'ja', 'zh', { previousSegments: history })).toBe('還在追。')
  expect(pool.sendRequest).toHaveBeenCalledTimes(2)
  await engine.dispose()
})

it.each(['plamo-3', 'hunyuan-mt-3'])('releases a cancelled cue before the shared load finishes (%s)', async id => {
  const Engine = id === 'plamo-3' ? PLaMo3Translator : HunyuanMT3Translator
  const {pool}=fakePool(), engine=new Engine({pool:pool as unknown as WorkerPool})
  let loaded!: () => void
  pool.acquire.mockImplementationOnce(() => new Promise<void>(resolve => { loaded = resolve }))
  pool.sendRequest.mockResolvedValue('明天不會下雨。')
  const failed = vi.fn()
  expect(engine.startDuringCapture(failed)).toBe(true)
  const abort = new AbortController()
  const stale = engine.translate('明日の午後は出かけます。','ja','zh',{signal:abort.signal,previousSegments:[]})
  const next = engine.translate('明日は雨が降りません。','ja','zh')
  await vi.waitFor(() => expect(pool.acquire).toHaveBeenCalledOnce())
  expect(pool.sendRequest).not.toHaveBeenCalled()
  abort.abort(new Error('cue replaced'))
  await expect(stale).rejects.toThrow('cue replaced')
  expect(pool.terminate).not.toHaveBeenCalled()
  expect(pool.release).not.toHaveBeenCalled()
  expect(pool.sendRequest).not.toHaveBeenCalled()
  loaded()
  await expect(next).resolves.toBe('明天不會下雨。')
  expect(pool.acquire).toHaveBeenCalledOnce()
  expect(pool.sendRequest).toHaveBeenCalledOnce()
  expect(failed).not.toHaveBeenCalled()
  await engine.dispose()
  expect(pool.release).toHaveBeenCalledOnce()
})

it('reports an unsuccessful local load and never issues model requests on failure', async () => {
  const {pool}=fakePool(), engine=new PLaMo3Translator({pool:pool as unknown as WorkerPool})
  pool.acquire.mockRejectedValueOnce(new Error('busy'))
  const failed = vi.fn()
  engine.startDuringCapture(failed)
  await expect(engine.translate('夜間の追跡は難しい。','ja','zh')).rejects.toThrow('busy')
  expect(failed).toHaveBeenCalledOnce()
  expect(pool.sendRequest).not.toHaveBeenCalled()
  await engine.dispose()
  expect(pool.release).not.toHaveBeenCalled()
})

it('recovers an untranslated scoring term without history and still validates the retry', async () => {
  const {pool}=fakePool(), engine=new PLaMo3Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize()
  const input='結構早いよな。やっぱキレボ取ってるなみんな。'
  pool.sendRequest.mockResolvedValueOnce('還挺快的，大家都拿了キレボ。').mockResolvedValueOnce('還挺快的，大家都拿了 [NAME0]。')
  await expect(engine.translate(input,'ja','zh')).resolves.toBe('還挺快的，大家都拿了擊殺分。')
  expect(pool.sendRequest.mock.calls[1][0]).toMatchObject({text:'結構早いよな。やっぱ[NAME0]取ってるなみんな。'})
  pool.sendRequest.mockResolvedValueOnce('大家都拿了キレポ。').mockResolvedValueOnce('大家都拿了[NAME0]ですね。')
  await expect(engine.translate('みんなキレポ取ってる','ja','zh')).rejects.toThrow('繁體中文')
  expect(pool.sendRequest).toHaveBeenCalledTimes(4)
  await engine.dispose()
})

it('rechecks an unrelated question that copied the previous answer',async()=>{
  const {pool}=fakePool(), engine=new PLaMo3Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize()
  const previousSegments=[{source:'これはまずいですよ！',translated:'這下糟了！'}]
  pool.sendRequest.mockResolvedValueOnce('這下糟了！').mockResolvedValueOnce('現在在哪裡？隊員是誰？')
  await expect(engine.translate('これどこ、メンバーは誰なの？','ja','zh',{previousSegments})).resolves.toBe('現在在哪裡？隊員是誰？')
  expect(pool.sendRequest.mock.calls[1][0]).toMatchObject({context:{previousSegments:[]}})
  await engine.dispose()
})

it('uses a confirmed combat cue for team terminology without touching a change of subject', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const previousSegments = [{ source: 'みんなキレボ取ってる', translated: '大家都拿了擊殺分' }]
  const team = 'やるしかないチームもいるから'
  pool.sendRequest.mockResolvedValue('有些球隊只能這樣做。')
  await expect(engine.translate(team, 'ja', 'zh', { previousSegments })).resolves.toBe('有些隊伍只能這樣做。')
  await expect(engine.translate('サッカーのチームもそうだ', 'ja', 'zh', { previousSegments })).resolves.toBe('有些球隊只能這樣做。')
  await expect(engine.translate(team, 'ja', 'zh')).resolves.toBe('有些球隊只能這樣做。')
  await engine.dispose()
})

it('retries an abnormally short comma-terminated first clause just once', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const previousSegments = [{source:'前に出るよ。', translated:'要往前了。'}]
  pool.sendRequest.mockResolvedValueOnce('右側，').mockResolvedValueOnce('右邊嗎？我先從左邊繞過去。')
  await expect(engine.translate('右側ですか？俺は先に左から回り込みます。', 'ja', 'zh', {previousSegments}))
    .resolves.toBe('右邊嗎？我先從左邊繞過去。')
  expect(pool.sendRequest).toHaveBeenCalledTimes(2)
  pool.sendRequest.mockResolvedValueOnce('往右走。')
  await engine.translate('右側ですか？俺は先に右から回り込みます。', 'ja', 'zh', {previousSegments})
  expect(pool.sendRequest).toHaveBeenCalledTimes(3)
  await engine.dispose()
})

it('normalizes kana volume checks for PLaMo without rewriting the source, history or personal terms', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const source = 'おとがちいさかったら教えてください。'
  const previousSegments = [{ source: '明日の朝は雨が降るかもしれません。', translated: '明天早上可能會下雨。' }]
  pool.sendRequest.mockResolvedValue('如果聲音太小請告訴我。')
  try {
    await engine.translate(source, 'ja', 'zh', { previousSegments })
    expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({ text: '音が小さかったら教えてください。', context: { previousSegments } })
    await engine.translate(source, 'ja', 'zh', { previousSegments, glossary: [{ source: 'おとがちいさかったら', target: '如果聲音太小' }] })
    expect(pool.sendRequest.mock.calls[1][0]).toMatchObject({ text: source })
  } finally { await engine.dispose() }
})

it('restores background music without marker gaps and honors personal terminology', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const source = 'Turn the background music down, please.'
  const onPartial = vi.fn()
  try {
    pool.sendRequest.mockImplementationOnce(async (message, _type, _options, _signal, partial) => {
      expect(message).toMatchObject({ text: 'Turn the [NAME0] down, please.' })
      partial?.('請把 [NAME0] 調低')
      return '請把 [NAME0] 調低。'
    })
    expect(await engine.translate(source, 'en', 'zh', { previousSegments: [], onPartial })).toBe('請把背景音樂調低。')
    expect(onPartial).toHaveBeenCalledWith('請把背景音樂調低')
    pool.sendRequest.mockResolvedValueOnce('請調低配樂。')
    expect(await engine.translate(source, 'en', 'zh', {
      previousSegments: [], glossary: [{ source: 'background music', target: '配樂' }]
    })).toBe('請調低配樂。')
    expect(pool.sendRequest.mock.calls[1][0]).toMatchObject({ text: source })
  } finally { await engine.dispose() }
})

it('isolates spoken Japanese normalization from web pages, personal terms and the request cache', async () => {
  const {pool}=fakePool(), engine=new PLaMo3Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize()
  const source = '間に合いましたってメール来た'
  const base = { previousSegments: [] }
  pool.sendRequest.mockResolvedValueOnce('有一封信說趕上了').mockResolvedValueOnce('收到郵件說趕上了')
    .mockResolvedValueOnce('收到信說趕上了')
  expect(await engine.translate(source, 'ja','zh', base)).toBe('有一封信說趕上了')
  expect(await engine.translate(source, 'ja','zh', { ...base, spokenCaption:true })).toBe('收到郵件說趕上了')
  expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({text:source})
  expect(pool.sendRequest.mock.calls[1][0]).toMatchObject({text:'「間に合いました」というメールが来た。'})
  expect((pool.sendRequest.mock.calls[1][0] as {context:TranslateContext}).context).not.toHaveProperty('spokenCaption')
  expect(await engine.translate(source, 'ja','zh', base)).toBe('有一封信說趕上了')
  await engine.translate(source, 'ja','zh', { ...base, spokenCaption:true, glossary:[{source:'メール',target:'信'}] })
  expect((pool.sendRequest.mock.calls[2][0] as {text:string}).text).not.toContain('という')
  await engine.dispose()
})

it('repairs only an unfinished spoken demonstrative and keeps the original when the second pass fails', async () => {
  const {pool}=fakePool(), engine=new PLaMo3Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize()
  const history = [{source:'明日の授業', translated:'明天的課'}]
  const options: TranslateContext = { previousSegments: history, spokenCaption: true }
  pool.sendRequest.mockResolvedValueOnce('下雨的時候常有那種').mockResolvedValueOnce('下雨時經常遇到那種情況。')
  expect(await engine.translate('雨が降ったときよくあれだよ','ja','zh',options)).toBe('下雨時經常遇到那種情況。')
  expect((pool.sendRequest.mock.calls[1][0] as {context: TranslateContext}).context.previousSegments).toEqual([])
  pool.sendRequest.mockResolvedValueOnce('看電影時經常有這種').mockRejectedValueOnce(Error('offline'))
  expect(await engine.translate('映画を見た時いつもこれだよ','ja','zh',options)).toBe('看電影時經常有這種')
  pool.sendRequest.mockResolvedValue('下雨的時候常有那種')
  await engine.translate('雨が降ったときよくあれだよ','ja','zh',{previousSegments:history})
  await engine.translate('学校に行く時時々あれですよ','ja','zh',{...options,glossary:[{source:'学校',target:'學校'}]})
  await engine.translate('今はこれから話します','ja','zh',options)
  expect(pool.sendRequest).toHaveBeenCalledTimes(7)
  await engine.dispose()
})

it('sends one complete preparatory request to local speech only and preserves the literal cache', async () => {
  const {pool} = fakePool(), engine = new PLaMo3Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize()
  const source = 'それを保存しておいて、まだ削除しないから。'
  const base = { previousSegments: [] }
  const voice = { ...base, spokenCaption: true as const }
  pool.sendRequest.mockResolvedValueOnce('請先存起來，暫時不刪除。')
    .mockResolvedValueOnce('先保存，還沒有刪除。')
    .mockResolvedValueOnce('先存檔，目前不刪除。')
  expect(await engine.translate(source, 'ja', 'zh', voice)).toBe('請先存起來，暫時不刪除。')
  expect(await engine.translate(source, 'ja', 'zh', base)).toBe('先保存，還沒有刪除。')
  await engine.translate(source, 'ja', 'zh', {...voice, glossary:[{source:'保存',target:'存檔'}]})
  expect(await engine.translate(source, 'ja', 'zh', voice)).toBe('請先存起來，暫時不刪除。')
  expect(pool.sendRequest).toHaveBeenCalledTimes(3)
  expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({text:'先にそれを保存しておいて。当面は削除しないから。'})
  expect(pool.sendRequest.mock.calls[1][0]).toMatchObject({text:source})
  expect((pool.sendRequest.mock.calls[2][0] as {text:string}).text).not.toContain('当面は')
  await engine.dispose()
})

it('looks at a finished page text again under the same rules, and remembers the better one', async () => {
  const {pool} = fakePool(), engine = new PLaMo3Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize()
  const page = { previousSegments: [], pagePrompt: true, webGroup: 'run' }, signal = new AbortController().signal
  const text = 'No stalls were damaged, but we closed an hour early.'
  // Nothing to look at before the text was translated.
  expect(await engine.review(text, 'en', 'zh', { signal })).toBe('')
  pool.sendRequest.mockResolvedValueOnce('沒有任何車輛受損，但我們提前一小時收工。')
  expect(await engine.translate(text, 'en', 'zh', page)).toBe('沒有任何車輛受損，但我們提前一小時收工。')
  expect(await engine.review(text, 'en', 'zh', { signal })).toBe('')
  // A review passes the same checks as a translation: an answer without Chinese changes nothing.
  pool.review.mockResolvedValueOnce('No stalls were damaged.')
  expect(await engine.review(text, 'en', 'zh', { signal })).toBe('')
  expect(await engine.translate(text, 'en', 'zh', page)).toBe('沒有任何車輛受損，但我們提前一小時收工。')
  const before = pool.review.mock.calls.length
  expect(await engine.review(text, 'en', 'zh', { signal, webGroup: 'other' })).toBe('')
  expect(pool.review).toHaveBeenCalledTimes(before)
  // A late, valid answer after cancellation cannot overwrite the cached translation.
  const turn = new AbortController(), late = Promise.withResolvers<string>()
  pool.review.mockReturnValueOnce(late.promise)
  const review = engine.review(text, 'en', 'zh', { signal: turn.signal })
  turn.abort()
  late.resolve('沒有任何攤位受損，但我們提前一小時收工。')
  expect(await review).toBe('')
  expect(await engine.translate(text, 'en', 'zh', page)).toBe('沒有任何車輛受損，但我們提前一小時收工。')
  pool.review.mockResolvedValueOnce('沒有任何攤位受損，但我們提前一小時收工。')
  expect(await engine.review(text, 'en', 'zh', { signal, webGroup: 'run' })).toBe('沒有任何攤位受損，但我們提前一小時收工。')
  expect(pool.review.mock.calls.at(-1)![0]).toEqual({ text, from: 'en', to: 'zh' })
  expect(await engine.translate(text, 'en', 'zh', page)).toBe('沒有任何攤位受損，但我們提前一小時收工。')
  expect(pool.sendRequest).toHaveBeenCalledTimes(1)
  // Another reference is another text. Captions and texts with the reader's own terms are not looked at.
  expect(await engine.review(text, 'en', 'zh', { signal, pageHeading: 'Other.' })).toBe('')
  pool.sendRequest.mockResolvedValue('明天在碼頭見。')
  await engine.translate('See you at the pier tomorrow.', 'en', 'zh', { previousSegments: [] })
  await engine.translate('Meet at the pier.', 'en', 'zh', { ...page, glossary: [{ source: 'pier', target: '碼頭' }] })
  const asked = pool.review.mock.calls.length
  expect(await engine.review('See you at the pier tomorrow.', 'en', 'zh', { signal })).toBe('')
  expect(await engine.review('Meet at the pier.', 'en', 'zh', { signal })).toBe('')
  expect(pool.review).toHaveBeenCalledTimes(asked)
  engine.clearTextHistory()
  expect(await engine.review(text, 'en', 'zh', { signal, webGroup: 'run' })).toBe('')
  expect(pool.review).toHaveBeenCalledTimes(asked)
  expect(pool.release).not.toHaveBeenCalled()
  await engine.dispose()
  expect(await engine.review(text, 'en', 'zh', { signal })).toBe('')
})

it('shares an exact translation across groups but only the current group can revise it', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const page = { previousSegments: [], pagePrompt: true, webGroup: 'A' }
  const signal = new AbortController().signal
  const source = 'No stalls were damaged, but we closed an hour early.'
  const initial = '沒有任何車輛受損，但我們提前一小時收工。'
  const better = '沒有任何攤位受損，但我們提前一小時收工。'
  pool.sendRequest.mockResolvedValue(initial)
  expect(await engine.translate(source, 'en', 'zh', page)).toBe(initial)
  const late = Promise.withResolvers<string>()
  pool.review.mockReturnValueOnce(late.promise)
  const old = engine.review(source, 'en', 'zh', { signal, webGroup: 'A' })
  const current = { ...page, webGroup: 'B' }
  expect(await engine.translate(source, 'en', 'zh', current)).toBe(initial)
  late.resolve(better)
  expect(await old).toBe('')
  for (const webGroup of ['A', '']) {
    expect(await engine.review(source, 'en', 'zh', { signal, webGroup })).toBe('')
  }
  expect(pool.review).toHaveBeenCalledOnce()
  expect(await engine.translate(source, 'en', 'zh', current)).toBe(initial)
  pool.review.mockResolvedValueOnce(better)
  expect(await engine.review(source, 'en', 'zh', { signal, webGroup: 'B' })).toBe(better)
  expect(await engine.translate(source, 'en', 'zh', current)).toBe(better)
  expect(pool.sendRequest).toHaveBeenCalledOnce()
  expect(pool.review).toHaveBeenCalledTimes(2)
  await engine.dispose()
})

it.each(['abort', 'supersede', 'dispose'])('a delayed review loses ownership after %s', async action => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const page = { previousSegments: [], pagePrompt: true, webGroup: 'run' }
  const text = 'No stalls were damaged, but we closed an hour early.'
  const first = '沒有任何攤位受損，但我們提前一小時收工。'
  pool.sendRequest.mockResolvedValue(first)
  expect(await engine.translate(text, 'en', 'zh', page)).toBe(first)
  const late = Promise.withResolvers<string>(), controller = new AbortController()
  pool.review.mockReturnValueOnce(late.promise)
  const pending = engine.review(text, 'en', 'zh', { signal: controller.signal })
  expect(pool.review).toHaveBeenCalledOnce()
  if (action === 'abort') controller.abort()
  if (action === 'supersede') await engine.translate(text, 'en', 'zh', { previousSegments: [], pagePrompt: true })
  if (action === 'dispose') await engine.dispose()
  late.resolve('較早的複核回覆。')
  expect(await pending).toBe('')
  if (action !== 'dispose') {
    expect(await engine.translate(text, 'en', 'zh', page)).toBe(first)
    expect(pool.sendRequest).toHaveBeenCalledTimes(action === 'abort' ? 1 : 2)
    await engine.dispose()
  }
})

it('separates explicit Cantonese from Mandarin and automatic zh captions in the Hy-MT3 cache', async () => {
  const { pool } = fakePool()
  const engine = new HunyuanMT3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const text = '聽日我會去圖書館。'
  pool.sendRequest.mockResolvedValueOnce('I will go to the library tomorrow.')
    .mockResolvedValue('Tomorrow I will visit the library.')
  for (const captionSource of ['zh', 'yue', 'auto', 'yue'] as const) {
    const output = await engine.translate(text, 'zh', 'en', { previousSegments: [], captionSource })
    expect(output).toBe(captionSource === 'yue'
      ? 'Tomorrow I will visit the library.' : 'I will go to the library tomorrow.')
  }
  expect(pool.sendRequest).toHaveBeenCalledTimes(2)
  expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({ from: 'zh', to: 'en' })
  expect(pool.sendRequest.mock.calls[1][0]).toMatchObject({ from: 'yue', to: 'en' })
  for (const [request] of pool.sendRequest.mock.calls) {
    expect((request as { context: TranslateContext }).context).not.toHaveProperty('captionSource')
  }
  await engine.dispose()
})

it('keeps the selected target and matched glossary in Cantonese Hy-MT3 prompts', async () => {
  const { pool } = fakePool()
  const engine = new HunyuanMT3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const text = '聽朝我哋喺碼頭等你。'
  for (const [to, language, term, output] of [
    ['en', 'English', 'pier', 'We will wait for you at the pier tomorrow morning.'],
    ['ja', 'Japanese', '桟橋', '明日の朝、桟橋で待っています。'],
    ['ko', 'Korean', '부두', '내일 아침 부두에서 기다릴게요.']
  ] as const) {
    const glossary = [{ source: '碼頭', target: term }]
    pool.sendRequest.mockResolvedValue(output)
    await engine.translate(text, 'zh', to, { previousSegments: [], captionSource: 'yue',
      glossary: [...glossary, { source: '雪山', target: 'unused' }] })
    const sent = pool.sendRequest.mock.calls.at(-1)![0] as {
      text: string; from: string; to: string; context: TranslateContext
    }
    expect(sent).toMatchObject({ from: 'yue', to, context: { glossary } })
    const prompt = buildHyMt3Prompt(sent.text, sent.from, sent.to, sent.context)
    expect(prompt).toContain('from Cantonese into ' + language)
    expect(prompt).toContain('碼頭 translates to ' + term)
    expect(prompt).not.toContain('unused')
  }
  await engine.dispose()
})

it('preserves the separate written-Chinese rewrite and ordinary same-language passthrough', async () => {
  for (const Engine of [HunyuanMT3Translator, PLaMo3Translator]) {
    const { pool } = fakePool()
    const engine = new Engine({ pool: pool as unknown as WorkerPool })
    await engine.initialize()
    const text = '我哋聽日先出發。'
    const context: TranslateContext = { previousSegments: [], captionSource: 'yue' }
    expect(await engine.translate(text, 'zh', 'zh', context)).toBe(text)
    expect(pool.sendRequest).not.toHaveBeenCalled()
    pool.sendRequest.mockResolvedValue('我們明天才出發。')
    await engine.translate(text, 'zh', 'zh', { ...context, cantoneseToWrittenChinese: true })
    expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({ from: 'yue', to: 'zh' })
    await engine.dispose()
  }
})

it('does not retag other models, non-Chinese recognition or a Cantonese target', async () => {
  for (const Engine of [PLaMo3Translator, HunyuanMT2Translator, HunyuanMT3Translator]) {
    const { pool } = fakePool()
    const engine = new Engine({ pool: pool as unknown as WorkerPool })
    await engine.initialize()
    const context: TranslateContext = { previousSegments: [], captionSource: 'yue' }
    if (engine.id !== 'hunyuan-mt-3') {
      pool.sendRequest.mockResolvedValue('We will meet at the station tomorrow.')
      await engine.translate('聽日我哋喺車站見。', 'zh', 'en', context)
      expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({ from: 'zh', to: 'en' })
    } else {
      pool.sendRequest.mockResolvedValueOnce('We will meet at the station tomorrow.')
      await engine.translate('明日駅で会いましょう。', 'ja', 'en', context)
      expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({ from: 'ja', to: 'en' })
      pool.sendRequest.mockResolvedValue('聽日我哋喺車站見。')
      await engine.translate('明天我們在車站見。', 'zh', 'yue', context)
      expect(pool.sendRequest.mock.calls[1][0]).toMatchObject({ from: 'zh', to: 'yue' })
    }
    await engine.dispose()
  }
})

it('keeps a direct Cantonese input out of the PLaMo source tag for other targets', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  pool.sendRequest.mockResolvedValue('I will call you tomorrow morning.')
  await engine.translate('聽朝我會打電話畀你。', 'yue', 'en')
  expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({ from: 'zh', to: 'en' })
  await engine.dispose()
})

it('keeps the Cantonese source for local incremental, SSBD and simultaneous captions', async () => {
  const { pool } = fakePool()
  const engine = new HunyuanMT3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const context: TranslateContext = { previousSegments: [], captionSource: 'yue' }
  pool.sendRequest.mockResolvedValue('We will meet at the station.')
  await engine.translateIncremental('我哋喺車站見。', '', 'zh', 'en', context)
  await engine.translateSSBD('喺車站見啦。', '', 'zh', 'en', context)
  await engine.translateSimulMt('大家喺車站見。', '', 'zh', 'en', true, context)
  expect(pool.sendRequest).toHaveBeenCalledTimes(3)
  for (const [request] of pool.sendRequest.mock.calls) {
    expect(request).toMatchObject({ type: 'translate', from: 'yue', to: 'en' })
  }
  await engine.dispose()
})

it('keeps the acquired reference balanced when a display disappears during startup', async () => {
  const {pool} = fakePool()
  const engine = new PLaMo3Translator({pool: pool as unknown as WorkerPool,
    onProgress: () => { throw Error('closed status view') }})
  vi.spyOn(engine, 'downloadModel').mockResolvedValue('/models/plamo-3.gguf')
  await engine.initialize()
  await engine.dispose()
  expect(pool.acquire).toHaveBeenCalledOnce()
  expect(pool.release).toHaveBeenCalledOnce()
})

it('balances an ordinary startup acquired after disposal without killing other clients', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  const gate = Promise.withResolvers<void>()
  pool.acquire.mockReturnValueOnce(gate.promise)
  const startup = expect(engine.initialize()).rejects.toThrow(/abort/i)
  await vi.waitFor(() => expect(pool.acquire).toHaveBeenCalledOnce())
  await engine.dispose()
  expect(pool.release).not.toHaveBeenCalled()
  gate.resolve()
  await startup
  await engine.dispose()
  expect(pool.release).toHaveBeenCalledOnce()
  expect(pool.terminate).not.toHaveBeenCalled()
})

it.each(['handoff', 'cancel'])('a cache hit cannot install a page review after %s', async action => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  const text = 'No stalls were damaged, but we closed an hour early.'
  const page = { previousSegments: [], pagePrompt: true, webGroup: 'first' }
  const first = '沒有任何攤位受損，但我們提前一小時收工。'
  pool.sendRequest.mockResolvedValue(first)
  await engine.translate(text, 'en', 'zh', page)
  const turn = new AbortController()
  const hit = engine.translate(text, 'en', 'zh', { ...page, webGroup: 'second', signal: turn.signal })
  if (action === 'handoff') engine.clearTextHistory()
  else turn.abort()
  await hit
  expect(pool.sendRequest).toHaveBeenCalledOnce()
  const signal = new AbortController().signal
  expect(await engine.review(text, 'en', 'zh', { signal, webGroup:'second' })).toBe('')
  expect(pool.review).not.toHaveBeenCalled()
  pool.review.mockResolvedValue(first)
  const kept = await engine.review(text, 'en', 'zh', { signal, webGroup:'first' })
  expect(kept).toBe(action === 'handoff' ? '' : first)
  await engine.dispose()
})

it('rewrites direct Cantonese even when shared characters look like written Chinese', async () => {
  for (const Engine of [HunyuanMT3Translator, PLaMo3Translator]) {
    const { pool } = fakePool()
    const engine = new Engine({ pool: pool as unknown as WorkerPool })
    await engine.initialize()
    try {
      const source = '我已經食咗飯喇。'
      pool.sendRequest.mockResolvedValue('我已經吃過飯了。')
      expect(await engine.translate(source, 'zh', 'zh')).toBe(source)
      expect(pool.sendRequest).not.toHaveBeenCalled()
      expect(await engine.translate(source, 'yue', 'zh')).toBe('我已經吃過飯了。')
      expect(pool.sendRequest).toHaveBeenCalledOnce()
      expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({ from: 'yue', to: 'zh' })
    } finally { await engine.dispose() }
  }
})

it('uses the existing translation checks for a resident retry without another nested decode', async () => {
  const { pool } = fakePool()
  const resident = vi.fn().mockResolvedValueOnce('🎉').mockResolvedValue('渡輪明天會出發。')
  const ready = vi.fn(() => true)
  Object.assign(pool, { idleFor: ready, sendResidentTranslation: resident })
  const engine = new PLaMo3Translator({pool:pool as unknown as WorkerPool})
  const text = 'フェリーは明日出発します。'
  const prior = [{source:'何が来ますか。',translated:'什麼會來？'}]
  const partial = vi.fn()
  const context = {previousSegments:prior,residentRetry:true as const,onPartial:partial}
  expect(engine.canRetryFromMemory()).toBe(false)
  await engine.initialize()
  try {
    expect(engine.canRetryFromMemory()).toBe(true)
    await expect(engine.translate(text,'ja','zh',context)).rejects.toMatchObject({name:'TranslationValidationError'})
    expect(resident).toHaveBeenCalledOnce()
    expect(await engine.translate(text,'ja','zh',context)).toBe('渡輪明天會出發。')
    expect(resident).toHaveBeenCalledTimes(2)
    expect(resident.mock.calls[0]![0].context).toHaveProperty('previousSegments', prior)
    expect(resident.mock.calls[0]![0].context).not.toHaveProperty('residentRetry')
    expect(resident.mock.calls[0]![0].context).not.toHaveProperty('onPartial')
    expect(partial).not.toHaveBeenCalled()
    ready.mockReturnValue(false)
    await expect(engine.translate('今から出ます。','ja','zh',context)).rejects.toThrow('no longer available')
    expect(pool.sendRequest).not.toHaveBeenCalled()
    expect(pool.acquire).toHaveBeenCalledOnce()
  } finally { await engine.dispose() }
  expect(engine.canRetryFromMemory()).toBe(false)
})

it('keeps a resident retry out of a normal caller’s translation cache', async () => {
  const {pool} = fakePool()
  pool.sendRequest.mockResolvedValue('明天有渡輪出發。')
  const resident = vi.fn().mockResolvedValue('渡輪明天會出發。')
  Object.assign(pool, { idleFor: () => true, sendResidentTranslation: resident })
  const engine = new PLaMo3Translator({pool: pool as unknown as WorkerPool})
  const text = 'フェリーは明日出発します。'
  await engine.initialize()
  try {
    expect(await engine.translate(text,'ja','zh',{previousSegments:[], residentRetry:true})).toBe('渡輪明天會出發。')
    expect(await engine.translate(text,'ja','zh',{previousSegments:[]})).toBe('明天有渡輪出發。')
    expect(resident).toHaveBeenCalledOnce()
    expect(pool.sendRequest).toHaveBeenCalledOnce()
  } finally { await engine.dispose() }
})

it.each(['ready','busy','terms','standalone'])('saves the existing retry for the actual source dialect only when available (%s)', async mode => {
  const {pool}=fakePool()
  const check=vi.fn(()=>mode==='ready'||mode==='terms')
  pool.sendRequest.mockResolvedValueOnce('🎉').mockResolvedValue('A boat will arrive.')
  const engine=new PLaMo3Translator({pool:pool as unknown as WorkerPool})
  await engine.initialize()
  const prior=[{source:'今日出發。',translated:'We leave today.'}]
  const context={previousSegments:prior,captionSource:'yue' as const,
    ...(mode==='terms' && {glossary:[{source:'船',target:'boat'}]}),
    ...(mode!=='standalone' && {canRetryDialect:check})}
  try {
    const task=engine.translate('明天有船到。','zh','en',context)
    if (mode==='ready') {
      await expect(task).rejects.toMatchObject({name:'TranslationValidationError'})
      expect(pool.sendRequest).toHaveBeenCalledOnce()
    } else {
      expect(await task).toContain('boat')
      expect(pool.sendRequest).toHaveBeenCalledTimes(2)
      expect(pool.sendRequest.mock.calls[1]![0]).toMatchObject({context:{previousSegments:[]}})
    }
    expect(pool.sendRequest.mock.calls[0]![0]).not.toHaveProperty('context.canRetryDialect')
    expect(check).toHaveBeenCalledTimes(['ready','busy'].includes(mode) ? 1 : 0)
  } finally { await engine.dispose() }
})
