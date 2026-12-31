/** Validate the Windows x64 payload before its installer is uploaded. */
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const asar = require('@electron/asar')
const verifyRuntimeFiles = require('./verify-runtime-files.cjs')

const project = path.resolve(__dirname, '..')
const app = path.resolve(process.argv[2] || 'dist/win-unpacked')
const resources = path.join(app, 'resources')
const archive = path.join(resources, 'app.asar')
const executable = require('./verify-windows-haas.cjs')(app, project)
const entries = new Set(asar.listPackage(archive).map(entry => entry.replaceAll('\\', '/')))
verifyRuntimeFiles(resources, entries, 'win32', 'x64')
require('./windows-whisper.cjs').verify(app)

const webOnly = /^(?:@protobufjs\/[^/]+|flatbuffers|guid-typescript|long|platform|protobufjs)$/u
const lock = JSON.parse(fs.readFileSync(path.join(project, 'package-lock.json'), 'utf8'))
for (const [location, metadata] of Object.entries(lock.packages)) {
  const name = location.replace(/^node_modules\//u, '').split('/node_modules/').at(-1)
  if (metadata.dev || name === 'onnxruntime-web' || webOnly.test(name)) continue
  const dependencies = { ...metadata.dependencies, ...metadata.optionalDependencies, ...metadata.peerDependencies }
  for (const dependency of Object.keys(dependencies)) {
    assert(!webOnly.test(dependency), `Windows runtime dependency would be excluded: ${location} → ${dependency}`)
  }
}

const provenance = verifyRuntimeFiles.verifyCompiled(archive, project)

const excluded = [
  /\/(?:haas-ja(?:-win-x64)?(?:\/|$)|speech\.(?:exe|dll)$)|\.gguf$/i,
  /\/node_modules\/(?:onnxruntime-web|naudiodon|segfault-handler|deepfilternet3-noise-filter|@ricky0123\/vad-web)(?:\/|$)/,
  /\/node_modules\/(?:@protobufjs\/[^/]+|flatbuffers|guid-typescript|long|platform|protobufjs)(?:\/|$)/,
  /\/node_modules\/node-llama-cpp\/llama\/(?:gitRelease\.bundle|CMakeLists\.txt|(?:addon|cmake|toolchains|xpack)(?:\/|$))/,
  /\/node_modules\/@node-llama-cpp\/win-[^/]+\/bins\/.*\.(?:lib|exp|pdb)$/,
  /\/node_modules\/@huggingface\/transformers\/dist\/(?:transformers(?:\.min|\.web(?:\.min)?)?\.js(?:\.map)?|ort-wasm-[^/]+\.(?:mjs|wasm))$/,
  /\/node_modules\/kokoro-js\/dist\/kokoro\.web\.js$/,
  /^\/out\/renderer\/vad\/ort-wasm-simd-threaded\.(?:jsep|jspi|asyncify)\.(?:wasm|mjs)$/
]
for (const entry of entries) {
  assert(!excluded.some(pattern => pattern.test(entry)), 'Unused Windows payload: ' + entry)
  const ort = entry.match(/\/node_modules\/onnxruntime-node\/bin\/napi-v3\/([^/]+)(?:\/([^/]+))?/)
  if (ort) assert(ort[1] === 'win32' && (!ort[2] || ort[2] === 'x64'), 'Foreign ONNX Runtime file: ' + entry)
  const whisper = entry.match(/\/node_modules\/@kutalia\/whisper-node-addon\/dist\/((?:darwin|mac|linux|win|win32)-[^/]+)/)
  if (whisper) assert(whisper[1] === 'win32-x64', 'Foreign Whisper file: ' + entry)
  const llama = entry.match(/\/node_modules\/@node-llama-cpp\/((?:linux|mac|win)-[^/]+)/)
  if (llama) assert(/^win-x64(?:-|$)/.test(llama[1]), 'Foreign llama file: ' + entry)
}

const extractor = verifyRuntimeFiles.regularFile(resources, '7zip/7za.exe')
assert.equal(createHash('sha256').update(fs.readFileSync(extractor)).digest('hex'),
  'dd3757f31c97e33776f2590317d4fb12f2da075db3dbb1e3f94d0f2a01d84ffa', 'Unexpected 7-Zip executable')
verifyRuntimeFiles.regularFile(resources, '7zip/License.txt')

const bridges = path.join(resources, 'bridge-scripts')
for (const file of ['ane-translate-bridge.py', 'mlx-whisper-bridge.py', 'bin/fluid-audio-bridge', 'bin/voice-tone-helper', 'bin/capture-claim-helper']) {
  assert(!fs.existsSync(path.join(bridges, file)), 'Apple-only bridge in Windows payload: ' + file)
}
for (const file of ['careless-whisper-bridge.py', 'moonshine-tiny-ja-bridge.py', 'sensevoice-bridge.py']) {
  assert(fs.statSync(path.join(bridges, file)).size > 0, 'Missing cross-platform bridge: ' + file)
}

for (const file of [
  'out/main/audio-analysis-worker.js',
  'out/main/whisper-worker.js',
  'out/main/sensevoice-worker.js',
  'out/main/korean-zipformer-worker.js',
  'node_modules/@kutalia/whisper-node-addon/dist/win32-x64/whisper.node',
  'node_modules/onnxruntime-node/bin/napi-v3/win32/x64/DirectML.dll',
  'node_modules/@node-llama-cpp/win-x64/bins/win-x64/llama-addon.node',
  'node_modules/@node-llama-cpp/win-x64-vulkan/bins/win-x64-vulkan/llama-addon.node',
  'node_modules/@node-llama-cpp/win-x64-cuda/bins/win-x64-cuda/llama-addon.node',
  'node_modules/@node-llama-cpp/win-x64-cuda-ext/bins/win-x64-cuda/fallback/ggml-cuda.dll'
]) assert(entries.has('/' + file), 'Missing Windows runtime: ' + file)

require('./verify-native-engines.cjs')(executable, archive, 'win32')
console.log(JSON.stringify({ version: provenance.version, entries: entries.size, nativeLoadTested: true }))
