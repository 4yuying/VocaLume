import { describe, it, expect, beforeEach, vi } from 'vitest'
import { AdaptiveRouter, DEFAULT_ROUTING_CONFIG } from './AdaptiveRouter'
import type { TranslatorEngine, TranslateContext } from '../engines/types'

/** Create a mock translator engine */
function createMockEngine(id: string, latencyMs = 10): TranslatorEngine {
  return {
    id,
    name: `Mock ${id}`,
    isOffline: true,
    initialize: vi.fn().mockResolvedValue(undefined),
    translate: vi.fn().mockImplementation(async (text: string) => {
      await new Promise((r) => setTimeout(r, latencyMs))
      return `[${id}] ${text}`
    }),
    dispose: vi.fn().mockResolvedValue(undefined)
  }
}

describe('AdaptiveRouter', () => {
  let router: AdaptiveRouter

  beforeEach(() => {
    router = new AdaptiveRouter()
  })

  // --- Tokenization ---

  describe('tokenize', () => {
    it('splits English text by whitespace', () => {
      const tokens = AdaptiveRouter.tokenize('Hello world')
      expect(tokens).toEqual(['hello', 'world'])
    })

    it('splits CJK characters individually', () => {
      const tokens = AdaptiveRouter.tokenize('こんにちは世界')
      expect(tokens).toHaveLength(7)
      expect(tokens[0]).toBe('こ')
    })

    it('handles mixed CJK and Latin text', () => {
      const tokens = AdaptiveRouter.tokenize('Hello 世界')
      expect(tokens).toEqual(['hello', '世', '界'])
    })

    it('handles empty string', () => {
      expect(AdaptiveRouter.tokenize('')).toEqual([])
    })

    it('handles multiple spaces', () => {
      const tokens = AdaptiveRouter.tokenize('  hello   world  ')
      expect(tokens).toEqual(['hello', 'world'])
    })
  })

  // --- Rarity Score ---

  describe('calculateRarityScore', () => {
    it('returns 0 for all common words', () => {
      const tokens = ['the', 'is', 'a', 'good']
      expect(AdaptiveRouter.calculateRarityScore(tokens)).toBe(0)
    })

    it('returns > 0 for uncommon words', () => {
      const tokens = ['algorithm', 'optimization', 'paradigm']
      expect(AdaptiveRouter.calculateRarityScore(tokens)).toBeGreaterThan(0)
    })

    it('returns 1.0 for all uncommon words', () => {
      const tokens = ['photosynthesis', 'mitochondria', 'biochemistry']
      expect(AdaptiveRouter.calculateRarityScore(tokens)).toBe(1)
    })

    it('returns 0 for empty token list', () => {
      expect(AdaptiveRouter.calculateRarityScore([])).toBe(0)
    })

    it('ignores CJK tokens in rarity calculation', () => {
      const tokens = ['こ', 'ん', 'に', 'ち', 'は']
      expect(AdaptiveRouter.calculateRarityScore(tokens)).toBe(0)
    })

    it('keeps CJK and numbers in the denominator but skips punctuation', () => {
      expect(AdaptiveRouter.calculateRarityScore(['星', 'the', 'quasar', '42', '!', ''])).toBe(1 / 4)
    })
  })

  // --- Glossary matching ---

  describe('hasGlossaryMatch', () => {
    it('returns false with empty glossary', () => {
      expect(router.hasGlossaryMatch('hello world')).toBe(false)
    })

    it('detects glossary terms in text (case-insensitive)', () => {
      router.setGlossary([{ source: 'API', target: 'API' }])
      expect(router.hasGlossaryMatch('The API endpoint')).toBe(true)
      expect(router.hasGlossaryMatch('the api endpoint')).toBe(true)
    })

    it('returns false when no glossary terms match', () => {
      router.setGlossary([{ source: 'API', target: 'API' }])
      expect(router.hasGlossaryMatch('Hello world')).toBe(false)
    })

    it('replaces the glossary snapshot when terms change', () => {
      const terms = [{ source: 'API', target: 'API' }]
      router.setGlossary(terms)
      terms[0].source = 'HTTP'
      expect(router.hasGlossaryMatch('api')).toBe(true)
      router.setGlossary(terms)
      expect(router.hasGlossaryMatch('api')).toBe(false)
      expect(router.hasGlossaryMatch('http')).toBe(true)
    })
  })

  // --- Complexity Scoring ---

  describe('scoreComplexity', () => {
    it('routes short text to fast tier', () => {
      const result = router.scoreComplexity('Hello')
      expect(result.tier).toBe('fast')
      expect(result.tokenCount).toBe(1)
    })

    it('routes very long text to quality tier', () => {
      const longText = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ')
      const result = router.scoreComplexity(longText)
      expect(result.tier).toBe('quality')
      expect(result.tokenCount).toBeGreaterThanOrEqual(50)
    })

    it('uses fast for short text below shortThreshold', () => {
      const text = 'Thank you very much'
      const result = router.scoreComplexity(text)
      expect(result.tokenCount).toBeLessThan(DEFAULT_ROUTING_CONFIG.shortThreshold)
      expect(result.tier).toBe('fast')
    })

    it('considers glossary terms in scoring', () => {
      router.setGlossary([{ source: 'Kubernetes', target: 'Kubernetes' }])
      // Medium length text with glossary term
      const text = 'The Kubernetes orchestration platform manages container deployments across the infrastructure'
      const withGlossary = router.scoreComplexity(text)

      router.setGlossary([])
      const withoutGlossary = router.scoreComplexity(text)

      expect(withGlossary.hasGlossaryTerms).toBe(true)
      expect(withoutGlossary.hasGlossaryTerms).toBe(false)
      expect(withGlossary.score).toBeGreaterThan(withoutGlossary.score)
    })

    it('returns score between 0 and 1', () => {
      const texts = [
        '',
        'Hi',
        'This is a medium-length sentence for testing.',
        Array.from({ length: 100 }, (_, i) => `word${i}`).join(' ')
      ]
      for (const text of texts) {
        const result = router.scoreComplexity(text)
        expect(result.score).toBeGreaterThanOrEqual(0)
        expect(result.score).toBeLessThanOrEqual(1)
      }
    })

    it('sends a low-confidence final sentence to quality review', () => {
      const result = router.scoreComplexity('これは今日の配信についての大切なお知らせです', 0.5)
      expect(result.tier).toBe('quality')
      expect(result.recognitionConfidence).toBe(0.5)
    })

    it('keeps tiny low-confidence fragments on the fast engine', () => {
      expect(router.scoreComplexity('あー', 0.2).tier).toBe('fast')
    })
  })

  // --- Threshold Configuration ---

  describe('configurable thresholds', () => {
    it('respects custom shortThreshold', () => {
      router.setConfig({ shortThreshold: 3 })
      // 2 tokens → should be fast
      expect(router.scoreComplexity('Hello world').tier).toBe('fast')
    })

    it('respects custom longThreshold', () => {
      router.setConfig({ shortThreshold: 3, longThreshold: 5 })
      const text = 'one two three four five six seven'
      expect(router.scoreComplexity(text).tier).toBe('quality')
    })

    it('setConfig merges with existing config', () => {
      router.setConfig({ shortThreshold: 5 })
      const config = router.getConfig()
      expect(config.shortThreshold).toBe(5)
      expect(config.longThreshold).toBe(DEFAULT_ROUTING_CONFIG.longThreshold)
    })
  })

  // --- Engine selection ---

  describe('translate', () => {
    it('routes short text to fast engine', async () => {
      const fast = createMockEngine('fast-engine')
      const quality = createMockEngine('quality-engine')
      router.setFastEngine(fast)
      router.setQualityEngine(quality)

      const result = await router.translate('Hi', 'en', 'ja')
      expect(result.engineId).toBe('fast-engine')
      expect(result.translated).toBe('[fast-engine] Hi')
    })

    it('routes long complex text to quality engine', async () => {
      const fast = createMockEngine('fast-engine')
      const quality = createMockEngine('quality-engine')
      router.setFastEngine(fast)
      router.setQualityEngine(quality)

      const longText = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ')
      const result = await router.translate(longText, 'en', 'ja')
      expect(result.engineId).toBe('quality-engine')
    })

    it('falls back to fast engine when quality is not available', async () => {
      const fast = createMockEngine('fast-engine')
      router.setFastEngine(fast)
      // quality engine not set

      const longText = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ')
      const result = await router.translate(longText, 'en', 'ja')
      expect(result.engineId).toBe('fast-engine')
    })

    it('falls back to quality engine when fast is not available', async () => {
      const quality = createMockEngine('quality-engine')
      router.setQualityEngine(quality)
      // fast engine not set

      const result = await router.translate('Hello', 'en', 'ja')
      expect(result.engineId).toBe('quality-engine')
    })

    it('throws when no engines are available', async () => {
      await expect(router.translate('Hello', 'en', 'ja'))
        .rejects.toThrow('No translation engine available')
    })

    it('passes context to the selected engine', async () => {
      const fast = createMockEngine('fast-engine')
      router.setFastEngine(fast)

      const context: TranslateContext = {
        previousSegments: [{ source: 'test', translated: 'テスト' }]
      }
      await router.translate('Hi', 'en', 'ja', context)
      expect(fast.translate).toHaveBeenCalledWith('Hi', 'en', 'ja', context)
    })
  })

  // --- Telemetry ---

  describe('telemetry', () => {
    it('ignores cancelled requests even when the engine ignores abort', async () => {
      const pending = Promise.withResolvers<string>()
      const translate = vi.fn(() => pending.promise)
      router.setFastEngine({ ...createMockEngine('fast'), translate })
      const turn = new AbortController()
      const context = { previousSegments: [], signal: turn.signal }
      const request = router.translate('Hi', 'en', 'ja', context)
      turn.abort()
      pending.resolve('late')
      await expect(request).rejects.toBe(turn.signal.reason)
      await expect(router.translate('Hi', 'en', 'ja', context)).rejects.toBe(turn.signal.reason)
      expect(translate).toHaveBeenCalledOnce()
      expect(router.getTelemetry()).toHaveLength(0)
    })

    it('keeps a retired route out of the next session even when its engine is reused', async () => {
      const pending = Promise.withResolvers<string>()
      const fast = { ...createMockEngine('fast'), translate: vi.fn(async () => 'new').mockReturnValueOnce(pending.promise) }
      router.setFastEngine(fast)
      const old = router.translate('old', 'en', 'ja')
      await router.dispose()
      router.setFastEngine(fast)
      await router.translate('new', 'en', 'ja')
      pending.resolve('late')
      await old
      expect(router.getTelemetry().map(entry => entry.sourceText)).toEqual(['new'])
      expect(fast.dispose).not.toHaveBeenCalled()
    })

    it('records routing decisions', async () => {
      const fast = createMockEngine('fast-engine', 1)
      router.setFastEngine(fast)
      router.setQualityEngine(createMockEngine('quality-engine', 1))

      await router.translate('Hello', 'en', 'ja')
      await router.translate('World', 'en', 'ja')

      const telemetry = router.getTelemetry()
      expect(telemetry).toHaveLength(2)
      expect(telemetry[0].tier).toBe('fast')
      expect(telemetry[0].engineId).toBe('fast-engine')
      expect(telemetry[0].latencyMs).toBeGreaterThanOrEqual(0)
    })

    it('provides summary statistics', async () => {
      const fast = createMockEngine('fast-engine', 1)
      const quality = createMockEngine('quality-engine', 1)
      router.setFastEngine(fast)
      router.setQualityEngine(quality)

      await router.translate('Hi', 'en', 'ja')
      const longText = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ')
      await router.translate(longText, 'en', 'ja')

      const summary = router.getTelemetrySummary()
      expect(summary.totalRequests).toBe(2)
      expect(summary.fastCount).toBe(1)
      expect(summary.qualityCount).toBe(1)
    })

    it('truncates source text for privacy', async () => {
      const fast = createMockEngine('fast-engine', 1)
      router.setFastEngine(fast)

      const longText = 'x'.repeat(200)
      await router.translate(longText, 'en', 'ja')

      const telemetry = router.getTelemetry()
      expect(telemetry[0].sourceText.length).toBeLessThanOrEqual(100)
    })

    it('evicts old entries when over limit', async () => {
      const fast = createMockEngine('fast-engine', 0)
      router.setFastEngine(fast)
      // Set a low limit for testing
      ;(router as unknown as { maxTelemetryEntries: number }).maxTelemetryEntries = 5

      for (let i = 0; i < 10; i++) {
        await router.translate(`msg${i}`, 'en', 'ja')
      }

      expect(router.getTelemetry()).toHaveLength(5)
    })

    it('clearTelemetry resets log', async () => {
      const fast = createMockEngine('fast-engine', 1)
      router.setFastEngine(fast)
      await router.translate('Hi', 'en', 'ja')

      router.clearTelemetry()
      expect(router.getTelemetry()).toHaveLength(0)
    })

    it('summary returns zeros when empty', () => {
      const summary = router.getTelemetrySummary()
      expect(summary.totalRequests).toBe(0)
      expect(summary.fastCount).toBe(0)
      expect(summary.qualityCount).toBe(0)
      expect(summary.avgFastLatencyMs).toBe(0)
      expect(summary.avgQualityLatencyMs).toBe(0)
    })
  })

  // --- isReady ---

  describe('isReady', () => {
    it('returns false when no engines are set', () => {
      expect(router.isReady).toBe(false)
    })

    it('returns false with only fast engine', () => {
      router.setFastEngine(createMockEngine('fast'))
      expect(router.isReady).toBe(false)
    })

    it('returns true with both engines', () => {
      router.setFastEngine(createMockEngine('fast'))
      router.setQualityEngine(createMockEngine('quality'))
      expect(router.isReady).toBe(true)
    })
  })

  // --- dispose ---

  describe('dispose', () => {
    it('clears engine references and telemetry', async () => {
      router.setFastEngine(createMockEngine('fast'))
      router.setQualityEngine(createMockEngine('quality'))
      router.setGlossary([{ source: 'test', target: 'test' }])

      await router.dispose()

      expect(router.isReady).toBe(false)
      expect(router.getTelemetry()).toHaveLength(0)
    })
  })

  // --- Japanese text ---

  describe('Japanese text routing', () => {
    it('counts CJK characters as individual tokens', () => {
      // 7 characters → below shortThreshold of 10
      const result = router.scoreComplexity('こんにちは世界')
      expect(result.tokenCount).toBe(7)
      expect(result.tier).toBe('fast')
    })

    it('routes long Japanese text to quality', () => {
      // 50+ characters should go quality
      const longJa = 'あ'.repeat(55)
      const result = router.scoreComplexity(longJa)
      expect(result.tier).toBe('quality')
    })
  })
})

describe('a rejected adaptive final may use the other idle local worker', () => {
  const settings = async () => {
    const monitor = await import('../main/performance-state')
    const spy = vi.spyOn(monitor,'performanceState')
    spy.mockReturnValue({ ...monitor.performanceState(), memoryPressure:'nominal', thermalState:'nominal', auxiliaryWorkPaused:false, lowPowerMode:false })
    const make = (id:string) => ({ ...createMockEngine(id), canRetryFromMemory:vi.fn(() => true),
      supportsDirection:vi.fn(() => true), translate:vi.fn(async (..._args:Parameters<TranslatorEngine['translate']>) => 'complete') })
    const fast=make('plamo-3'), quality=make('hunyuan-mt-3')
    const router=new AdaptiveRouter({enabled:true})
    router.setFastEngine(fast)
    router.setQualityEngine(quality)
    const invalid=Object.assign(new Error('rejected'), {name:'TranslationValidationError'})
    const ctx:TranslateContext={previousSegments:[],onPartial:vi.fn(),glossary:[{source:'Route',target:'路線'}], signal:new AbortController().signal}
    return {router,fast,quality,ctx,spy,invalid,state:monitor.performanceState()}
  }
  it.each([true,false])('preserves user terms and never forwards a rejected preview (fast first=%s)', async fastFirst => {
    const {router,fast,quality,ctx,spy,invalid}=await settings()
    try {
      const text=fastFirst?'Route':'Route '.repeat(56)
      const attempt={}
      const first=fastFirst?fast:quality, second=fastFirst?quality:fast
      first.translate.mockRejectedValueOnce(invalid)
      await expect(router.translate(text,'en','zh',ctx,undefined,attempt)).rejects.toBe(invalid)
      expect(first.canRetryFromMemory).not.toHaveBeenCalled()
      const result=await router.translate(text,'en','zh',ctx,undefined,attempt)
      expect(result.engineId).toBe(second.id)
      expect(result.complexity.tier).toBe(fastFirst?'quality':'fast')
      expect(first.translate).toHaveBeenCalledOnce()
      expect(second.translate).toHaveBeenCalledExactlyOnceWith(text,'en','zh',expect.objectContaining({...ctx,residentRetry:true,onPartial:undefined}))
      expect(ctx.onPartial).toBeTypeOf('function')
      expect(ctx.residentRetry).toBeUndefined()
      expect(router.getTelemetry().map(e=>e.engineId)).toEqual([second.id])
      expect((await router.translate('next','en','zh',ctx,undefined,{})).engineId).toBe(fast.id)
    } finally { spy.mockRestore() }
  })
  it.each(['cold','busy','unknown','pressure','cooldown','low-power','unsupported','remote','unrelated','transport'])('preserves ordinary retry for %s',async reason => {
    const {router,fast,quality,ctx,spy,invalid,state}=await settings()
    try {
      const attempt={}
      if (reason==='remote') Object.assign(quality,{isOffline:false})
      if (reason==='unsupported') quality.supportsDirection.mockReturnValue(false)
      if (reason==='unrelated') Object.assign(quality,{id:'another-local-model'})
      if (reason==='cold') quality.canRetryFromMemory.mockReturnValue(false)
      if (reason==='busy') fast.canRetryFromMemory.mockReturnValue(false)
      if (['pressure','unknown','low-power','cooldown'].includes(reason)) {
        spy.mockReturnValue({ ...state, memoryPressure:reason==='pressure'?'warning':reason==='unknown'?'unknown':'nominal',
          lowPowerMode:reason==='low-power',auxiliaryWorkPaused:reason==='cooldown' })
      }
      const failure=reason==='transport'?new Error('Worker process exited'):invalid
      fast.translate.mockRejectedValueOnce(failure)
      await expect(router.translate('Route','en','zh',ctx,undefined,attempt)).rejects.toBe(failure)
      expect((await router.translate('Route','en','zh',ctx,undefined,attempt)).engineId).toBe(fast.id)
      expect(quality.translate).not.toHaveBeenCalled()
      expect(fast.translate).toHaveBeenCalledTimes(2)
    } finally { spy.mockRestore() }
  })
  it.each(['english', 'japanese', 'korean', 'native-yue', 'quality-busy', 'fast-busy', 'pressure', 'stale',
    'source-zh', 'unlisted', 'terms', 'web', 'one-shot', 'no-history', 'disabled', 'deadline'])(
    'offers the language-aware retry only on an eligible rejected final (%s)', async mode => {
      const {router,fast,quality,spy,state} = await settings()
      const start = performance.now()
      const context: TranslateContext = {
        previousSegments: mode === 'no-history' ? [] : [{source:'今日天晴。',translated:'A clear day.'}],
        ...(mode !== 'source-zh' && mode !== 'native-yue' && {captionSource:'yue'}),
        ...(mode === 'terms' && {glossary:[{source:'車',target:'car'}]}),
        ...(mode === 'web' && {pagePrompt:true})
      }
      try {
        if (mode === 'disabled') router.setConfig({enabled:false})
        await router.translate('開車',mode === 'native-yue' ? 'yue' : 'zh',
          mode === 'japanese' ? 'ja' : mode === 'korean' ? 'ko' : mode === 'unlisted' ? 'fr' : 'en',
          context, undefined, mode === 'one-shot' ? undefined : {})
        const offer = fast.translate.mock.calls[0]?.[3]?.canRetryDialect
        expect(context.canRetryDialect).toBeUndefined()
        expect(quality.canRetryFromMemory).not.toHaveBeenCalled()
        if (mode === 'quality-busy') quality.canRetryFromMemory.mockReturnValue(false)
        if (mode === 'fast-busy') fast.canRetryFromMemory.mockReturnValue(false)
        if (mode === 'pressure') spy.mockReturnValue({...state, memoryPressure:'warning'})
        if (mode === 'stale') router.setGlossary([])
        const clock = mode === 'deadline' ? vi.spyOn(performance,'now').mockReturnValue(start+1500) : undefined
        try {
          expect(offer?.() ?? false).toBe(['english','japanese','korean','native-yue'].includes(mode))
        } finally { clock?.mockRestore() }
      } finally { spy.mockRestore() }
    })
  it('discards a late resident retry if its glossary changes during decoding', async () => {
    const {router,fast,quality,ctx,spy,invalid}=await settings()
    try {
      const attempt={}
      fast.translate.mockRejectedValueOnce(invalid)
      await expect(router.translate('Route','en','zh',ctx,undefined,attempt)).rejects.toBe(invalid)
      quality.translate.mockImplementationOnce(async () => {
        router.setGlossary([{source:'Route',target:'行程'}])
        return '路線'
      })
      await expect(router.translate('Route','en','zh',ctx,undefined,attempt)).rejects.toBe(invalid)
      expect(router.getTelemetry()).toHaveLength(0)
      expect(quality.translate).toHaveBeenCalledOnce()
    } finally { spy.mockRestore() }
  })
  it.each(['config','glossary','engine','cancel'])('does not revive old work after %s',async change=>{
    const {router,fast,quality,ctx,spy,invalid}=await settings()
    try {
      const attempt={}
      fast.translate.mockRejectedValueOnce(invalid)
      await expect(router.translate('Route','en','zh',ctx,undefined,attempt)).rejects.toBe(invalid)
      if(change==='config')router.setConfig({enabled:false})
      if(change==='glossary')router.setGlossary([])
      if(change==='engine')router.setQualityEngine(createMockEngine('replacement'))
      if(change==='cancel')ctx.signal=AbortSignal.abort()
      await expect(router.translate('Route','en','zh',ctx,undefined,attempt)).rejects.toThrow()
      expect(quality.translate).not.toHaveBeenCalled()
      expect(fast.translate).toHaveBeenCalledOnce()
    } finally { spy.mockRestore() }
  })
})
