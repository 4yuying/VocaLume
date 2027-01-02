const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

function regularFile(root, relative, optional = false) {
  // Inspect fixed package paths without following a stale link into the build tree.
  assert(fs.lstatSync(root).isDirectory(), 'Invalid package root')
  let current = root
  for (const part of relative.split('/')) {
    current = path.join(current, part)
    const partStat = fs.lstatSync(current, { throwIfNoEntry: !optional })
    if (!partStat && optional) return undefined
    assert(!partStat.isSymbolicLink(), 'Linked runtime path: ' + relative)
  }
  const stat = fs.statSync(current)
  assert(stat.isFile() && stat.size > 0, 'Empty or invalid runtime file: ' + relative)
  return current
}

function verifyHaas(resources) {
  for (const name of ['speech', 'libspeech.4.dylib', 'Haas-ja-LICENSE.txt', 'speech.cpp-LICENSE.txt']) {
    const file = regularFile(resources, 'haas-ja/' + name)
    if (name === 'speech') fs.accessSync(file, fs.constants.X_OK)
  }
  for (const name of fs.readdirSync(path.join(resources, 'haas-ja'))) {
    assert(!/\.gguf$/i.test(name), 'Unexpected bundled Haas weight: ' + name)
  }
}

const vadAssets = ['silero_vad_legacy.onnx', 'silero_vad_v5.onnx', 'vad.worklet.bundle.min.js',
  'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm', 'deepfilter/v2/pkg/df_bg.wasm',
  'deepfilter/v2/models/DeepFilterNet3_onnx.tar.gz']

module.exports = function verifyRuntimeFiles(resources, entries, platform, arch) {
  assert(['darwin', 'win32', 'linux'].includes(platform), 'Unknown package platform: ' + platform)
  for (const [source, name] of [
    ['../src/renderer/fonts/OFL.txt', 'ATKINSON-HYPERLEGIBLE-OFL.txt'],
    ['../../LICENSE', 'VOCALUME-LICENSE.txt'],
    ['../LICENSE', 'UPSTREAM-MIT-LICENSE.txt'],
    ['../../docs/legal/third-party-notices.md', 'THIRD_PARTY_NOTICES.md'],
    ['../../extension/vendor/silero/LICENSE', 'SILERO-VAD-ISC-MIT.txt'],
    ['../../extension/reader/vendor/ort/LICENSE.txt', 'ONNXRUNTIME-MIT.txt']
  ]) {
    const packaged = fs.readFileSync(regularFile(resources, 'legal/' + name))
    assert(packaged.equals(fs.readFileSync(path.resolve(__dirname, source))),
      'Missing or mismatched notice: ' + name)
  }

  const files = new Set(entries)
  const llamaTarget = { darwin: 'mac', linux: 'linux', win32: 'win' }[platform] + '-' + arch
  for (const entry of files) {
    const native = entry.match(/\/node_modules\/@node-llama-cpp\/([^/]+)\/bins\/.*\.(?:node|dll|dylib|so(?:\.\d+)*)$/i)
    if (native) assert(native[1] === llamaTarget || native[1].startsWith(llamaTarget + '-'),
      'Foreign llama binary: ' + entry)
    assert(!/\/node_modules\/@huggingface\/transformers\/(?:src|types)(?:\/|$)/.test(entry),
      'Transformers development files in package: ' + entry)
    assert(!/\/node_modules\/deepfilternet3-noise-filter(?:\/|$)/.test(entry),
      'Renderer-only DeepFilter module in package: ' + entry)
    assert(!/^\/out\/.*\.gguf$/i.test(entry), 'Unexpected model weight in package: ' + entry)
  }
  for (const name of ['transformers.node.mjs', 'transformers.node.cjs']) {
    assert(files.has('/node_modules/@huggingface/transformers/dist/' + name), 'Missing Node runtime: ' + name)
  }

  // vad-asset and the media decoder read these physical paths directly.
  const ffmpeg = 'node_modules/ffmpeg-static/' + (platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  for (const relative of [...vadAssets.map(name => 'out/renderer/vad/' + name), ffmpeg]) {
    assert(files.has('/' + relative), 'Missing ASAR entry: ' + relative)
    const file = regularFile(resources, 'app.asar.unpacked/' + relative)
    assert(fs.statSync(file).size > 1024, 'Truncated runtime file: ' + relative)
    if (relative === ffmpeg && platform !== 'win32') fs.accessSync(file, fs.constants.X_OK)
  }
  if (platform === 'darwin') {
    require('./mac-portaudio.cjs').verify(resources, files, arch)
    if (arch === 'arm64') verifyHaas(resources)
  }
  if (platform !== 'darwin') {
    for (const name of ['ane-translate-bridge.py', 'mlx-whisper-bridge.py']) {
      assert(!fs.lstatSync(path.join(resources, 'bridge-scripts', name), { throwIfNoEntry: false }),
        'Apple-only bridge outside macOS: ' + name)
    }
    const bin = path.join(resources, 'bridge-scripts/bin')
    if (fs.lstatSync(bin, { throwIfNoEntry: false })) {
      assert(fs.lstatSync(bin).isDirectory() && fs.readdirSync(bin).length === 0, 'Unexpected native bridge outside macOS')
    }
  }
}

module.exports.regularFile = regularFile

// Compare the packaged runtime with the dependency installed by npm ci.
// Do not load or evaluate JS from the archive during this check.
function verifyPackagedWs(archive, project) {
  const asar = require('@electron/asar')
  const root = 'node_modules/ws'
  const packages = JSON.parse(fs.readFileSync(regularFile(project, 'package-lock.json'), 'utf8')).packages
  const locked = packages[root]
  assert(locked && packages[''].dependencies?.ws && !locked.dev && !locked.link, 'Missing production ws lock')
  const runtime = /(?:^|\/)node_modules\/ws\/(?:package\.json|.*\.[cm]?js)$/i
  const names = asar.listPackage(archive).map(p => p.replaceAll('\\', '/').replace(/^\//, '')).filter(p => runtime.test(p))
  const files = fs.readdirSync(path.join(project, root), { recursive: true })
    .map(p => root + '/' + p.replaceAll('\\', '/')).filter(p => runtime.test(p))
  assert.deepEqual(names.sort(), files.sort(), 'Missing, extra or duplicate packaged ws files')
  // The installed tree may itself be incomplete or contain a second copy.
  assert(!files.some(file => /\/node_modules\/ws\//i.test(file)), 'Unexpected duplicate installed ws')
  for (const entry of ['package.json', 'index.js', 'lib/receiver.js']) {
    assert(files.includes(root + '/' + entry), 'Missing ws entry point: ' + entry)
  }
  for (const file of files) {
    const meta = asar.statFile(archive, path.normalize(file), false)
    assert(meta && !meta.link && Number.isSafeInteger(meta.size) && meta.size > 0 && meta.size <= 128 * 1024, 'Unexpected ws entry')
    const side = regularFile(path.dirname(archive), 'app.asar.unpacked/' + file, true)
    assert.equal(!!side, !!meta.unpacked, 'Missing or duplicate runtime file: ' + file)
    const data = asar.extractFile(archive, path.normalize(file))
    assert.equal(data.length, meta.size, 'Truncated ws file: ' + file)
    const source = fs.readFileSync(regularFile(project, file))
    if (file === root + '/package.json') {
      const manifest = JSON.parse(data)
      assert.equal(manifest.name, 'ws')
      assert.equal(manifest.version, locked.version, 'Packaged ws version differs from lock')
      // electron-builder removes dev metadata. Check the runtime fields only.
      const current = JSON.parse(source)
      assert.equal(current.name, 'ws', 'Unexpected installed ws name')
      assert.equal(current.version, locked.version, 'Installed ws version differs from lock')
      for (const name of ['main', 'type', 'exports', 'browser']) assert.deepEqual(manifest[name], current[name])
      // Exact subpaths are looked up by name. Preserve the order of conditions within each one.
      const keys = Object.keys(current.exports ?? {})
      const exactPaths = keys.length > 1 &&
        keys.every(key => key === '.' || (key.startsWith('./') && !key.includes('*') && !key.endsWith('/')))
      const ordered = value => JSON.stringify(exactPaths ? keys.map(key => value[key]) : value)
      assert.equal(ordered(manifest.exports), ordered(current.exports), 'Changed ws export order')
    } else {
      assert(data.equals(source), 'Packaged ws code differs from npm ci: ' + file)
    }
  }
  console.log('Verified packaged ws', locked.version, files.length - 1, 'JS files')
}

module.exports.verifyPackagedWs = verifyPackagedWs

module.exports.verifyCompiled = function verifyCompiled(archive, project) {
  const { verifyBuild, manifestName } = require('./build-provenance.cjs')
  const { createHash } = require('node:crypto')
  const asar = require('@electron/asar')
  const extract = file => asar.extractFile(archive, path.normalize(file))
  const provenance = verifyBuild(project)
  assert.deepEqual(JSON.parse(extract('out/' + manifestName)), provenance, 'Build provenance mismatch')
  for (const file of provenance.outputs) {
    if (file.path.startsWith('out/renderer/vad/')) {
      assert.equal(asar.statFile(archive, path.normalize(file.path)).unpacked, true, 'VAD entry must be unpacked: ' + file.path)
    }
    const packagedHash = createHash('sha256').update(extract(file.path)).digest('hex')
    assert.equal(packagedHash, file.sha256, 'Packaged file mismatch: ' + file.path)
  }
  assert.equal(JSON.parse(extract('package.json')).version, provenance.version, 'Packaged version mismatch')
  verifyPackagedWs(archive, project)
  return provenance
}
