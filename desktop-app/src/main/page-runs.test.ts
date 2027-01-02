import { describe, expect, it } from 'vitest'
import { runawayWatch, shortenRuns } from './page-runs'

describe('runs of one sound', () => {
  it('shortens long runs of a letter, a syllable or a word, and nothing else', () => {
    expect(shortenRuns('ドドドドドドドドドドドドという音がした。')).toBe('ドドドドという音がした。')
    expect(shortenRuns('Go go go go go go go go go now')).toBe('Go go go go go now')
    expect(shortenRuns('Noooooooooooooo way')).toBe('Noooo way')
    expect(shortenRuns('やばいやばいやばいやばいやばいやばいやばいやばい！')).toBe('やばいやばいやばいやばい！')
    for (const text of ['No, no, no!', 'はははは、と笑った。', '1,000,000,000', 'It cost 100000 yen.', '待って待って待って']) expect(shortenRuns(text)).toBe(text)
  })

  it('stops an output that keeps repeating, long before its limit', () => {
    const written = (source: string, output: string): number => {
      const runaway = runawayWatch(source)
      for (let i = 0; i < output.length; i++) if (runaway(output[i])) return i + 1
      return 0
    }
    expect(written('A quiet morning at the harbour.', '港口的' + '的'.repeat(200))).toBe(3 + 15)
    expect(written('A quiet morning at the harbour.', '港口' + '早上'.repeat(200))).toBeLessThan(40)
    // A source that repeats may be answered with as many copies, also of a longer word.
    expect(written('ドドドドドドドドドドドドドドドドドドドドドドドドという音がした。', '傳來' + '咚'.repeat(24) + '的聲音。')).toBe(0)
    expect(written('beep beep beep beep beep beep beep beep beep beep', '嗶'.repeat(20))).toBe(0)
    expect(written('ドドドドドドドドドドドドドドドドドドドドドドドドという音がした。', '咚'.repeat(400))).toBeLessThan(70)
    expect(written('ああああああああああああ', '啊'.repeat(400))).toBeLessThan(40)
  })
})
