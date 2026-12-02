const byteFallbackScore = -10_000_000
const specialIds = { bos: 1, tag: 16, key: 17, val: 18, msg: 19, index: 20, item: 21 }
const utf8 = new TextEncoder()

// PLaMo uses a scored unigram vocabulary. The generic llama.cpp build in
// Wllama can run its weights but does not encode this vocabulary correctly.
export function createPlamoTokenizer(jsonLines) {
  const vocabulary = new Map()
  const longest = new Map()
  const bytes = new Uint32Array(256)

  jsonLines.trimEnd().split('\n').forEach((line, id) => {
    const [piece, score, type] = JSON.parse(line)
    if (type === 'BYTE') {
      bytes[Number.parseInt(piece.slice(3, 5), 16)] = id
    } else if (piece && type !== 'CONTROL' && type !== 'UNKNOWN') {
      vocabulary.set(piece, { id, score: Math.round(score * 10_000) })
      const characters = Array.from(piece)
      longest.set(characters[0], Math.max(characters.length, longest.get(characters[0]) ?? 0))
    }
  })

  function encodeChunk(text) {
    const characters = Array.from(text)
    const size = characters.length
    const scores = new Float64Array(size + 1)
    const choices = new Array(size)
    for (let offset = size - 1; offset >= 0; offset--) {
      let best = scores[offset + 1] + byteFallbackScore
      let count = 1
      let id
      let piece = ''
      const limit = Math.min(longest.get(characters[offset]) ?? 0, size - offset)
      for (let length = 1; length <= limit; length++) {
        piece += characters[offset + length - 1]
        const token = vocabulary.get(piece)
        if (!token) continue
        const score = token.score + scores[offset + length]
        if (score >= best) {
          best = score
          count = length
          id = token.id
        }
      }
      scores[offset] = best
      choices[offset] = { id, count }
    }
    const tokens = []
    for (let offset = 0; offset < size;) {
      const { id, count } = choices[offset]
      if (id === undefined) {
        for (const byte of utf8.encode(characters[offset])) tokens.push(bytes[byte])
      } else {
        tokens.push(id)
      }
      offset += count
    }
    return tokens
  }

  return text => text.split(/( {2,}|([^\n])\2{3,})/u).flatMap((chunk, index) =>
    index % 3 === 2 || !chunk ? [] : encodeChunk(chunk))
}

const liveTerms = [
  ['スパチャ', '超級留言'],
  ['初見さん', '第一次來的觀眾'],
  ['常連さん', '常來的觀眾'],
  ['雑談枠', '聊天直播']
]

export function plamoTraditionalPrompt(tokenize, text, target = 'zh-hant') {
  const { bos, tag, key, val, msg, index, item } = specialIds
  const prompt = [bos, tag, ...tokenize('dataset'), msg, ...tokenize('translation')]
  const terms = target === 'zh-hant' ? liveTerms.filter(([source]) => text.includes(source)) : []
  if (terms.length) {
    prompt.push(tag, ...tokenize('glossary'))
    for (const [source, target] of terms) prompt.push(index, ...tokenize(source), item, ...tokenize(target))
  }
  return prompt.concat(tag, tokenize('input'), key, tokenize('lang'), val, tokenize('ja'), msg, tokenize(text),
    tag, tokenize('output'), key, tokenize('lang'), val, tokenize(target), msg)
}
