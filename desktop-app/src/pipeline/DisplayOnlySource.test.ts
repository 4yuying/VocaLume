import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import type { STTResult, TranslationResult } from '../engines/types'
import { isSourcePreview } from '../renderer/source-preview'
import { ContextBuffer } from './ContextBuffer'
import { LocalAgreement } from './LocalAgreement'
import { StreamingProcessor, type StreamingDeps } from './StreamingProcessor'
import { StreamingRecognition } from './StreamingRecognition'

afterEach(() => { vi.restoreAllMocks() })

const source = {
  isInterim: true, displayOnlySource: true, sourceText: '話の続き', translatedText: '',
  sourceLanguage: 'ja', targetLanguage: 'zh', timestamp: 1
} satisfies TranslationResult

it('admits only vetted original previews, leaving dictation, drafts and finals alone', () => {
  expect(isSourcePreview(source)).toBe(true)
  expect(isSourcePreview({ ...source, displayOnlySource: undefined, guide: { pauseSamples: 512 } })).toBe(true)
  for (const change of [
    { displayOnlySource: undefined }, { transcriptionOnly: true }, { sourceLanguage: 'en' },
    { translationFailed: true }, { translatedText: '暫譯' }, { isInterim: false }, { sourceText: ' ' }
  ]) expect(isSourcePreview({ ...source, ...change })).toBe(false)
  expect(isSourcePreview(null)).toBe(false)
})

it.each([{ reset: false, glance: true }, { reset: false, glance: false }, { reset: true, glance: true }])(
  'keeps a display prefix out of boundaries and history %j', async ({ reset, glance }) => {
    const emitter = new EventEmitter()
    const previews: TranslationResult[] = []
    const final = vi.fn(), translate = vi.fn(), agreement = new LocalAgreement()
    const update = vi.spyOn(agreement, 'update')
    emitter.on('interim-result', item => previews.push(item))
    emitter.on('result', final)
    const processor = new StreamingProcessor({
      emitter, agreement, contextBuffer: new ContextBuffer(),
      getSTTEngine: () => ({ id: 'haas-ja-fast', recognizeWords: vi.fn() }),
      getTranslator: () => ({ id: 'plamo-3', translate }), translateFinal: translate,
      getGlossary: () => [], getSourceLanguage: () => 'ja', resolveTargetLanguage: () => 'zh',
      getGeneration: () => 1, incrementProcessing() {}, decrementProcessing() {}
    } as unknown as StreamingDeps)
    let finish!: (result: STTResult) => void
    const read = vi.spyOn(StreamingRecognition.prototype, 'process').mockImplementationOnce(
      () => new Promise<STTResult>(resolve => { finish = resolve })
    )
    try {
      vi.spyOn(processor, 'previewDelayMs').mockReturnValue(0)
      const pending = processor.processStreaming(new Float32Array(16000), 16000, {
        guided: true, ...(glance && { glance: true as const }), segment: 'a:1', captureStartSample: 0,
        captureEndSample: 16000, speechEndSample: 16000, speechSeconds: 1
      })
      expect(read).toHaveBeenCalledOnce()
      if (reset) processor.reset()
      finish({ text: '', shown: source.sourceText, language: 'ja', isFinal: false, timestamp: 1,
        ...(!glance && { guide: { pauseSamples: 512 } }) })
      const returned = await pending
      if (glance || reset) expect(returned).toBeNull()
      else expect(returned).toMatchObject({ sourceText: '', guide: { pauseSamples: 512 } })
      expect(previews).toHaveLength(reset ? 0 : 1)
      if (!reset) {
        expect(isSourcePreview(previews[0]!)).toBe(true)
        expect(previews[0]?.sourceText).toBe(source.sourceText)
        expect(previews[0]?.guide).toBeUndefined()
      }
      expect(update).not.toHaveBeenCalled()
      expect(translate).not.toHaveBeenCalled()
      expect(final).not.toHaveBeenCalled()
    } finally { processor.reset() }
})
