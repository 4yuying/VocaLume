// Run from desktop-app. Only read metadata and fixed files. Never start the decoder.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { createRequire } = require('node:module')
const { regularFile } = require('./verify-runtime-files.cjs')

const ff = 'node_modules/ffmpeg-static'
const vad = 'node_modules/@ricky0123/vad-web'
const output = 'out/renderer/vad/'
const deep = 'src/renderer/public/vad/deepfilter/'
const deepFiles = ['LICENSE-APACHE', 'LICENSE-MIT', 'NOTICE.md',
  'v2/pkg/df_bg.wasm', 'v2/models/DeepFilterNet3_onnx.tar.gz']
const targets = ['darwin-arm64', 'darwin-x64', 'win32-x64', 'linux-x64']

function checkDecoder(file, target) {
  assert(targets.includes(target), 'Unexpected decoder target: ' + target)
  const fd = fs.openSync(file, 'r')
  try {
    const head = Buffer.alloc(1024)
    const length = fs.readSync(fd, head, 0, head.length, 0)
    assert.equal(length, head.length, 'Truncated FFmpeg')
    if (target === 'win32-x64') {
      const off = head.readUInt32LE(60)
      assert(head.readUInt16LE(0) === 0x5a4d && off >= 64 && off <= 1024 * 1024, 'Invalid DOS header')
      const pe = Buffer.alloc(6)
      assert(fs.readSync(fd, pe, 0, pe.length, off) === 6 && pe.readUInt32LE(0) === 0x4550 &&
        pe.readUInt16LE(4) === 0x8664, 'Expected FFmpeg PE x64')
      return
    }
    if (process.platform !== 'win32') assert(fs.fstatSync(fd).mode & 0o111, 'FFmpeg needs execute permission')
    if (target === 'linux-x64') {
      assert(head.readUInt32BE(0) === 0x7f454c46 && head[4] === 2 && head[5] === 1 &&
        head.readUInt16LE(18) === 62, 'Expected FFmpeg ELF x64')
      return
    }
    const cpu = target === 'darwin-arm64' ? 0x100000c : 0x1000007
    const magic = head.readUInt32BE(0)
    if (magic === 0xcafebabe || magic === 0xcafebabf) {
      const count = head.readUInt32BE(4)
      const stride = magic === 0xcafebabe ? 20 : 32
      assert(count && count <= 16, 'Invalid Mach-O slice count')
      for (let i = 0; i < count; i++) if (head.readUInt32BE(8 + i * stride) === cpu) return
    }
    assert(head.readUInt32LE(0) === 0xfeedfacf && head.readUInt32LE(4) === cpu, 'Expected FFmpeg ' + target)
  } finally { fs.closeSync(fd) }
}

function digest(file) {
  const hash = createHash('sha256')
  const block = Buffer.allocUnsafe(128 * 1024)
  const fd = fs.openSync(file, 'r')
  try {
    for (;;) {
      const size = fs.readSync(fd, block, 0, block.length, null)
      if (!size) break
      hash.update(block.subarray(0, size))
    }
  } finally { fs.closeSync(fd) }
  return hash.digest('hex')
}

function match(source, actual, label) {
  assert.equal(fs.statSync(actual).size, fs.statSync(source).size, 'Wrong size: ' + label)
  assert.equal(digest(actual), digest(source), 'Different media file: ' + label)
}

function inputs(project) {
  const read = name => JSON.parse(fs.readFileSync(regularFile(project, name), 'utf8'))
  const lock = read('package-lock.json').packages
  const resolve = createRequire(path.join(project, 'package.json')).resolve
  function pinned(folder, name) {
    const installed = read(folder + '/package.json')
    assert(installed.name === name && installed.version && installed.version === lock[folder]?.version,
      'Installed version differs from lockfile: ' + folder)
  }
  pinned(ff, 'ffmpeg-static')
  pinned(vad, '@ricky0123/vad-web')
  const assets = new Map()
  for (const name of ['silero_vad_legacy.onnx', 'silero_vad_v5.onnx', 'vad.worklet.bundle.min.js']) {
    assets.set(name, regularFile(project, vad + '/dist/' + name))
  }
  // Match fix-whisper-addon.js. An unrelated root ORT may be installed for Transformers.
  const from = path.join(project, vad, 'dist')
  const ortPath = name => resolve('onnxruntime-web/' + name, { paths: [from] })
  const ort = path.relative(project, path.dirname(path.dirname(ortPath('ort-wasm-simd-threaded.mjs'))))
    .split(path.sep).join('/')
  assert(['node_modules/onnxruntime-web', vad + '/node_modules/onnxruntime-web',
    'node_modules/@ricky0123/node_modules/onnxruntime-web'].includes(ort), 'ORT resolved outside the project')
  pinned(ort, 'onnxruntime-web')
  for (const name of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
    const expected = regularFile(project, ort + '/dist/' + name)
    assert.equal(ortPath(name), expected, 'Mixed ORT runtime: ' + name)
    assets.set(name, expected)
  }
  for (const name of deepFiles) assets.set('deepfilter/' + name, regularFile(project, deep + name))
  return assets
}

// 'inspect' also works on another target's unpacked Resources after signing.
// Compare platform-neutral VAD with the matching local project, never a foreign decoder with the host one.
function verify(project, phase, target, resources) {
  assert(targets.includes(target) && ['stage', 'built', 'before-sign', 'inspect'].includes(phase), 'Invalid media check')
  const assets = inputs(project)
  const binary = target === 'win32-x64' ? 'ffmpeg.exe' : 'ffmpeg'
  const rel = ff + '/' + binary
  const docs = [ff + '/LICENSE', rel + '.LICENSE']
  const readme = rel + '.README'
  if (phase !== 'inspect') {
    checkDecoder(regularFile(project, rel), target)
    if (target === 'darwin-arm64' || fs.lstatSync(path.join(project, readme), { throwIfNoEntry: false })) docs.push(readme)
    for (const item of docs) regularFile(project, item)
  } else if (target === 'darwin-arm64') docs.push(readme)
  if (phase === 'stage') return
  if (phase === 'built') {
    for (const [name, source] of assets) match(source, regularFile(project, output + name), name)
    return
  }

  const archive = regularFile(resources, 'app.asar')
  if (phase === 'inspect') {
    for (const [source, name] of [
      ['extension/reader/vendor/ort/LICENSE.txt', 'ONNXRUNTIME-MIT.txt'],
      ['extension/vendor/silero/LICENSE', 'SILERO-VAD-ISC-MIT.txt']
    ]) match(regularFile(path.dirname(project), source), regularFile(resources, 'legal/' + name), name)
  }
  // Resolve from the verifier or trusted local project, never from Resources.
  const asar = require(require.resolve('@electron/asar', { paths: [__dirname, project] }))
  function unpacked(name) {
    const meta = asar.statFile(archive, path.normalize(name), false)
    assert(meta?.unpacked === true && !meta.link, 'Missing or packed asset: ' + name)
    const file = regularFile(resources, 'app.asar.unpacked/' + name)
    // Signing can change a native executable after the ASAR index was written.
    if (phase !== 'inspect' || name !== rel) assert.equal(fs.statSync(file).size, meta.size, 'ASAR size: ' + name)
    return file
  }
  for (const name of ['index.js', 'package.json']) {
    const meta = asar.statFile(archive, path.normalize(ff + '/' + name), false)
    assert(meta?.size > 0 && !meta.link, 'Missing FFmpeg wrapper: ' + name)
    if (meta.unpacked) unpacked(ff + '/' + name)
  }
  const actual = unpacked(rel)
  const foreign = binary === 'ffmpeg' ? 'ffmpeg.exe' : 'ffmpeg'
  assert(!fs.lstatSync(path.join(path.dirname(actual), foreign), { throwIfNoEntry: false }),
    'Unexpected second FFmpeg executable')
  checkDecoder(actual, target)
  if (phase === 'before-sign') match(regularFile(project, rel), actual, rel)
  for (const item of docs) {
    const packaged = unpacked(item)
    if (phase === 'before-sign' || item === ff + '/LICENSE') match(regularFile(project, item), packaged, item)
  }
  for (const [name, source] of assets) match(source, unpacked(output + name), name)
}

module.exports = { verify, checkDecoder, match }
if (require.main === module) {
  const [phase, target, resources, ...extra] = process.argv.slice(2)
  assert(!extra.length && ['stage', 'built', 'inspect'].includes(phase) && (phase === 'inspect' ? resources : !resources),
    'Usage from desktop-app: node scripts/verify-media.cjs stage|built|inspect platform-arch [Resources]')
  verify(process.cwd(), phase, target, resources && path.resolve(resources))
  console.log('Media files verified:', phase, target)
}
