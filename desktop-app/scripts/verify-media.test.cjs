const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { checkDecoder, verify } = require('./verify-media.cjs')

function header(target) {
  const data = Buffer.alloc(2048)
  if (target === 'win32-x64') {
    data.write('MZ')
    data.writeUInt32LE(128, 60)
    data.writeUInt32LE(0x4550, 128)
    data.writeUInt16LE(0x8664, 132)
  } else if (target === 'linux-x64') {
    data.writeUInt32BE(0x7f454c46)
    data[4] = 2
    data[5] = 1
    data.writeUInt16LE(62, 18)
  } else {
    data.writeUInt32LE(0xfeedfacf)
    data.writeUInt32LE(target === 'darwin-arm64' ? 0x100000c : 0x1000007, 4)
  }
  return data
}

function directory(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'media fixture '))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  // macOS temp paths can start in /var while Node resolves modules under /private/var.
  // Use the same canonical checkout root as process.cwd() on the packaged build path.
  return fs.realpathSync(root)
}

test('reject a foreign decoder without loading it on the host', t => {
  const file = path.join(directory(t), 'decoder')
  const targets = ['win32-x64', 'linux-x64', 'darwin-arm64', 'darwin-x64']
  for (const target of targets) {
    fs.writeFileSync(file, header(target), { mode: 0o755 })
    for (const expected of targets) {
      if (target === expected) checkDecoder(file, expected)
      else assert.throws(() => checkDecoder(file, expected))
    }
  }
  const wrong = header('win32-x64')
  wrong.writeUInt16LE(0x14c, 132)
  fs.writeFileSync(file, wrong)
  assert.throws(() => checkDecoder(file, 'win32-x64'), /PE x64/)
})

test('check the Windows license, locked nested ORT, stale VAD and mandatory DeepFilter notices', async t => {
  const root = directory(t)
  const put = (name, data = name) => {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, data)
  }
  const ff = 'node_modules/ffmpeg-static'
  const vad = 'node_modules/@ricky0123/vad-web'
  const ort = vad + '/node_modules/onnxruntime-web'
  const packages = {}
  for (const [folder, name] of [[ff, 'ffmpeg-static'], [vad, '@ricky0123/vad-web'], [ort, 'onnxruntime-web']]) {
    packages[folder] = { name, version: '1.0.0' }
    put(folder + '/package.json', JSON.stringify(packages[folder]))
  }
  const exports = Object.fromEntries(['mjs', 'wasm'].map(ext => {
    const name = 'ort-wasm-simd-threaded.' + ext
    return ['./' + name, './dist/' + name]
  }))
  // Match the nested runtime's real package exports, including the fallback copy.
  put(ort + '/package.json', JSON.stringify({ ...packages[ort], exports }))
  put('node_modules/onnxruntime-web/package.json', JSON.stringify({ ...packages[ort], exports }))
  put('package.json', '{}')
  put('package-lock.json', JSON.stringify({ packages }))
  put(ff + '/ffmpeg.exe', header('win32-x64'))
  put(ff + '/LICENSE')
  put(ff + '/ffmpeg.LICENSE')
  const output = 'out/renderer/vad/'
  for (const name of ['silero_vad_legacy.onnx', 'silero_vad_v5.onnx', 'vad.worklet.bundle.min.js']) {
    put(vad + '/dist/' + name, name)
    put(output + name, name)
  }
  for (const name of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
    put(ort + '/dist/' + name, 'nested')
    put('node_modules/onnxruntime-web/dist/' + name, 'toplvl')
    put(output + name, 'nested')
  }
  const deep = 'src/renderer/public/vad/deepfilter/'
  for (const name of ['LICENSE-APACHE', 'LICENSE-MIT', 'NOTICE.md', 'v2/pkg/df_bg.wasm',
    'v2/models/DeepFilterNet3_onnx.tar.gz']) {
    put(deep + name, name)
    put(output + 'deepfilter/' + name, name)
  }
  const built = () => verify(root, 'built', 'win32-x64')
  assert.throws(built, /ffmpeg\.exe\.LICENSE/)
  put(ff + '/ffmpeg.exe.LICENSE')
  built()
  // Use a tiny synthetic ASAR. No candidate executable is ever started.
  const asar = require('@electron/asar')
  const resources = path.join(root, 'resources')
  const payload = path.join(root, 'payload')
  put(ff + '/index.js', 'fixture')
  fs.cpSync(path.join(root, ff), path.join(payload, ff), { recursive: true })
  fs.cpSync(path.join(root, output), path.join(payload, output), { recursive: true })
  fs.mkdirSync(resources)
  await asar.createPackageWithOptions(payload, path.join(resources, 'app.asar'), { unpack: '**/*' })
  const checkPackage = () => verify(root, 'before-sign', 'win32-x64', resources)
  checkPackage()
  const sidecar = 'resources/app.asar.unpacked/' + ff + '/ffmpeg.exe.LICENSE'
  put(sidecar, 'x'.repeat((ff + '/ffmpeg.exe.LICENSE').length))
  assert.throws(checkPackage, /Different media file/)
  put(output + 'ort-wasm-simd-threaded.wasm', 'toplvl')
  assert.throws(built, /Different media file/)
  put(output + 'ort-wasm-simd-threaded.wasm', 'nested')
  put(output + 'deepfilter/NOTICE.md', '')
  assert.throws(built, /Empty or invalid runtime file/)
  put(ort + '/package.json', JSON.stringify({ ...packages[ort], exports, version: '2.0.0' }))
  assert.throws(built, /lockfile/)
})
