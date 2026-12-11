import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BilingualPair } from './BilingualPair'
import { FLOATING_HISTORY_PAIRS, transcriptHistory, type TranscriptCaption } from './floatingTranscript'

const caption = (n: number): TranscriptCaption => ({ timestamp: 1000 + n, sourceText: `文${n}です。`, translatedText: `第${n}句。` })

describe('floating window transcript', () => {
  it('keeps the latest four finished sentences above the sentence being spoken', () => {
    // Arrange
    const finished = [1, 2, 3, 4, 5].map(caption)
    // Act
    const history = transcriptHistory(finished, true)
    // Assert
    expect(history).toHaveLength(FLOATING_HISTORY_PAIRS)
    expect(history.map(pair => pair.source)).toEqual(['文2です。', '文3です。', '文4です。', '文5です。'])
  })

  it('without a live sentence, the newest finished one is the bottom pair and the three before it sit above', () => {
    const history = transcriptHistory([1, 2, 3, 4].map(caption), false)
    expect(history.map(pair => pair.translation)).toEqual(['第1句。', '第2句。', '第3句。'])
  })

  it('updating the bottom sentence in place leaves the history rows and their keys unchanged', () => {
    const finished = [1, 2, 3].map(caption)
    const before = transcriptHistory(finished, true)
    // More words of the live sentence arrive: the finished list is the same.
    const after = transcriptHistory(finished, true)
    expect(after.map(pair => pair.key)).toEqual(before.map(pair => pair.key))
  })

  it('gives every sentence its own key, even when a revision repeats one', () => {
    const history = transcriptHistory([caption(1), caption(2), { ...caption(2), translatedText: '第2句（修正）。' }, caption(3)], true)
    const keys = history.map(pair => pair.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).toEqual(['caption-1001', 'caption-1002', 'caption-1003'])
  })

  it('a record view can keep every finished sentence', () => {
    expect(transcriptHistory([1, 2, 3, 4, 5, 6].map(caption), true, Infinity)).toHaveLength(6)
  })
})

describe('bilingual pair rendering', () => {
  const render = (props: Partial<Parameters<typeof BilingualPair>[0]> = {}): string => renderToStaticMarkup(createElement(BilingualPair, {
    source: 'エブリンだね', translation: '是艾芙琳啊', showSource: true,
    // A caller's style cannot turn the lines inline or lift them out of the flow.
    sourceStyle: { display: 'inline' }, translationStyle: { display: 'inline' }, ...props
  }))

  it('draws the original and its translation as two separate block lines, original first', () => {
    // Act
    const html = render()
    // Assert
    expect(html).toMatch(/^<div data-pair="" style="display:flex;flex-direction:column;/)
    const source = html.indexOf('data-line="source"'), translation = html.indexOf('data-line="translation"')
    expect(source).toBeGreaterThan(-1)
    expect(translation).toBeGreaterThan(source)
    expect(html.match(/data-line="(source|translation)" style="[^"]*display:block/g)).toHaveLength(2)
    expect(html).not.toMatch(/position:\s*absolute|display:inline/)
    // Neither line contains the other's text.
    expect(html).toContain('>エブリンだね</div><div data-line="translation"')
  })

  it('translation only hides the original line and keeps the translation line', () => {
    const html = render({ showSource: false })
    expect(html).not.toContain('data-line="source"')
    expect(html).toContain('data-line="translation"')
  })
})
