import { expect, it, vi } from 'vitest'
import type { TranslatorEngine } from '../engines/types'
import { TranslationPipeline } from './TranslationPipeline'

const worker = vi.hoisted(() => ({ isAlive: true, sendRequest: vi.fn() }))
vi.mock('../main/worker-pool', () => ({ workerPool: worker }))

const heard = '我哋聽日去王角。'
const corrected = '我哋聽日去旺角。'
const original = '我們明天去王角。'
const written = '我們明天去旺角。'
const glossary = [{ source: '旺角', target: '旺角' }]

async function caption(path: 'queued' | 'serial' | 'process', source: 'yue' | 'auto', rewrite: string | Error) {
  const p = new TranslationPipeline()
  const revision = vi.fn()
  p.on('ger-corrected', revision)
  worker.sendRequest.mockResolvedValue(corrected)
  const translate = vi.fn<TranslatorEngine['translate']>().mockResolvedValueOnce(original)
  if (rewrite instanceof Error) translate.mockRejectedValueOnce(rewrite)
  else translate.mockResolvedValueOnce(rewrite)
  const translateSSBD = vi.fn(async () => corrected)
  p.registerSTT('fixture', () => ({
    id: 'fixture', name: 'fixture', isOffline: true,
    initialize: async () => {}, dispose: async () => {},
    processAudio: async () => ({ text: heard, language: 'zh' as const, timestamp: 1, isFinal: true, confidence: .4 })
  }))
  p.registerTranslator('hunyuan-mt-3', () => ({
    id: 'hunyuan-mt-3', name: 'fixture', isOffline: true,
    initialize: async () => {}, dispose: async () => {},
    translate, translateSSBD, translateSimulMt: async () => original
  }))
  try {
    p.setLanguageConfig(source, 'zh')
    p.setGlossary(glossary)
    p.setGEREnabled(true)
    p.setSimulMt(path === 'serial', 2)
    await p.switchEngine({ mode: 'cascade', sttEngineId: 'fixture', translatorEngineId: 'hunyuan-mt-3' })
    p.start()
    const method = path === 'process' ? 'process' : 'finalizeStreaming'
    const final = await p[method](new Float32Array(16000).fill(.1), 16000)
    // Both mocked stages resolve in microtasks, including rejected rewrites.
    await new Promise<void>(resolve => setImmediate(resolve))
    return { final, revision, translate, translateSSBD }
  } finally { await p.dispose() }
}

for (const path of ['queued', 'serial', 'process'] as const) {
  it('rewrites a zh-tagged Cantonese GER correction on the ' + path + ' path', async () => {
    const { final, revision, translate, translateSSBD } = await caption(path, 'yue', written)
    expect(final?.translatedText).toBe(original)
    expect(translate).toHaveBeenCalledTimes(2)
    expect(translate).toHaveBeenLastCalledWith(corrected, 'zh', 'zh', expect.objectContaining({
      cantoneseToWrittenChinese: true, glossary, previousSegments: [], signal: expect.any(AbortSignal)
    }))
    expect(translateSSBD).not.toHaveBeenCalled()
    expect(revision).toHaveBeenCalledOnce()
    expect(revision).toHaveBeenCalledWith(expect.objectContaining({
      sourceText: corrected, translatedText: written, sourceLanguage: 'zh', targetLanguage: 'zh',
      timestamp: final?.timestamp, captionRevision: 1, translationStage: 'ger-corrected'
    }))
  })
}

it('keeps the written final if the optional rewrite fails, is blank or echoes the correction', async () => {
  for (const reply of [new Error('unavailable'), ' ', corrected]) {
    const { final, revision, translate } = await caption('serial', 'yue', reply)
    expect(final?.translatedText).toBe(original)
    expect(translate).toHaveBeenCalledTimes(2)
    expect(revision).not.toHaveBeenCalled()
  }
})

it('keeps ordinary same-language correction when Cantonese was not selected', async () => {
  const { revision, translate } = await caption('queued', 'auto', written)
  expect(translate).not.toHaveBeenCalled()
  expect(revision).toHaveBeenCalledWith(expect.objectContaining({ translatedText: corrected }))
})
