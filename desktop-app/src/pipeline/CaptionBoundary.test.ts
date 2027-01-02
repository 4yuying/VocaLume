import { describe, expect, it } from 'vitest'
import type { TimedWord } from '../engines/types'
import { prepareLongTurn, captionEnding, findCaptionEnd, letters, pauseAfter, wordBreaks, type CaptionEnding } from './CaptionBoundary'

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
    expect(findCaptionEnd(words, spokenUntil + 0.30, spokenUntil)).toBeNull()
    expect(findCaptionEnd(words, spokenUntil + 0.34, spokenUntil)).toMatchObject({ count: 3 })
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

it('keeps short replies separate only after a pause and a complete predicate', () => {
  const split = (first: string, gap: number) => {
    const words = speak(first, gap, 'いやでも', '違うよ')
    const end = words[words.length - 1].end
    return findCaptionEnd(words, end, end)?.count
  }
  expect(split('分かった', .28)).toBe(1)
  expect(split('分かった', .02)).not.toBe(1)
  expect(split('今のは', .28)).not.toBe(1)
})

it('keeps a short reply separate after a real pause but protects a quote and a continuation', () => {
  const words = speak('そっか', .23, 'ほぼ', '全員')
  expect(findCaptionEnd(words, 1.4, 1.4)?.count).toBe(1)
  expect(findCaptionEnd(speak('そっか', .23, 'って', '言った'), 1.5, 1.5)).toBeNull()
  expect(findCaptionEnd(speak('大丈夫', .23, 'じゃ', 'ない'), 1.4, 1.4)).toBeNull()
  expect(findCaptionEnd(speak('そっか','ほぼ','全員'), 1.25, 1.25)).toBeNull()
  expect(pauseAfter('なるほど')).toBeLessThan(.4)
})

it('uses real trailing silence to commit long live statements but not their unfinished subjects', () => {
  const words = [{text:'あの建物の上からずっと見ていたんだよね。',start:0,end:2.2}]
  expect(findCaptionEnd(words,2.52,2.20,true)?.count).toBe(1)
  expect(findCaptionEnd(words,2.52,2.20)).toBeNull()
  expect(findCaptionEnd(words,2.52,2.47,true)).toBeNull()
  expect(findCaptionEnd([{...words[0],text:'あの建物の上からずっと見ていたので'}],2.52,2.20,true)).toBeNull()
})

it('keeps a separately timed answer when the packet already contains trailing silence', () => {
  const words = speak('この家に入ってください', '。', .4, 'うん、分かった')
  const now = words.at(-1)!.end + 1
  expect(findCaptionEnd(words, now, now-1, true)?.count).toBe(2)
  expect(findCaptionEnd(words, now, now-1)?.count).toBe(3)
  for (const parts of [
    ['この家に入ってください', .1, 'うん、分かった'],
    ['まだ家にいるけど', .5, 'うん、分かった'],
    ['この家に入ってください', .4, 'はいって言ったら'],
    ['「この家に入ってください', .5, 'うん、分かった」']
  ]) {
    const line = speak(...parts)
    const end = line.at(-1)!.end
    expect(findCaptionEnd(line,end+2,end,true)?.count).toBe(line.length)
  }
})

it('only prepares a long live turn at a measured pause and a stable predicate', () => {
  const source = '今のところあの家に入るつもりはありません。'
  expect(prepareLongTurn(source,.128)).toBe(true)
  expect(prepareLongTurn(source,.12)).toBe(false)
  expect(prepareLongTurn(source+'でも',.16)).toBe(false)
  expect(prepareLongTurn('お願いします',.16)).toBe(false)
})

it('closes a long spoken causal clause on recorded silence only in dialogue', () => {
  const words=speak('ここからはみんなで一緒に進んでいきますから')
  const end=words[0].end
  expect(findCaptionEnd(words,end+.4,end,true)?.count).toBe(1)
  expect(findCaptionEnd(words,end+.4,end+.22,true)).toBeNull()
  expect(findCaptionEnd(words,end+.4,end,false)).toBeNull()
  const quote=speak('「ここからはみんなで一緒に進んでいきますから')
  expect(findCaptionEnd(quote,end+.4,end,true)).toBeNull()
})

it('keeps parallel clauses together until their shared negative is available',()=>{
  const open=speak('お話することも、')
  const end=open.at(-1)!.end
  expect(findCaptionEnd(open,end+.52,end,true)).toBeNull()
  const whole=speak('お話することも、',.25,'交流することがそもそもなかったから')
  const last=whole.at(-1)!.end
  expect(findCaptionEnd(whole,last+.38,last,true)?.count).toBe(whole.length)
})

it('waits for the shared negative predicate of a live enumeration, with a bounded pause', () => {
  const list = speak('やっぱり', 'お話する', 'ことも、')
  const end = list.at(-1)!.end
  expect(findCaptionEnd(list, end + 1.25, end, true)).toBeNull()
  expect(findCaptionEnd(list, end + 1.45, end, true)?.count).toBe(list.length)
  expect(pauseAfter('話すことも。', true)).toBe(1.4)
  expect(pauseAfter('話すことも。')).toBeLessThan(1.4)
  const full = speak('お話する', 'ことも、', .65, '交流する', 'ことが', 'なかったから')
  const stop = full.at(-1)!.end
  expect(findCaptionEnd(full, stop + .4, stop, true)?.count).toBe(full.length)
  expect(pauseAfter('それしかないです。', true)).toBe(.32)
})

it('prepares complete conversational turns without cutting off a continuation', () => {
  const turn = 'さっきのところは俺が指示できてなかったよ。'
  expect(prepareLongTurn(turn, .14)).toBe(true)
  expect(prepareLongTurn(turn + 'でも', .14)).toBe(false)
  expect(prepareLongTurn(turn, .10)).toBe(false)
})

describe('acoustic turns for uninterrupted Japanese captions', () => {
  it('separates a repeated opening only across a word-timed breath', () => {
    const a = speak('本','当',.56,'本','当に','動いた','のか')
    expect(findCaptionEnd(a, a.at(-1)!.end, a.at(-1)!.end)).toMatchObject({ count: 2 })
    for (const x of [speak('本当', .08, '本当に'), speak('ここで',.52,'ここで','待つ'),
      speak('先生',.48,'学生','です'), speak('「昨日', .6, '昨日から」'), speak('35',.6,'35分')]) {
      const stop = x.at(-1)!.end
      expect(findCaptionEnd(x, stop, stop)).not.toMatchObject({ count: 1 })
    }
  })
  it('requires a sentence-final particle, not a conditional or a quote', () => {
    expect(pauseAfter('次の映画はもう予約してあるからね')).toBeLessThanOrEqual(.32)
    expect(pauseAfter('次の映画はもう予約してあるから')).toBeGreaterThan(.5)
    expect(pauseAfter('「新しい本を取りに行くからね')).toBeGreaterThan(.4)
    expect(pauseAfter('今からね')).toBeGreaterThan(.4)
  })
  it('only advances a settled opinion before an independently heard new topic', () => {
    const x = speak('一緒に','行きたい','んだ','けど','それは','別の話')
    expect(findCaptionEnd(x,x.at(-1)!.end,x.at(-1)!.end)).toMatchObject({count:4})
    const y=speak('一緒に','行きたい','んだ','けど','まだ')
    expect(findCaptionEnd(y,y.at(-1)!.end,y.at(-1)!.end)).toBeNull()
  })
})

describe('a withdrawn stop after a spoken topic', () => {
  const prior = (topic: string) => ({ unchanged: false, stops: [{ heard: letters(topic), at: 1.36 }] })
  const span = (topic: string, gap = .32): TimedWord[] => [
    { text: topic, start: .04, end: 1.36 },
    { text: '部品を替え', start: 1.36 + gap, end: 1.76 + gap },
    { text: 'ませんでした', start: 1.76 + gap, end: 2.32 + gap }
  ]

  it.each(['週末の当番はね、', '隣の整備士さんもね'])('keeps the predicate with %s on either reading', topic => {
    const words = span(topic)
    for (const clear of [false, true]) {
      expect(findCaptionEnd(words, 2.68, 2.68, false, clear, prior(topic))).toBeNull()
      expect(findCaptionEnd(words, 3.04, 2.64, false, clear, prior(topic))).toMatchObject({ count: 3 })
    }
  })

  it('keeps a resumed topic open until more words or a genuine stop', () => {
    const topic = '会場の案内係はね'
    const head = span(topic).slice(0, 1)
    const earlier = { ...prior(topic), rest: 1.46 }
    expect(findCaptionEnd(head, 1.76, 1.76, false, true, earlier)).toBeNull()
    const agreed = { ...earlier, unchanged: true }
    expect(findCaptionEnd(head, 2.24, 2.24, false, true, agreed)).toEqual({ at: 1.71, count: 1 })
    expect(findCaptionEnd(head, 2.26, 1.36, false, true, prior(topic))).toMatchObject({ count: 1 })
    expect(findCaptionEnd(span(topic, .64), 3, 3, false, true, prior(topic))).toMatchObject({ count: 1 })
  })

  it('does not use a withdrawn stop to shorten the word timeout over continuing sound', () => {
    const topic = '病棟の受付もね'
    const head = span(topic).slice(0, 1)
    const agreed = { ...prior(topic), unchanged: true }
    for (const clear of [false, true]) {
      expect(findCaptionEnd(head, 2.08, 2.08, false, clear, agreed)).toBeNull()
      expect(findCaptionEnd(head, 2.4, 2.4, false, clear, prior(topic))).toBeNull()
      expect(findCaptionEnd(head, 2.4, 1.36, false, clear, agreed)).toMatchObject({ count: 1 })
      expect(findCaptionEnd(head, 2.9, 2.9, false, clear, agreed)).toMatchObject({ count: 1 })
      expect(findCaptionEnd(span(topic + '。').slice(0, 1), 2.08, 2.08, false, clear, agreed)).toMatchObject({ count: 1 })
    }
  })

  it('still separates a timed reply when the previous topic lost its punctuation', () => {
    const topic = '今週の当番はね'
    for (const text of ['はい、わかりました', 'いや、受付だけです', 'えっ？明日ですか']) {
      const words = [span(topic)[0], { text, start: 1.60, end: 2.32 }]
      expect(findCaptionEnd(words, 2.4, 2.4, false, true, prior(topic))).toMatchObject({ count: 1 })
    }
  })

  it('retains explicit turns, requests, conjectures and two actual calls', () => {
    for (const text of ['点検が終わったよね', '帽子を持ってきてね', '新しい部品かもね', 'それなら私もね！']) {
      expect(findCaptionEnd(span(text), 2.68, 2.68, false, true, prior(text))).toMatchObject({ count: 1 })
    }
    const calls = speak('私もね', .48, '私もね', '参加します')
    expect(findCaptionEnd(calls, calls[2].end, calls[2].end)).toMatchObject({ count: 1 })
  })
})
