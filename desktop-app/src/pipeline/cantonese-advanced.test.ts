import { expect, it, vi } from 'vitest'
import { TranslationPipeline } from './TranslationPipeline'
import { HunyuanMT2Translator } from '../engines/translator/HunyuanMT2Translator'
import { HunyuanMTTranslator } from '../engines/translator/HunyuanMTTranslator'
import { isLocalCaptionTranslator } from '../engine-selection'

const worker = vi.hoisted(() => ({
  isAlive: false, acquire: vi.fn(), release: vi.fn(), sendFireAndForget: vi.fn(),
  sendRequest: vi.fn(async () => '我們已經出發了。')
}))
vi.mock('../main/worker-pool', () => ({workerPool: worker, WorkerTerminatedError: class extends Error {}}))
vi.mock('../engines/model-downloader', () => ({
  getGGUFDir: () => '/fixture',
  downloadGGUF: async (name: string) => '/fixture/' + name,
  getHunyuanMTVariants: () => ({ Q4_K_M: {filename: 'fixture.gguf', url: ''} })
}))

it.each(['hunyuan-mt-2', 'hunyuan-mt'])('uses %s for explicit Cantonese captions even with a zh recognizer tag', async id => {
  for (const [source, tag, method] of [
    ['yue', 'zh', 'process'], ['yue', 'zh', 'finalizeStreaming'], ['yue', 'yue', 'process'],
    ['ja', 'zh', 'process'], ['auto', 'zh', 'finalizeStreaming']
  ] as const) {
    worker.sendRequest.mockClear()
    const text = '我哋已經出發喇。'
    const p = new TranslationPipeline()
    p.registerSTT('fixture', () => ({
      id: 'fixture', name: 'fixture', isOffline: true,
      initialize: async () => {}, dispose: async () => {},
      processAudio: async () => ({ text, language: tag, timestamp: 1, isFinal: true })
    }))
    p.registerTranslator(id, () => id === 'hunyuan-mt-2'
      ? new HunyuanMT2Translator({ variant: '7B-Q4_K_M' }) : new HunyuanMTTranslator())
    try {
      p.setLanguageConfig(source, 'zh')
      await p.switchEngine({ mode: 'cascade', sttEngineId: 'fixture', translatorEngineId: id })
      p.start()
      const result = await p[method](new Float32Array(16000).fill(.1), 16000)
      expect(result?.translatedText).toBe(source === 'yue' ? '我們已經出發了。' : text)
      if (source === 'yue') {
        expect(worker.sendRequest).toHaveBeenCalledOnce()
        expect(worker.sendRequest).toHaveBeenCalledWith(expect.objectContaining({ from: 'yue', to: 'zh' }),
          'translate', expect.objectContaining({ modelType: id }), expect.any(AbortSignal), undefined)
      } else expect(worker.sendRequest).not.toHaveBeenCalled()
      expect(isLocalCaptionTranslator(id)).toBe(false)
    } finally { await p.dispose() }
  }
})
