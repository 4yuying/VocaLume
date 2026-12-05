/** Portable native smoke for the pinned Korean Zipformer model on Windows/Linux. */
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { pipeline } = require('node:stream/promises')
const fs = require('node:fs')
const path = require('node:path')
const spec = require('../src/engines/stt/korean-zipformer-model.json')

const modelDir = process.argv[2]
if (!modelDir) throw new Error('Usage: node scripts/smoke-korean-zipformer.cjs MODEL_DIR [--download]')
const filePath = key => path.join(modelDir, spec.files[key].name)
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')

async function prepare() {
  fs.mkdirSync(modelDir, { recursive: true })
  for (const file of Object.values(spec.files)) {
    const destination = path.join(modelDir, file.name)
    if (fs.existsSync(destination) && digest(destination) === file.sha256) continue
    if (!process.argv.includes('--download')) throw new Error(`Missing or invalid model file: ${file.name}`)
    const temporary = destination + '.part'
    const url = `https://huggingface.co/${spec.repository}/resolve/${spec.revision}/${file.name}`
    const response = await fetch(url, { redirect: 'follow' })
    if (!response.ok || !response.body) throw new Error(`Download failed for ${file.name}: HTTP ${response.status}`)
    try {
      await pipeline(response.body, fs.createWriteStream(temporary))
      assert.equal(digest(temporary), file.sha256, `Model digest mismatch: ${file.name}`)
      fs.rmSync(destination, { force: true })
      fs.renameSync(temporary, destination)
    } finally {
      fs.rmSync(temporary, { force: true })
    }
  }
}

async function main() {
  await prepare()

  const { OnlineRecognizer } = require('sherpa-onnx-node')
  const recognizer = new OnlineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: filePath('encoder'), decoder: filePath('decoder'), joiner: filePath('joiner')
      },
      tokens: filePath('tokens'), numThreads: 2, provider: 'cpu', debug: 0, modelType: 'zipformer2'
    },
    decodingMethod: 'modified_beam_search', maxActivePaths: 8, enableEndpoint: 0
  })
  const stream = recognizer.createStream()
  stream.acceptWaveform({ samples: new Float32Array(2560), sampleRate: 16000 })
  while (recognizer.isReady(stream)) recognizer.decode(stream)
  stream.acceptWaveform({ samples: new Float32Array(32 * 640), sampleRate: 16000 })
  while (recognizer.isReady(stream)) recognizer.decode(stream)
  stream.inputFinished()
  while (recognizer.isReady(stream)) recognizer.decode(stream)
  assert.equal(typeof recognizer.getResult(stream).text, 'string')
  console.log(JSON.stringify({ platform: process.platform, arch: process.arch, nativeLoaded: true, decodeCompleted: true }))
}

void main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
