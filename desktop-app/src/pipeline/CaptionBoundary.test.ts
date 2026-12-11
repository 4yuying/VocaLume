import { describe, expect, it } from 'vitest'
import type { TimedWord } from '../engines/types'
import { captionEnding, findCaptionEnd, letters, pauseAfter, wordBreaks, type CaptionEnding } from './CaptionBoundary'

/** Words said one after another. A number is a silence in seconds. */
function speak(...parts: Array<string | number>): TimedWord[] {
  const words: TimedWord[] = []
  let at = 0
  for (const part of parts) {
    if (typeof part === 'number') { at += part; continue }
    const end = at + letters(part).length * 0.15
    words.push({ text: part, start: at, end })
    at = end
  }
  return words
}

describe('captionEnding', () => {
  it.each<[CaptionEnding, string[]]>([
    ['sentence', ['すごい!', '本当ですか？', '行きましょう。']],
    ['statement', ['いいな', '行きたいなぁ', 'そうなるわ', '一人いるか', 'どうだろうね', '思うよ', '楽しみにしようぜ',
      'ありがとうございました', 'だったんだ', '買えるかな', '元気ですか', '寝ようか']],
    ['clause', ['遊んで', '断れなくて', '休みだから', 'だし', 'ませんけど', 'でも', '知らんけど']],
    ['predicate', ['分からん', 'やばい', '公開されるそう']],
    ['word', ['普段はおとな', 'まあ結局シールド今ん', 'そんな', '言わ', 'いつか', 'なにか', '四国八十八か', 'もし',
      'お疲れさ', '大きな', 'それ、お金', 'パッチノート']],
    ['particle', ['みたいな', 'その段階で', 'ここから', '今日は', '今日は。', '何時から', '無理なんか']]
  ])('reads a caption that stops at a %s', (ending, texts) => {
    for (const text of texts) expect([text, captionEnding(text)]).toEqual([text, ending])
  })
})

it('waits longer after words that expect more', () => {
  expect(pauseAfter('行きました。')).toBeLessThan(pauseAfter('休みだから'))
  expect(pauseAfter('休みだから')).toBeLessThan(pauseAfter('今日は'))
})

it('ends a clause after 0.7 s of silence, but still waits longer after a trailing particle', () => {
  expect(captionEnding('休みだから')).toBe('clause')
  expect(pauseAfter('休みだから')).toBe(0.7)
  expect(pauseAfter('今日は')).toBeGreaterThan(1)
})

it.each([
  ['公開·さ·れる·そう·なので|楽しみ'],
  ['分·か·り·ま·した|次に'],
  ['言·わ·せん'],
  ['思う·よ|でも·さ'],
  ['行方·不明·者·届'],
  ['ありがとう·ご·ざ·い·ます'],
  ['提出·しま·した'],
  ['千葉·県·柏·市内'],
  ['お疲れ様·です|皆様']
])('separates words that stand alone in %s', marked => {
  const breaks = wordBreaks(marked.replace(/[·|]/g, ''))
  let shown = ''
  ;[...marked.replace(/[·|]/g, '')].forEach((letter, i) => {
    shown += (breaks.has(i) ? (breaks.get(i) ? '|' : '·') : '') + letter
  })
  expect(shown).toBe(marked)
})

describe('findCaptionEnd', () => {
  it('finds no end while the speaker is in the middle of a sentence', () => {
    const words = speak('今日は', '友達と', '一緒に')
    expect(findCaptionEnd(words, words[2].end, words[2].end)).toBeNull()
  })

  it('finds no end without recognized words', () => {
    expect(findCaptionEnd([], 5, 5)).toBeNull()
    expect(findCaptionEnd([{ text: '。', start: 0, end: 0.1 }], 5, 5)).toBeNull()
  })

  it('ends a finished sentence after a short pause', () => {
    const words = speak('今日は', '買い物に', '行きました')
    const spokenUntil = words[2].end
    expect(findCaptionEnd(words, spokenUntil + 0.4, spokenUntil)).toBeNull()
    const end = findCaptionEnd(words, spokenUntil + 0.6, spokenUntil)
    expect(end).toMatchObject({ count: 3 })
    expect(end!.at).toBeGreaterThan(spokenUntil)
  })

  it('needs a longer silence between words while other sound goes on', () => {
    const words = speak('今日は', '買い物に', '行きました')
    const now = words[2].end + 0.8
    expect(findCaptionEnd(words, now, now)).toBeNull()
    expect(findCaptionEnd(words, now + 0.4, now + 0.4)).toMatchObject({ count: 3 })
  })

  it('ends a sentence when the next one has begun', () => {
    const words = speak('今日は', '買い物に', '行きました', 0.3, 'それから', '映画も', '見ました')
    const now = words[5].end
    const end = findCaptionEnd(words, now, now)
    expect(end).toMatchObject({ count: 3 })
    expect(end!.at).toBeGreaterThanOrEqual(words[2].end)
    expect(end!.at).toBeLessThanOrEqual(words[3].start)
  })

  it('leaves the newest words open because they still change', () => {
    const words = speak('今日は', '買い物に', '行きました', 'それ')
    expect(findCaptionEnd(words, words[3].end, words[3].end)).toBeNull()
  })

  it('accepts a weaker break once the caption is long', () => {
    const words = speak('昨日の', '友達が', '家に', '来て', 'ゲームを', '朝まで', 'ずっと', 'みんなで', '楽しく')
    const early = words.slice(0, 6)
    expect(findCaptionEnd(early, early[5].end, early[5].end)).toBeNull()
    expect(findCaptionEnd(words, words[8].end, words[8].end)).toMatchObject({ count: 4 })
  })

  it('keeps a word with the particle that follows it', () => {
    const words = speak('昨日は', '本当に', '楽しかった', 'です', 'よ', 'また', '遊び', 'ましょう')
    expect(findCaptionEnd(words, words[7].end, words[7].end)).toMatchObject({ count: 5 })
  })
})
