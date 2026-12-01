import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: false }, utilityProcess: { fork: vi.fn() } }))

import { translationCacheContext } from './TranslationPipeline'
import { TranslationCache } from './TranslationCache'

const question = { source: '怪我はありませんか？', translated: '有沒有受傷？' }
const offer = { source: 'もう一杯お茶はいかがですか？', translated: '要再來一杯茶嗎？' }

describe('final caption cache with caption history', () => {
  it('does not reuse a PLaMo reply translated after a different question', () => {
    const cache = new TranslationCache()
    cache.set('大丈夫です。', 'ja', 'zh', '沒事的。', translationCacheContext('plamo-3', [question]))
    expect(cache.get('大丈夫です。', 'ja', 'zh', translationCacheContext('plamo-3', [offer]))).toBeUndefined()
    expect(cache.get('大丈夫です。', 'ja', 'zh', translationCacheContext('plamo-3', [question]))).toBe('沒事的。')
  })

  it('keeps the text-only key for models without history and for PLaMo without usable history', () => {
    expect(translationCacheContext('hunyuan-mt-15', [question])).toBeUndefined()
    expect(translationCacheContext('plamo-3', [])).toBeUndefined()
    expect(translationCacheContext('plamo-3', [{ source: 'OK', translated: 'OK' }], '準備はできましたか？')).toBe('準備はできましたか？')
  })

  it('keys on the pairs the model can receive, so an older third pair does not split the cache', () => {
    const old = { source: '昨日はありがとう。', translated: '昨天謝謝。' }
    expect(translationCacheContext('plamo-3', [old, offer, question])).toBe(translationCacheContext('plamo-3', [offer, question]))
  })
})
