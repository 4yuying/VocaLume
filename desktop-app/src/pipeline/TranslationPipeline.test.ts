import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { TranslationPipeline } from './TranslationPipeline'
import { RecognitionBoundary } from './RecognitionBoundary'
import { GERProcessor } from './GERProcessor'
import { HybridTranslator } from '../engines/translator/HybridTranslator'
import type {
  STTEngine,
  STTResult,
  TranslatorEngine,
  E2ETranslationEngine,
  E2EStreamingSession,
  E2EStreamingSink,
  E2EStreamingStartOptions,
  E2EStreamingStopOptions,
  TranslationResult
} from '../engines/types'

// GERProcessor transitively imports the Electron-backed worker pool; stub it so the
// pipeline can be exercised in a plain Node test environment. GER stays disabled here.
vi.mock('../main/worker-pool', () => ({
  workerPool: { isAlive: false, sendRequest: vi.fn() }
}))

function makeResult(source: string, translated: string): TranslationResult {
  return {
    sourceText: source,
    translatedText: translated,
    sourceLanguage: 'en',
    targetLanguage: 'ja',
    timestamp: Date.now()
  }
}

class MockStreamingSession implements E2EStreamingSession {
  sink: E2EStreamingSink | null = null
  signal: AbortSignal | null = null
  started = false
  stopped = false
  flushed = 0
  stopFlush: boolean | undefined = undefined

  async start(opts: E2EStreamingStartOptions): Promise<void> {
    this.sink = opts.sink
    this.signal = opts.signal
    this.started = true
  }

  async pushAudio(): Promise<void> {
    // Mock: no automatic emission — the test drives sink output explicitly.
  }

  async flushSegment(): Promise<void> {
    this.flushed++
  }

  async stop(opts?: E2EStreamingStopOptions): Promise<void> {
    this.stopped = true
    this.stopFlush = opts?.flush
  }
}

class MockE2EStreamingEngine implements E2ETranslationEngine {
  readonly isOffline = true
  session = new MockStreamingSession()
  disposed = false

  constructor(readonly id: string, readonly name = id) {}

  async initialize(): Promise<void> {}
  async processAudio(): Promise<TranslationResult | null> {
    return null
  }
  createStreamingSession(): E2EStreamingSession {
    return this.session
  }
  async dispose(): Promise<void> {
    this.disposed = true
  }
}

class MockSTT implements STTEngine {
  readonly isOffline = true
  constructor(
    readonly id: string,
    private readonly result: STTResult | null,
    readonly name = id
  ) {}
  async initialize(): Promise<void> {}
  async processAudio(..._args: Parameters<STTEngine['processAudio']>): Promise<STTResult | null> {
    return this.result
  }
  async dispose(): Promise<void> {}
}

class MockTranslator implements TranslatorEngine {
  readonly isOffline = true
  translateCalls: string[] = []
  pending: { resolve: (value: string) => void } | null = null

  constructor(
    readonly id: string,
    private readonly mode: 'immediate' | 'deferred' = 'immediate',
    readonly name = id
  ) {}

  async initialize(): Promise<void> {}

  async translate(text: string): Promise<string> {
    this.translateCalls.push(text)
    if (this.mode === 'deferred') {
      return new Promise<string>((resolve) => {
        this.pending = { resolve }
      })
    }
    return `T(${text})`
  }

  async dispose(): Promise<void> {}
}

it.each([false, true])('cannot revive a stopped recognizer during delayed recovery (restart=%s)', async restart => {
  vi.useFakeTimers()
  const p = new TranslationPipeline()
  try {
    p.on('error', () => {})
    const old = new MockSTT('old', null)
    old.processAudio = vi.fn(async () => { throw new Error('worker failed') })
    const first = vi.fn(() => old)
    const next = vi.fn(() => new MockSTT('next', null))
    p.registerSTT('old', first)
    p.registerSTT('next', next)
    p.registerTranslator('mock', () => new MockTranslator('mock'))
    await p.switchEngine({ mode: 'cascade', sttEngineId: 'old', translatorEngineId: 'mock' })
    p.start()
    for (let i = 0; i < 3; i++) await p.process(new Float32Array(16000), 16000)
    expect(p.state).toBe('recovering')
    await p.stop()
    if (restart) {
      await p.switchEngine({ mode: 'cascade', sttEngineId: 'next', translatorEngineId: 'mock' })
      p.start()
    }
    await vi.advanceTimersByTimeAsync(1100)
    expect(first).toHaveBeenCalledOnce()
    expect(next).toHaveBeenCalledTimes(restart ? 1 : 0)
    expect(p.running).toBe(restart)
  } finally {
    await p.dispose()
    vi.useRealTimers()
  }
})

it('cancels only the file-owned recognizer while it is decoding a segment', async () => {
  const p = new TranslationPipeline()
  const stt = new MockSTT('file-stt', null)
  const translator = new MockTranslator('file-translator')
  const entered = Promise.withResolvers<void>()
  const recognition = Promise.withResolvers<STTResult | null>()
  stt.processAudio = vi.fn(() => { entered.resolve(); return recognition.promise })
  stt.dispose = vi.fn(async () => { recognition.resolve(null) })
  p.registerSTT(stt.id, () => stt)
  p.registerTranslator(translator.id, () => translator)
  await p.switchEngine({ mode: 'cascade', sttEngineId: stt.id, translatorEngineId: translator.id })
  p.start()
  const controller = new AbortController()
  const work = p.process(new Float32Array(16_000), 16_000, {
    signal: controller.signal, publish: () => true,
    prepareSource: recognized => recognized.text, onTranslationFailure: vi.fn()
  })
  try {
    await entered.promise
    controller.abort()
    expect(await work).toBeNull()
    expect(stt.dispose).toHaveBeenCalledOnce()
    expect(translator.translateCalls).toHaveLength(0)
  } finally { await p.dispose() }
  expect(stt.dispose).toHaveBeenCalledOnce()
})

it.each([
  ['qasr', 'speech-qwen3', 'yue'], ['sense', 'sensevoice-sherpa', 'zh'], ['turbo', 'whisper-local', 'zh']
] as const)('uses the recognizer language for Cantonese boundaries with %s', async (selectedSpeech, id, language) => {
  const p = new TranslationPipeline()
  const boundary = vi.spyOn(RecognitionBoundary.prototype, 'prepare')
  try {
    const stt = new MockSTT(id, { text: '聽日見。', language, timestamp: 1, isFinal: true })
    p.registerSTT(id, () => stt)
    p.registerTranslator('hunyuan-mt-3', () => new MockTranslator('hunyuan-mt-3'))
    p.setLanguageConfig('yue', 'en')
    await p.switchEngine({ mode: 'cascade', selectedSpeech, sttEngineId: id, translatorEngineId: 'hunyuan-mt-3' })
    p.start()
    const result = await p.finalizeStreaming(new Float32Array(16000).fill(.1), 16000)
    expect(result?.sourceLanguage).toBe(language)
    expect(boundary.mock.calls.at(-1)?.[3]).toBe(language)
  } finally {
    boundary.mockRestore()
    await p.dispose()
  }
})

it('guides captions only for Japanese speech on an engine with word times', async () => {
  const pipeline = new TranslationPipeline()
  const timed = Object.assign(new MockSTT('timed', null), { recognizeWords: async () => null })
  pipeline.registerSTT('timed', () => timed)
  pipeline.registerSTT('plain', () => new MockSTT('plain', null))
  pipeline.registerTranslator('translator', () => new MockTranslator('translator'))
  const start = async (sttEngineId: string, source: 'ja' | 'en' | 'auto'): Promise<boolean> => {
    await pipeline.switchEngine({ mode: 'cascade', sttEngineId, translatorEngineId: 'translator' })
    pipeline.setLanguageConfig(source, 'zh')
    return pipeline.guidesCaptions
  }
  try {
    expect(pipeline.guidesCaptions).toBe(false)
    expect(await start('timed', 'ja')).toBe(true)
    expect(await start('timed', 'en')).toBe(false)
    expect(await start('timed', 'auto')).toBe(false)
    expect(await start('plain', 'ja')).toBe(false)
  } finally { await pipeline.dispose() }
})

it('passes a file cancellation to the active translator without publishing or retrying', async () => {
  const p = new TranslationPipeline()
  const stt = new MockSTT('file-stt', { text: '明日から始まります。', language: 'ja', timestamp: 1, isFinal: true })
  const entered = Promise.withResolvers<AbortSignal | undefined>()
  const translator: TranslatorEngine = {
    id: 'file-translator', name: 'file-translator', isOffline: true,
    initialize: async () => {}, dispose: async () => {},
    translate: vi.fn(async (_text, _from, _to, context) => {
      const signal = context?.signal
      entered.resolve(signal)
      if (!signal) return '未取消'
      return new Promise<string>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    })
  }
  p.registerSTT(stt.id, () => stt)
  p.registerTranslator(translator.id, () => translator)
  await p.switchEngine({ mode: 'cascade', sttEngineId: stt.id, translatorEngineId: translator.id })
  p.setLanguageConfig('ja', 'zh')
  p.start()
  const controller = new AbortController()
  const emitted = vi.fn(), failed = vi.fn()
  p.on('result', emitted)
  const work = p.process(new Float32Array(16_000), 16_000, {
    signal: controller.signal, publish: () => true,
    prepareSource: recognized => recognized.text, onTranslationFailure: failed
  })
  try {
    const signal = await entered.promise
    controller.abort()
    expect(signal).toBe(controller.signal)
    expect(await work).toBeNull()
    expect(translator.translate).toHaveBeenCalledOnce()
    expect(emitted).not.toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
  } finally { await p.dispose() }
})

it('keeps already-Chinese recognition in the selected Chinese target for whole and streaming audio', async () => {
  const p=new TranslationPipeline(), text='今天直播辛苦了。'
  const stt=new MockSTT('zh-stt',{text,language:'zh',timestamp:Date.now(),isFinal:true})
  const translator=new MockTranslator('hunyuan-mt-15')
  p.registerSTT(stt.id,()=>stt);p.registerTranslator(translator.id,()=>translator)
  await p.switchEngine({mode:'cascade',sttEngineId:stt.id,translatorEngineId:translator.id})
  p.setLanguageConfig('ja','zh');p.start()
  try {
    const audio=new Float32Array(16000)
    expect(await p.process(audio,16000)).toMatchObject({sourceText:text,translatedText:text,targetLanguage:'zh'})
    expect(await p.finalizeStreaming(audio,16000)).toMatchObject({sourceText:text,translatedText:text,targetLanguage:'zh'})
    expect(translator.translateCalls).toEqual([])
  } finally {await p.dispose()}
})

it.each(['process', 'finalizeStreaming'] as const)('does not let a pass-through in %s displace the next exact draft', async method => {
  const p = new TranslationPipeline()
  const stt = new MockSTT('speech', { text: 'They are ready', language: 'en', timestamp: 2, isFinal: true })
  vi.spyOn(stt, 'processAudio').mockResolvedValueOnce({ text: '今天開會。', language: 'zh', timestamp: 1, isFinal: true })
  const translator: TranslatorEngine = new MockTranslator('gemini-translate')
  const translate = vi.spyOn(translator, 'translate').mockResolvedValue('他們準備好了。')
  p.registerSTT(stt.id, () => stt)
  p.registerTranslator(translator.id, () => translator)
  const audio = new Float32Array(16000).fill(.1)
  try {
    p.setLanguageConfig('auto', 'zh')
    await p.switchEngine({ mode: 'cascade', sttEngineId: stt.id, translatorEngineId: translator.id })
    p.start()
    expect((await p[method](new Float32Array(16000).fill(.2), 16000))?.translatedText).toBe('今天開會。')
    expect(translate).not.toHaveBeenCalled()
    await p.processStreaming(audio, 16000)
    await vi.waitFor(() => expect(translate).toHaveBeenCalledOnce())
    expect((await p.finalizeStreaming(audio, 16000))?.translatedText).toBe('他們準備好了。')
    expect(translate).toHaveBeenCalledOnce()
  } finally { await p.dispose() }
})

it.each(['process', 'finalizeStreaming'] as const)('retries an empty Cantonese rewrite once in %s', async method => {
  const p = new TranslationPipeline()
  const text = '我哋聽日見。'
  const stt = new MockSTT('sensevoice-sherpa', { text, language: 'zh', timestamp: 1, isFinal: true })
  const recognize = vi.spyOn(stt, 'processAudio')
  const translator: TranslatorEngine = new MockTranslator('hunyuan-mt-3')
  const translate = vi.spyOn(translator, 'translate').mockResolvedValueOnce(' ').mockResolvedValue('我們明天見。')
  p.registerSTT(stt.id, () => stt)
  p.registerTranslator(translator.id, () => translator)
  try {
    p.setLanguageConfig('yue', 'zh')
    await p.switchEngine({ mode: 'cascade', selectedSpeech: 'sense', sttEngineId: stt.id, translatorEngineId: translator.id })
    p.start()
    expect(await p[method](new Float32Array(16000).fill(.1), 16000)).toMatchObject({
      sourceText: text, translatedText: '我們明天見。', targetLanguage: 'zh'
    })
    expect(recognize).toHaveBeenCalledOnce()
    expect(translate).toHaveBeenCalledTimes(2)
    expect(translate).toHaveBeenLastCalledWith(text, 'zh', 'zh', expect.objectContaining({ cantoneseToWrittenChinese: true }))
  } finally { await p.dispose() }
})

it('recovers a failed spoken translation without repeating recognition or losing the source sentence', async () => {
  for (const [from,to,text,translated] of [
    ['ja','zh','明日は配信を休みます。','明天沒有直播。'],
    ['ko','en','내일 방송이 없습니다.','No stream tomorrow.'],
    ['zh','ja','明天沒有直播。','明日は配信がありません。'],
    ['en','ar','No stream tomorrow.','لن يكون هناك بث غداً.']
  ] as const) {
    const p=new TranslationPipeline(), source=vi.fn()
    const stt=new MockSTT('retry-stt',{text,language:from,timestamp:Date.now(),isFinal:true})
    const recognize=vi.spyOn(stt,'processAudio')
    const translator=new MockTranslator('hunyuan-mt-15')
    const translate=vi.spyOn(translator,'translate')
      .mockRejectedValueOnce(Object.assign(new Error('Invalid translation'),{name:'TranslationValidationError'}))
      .mockResolvedValue(translated)
    p.registerSTT(stt.id,()=>stt);p.registerTranslator(translator.id,()=>translator)
    await p.switchEngine({mode:'cascade',sttEngineId:stt.id,translatorEngineId:translator.id})
    p.setLanguageConfig(from,to);p.on('source-result',source);p.start()
    try {
      const audio=new Float32Array(16000)
      expect(await p.finalizeStreaming(audio,16000)).toMatchObject({sourceText:text,translatedText:translated,targetLanguage:to})
      expect(recognize).toHaveBeenCalledOnce()
      expect(source).toHaveBeenCalledExactlyOnceWith(text)
      expect(translate).toHaveBeenCalledTimes(2)
      expect(await p.finalizeStreaming(audio,16000)).toMatchObject({translatedText:translated})
      expect(translate).toHaveBeenCalledTimes(2)
    } finally {await p.dispose()}
  }
})

it.each(['process', 'finalizeStreaming'] as const)('reports a source-only failure and recovers the next %s cue', async (method) => {
  const pipeline = new TranslationPipeline()
  const text = '明日の配信を楽しみにしています。'
  const stt = new MockSTT('retry-stt', {text, language: 'ja', timestamp: Date.now(), isFinal: true})
  const recognize = vi.spyOn(stt, 'processAudio')
  const translator = new MockTranslator('hunyuan-mt-15')
  const translate = vi.spyOn(translator, 'translate')
    .mockResolvedValueOnce('')
    .mockResolvedValueOnce('  ')
    .mockRejectedValueOnce(Object.assign(new Error('Worker replaced'), {name: 'WorkerTerminatedError'}))
    .mockResolvedValueOnce('期待明天的直播。')
  const error = vi.fn(), failure = vi.fn(), completed = vi.fn()
  pipeline.on('error', error).on('translation-failed', failure).on('result', completed)
  pipeline.registerSTT(stt.id, () => stt)
  pipeline.registerTranslator(translator.id, () => translator)
  await pipeline.switchEngine({mode: 'cascade', sttEngineId: stt.id, translatorEngineId: translator.id})
  pipeline.setLanguageConfig('ja', 'zh')
  pipeline.start()
  try {
    const audio = new Float32Array(16000)
    expect(await pipeline[method](audio, 16000)).toBeNull()
    expect(recognize).toHaveBeenCalledOnce()
    expect(translate).toHaveBeenCalledTimes(2)
    expect(error).toHaveBeenCalledOnce()
    expect(failure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({sourceText: text, translatedText: ''}))
    expect(completed).not.toHaveBeenCalled()

    expect(await pipeline[method](audio, 16000)).toMatchObject({sourceText: text, translatedText: '期待明天的直播。'})
    expect(recognize).toHaveBeenCalledTimes(2)
    expect(translate).toHaveBeenCalledTimes(4)
    expect(failure).toHaveBeenCalledOnce()
    expect(completed).toHaveBeenCalledOnce()
  } finally {
    await pipeline.dispose()
  }
})

it('keys repeated Japanese suffix translations by the recovered source and clears context on reconfiguration', async () => {
  const p=new TranslationPipeline()
  let source='魚が逃げて。'
  const stt=new MockSTT('context-stt',null)
  stt.processAudio=async()=>({text:source,language:'ja',timestamp:Date.now(),isFinal:true})
  const translator=new MockTranslator('hunyuan-mt-15')
  p.registerSTT(stt.id,()=>stt);p.registerTranslator(translator.id,()=>translator)
  await p.switchEngine({mode:'cascade',sttEngineId:stt.id,translatorEngineId:translator.id})
  p.setLanguageConfig('ja','zh');p.start()
  const audio=new Float32Array(16000)
  const final=async(text:string)=>{source=text;return p.finalizeStreaming(audio,16000)}
  try {
    await final('魚が逃げて。')
    expect((await final('しまいました。'))?.sourceText).toBe('魚が逃げてしまいました。')
    await final('セーブを消して。')
    const result=await final('しまいました。')
    expect(result?.sourceText).toBe('セーブを消してしまいました。')
    expect(result?.translatedText).toBe('T(セーブを消してしまいました。)')
    for (const reconfigure of [()=>p.setGlossary([]),()=>{p.setLanguageConfig('ja','en');p.setLanguageConfig('ja','zh')}]) {
      await final('魚が逃げて。');reconfigure()
      expect((await final('しまいました。'))?.sourceText).toBe('しまいました。')
    }
  } finally {await p.dispose()}
})

describe('TranslationPipeline e2e streaming path (#719)', () => {
  let pipeline: TranslationPipeline
  let engine: MockE2EStreamingEngine

  beforeEach(async () => {
    pipeline = new TranslationPipeline()
    engine = new MockE2EStreamingEngine('mock-e2e')
    pipeline.registerE2E('mock-e2e', () => engine)
    await pipeline.switchEngine({ mode: 'e2e', e2eEngineId: 'mock-e2e' })
    pipeline.start()
  })

  afterEach(async () => {
    await pipeline.dispose()
  })

  it('starts a session lazily on first realtime audio and forwards sink.interim as interim-result', async () => {
    const interim: TranslationResult[] = []
    pipeline.on('interim-result', (r) => interim.push(r))

    expect(engine.session.started).toBe(false)
    await pipeline.pushRealtimeAudio(new Float32Array(16000))
    expect(engine.session.started).toBe(true)

    engine.session.sink!.interim(makeResult('hello', 'こんにちは'))

    expect(interim).toHaveLength(1)
    expect(interim[0].isInterim).toBe(true)
    expect(interim[0].translatedText).toBe('こんにちは')
  })

  it('forwards sink.final as a result event with isInterim=false', async () => {
    const finals: TranslationResult[] = []
    pipeline.on('result', (r) => finals.push(r))

    await pipeline.pushRealtimeAudio(new Float32Array(16000))
    engine.session.sink!.final(makeResult('hello', 'こんにちは'))

    expect(finals).toHaveLength(1)
    expect(finals[0].isInterim).toBe(false)
    expect(finals[0].translatedText).toBe('こんにちは')
  })

  it('reuses a single session across multiple pushes', async () => {
    await pipeline.pushRealtimeAudio(new Float32Array(16000))
    const first = engine.session
    await pipeline.pushRealtimeAudio(new Float32Array(16000))
    expect(engine.session).toBe(first)
  })

  it('forwards speech boundary to the session flush', async () => {
    await pipeline.pushRealtimeAudio(new Float32Array(16000))
    await pipeline.onSpeechBoundary()
    expect(engine.session.flushed).toBe(1)
  })

  it('is a no-op when not in e2e mode', async () => {
    const cascade = new TranslationPipeline()
    cascade.registerSTT('stt', () => new MockSTT('stt', null))
    cascade.registerTranslator('tr', () => new MockTranslator('tr'))
    await cascade.switchEngine({ mode: 'cascade', sttEngineId: 'stt', translatorEngineId: 'tr' })
    cascade.start()
    // Must not throw and must not create a session.
    await expect(cascade.pushRealtimeAudio(new Float32Array(16000))).resolves.toBeUndefined()
    await cascade.dispose()
  })
})

describe('TranslationPipeline switchEngine reset regression (#719)', () => {
  it('drops results from an e2e session torn down by switchEngine', async () => {
    const pipeline = new TranslationPipeline()
    const engineA = new MockE2EStreamingEngine('e2e-a')
    const engineB = new MockE2EStreamingEngine('e2e-b')
    pipeline.registerE2E('e2e-a', () => engineA)
    pipeline.registerE2E('e2e-b', () => engineB)

    await pipeline.switchEngine({ mode: 'e2e', e2eEngineId: 'e2e-a' })
    pipeline.start()

    const emitted: TranslationResult[] = []
    pipeline.on('interim-result', (r) => emitted.push(r))
    pipeline.on('result', (r) => emitted.push(r))

    await pipeline.pushRealtimeAudio(new Float32Array(16000))
    const staleSink = engineA.session.sink!

    await pipeline.switchEngine({ mode: 'e2e', e2eEngineId: 'e2e-b' })

    // Late emissions from the previous (aborted) session must be dropped.
    staleSink.interim(makeResult('stale', 'stale'))
    staleSink.final(makeResult('stale', 'stale'))

    expect(emitted).toHaveLength(0)
    expect(engineA.session.stopped).toBe(true)
    await pipeline.dispose()
  })

  it('does not emit stale cascade translations after switching to e2e', async () => {
    vi.useFakeTimers()
    try {
      const pipeline = new TranslationPipeline()
      const stt = new MockSTT('stt', {
        text: 'hello world',
        language: 'en',
        isFinal: false,
        timestamp: Date.now()
      })
      const translator = new MockTranslator('tr', 'deferred')
      const e2e = new MockE2EStreamingEngine('e2e')
      pipeline.registerSTT('stt', () => stt)
      pipeline.registerTranslator('tr', () => translator)
      pipeline.registerE2E('e2e', () => e2e)
      pipeline.setLanguageConfig('en', 'zh')

      await pipeline.switchEngine({ mode: 'cascade', sttEngineId: 'stt', translatorEngineId: 'tr' })
      pipeline.start()

      const translated: TranslationResult[] = []
      const collect = (r: TranslationResult) => {
        if (r.translatedText) translated.push(r)
      }
      pipeline.on('interim-result', collect)
      pipeline.on('result', collect)

      // Schedule a debounced streaming translation.
      await pipeline.processStreaming(new Float32Array(16000), 16000)
      // Fire the debounce timer so translate() is invoked and left in flight.
      vi.advanceTimersByTime(1500)
      expect(translator.translateCalls.length).toBeGreaterThan(0)
      expect(translator.pending).not.toBeNull()

      // Switch engines while the translation promise is still pending.
      await pipeline.switchEngine({ mode: 'e2e', e2eEngineId: 'e2e' })

      // Resolve the now-stale translation.
      translator.pending!.resolve('STALE-TRANSLATION')
      await Promise.resolve()
      await Promise.resolve()

      expect(translated.find((r) => r.translatedText === 'STALE-TRANSLATION')).toBeUndefined()

      await pipeline.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})

it('propagates selected source language to STT across changes and engine replacement', async () => {
  const pipeline = new TranslationPipeline()
  const first = Object.assign(new MockSTT('first', null), {setLanguage: vi.fn()})
  const second = Object.assign(new MockSTT('second', null), {setLanguage: vi.fn()})
  pipeline.registerSTT('first', () => first)
  pipeline.registerSTT('second', () => second)
  pipeline.registerTranslator('local', () => new MockTranslator('local'))
  try {
    pipeline.setLanguageConfig('ja', 'zh')
    await pipeline.switchEngine({mode:'cascade', sttEngineId:'first', translatorEngineId:'local'})
    expect(first.setLanguage).toHaveBeenLastCalledWith('ja')
    pipeline.setLanguageConfig('auto', 'zh')
    expect(first.setLanguage).toHaveBeenLastCalledWith('auto')
    pipeline.setLanguageConfig('en', 'zh')
    await pipeline.switchEngine({mode:'cascade', sttEngineId:'second', translatorEngineId:'local'})
    expect(second.setLanguage).toHaveBeenLastCalledWith('en')
  } finally { await pipeline.dispose() }
})

it('invalidates completed translations after a glossary update, including an older request still finishing', async () => {
  const pipeline = new TranslationPipeline()
  let finish!: (value: string) => void
  let calls = 0
  const translator = new MockTranslator('local')
  translator.translate = async () => { calls++; return calls === 1 ? new Promise(r => finish = r) : '新詞彙譯法' }
  pipeline.registerSTT('stt', () => new MockSTT('stt', {text:'同じ文章',language:'ja',isFinal:true} as STTResult))
  pipeline.registerTranslator('local', () => translator)
  await pipeline.switchEngine({mode:'cascade',sttEngineId:'stt',translatorEngineId:'local'})
  pipeline.start()
  try {
    const first = pipeline.process(new Float32Array(16000),16000)
    await vi.waitFor(() => expect(calls).toBe(1))
    pipeline.setGlossary([{source:'文章',target:'句子'}])
    finish('舊詞彙譯法');await first
    expect((await pipeline.process(new Float32Array(16000),16000))?.translatedText).toBe('新詞彙譯法')
    expect(calls).toBe(2)
    await pipeline.process(new Float32Array(16000),16000);expect(calls).toBe(2)
    pipeline.setGlossary([])
    await pipeline.process(new Float32Array(16000),16000);expect(calls).toBe(3)
  } finally {await pipeline.dispose()}
})

it.each(['stop','language','glossary'] as const)('drops a late batch translation after %s and does not emit its result', async change => {
  const pipeline = new TranslationPipeline(), results = vi.fn()
  const translator = new MockTranslator('local', 'deferred')
  pipeline.registerSTT('stt', () => new MockSTT('stt', {text:'明日は休みです。',language:'ja',isFinal:true} as STTResult))
  pipeline.registerTranslator('local', () => translator)
  await pipeline.switchEngine({mode:'cascade',sttEngineId:'stt',translatorEngineId:'local'})
  pipeline.setLanguageConfig('ja','zh');pipeline.start();pipeline.on('result',results)
  try {
    const processing = pipeline.process(new Float32Array(16000),16000)
    await vi.waitFor(() => expect(translator.pending).not.toBeNull())
    if (change === 'stop') await pipeline.stop()
    else if (change === 'language') pipeline.setLanguageConfig('ja','en')
    else pipeline.setGlossary([{source:'休み',target:'休息'}])
    translator.pending!.resolve('舊設定譯文')
    expect(await processing).toBeNull()
    expect(results).not.toHaveBeenCalled()
    expect(pipeline.cacheStats.size).toBe(0)
  } finally {await pipeline.dispose()}
})

it('local Japanese/Chinese captions show source previews but translate the complete sentence once', async () => {
  const pipeline = new TranslationPipeline()
  const stt = new MockSTT('stt', { text: '今日は行けません。', language: 'ja', isFinal: true } as STTResult)
  const translator = new MockTranslator('hunyuan-mt-15')
  pipeline.registerSTT('stt', () => stt)
  pipeline.registerTranslator('hunyuan-mt-15', () => translator)
  await pipeline.switchEngine({ mode: 'cascade', sttEngineId: 'stt', translatorEngineId: 'hunyuan-mt-15' })
  pipeline.setLanguageConfig('ja', 'zh')
  await pipeline.start()
  try {
    const preview = await pipeline.processStreaming(new Float32Array(16000), 16000)
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(preview?.sourceText).toContain('今日は')
    expect(preview?.translatedText).toBe('')
    expect(translator.translateCalls).toHaveLength(0)
    await pipeline.finalizeStreaming(new Float32Array(24000), 16000)
    expect(translator.translateCalls).toEqual(['今日は行けません。'])
  } finally { await pipeline.dispose() }
})

it('runs the recognizer alone without loading a translator', async () => {
  const p = new TranslationPipeline()
  const source = { text: '明日から始まります。', language: 'ja' as const, timestamp: 1, isFinal: true }
  const factory = vi.fn(() => new MockTranslator('caption'))
  p.registerSTT('speech', () => new MockSTT('speech', source))
  p.registerTranslator('caption', factory)
  const audio = new Float32Array(16000)
  try {
    await p.switchEngine({ mode: 'cascade', sttEngineId: 'speech', translatorEngineId: 'transcription-only' })
    p.start()
    expect(p.transcriptionOnly).toBe(true)
    expect(await p.process(audio, 16000)).toMatchObject({ sourceText: source.text, translatedText: '' })
    expect(await p.processStreaming(audio, 16000)).toMatchObject({ sourceText: source.text, isInterim: true })
    expect(await p.processStreaming(audio, 16000, { speechSeconds: 1, guided: true, glance: true })).toBeNull()
    expect(await p.finalizeStreaming(audio, 16000)).toMatchObject({ sourceText: source.text, translatedText: '' })
    expect(factory).not.toHaveBeenCalled()
  } finally { await p.dispose() }
})

it('drops a late caption even after a rapid off/on transition', async () => {
  const p = new TranslationPipeline()
  const engine = new MockTranslator('caption', 'deferred')
  p.registerSTT('speech', () => new MockSTT('speech', { text: '明日から始まります。', language: 'ja', timestamp: 1, isFinal: true }))
  p.registerTranslator('caption', () => engine)
  const seen = vi.fn()
  p.on('result', seen)
  try {
    await p.switchEngine({ mode: 'cascade', sttEngineId: 'speech', translatorEngineId: 'caption' })
    p.start()
    const work = p.process(new Float32Array(16000), 16000)
    await vi.waitFor(() => expect(engine.pending).not.toBeNull())
    p.setTranslationSuspended(true)
    p.setTranslationSuspended(false)
    engine.pending!.resolve('late')
    expect(await work).toBeNull()
    expect(seen).not.toHaveBeenCalled()
    expect(engine.translateCalls).toHaveLength(1)
  } finally { await p.dispose() }
})

it('does not warm a translator when power changes during speech setup', async () => {
  const p = new TranslationPipeline()
  const loading = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  const stt = new MockSTT('speech', null)
  const factory = vi.fn(() => new MockTranslator('caption'))
  stt.initialize = async () => { entered.resolve(); await loading.promise }
  p.registerSTT(stt.id, () => stt)
  p.registerTranslator('caption', factory)
  const abort = new AbortController()
  try {
    const start = p.switchEngine({ mode: 'cascade', sttEngineId: stt.id, translatorEngineId: 'caption' }, abort.signal)
    await entered.promise
    abort.abort(new Error('TRANSLATION_DISABLED'))
    loading.resolve()
    await expect(start).rejects.toThrow('TRANSLATION_DISABLED')
    expect(factory).not.toHaveBeenCalled()
    expect(p.running).toBe(false)
  } finally { await p.dispose() }
})

it.each([false, true])('stop cancels delayed recovery even across restart (%s)', async restart => {
  const p = new TranslationPipeline()
  const stt = new MockSTT('first', null)
  stt.processAudio = async () => { throw new Error('failed decode') }
  const first = vi.fn(() => stt)
  const second = vi.fn(() => new MockSTT('second', null))
  p.on('error', vi.fn())
  p.registerSTT('first', first)
  p.registerSTT('second', second)
  p.registerTranslator('fast', () => new MockTranslator('fast'))
  const config = { mode: 'cascade' as const, sttEngineId: 'first', translatorEngineId: 'fast' }
  vi.useFakeTimers()
  try {
    await p.switchEngine(config)
    p.start()
    for (let i = 0; i < 3; i++) await p.process(new Float32Array(16000), 16000)
    expect(p.state).toBe('recovering')
    await p.stop()
    if (restart) {
      await p.switchEngine({ ...config, sttEngineId: 'second' })
      p.start()
    }
    await vi.advanceTimersByTimeAsync(1001)
    expect(p.state).toBe(restart ? 'running' : 'idle')
    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledTimes(restart ? 1 : 0)
  } finally { await p.stop(); vi.useRealTimers() }
})

it('disposes a delayed primary factory result without touching the new session', async () => {
  const p = new TranslationPipeline()
  const entered = Promise.withResolvers<void>(), plugin = Promise.withResolvers<STTEngine>()
  const late = new MockSTT('late', null), current = new MockSTT('current', null)
  const disposed = vi.spyOn(late, 'dispose'), initialized = vi.spyOn(late, 'initialize')
  const activeDispose = vi.spyOn(current, 'dispose')
  const ready = vi.fn(), errors = vi.fn()
  p.on('error', errors)
  p.on('engine-ready', ready)
  p.registerSTT('late', (() => { entered.resolve(); return plugin.promise }) as unknown as () => STTEngine)
  p.registerSTT('current', () => current)
  p.registerTranslator('fast', () => new MockTranslator('fast'))
  const config = { mode: 'cascade' as const, sttEngineId: 'late', translatorEngineId: 'fast' }
  const retired = expect(p.switchEngine(config)).rejects.toThrow(/stopped/i)
  try {
    await entered.promise
    await p.stop()
    await p.switchEngine({ ...config, sttEngineId: 'current' })
    p.start()
    plugin.resolve(late)
    await retired
    expect(disposed).toHaveBeenCalledOnce()
    expect(initialized).not.toHaveBeenCalled()
    expect(activeDispose).not.toHaveBeenCalled()
    expect(p.currentConfig?.sttEngineId).toBe('current')
    expect(p.running).toBe(true)
    expect(ready).toHaveBeenCalledOnce()
    expect(errors).not.toHaveBeenCalled()
  } finally { await p.stop() }
})

it('passes voice evidence and ignores a transcript returned after cancellation', async () => {
  const p = new TranslationPipeline()
  const heard = Promise.withResolvers<STTResult>()
  const stt = new MockSTT('speech', null), published = vi.fn()
  stt.processAudio = vi.fn(() => heard.promise)
  p.registerSTT(stt.id, () => stt)
  p.on('result', published)
  await p.switchEngine({ mode: 'cascade', sttEngineId: stt.id, translatorEngineId: 'transcription-only' })
  p.start()
  try {
    const audio = new Float32Array(16000), turn = new AbortController()
    const evidence = { segment: 'tab:1', speechSeconds: .5, speechEndSample: 9100 }
    const pending = p.transcribe(audio, 16000, false, evidence, turn.signal)
    expect(stt.processAudio).toHaveBeenCalledWith(audio, 16000, evidence, turn.signal)
    turn.abort()
    heard.resolve({ text: '旧字幕', language: 'ja', isFinal: true, timestamp: 1 })
    expect(await pending).toBeNull()
    expect(published).not.toHaveBeenCalled()
  } finally { await p.stop() }
})

it('keeps spoken content out of routine timing diagnostics', async () => {
  const p = new TranslationPipeline()
  const text = '私の住所と名前です。'
  p.registerSTT('stt', () => new MockSTT('stt', { text, language:'ja', timestamp:1, isFinal:true }))
  p.registerTranslator('fast', () => new MockTranslator('fast'))
  const logged = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    await p.switchEngine({ mode:'cascade', sttEngineId:'stt', translatorEngineId:'fast' })
    p.start()
    expect((await p.process(new Float32Array(16000), 16000))?.sourceText).toBe(text)
    expect(JSON.stringify(logged.mock.calls)).not.toContain(text)
  } finally { logged.mockRestore(); await p.stop() }
})

it('reuses only an exact local transcript within the same live turn', async () => {
  const p = new TranslationPipeline()
  const stt = new MockSTT('speech', { text:'明日は休みません。', language:'ja', timestamp:1, isFinal:true })
  const decode = vi.spyOn(stt, 'processAudio')
  const audio = new Float32Array(16000).fill(.1)
  const evidence = { segment:'clip:1', speechSeconds:1, speechEndSample:16000 }
  p.registerSTT(stt.id, () => stt)
  await p.switchEngine({ mode:'cascade', sttEngineId:stt.id, translatorEngineId:'transcription-only' })
  p.start()
  try {
    await p.processStreaming(audio, 16000, evidence)
    await p.processStreaming(audio.slice(), 16000, evidence)
    expect(await p.finalizeStreaming(audio.slice(), 16000, evidence)).toMatchObject({
      sourceText:'明日は休みません。', translatedText:'', isInterim:false
    })
    expect(decode).toHaveBeenCalledOnce()
    await p.processStreaming(audio, 16000, evidence)
    await p.finalizeStreaming(audio, 16000, { ...evidence, segment:'clip:2' })
    expect(decode).toHaveBeenCalledTimes(3)
    const changed = audio.slice()
    changed[15999] = .2
    await p.processStreaming(audio, 16000, evidence)
    await p.finalizeStreaming(changed, 16000, evidence)
    expect(decode).toHaveBeenCalledTimes(5)
    await p.processStreaming(audio, 16000, evidence)
    p.setGlossary([{ source:'明日', target:'明天' }])
    await p.finalizeStreaming(audio, 16000, evidence)
    expect(decode).toHaveBeenCalledTimes(7)
    const turn = new AbortController()
    await p.transcribe(audio, 16000, true, evidence, turn.signal)
    turn.abort()
    await p.finalizeStreaming(audio, 16000, evidence)
    expect(decode).toHaveBeenCalledTimes(9)
    const desktop = { ...evidence, checkpointOnly: true as const }
    await p.processStreaming(audio, 16000, desktop)
    await p.finalizeStreaming(audio, 16000, desktop)
    expect(decode).toHaveBeenCalledTimes(10)
    expect(decode).toHaveBeenLastCalledWith(audio, 16000, undefined, expect.any(AbortSignal))
    const signal = decode.mock.lastCall?.[3]
    expect(signal?.aborted).toBe(false)
    p.setGlossary([])
    expect(signal?.aborted).toBe(true)
  } finally { await p.stop() }
})

it('ends the capture clock when recovery fails, but keeps it during the temporary idle state', async () => {
  const p = new TranslationPipeline()
  const stt = new MockSTT('speech', null), clocks: Array<number | null> = []
  stt.processAudio = async () => { throw new Error('failed decode') }
  p.on('error', vi.fn())
  p.registerSTT(stt.id, () => stt)
  p.registerTranslator('fast', () => new MockTranslator('fast'))
  vi.useFakeTimers()
  try {
    await p.switchEngine({ mode:'cascade', sttEngineId:stt.id, translatorEngineId:'fast' })
    p.start()
    const clock = p.sessionStartTime
    expect(clock).not.toBeNull()
    p.on('state-change', state => { if (state === 'idle') clocks.push(p.sessionStartTime) })
    p.registerSTT(stt.id, () => { throw new Error('model unavailable') })
    for (let i = 0; i < 3; i++) await p.process(new Float32Array(16000), 16000)
    await vi.advanceTimersByTimeAsync(1001)
    expect(clocks[0]).toBe(clock)
    expect(clocks.at(-1)).toBeNull()
    expect(p.active).toBe(false)
    expect(p.sessionStartTime).toBeNull()
  } finally { await p.stop(); vi.useRealTimers() }
})

describe('speech selection and live caption ownership', () => {
  const audio = new Float32Array(16000).fill(.1)
  const heard: STTResult = { text: 'See you tomorrow.', language: 'en', timestamp: 1, isFinal: true }
  const config = { mode: 'cascade', selectedSpeech: 'qasr', sttEngineId: 'speech-qwen3', translatorEngineId: 'hunyuan-mt-3' } as const
  let pipeline: TranslationPipeline
  let stt: MockSTT
  let translator: MockTranslator
  beforeEach(() => {
    pipeline = new TranslationPipeline()
    stt = new MockSTT(config.sttEngineId, heard)
    translator = new MockTranslator(config.translatorEngineId)
    pipeline.registerSTT(stt.id, () => stt)
    pipeline.registerTranslator(translator.id, () => translator)
    pipeline.setLanguageConfig('en', 'zh')
  })
  afterEach(async () => { await pipeline.dispose() })

  it('cancels live recognition before waiting to switch to transcription only', async () => {
    const gate = Promise.withResolvers<STTResult>()
    const recognize = vi.spyOn(stt, 'processAudio').mockReturnValueOnce(gate.promise)
    await pipeline.switchEngine(config)
    pipeline.start()
    const old = pipeline.finalizeStreaming(audio, 16000)
    const signal = recognize.mock.calls[0]?.[3]
    const switching = pipeline.switchEngine({ ...config, translatorEngineId: 'transcription-only' })
    const cancelledBeforeReply = signal?.aborted
    gate.resolve(heard)
    const [retired] = await Promise.all([old, switching])
    expect(cancelledBeforeReply).toBe(true)
    expect(retired).toBeNull()
    expect(translator.translateCalls).toEqual([])
    expect(await pipeline.finalizeStreaming(audio, 16000)).toMatchObject({
      sourceText: heard.text, translatedText: '', transcriptionOnly: true
    })
  })

  it('does not publish or refine an old hybrid draft during a live model switch', async () => {
    const entered = Promise.withResolvers<void>(), gate = Promise.withResolvers<string>()
    const draft = new MockTranslator('draft'), refine = new MockTranslator('refine')
    draft.translate = async () => { entered.resolve(); return gate.promise }
    pipeline.registerTranslator('hybrid', () => new HybridTranslator(draft, refine))
    const preview = vi.fn(), result = vi.fn()
    pipeline.on('draft-result', preview)
    pipeline.on('result', result)
    await pipeline.switchEngine({ ...config, translatorEngineId: 'hybrid' })
    pipeline.start()
    const old = pipeline.finalizeStreaming(audio, 16000)
    await entered.promise
    const switching = pipeline.switchEngine(config)
    gate.resolve('retired')
    const [retired] = await Promise.all([old, switching])
    expect(retired).toBeNull()
    expect(preview).not.toHaveBeenCalled()
    expect(result).not.toHaveBeenCalled()
    expect(refine.translateCalls).toEqual([])
    expect(await pipeline.finalizeStreaming(audio, 16000)).toMatchObject({ translatedText: 'T(' + heard.text + ')' })
  })

  it.each([false, true])('retires active and waiting audio before a target change (SimulMT=%s)', async serial => {
    const gate = Promise.withResolvers<STTResult>()
    const recognize = vi.fn(async (_audio: Float32Array, _rate: number, _evidence?: unknown, _signal?: AbortSignal) => heard)
      .mockReturnValueOnce(gate.promise)
    Object.assign(stt, { processAudio: recognize })
    Object.assign(translator, { translateSimulMt: async () => 'また明日。' })
    pipeline.setSimulMt(serial, 3)
    await pipeline.switchEngine(config)
    pipeline.start()
    const source = vi.fn(), result = vi.fn()
    pipeline.on('source-result', source)
    pipeline.on('result', result)
    const active = pipeline.finalizeStreaming(audio, 16000)
    const waiting = pipeline.finalizeStreaming(audio, 16000)
    expect(recognize).toHaveBeenCalledOnce()
    const before = pipeline.audioSessionGeneration
    pipeline.setLanguageConfig('en', 'zh')
    expect(pipeline.audioSessionGeneration).toBe(before)
    pipeline.setLanguageConfig('en', 'ja')
    expect(pipeline.audioSessionGeneration).not.toBe(before)
    gate.resolve(heard)
    expect(await Promise.all([active, waiting])).toEqual([null, null])
    expect(recognize.mock.calls[0]![3]?.aborted).toBe(true)
    expect(recognize).toHaveBeenCalledOnce()
    expect(source).not.toHaveBeenCalled()
    expect(result).not.toHaveBeenCalled()
    expect(await pipeline.finalizeStreaming(audio, 16000)).toMatchObject({
      sourceText: heard.text, targetLanguage: 'ja', translatedText: serial ? 'また明日。' : 'T(See you tomorrow.)'
    })
    expect(source).toHaveBeenCalledOnce()
    expect(result).toHaveBeenCalledOnce()
    expect(recognize).toHaveBeenCalledTimes(2)
  })

  it('preempts optional correction once at either final entry point', async () => {
    await pipeline.switchEngine(config)
    pipeline.start()
    const preempt = vi.spyOn(GERProcessor.prototype, 'preempt')
    try {
      await pipeline.finalizeStreaming(audio, 16000)
      expect(preempt).toHaveBeenCalledOnce()
      preempt.mockClear()
      const prepared = await pipeline.prepareFinalStreaming(audio, 16000)
      await prepared?.completion
      expect(preempt).toHaveBeenCalledOnce()
    } finally { preempt.mockRestore() }
  })

  it.each([false, true])('finalizes an identical short preview once and keeps real repetitions (source only=%s)', async sourceOnly => {
    const recognize = vi.spyOn(stt, 'processAudio')
    const result = vi.fn()
    pipeline.on('result', result)
    await pipeline.switchEngine(config)
    pipeline.start()
    pipeline.setTranslationSuspended(sourceOnly)
    const short = audio.slice(0, 8192)
    const cue = { segment: 'tab:1', speechSeconds: .512, speechEndSample: short.length,
      captureStartSample: 0, captureEndSample: short.length, guided: true as const }
    expect((await pipeline.processStreaming(short, 16000, cue))?.sourceText).toBe(heard.text)
    const first = await pipeline.finalizeStreaming(short.slice(), 16000, { ...cue })
    expect(first?.sourceText).toBe(heard.text)
    expect(recognize).toHaveBeenCalledOnce()
    const second = await pipeline.finalizeStreaming(short, 16000, { ...cue,
      segment: 'tab:2', captureStartSample: short.length, captureEndSample: short.length * 2 })
    expect(second?.sourceText).toBe(heard.text)
    expect(second!.timestamp).toBeGreaterThan(first!.timestamp)
    expect(recognize).toHaveBeenCalledTimes(2)
    expect(result).toHaveBeenCalledTimes(2)
  })

  it.each([false, true])('reuses unchanged Japanese PCM when the decoder cannot take new vocabulary (SimulMT=%s)', async serial => {
    const text = 'ポケカが好きです。'
    const recognize = vi.fn(async (): Promise<STTResult> => ({ ...heard, text, language: 'ja' }))
    Object.assign(stt, { processAudio: recognize })
    Object.assign(translator, { translateSimulMt: vi.fn() })
    pipeline.setSimulMt(serial, 3)
    pipeline.setLanguageConfig('ja', 'zh')
    await pipeline.switchEngine(config)
    pipeline.start()
    const evidence = { segment: 'tab:1', speechSeconds: 1, speechEndSample: audio.length }
    expect((await pipeline.processStreaming(audio, 16000, evidence))?.sourceText).toBe(text)
    expect((await pipeline.finalizeStreaming(audio.slice(), 16000, evidence))?.sourceText).toBe(text)
    expect(recognize).toHaveBeenCalledOnce()
    expect((await pipeline.finalizeStreaming(audio, 16000, { ...evidence, segment: 'tab:2' }))?.sourceText).toBe(text)
    expect(recognize).toHaveBeenCalledTimes(2)
  })

  it.each([false, true])('stops if a source listener retires this final (SimulMT=%s)', async serial => {
    const revise = vi.fn(async () => '明天見。')
    Object.assign(translator, { translateSimulMt: revise })
    pipeline.setSimulMt(serial, 3)
    await pipeline.switchEngine(config)
    pipeline.start()
    pipeline.once('source-result', () => pipeline.setTranslationSuspended(true))
    expect(await pipeline.prepareFinalStreaming(audio, 16000)).toBeNull()
    expect(revise).not.toHaveBeenCalled()
    expect(translator.translateCalls).toEqual([])
  })

  it('leaves the active pair intact if a bound recognizer rejects a new source', async () => {
    Object.assign(stt, { setLanguage: (source: string) => { if (source !== 'en') throw new Error('selection changed') } })
    await pipeline.switchEngine(config)
    pipeline.start()
    const before = pipeline.audioSessionGeneration
    expect(() => pipeline.setLanguageConfig('ko', 'ja')).toThrow('selection changed')
    expect(pipeline.audioSessionGeneration).toBe(before)
    expect(pipeline.captionPair).toEqual({ source: 'en', target: 'zh' })
    expect(await pipeline.finalizeStreaming(audio, 16000)).toMatchObject({ sourceLanguage: 'en', targetLanguage: 'zh' })
  })

  it('does not carry over a confirmed prefix or suppress the next preview after retargeting', async () => {
    await pipeline.switchEngine(config)
    pipeline.start()
    expect(await pipeline.processStreaming(audio, 16000)).toMatchObject({ confirmedText: '', targetLanguage: 'zh' })
    pipeline.setLanguageConfig('en', 'ja')
    expect(await pipeline.processStreaming(audio, 16000)).toMatchObject({ confirmedText: '', targetLanguage: 'ja' })
    await vi.waitFor(() => expect(translator.translateCalls).toEqual([heard.text]))
  })

  it('aborts the serial translation on suspension even when a recognizer stays loaded', async () => {
    const gate = Promise.withResolvers<string>()
    const revise = vi.fn((..._args: Parameters<NonNullable<TranslatorEngine['translateSimulMt']>>) => gate.promise)
    Object.assign(translator, { translateSimulMt: revise })
    pipeline.setSimulMt(true, 3)
    await pipeline.switchEngine(config)
    pipeline.start()
    const published = vi.fn()
    pipeline.on('result', published)
    const final = pipeline.finalizeStreaming(audio, 16000)
    await vi.waitFor(() => expect(revise).toHaveBeenCalledOnce())
    pipeline.setTranslationSuspended(true)
    gate.resolve('明天見。')
    expect(await final).toBeNull()
    expect(revise.mock.calls[0]![5]?.signal?.aborted).toBe(true)
    expect(published).not.toHaveBeenCalled()
    expect(await pipeline.finalizeStreaming(audio, 16000)).toMatchObject({ sourceText: heard.text, transcriptionOnly: true })
  })

  it.each([false, true])('cancels the system recognizer on a power transition (source only=%s)', async only => {
    const gate = Promise.withResolvers<STTResult>()
    const recognize = vi.fn((_audio: Float32Array, _rate: number, _evidence?: unknown, _signal?: AbortSignal) => gate.promise)
    Object.assign(stt, { processAudio: recognize })
    await pipeline.switchEngine(config)
    pipeline.start()
    pipeline.setTranslationSuspended(only)
    const pending = only ? pipeline.finalizeStreaming(audio, 16000) : pipeline.process(audio, 16000)
    pipeline.setTranslationSuspended(!only)
    gate.resolve(heard)
    expect(await pending).toBeNull()
    expect(recognize.mock.calls[0]![3]?.aborted).toBe(true)
    expect(translator.translateCalls).toEqual([])
  })

  it.each([['en', 'moonshine-tiny-ja', 0], ['ja', 'moonshine-tiny-ja', 1], ['auto', 'moonshine-tiny-ja', 1],
    ['en', 'multilingual', 1]] as const)('checks %s before loading the %s draft', async (source, draft, loads) => {
    const factory = vi.fn(() => new MockSTT(draft, null))
    pipeline.registerSTT(draft, factory)
    pipeline.setDraftSttEnabled(true, draft)
    pipeline.setLanguageConfig(source, 'zh')
    await pipeline.switchEngine(config)
    pipeline.start()
    expect((await pipeline.processStreaming(audio, 16000))?.sourceText).toBe(heard.text)
    expect(factory).toHaveBeenCalledTimes(loads)
  })

  it('only prewarms speaker recognition for the translated session on Apple silicon', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    const arch = Object.getOwnPropertyDescriptor(process, 'arch')!
    const factory = vi.fn(() => ({
      id: 'fluid-audio', name: 'Speaker', initialize: async () => {}, processAudio: async () => null, dispose: async () => {}
    }))
    pipeline.registerDiarizer('fluid-audio', factory)
    pipeline.setDiarizationEnabled(true)
    try {
      Object.defineProperty(process, 'platform', { configurable: true, value: 'darwin' })
      Object.defineProperty(process, 'arch', { configurable: true, value: 'arm64' })
      await pipeline.switchEngine({ ...config, translatorEngineId: 'transcription-only' })
      expect(factory).not.toHaveBeenCalled()
      await pipeline.stop()
      await pipeline.switchEngine(config)
      expect(factory).toHaveBeenCalledOnce()
    } finally {
      Object.defineProperty(process, 'platform', platform)
      Object.defineProperty(process, 'arch', arch)
    }
  })
})

it.each(['process','finalizeStreaming'] as const)('uses one ASR pass and only the existing retry for an invalid %s final',async method=>{
  const monitor=await import('../main/performance-state')
  const state=monitor.performanceState()
  const spy=vi.spyOn(monitor,'performanceState').mockReturnValue({...state,thermalState:'nominal',memoryPressure:'nominal',lowPowerMode:false,auxiliaryWorkPaused:false})
  const p=new TranslationPipeline()
  const stt=new MockSTT('local-stt',{text:'明日も船が出ます。',language:'ja',timestamp:Date.now(),isFinal:true})
  const recognize=vi.spyOn(stt,'processAudio')
  const failed=Object.assign(new Error('invalid'),{name:'TranslationValidationError'})
  const fast=Object.assign(new MockTranslator('plamo-3'),{canRetryFromMemory:()=>true})
  const quality=Object.assign(new MockTranslator('hunyuan-mt-3'),{canRetryFromMemory:()=>true})
  const first=vi.spyOn(fast,'translate').mockRejectedValue(failed)
  const other=vi.spyOn(quality,'translate').mockResolvedValue('明天也會開船。')
  const err=vi.fn()
  p.on('error',err)
  p.registerSTT(stt.id,()=>stt)
  p.registerTranslator(fast.id,()=>fast)
  p.registerTranslator(quality.id,()=>quality)
  p.setAdaptiveRouting({enabled:true,shortThreshold:20},quality.id)
  try {
    await p.switchEngine({mode:'cascade',sttEngineId:stt.id,translatorEngineId:fast.id})
    p.setLanguageConfig('ja','zh')
    p.start()
    expect(await p[method](new Float32Array(16000),16000)).toMatchObject({sourceText:'明日も船が出ます。',translatedText:'明天也會開船。'})
    expect(first).toHaveBeenCalledOnce()
    expect(other).toHaveBeenCalledOnce()
    expect(recognize).toHaveBeenCalledOnce()
    expect(err).not.toHaveBeenCalled()
  } finally {await p.dispose();spy.mockRestore()}
})
