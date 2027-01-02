const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const verify = require('./verify-runtime-files.cjs')

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-resources-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const write = (file, value = Buffer.alloc(2048)) => {
    const target = path.join(root, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, value, { mode: 0o755 })
  }
  for (const [source, target] of [
    ['../src/renderer/fonts/OFL.txt', 'ATKINSON-HYPERLEGIBLE-OFL.txt'],
    ['../../LICENSE', 'VOCALUME-LICENSE.txt'], ['../LICENSE', 'UPSTREAM-MIT-LICENSE.txt'],
    ['../../docs/legal/third-party-notices.md', 'THIRD_PARTY_NOTICES.md'],
    ['../../extension/vendor/silero/LICENSE', 'SILERO-VAD-ISC-MIT.txt'],
    ['../../extension/reader/vendor/ort/LICENSE.txt', 'ONNXRUNTIME-MIT.txt']
  ]) write('legal/' + target, fs.readFileSync(path.resolve(__dirname, source)))
  const entries = new Set(['mjs', 'cjs'].map(ext => '/node_modules/@huggingface/transformers/dist/transformers.node.' + ext))
  const worklet = '/out/renderer/vad/vad.worklet.bundle.min.js'
  for (const file of [worklet, '/node_modules/ffmpeg-static/ffmpeg.exe', '/node_modules/ffmpeg-static/ffmpeg',
    ...['silero_vad_legacy.onnx', 'silero_vad_v5.onnx', 'ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs',
      'deepfilter/v2/pkg/df_bg.wasm', 'deepfilter/v2/models/DeepFilterNet3_onnx.tar.gz'].map(f => '/out/renderer/vad/' + f)]) {
    entries.add(file)
    write('app.asar.unpacked' + file)
  }
  return { root, write, worklet, entries }
}

test('the shared speech notice names both platforms and the staged license files', t => {
  const { root } = fixture(t)
  const { release, notices } = require('./stage-speech-win.cjs')
  const tag = release.slice(0, release.lastIndexOf('/')).replace('/releases/download/', '/releases/tag/')
  const index = fs.readFileSync(path.join(root, 'legal/THIRD_PARTY_NOTICES.md'), 'utf8')
  const entry = index.split(/^## /m).find(section => section.includes(tag))
  assert.ok(entry, 'Missing speech.cpp release in third-party notices')
  for (const name of ['Windows x64', 'Apple Silicon', ...Object.keys(notices)]) {
    assert.ok(entry.includes(name), 'Missing speech notice entry: ' + name)
  }
})

test('require both the ASAR entry and physical worklet on every desktop target', t => {
  const { root, entries, worklet, write } = fixture(t)
  for (const platform of ['linux', 'win32', 'darwin']) {
    verify(root, entries, platform, 'x64')
    entries.delete(worklet)
    assert.throws(() => verify(root, entries, platform, 'x64'), /Missing ASAR entry/)
    entries.add(worklet)
  }
  write('app.asar.unpacked' + worklet, 'short')
  for (const platform of ['linux', 'win32', 'darwin']) {
    assert.throws(() => verify(root, entries, platform, 'x64'), /Truncated runtime file/)
  }
})

test('reject a stale or truncated Atkinson notice on all desktop builds', t => {
  const { root, entries, write } = fixture(t)
  write('legal/ATKINSON-HYPERLEGIBLE-OFL.txt', 'incomplete notice')
  for (const platform of ['darwin', 'win32', 'linux']) {
    assert.throws(() => verify(root, entries, platform, 'x64'), /mismatched notice: ATKINSON-HYPERLEGIBLE-OFL/)
  }
})

test('non-Mac packages reject leftover Apple helpers and GGUF in compiled output', t => {
  const { root, entries, write } = fixture(t)
  write('bridge-scripts/bin/apple-stt')
  for (const platform of ['linux', 'win32']) {
    assert.throws(() => verify(root, entries, platform, 'x64'), /Unexpected native bridge/)
    assert.throws(() => verify(root, [...entries, '/out/other.GGUF'], platform, 'x64'), /model weight/)
  }
})

test('Windows Haas requires the x64 loader, exact payload, notices and pinned speech.exe', t => {
  const { root, write } = fixture(t)
  const verifyHaas = require('./verify-windows-haas.cjs')
  const check = () => verifyHaas(path.join(root, 'app'), path.join(root, 'stage'))
  const pe = Buffer.alloc(256)
  pe.write('MZ')
  pe.writeUInt32LE(64, 60)
  pe.write('PE', 64)
  pe.writeUInt16LE(0x8664, 68)
  pe.writeUInt16LE(1, 70)
  pe.writeUInt16LE(112, 84)
  pe.writeUInt16LE(0x20b, 88)
  write('app/VocaLume.exe', pe)
  const dir = 'app/resources/haas-ja/'
  for (const base of [dir, 'stage/vendor/haas-ja-win-x64/']) {
    for (const name of ['Haas-ja-LICENSE.txt', 'speech.cpp-LICENSE.txt', 'speech.exe']) write(base + name, name)
  }
  assert.throws(check, /ENOENT.*vulkan-1\.dll/)
  write('app/vulkan-1.dll', '')
  assert.throws(check, /Empty or invalid runtime file/)
  write('app/vulkan-1.dll', pe)
  assert.throws(check, /Invalid Windows x64 PE/)
  pe.writeUInt16LE(0x2000, 86)
  pe.writeUInt16LE(0xaa64, 68)
  write('app/vulkan-1.dll', pe)
  assert.throws(check, /Invalid Windows x64 PE/)
  pe.writeUInt16LE(0x8664, 68)
  write('app/vulkan-1.dll', pe)
  assert.throws(check, /Unexpected speech\.exe SHA-256/)
  write(dir + 'Haas-ja-LICENSE.txt', 'other')
  assert.throws(check, /Changed Windows Haas notice/)
  write(dir + 'model.GGUF', 'placeholder')
  assert.throws(check, /Unexpected Windows Haas payload/)
})

test('keep the renderer noise filter assets without duplicating the builder module or shipping Apple bridges elsewhere', t => {
  const { root, entries } = fixture(t)
  for (const platform of ['darwin', 'linux', 'win32']) {
    verify(root, entries, platform, 'x64')
    const withDuplicate = [...entries, '/node_modules/deepfilternet3-noise-filter/index.js']
    assert.throws(() => verify(root, withDuplicate, platform, 'x64'), /DeepFilter module/)
  }
  for (const name of ['mlx-whisper-bridge.py', 'ane-translate-bridge.py']) {
    const copy = fixture(t)
    copy.write('bridge-scripts/' + name)
    verify(copy.root, copy.entries, 'darwin', 'x64')
    for (const platform of ['linux', 'win32']) {
      assert.throws(() => verify(copy.root, copy.entries, platform, 'x64'), /Apple-only bridge/)
    }
  }
})

test('reject same-OS foreign llama binaries while retaining target backends and notices', t => {
  const { root, entries } = fixture(t)
  const pkg = '/node_modules/@node-llama-cpp/'
  for (const [platform, os] of [['darwin', 'mac'], ['linux', 'linux'], ['win32', 'win']]) {
    const own = pkg + os + '-x64'
    const other = pkg + os + '-arm64'
    verify(root, [...entries, own + '/bins/llama-addon.node', other + '/LICENSE',
      own + '-cuda-ext/bins/' + os + '-x64-cuda/fallback/ggml-cuda.dll'], platform, 'x64')
    for (const file of ['addon.node', 'libllama.dylib', 'libggml.so.1', 'ggml.dll']) {
      assert.throws(() => verify(root, [...entries, other + '-metal/bins/native/' + file], platform, 'x64'),
        /Foreign llama binary/)
    }
  }
})

test('require the paired Haas runtime only on Apple Silicon and reject renamed weights', t => {
  const { root, entries, write } = fixture(t)
  for (const name of ['speech', 'libspeech.4.dylib', 'Haas-ja-LICENSE.txt']) write('haas-ja/' + name)
  verify(root, entries, 'darwin', 'x64')
  assert.throws(() => verify(root, entries, 'darwin', 'arm64'), /speech.cpp-LICENSE/)
  write('haas-ja/speech.cpp-LICENSE.txt')
  verify(root, entries, 'darwin', 'arm64')
  write('haas-ja/old.GGUF')
  assert.throws(() => verify(root, entries, 'darwin', 'arm64'), /Haas weight/)
})

test('reject a link before following it to a notice or executable', t => {
  const { root, entries } = fixture(t)
  const lstat = fs.lstatSync
  t.mock.method(fs, 'lstatSync', (file, ...args) =>
    file === path.join(root, 'legal') ? { isSymbolicLink: () => true } : lstat(file, ...args))
  assert.throws(() => verify(root, entries, 'linux', 'x64'), /Linked runtime path/)
})

test('Mac postinstall passes the checkout name literally and adds only a relative rpath', () => {
  const { runInNewContext } = require('node:vm')
  const directory = path.resolve('App $ (試) "quoted"', 'scripts')
  const dist = path.join(directory, '../node_modules/@kutalia/whisper-node-addon/dist')
  const binding = path.join(dist, 'mac-arm64/whisper.node')
  const calls = []
  const modules = {
    path, fs: { existsSync: file => file === dist || file === binding },
    child_process: { execFileSync(cmd, args) { calls.push([cmd, ...args]); return '' } },
    './fix-universal-plist.cjs': {}
  }
  runInNewContext(fs.readFileSync(path.join(__dirname, 'fix-whisper-addon.js'), 'utf8'), {
    require: name => modules[name], __dirname: directory, process: { platform: 'darwin', arch: 'arm64' }
  })
  assert.deepEqual(calls, [
    ['/usr/bin/otool', '-l', binding],
    ['/usr/bin/install_name_tool', '-add_rpath', '@loader_path', binding]
  ])
})

test('Linux Whisper resolves transitive dependencies beside the packaged module', t => {
  const { root, write } = fixture(t)
  const linux = require('./linux-whisper.cjs')
  const dir = 'app.asar.unpacked/node_modules/@kutalia/whisper-node-addon/dist/linux-x64/'
  const names = ['whisper.node', 'libwhisper.so.1', 'libwhisper.so', 'libggml.so',
    'libggml-base.so', 'libggml-cpu.so', 'libggml-vulkan.so']
  const rpaths = new Map()
  const run = (bin, args) => {
    assert.equal(bin, 'patchelf')
    const file = args.at(-1)
    assert.equal(path.dirname(file), path.join(root, dir.slice(0, -1)))
    if (args[0] === '--print-rpath') return (rpaths.get(path.basename(file)) || '/build/Release:') + '\n'
    assert.deepEqual(args.slice(0, -1), ['--set-rpath', '$ORIGIN'])
    rpaths.set(path.basename(file), args[1])
  }
  names.slice(1).forEach(name => write(dir + name))
  assert.throws(() => linux.prepare(root, 'x64', run), /whisper\.node/)
  assert.equal(rpaths.size, 0)
  write(dir + names[0])
  assert.throws(() => linux.verify(root, 'x64', run), /Non-portable/)
  linux.prepare(root, 'x64', run)
  assert.deepEqual([...rpaths.keys()].sort(), names.toSorted())
  linux.verify(root, 'x64', run)
  rpaths.set('libggml-cpu.so', '$ORIGIN:')
  assert.throws(() => linux.verify(root, 'x64', run), /Non-portable/)
  fs.linkSync(path.join(root, dir, 'libggml.so'), path.join(root, 'shared.so'))
  rpaths.clear()
  assert.throws(() => linux.prepare(root, 'x64', run), /shared Linux runtime/)
  assert.equal(rpaths.size, 0)
})

test('check the packaged ws runtime against the production lock and the installed JS', async t => {
  const asar = require('@electron/asar')
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-ws-check-'))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  const lock = { packages: { '': { dependencies: { ws: '^8.23.1' } }, 'node_modules/ws': { version: '8.23.4' } } }
  const manifest = { name: 'ws', version: '8.23.4', main: 'index.js' }
  const files = {
    'node_modules/ws/package.json': JSON.stringify(manifest),
    'node_modules/ws/index.js': 'throw Error("archive code must never run")',
    'node_modules/ws/lib/receiver.js': 'module.exports = 1'
  }
  function write(root, entries) {
    for (const [file, data] of Object.entries(entries)) {
      if (data === null) continue
      const dest = path.join(root, file)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, data)
    }
  }
  async function check(name, changes, expectedError, installed = {}) {
    const project = path.join(temp, name, 'project')
    write(project, { ...files, ...installed, 'package-lock.json': JSON.stringify(lock) })
    const src = path.join(temp, name, 'src')
    const archive = path.join(temp, name, 'app.asar')
    write(src, { ...files, ...changes })
    await asar.createPackage(src, archive)
    if (expectedError) assert.throws(() => verify.verifyPackagedWs(archive, project), expectedError)
    else verify.verifyPackagedWs(archive, project)
  }
  await check('same', {})
  await check('stale', { 'node_modules/ws/package.json': JSON.stringify({ ...manifest, version: '8.23.1' }) }, /version differs/)
  await check('changed', { 'node_modules/ws/lib/receiver.js': 'module.exports = 2' }, /code differs/)
  await check('missing', { 'node_modules/ws/lib/receiver.js': null }, /Missing, extra/)
  await check('nested', { 'node_modules/other/node_modules/ws/index.js': 'module.exports = 3' }, /duplicate/)
  const incomplete = { 'node_modules/ws/lib/receiver.js': null, 'node_modules/ws/index.js': "require('./lib/receiver.js')" }
  await check('missing-both', incomplete, /Missing ws entry point: lib\/receiver/, incomplete)
  const nested = { 'node_modules/ws/node_modules/ws/index.js': 'module.exports = 3' }
  await check('nested-both', nested, /duplicate/, nested)
  const pkg = fields => ({ 'node_modules/ws/package.json': JSON.stringify({ ...manifest, ...fields }) })
  await check('wrong-name', {}, /installed ws name/, pkg({ name: 'other' }))
  const entry = './index.js', fallback = './lib/receiver.js'
  await check('ordered-exports', pkg({ exports: { default: fallback, require: entry } }), /export order/,
    pkg({ exports: { require: entry, default: fallback } }))
  const conditions = { require: entry, default: fallback }
  const subpaths = pkg({ exports: { '.': conditions, './package.json': './package.json' } })
  const reversed = main => pkg({ exports: { './package.json': './package.json', '.': main } })
  await check('reordered-subpaths', reversed(conditions), undefined, subpaths)
  await check('reordered-conditions', reversed({ default: fallback, require: entry }), /export order/, subpaths)
})
