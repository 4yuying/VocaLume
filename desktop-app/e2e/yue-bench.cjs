const fs = require('node:fs')
const assert = require('node:assert/strict')
const { OfflineRecognizer, readWave } = require('sherpa-onnx-node')
const language = process.argv[2]
const modelDir = process.env.YUE_MODELS + '/sherpa-onnx/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17'
async function main() {
  const { joinSpelledInitials } = await import('../src/engines/stt/cantonese-initials.ts')
  const fixtures = JSON.parse(fs.readFileSync('yue-fixtures.json', 'utf8'))
  const recognizer = await OfflineRecognizer.createAsync({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      tokens: modelDir + '/tokens.txt', numThreads: 2, provider: 'cpu',
      senseVoice: { model: modelDir + '/model.int8.onnx', language, useItn: 1 }
    }
  })
  async function decode(row) {
    const { samples, sampleRate } = readWave(row.path)
    assert.equal(sampleRate, 16000)
    const start = performance.now()
    const stream = recognizer.createStream()
    stream.acceptWaveform({ samples, sampleRate })
    const result = await recognizer.decodeAsync(stream)
    const raw = result.text.trim()
    const text = language === 'yue' ? joinSpelledInitials(raw) : raw
    return { ...row, text, tail: performance.now() - start }
  }
  await decode(fixtures[0])
  const rows = []
  for (const fixture of fixtures) rows.push(await decode(fixture))
  fs.writeFileSync('yue-' + language + '.json', JSON.stringify(rows))
}
main().catch(e => { console.error(e); process.exitCode = 1 })
