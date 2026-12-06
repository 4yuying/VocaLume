import { describe, expect, it } from 'vitest'
import { suggestMisheard } from './misheard-suggestions'

const term = { source: '星街すいせい', target: '星街彗星' }

describe('suggestMisheard', () => {
  it('suggests near spellings with their counts and an example', () => {
    const lines = ['今日は星町すいせいの歌枠です', '星町すいせいかわいい']
    expect(suggestMisheard([term], lines)).toEqual([
      { source: '星街すいせい', spelling: '星町すいせい', count: 2, example: lines[0] }
    ])
  })

  it('treats a different kana script as a wrong spelling', () => {
    expect(suggestMisheard([{ source: 'ホロライブ', target: 'hololive' }], ['ほろらいぶの配信']).map((s) => s.spelling))
      .toContain('ほろらいぶ')
  })

  it('ignores the correct term, its parts and spellings already saved', () => {
    expect(suggestMisheard([term], ['星街すいせいさん', 'すいせいが見える'])).toEqual([])
    expect(suggestMisheard([{ ...term, misheard: ['星町すいせい'] }], ['星町すいせいです'])).toEqual([])
  })

  it('skips terms too short or without Japanese characters', () => {
    expect(suggestMisheard([{ source: '宝鐘', target: '寶鐘' }, { source: 'Apex', target: 'Apex' }], ['宝石と Apax'])).toEqual([])
  })
})
