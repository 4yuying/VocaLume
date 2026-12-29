const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { stage, verify } = require('./windows-whisper.cjs')

const relative = 'node_modules/@kutalia/whisper-node-addon/dist'
const windowsFiles = [
  'ggml-base.dll', 'ggml-blas.dll', 'ggml-cpu.dll', 'ggml-vulkan.dll',
  'ggml.dll', 'libopenblas.dll', 'whisper.dll', 'whisper.node'
]

function pe(machine = 0x8664) {
  const data = Buffer.alloc(1024)
  data.write('MZ')
  data.writeUInt32LE(128, 60)
  data.writeUInt32LE(0x4550, 128)
  data.writeUInt16LE(machine, 132)
  data.writeUInt16LE(1, 134)
  data.writeUInt16LE(240, 148)
  data.writeUInt16LE(0x2002, 150)
  data.writeUInt16LE(0x20b, 152)
  return data
}

function fixture(t, layout, files = windowsFiles) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-whisper-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const dist = path.join(root, relative)
  const src = path.join(dist, layout)
  const dst = path.join(dist, 'win32-x64')
  fs.mkdirSync(src, { recursive: true })
  for (const file of files) fs.writeFileSync(path.join(src, file), pe(), {flag:'wx'})
  const moved = path.join(root, 'New install')
  const packaged = path.join(moved, 'resources/app.asar.unpacked', relative)
  fs.mkdirSync(packaged, { recursive: true })
  const target = path.join(packaged, 'win32-x64')
  const pack = () => fs.cpSync(dst, target, { recursive:true, force:false, errorOnExist:true })
  return { root, dist, src, dst, moved, packaged, target, pack }
}

test('the Windows fix entry accepts an already canonical npm layout without copying it', t => {
  const { root, dist, moved, target, pack } = fixture(t, 'win32-x64')
  const fix = fs.readFileSync(path.join(__dirname, 'fix-whisper-addon.js'), 'utf8')
  const modules = {
    fs, path, child_process: {}, './fix-universal-plist.cjs': {},
    './windows-whisper.cjs': { stage, verify }
  }
  require('node:vm').runInNewContext(fix, {
    require: name => modules[name], __dirname: path.join(root, 'scripts'),
    process: { platform: 'win32', arch: 'x64', env: {} }, console
  })
  stage(root)
  assert.deepEqual(fs.readdirSync(dist), ['win32-x64'])
  pack()
  verify(moved, root)
  verify(moved)
  const dll = path.join(target, 'ggml-cpu.dll')
  const changed = pe()
  changed[900] = 1
  fs.writeFileSync(dll, changed)
  assert.throws(() => verify(moved, root), /changed Windows Whisper/)
  fs.writeFileSync(dll, pe())
  fs.writeFileSync(path.join(target, 'extra.dll'), pe())
  assert.throws(() => verify(moved, root), /Unexpected Windows Whisper file/)
})

test('reject foreign directories beside a valid packaged Windows binding', t => {
  for (const name of ['mac-arm64', 'linux-x64', 'win32-arm64']) {
    const { moved, packaged, pack } = fixture(t, 'win32-x64')
    pack()
    fs.mkdirSync(path.join(packaged, name))
    assert.throws(() => verify(moved), /Foreign Windows Whisper runtime/)
  }
})

test('only the real loader directory is needed after relocation', t => {
  const { root, dst, moved, packaged, target, pack } = fixture(t, 'win-x64')
  stage(root)
  stage(root)
  pack()
  verify(moved, root)
  fs.writeFileSync(path.join(target, 'whisper.dll'), 'bad')
  assert.throws(() => verify(moved, root), /truncated Windows Whisper/)
  fs.writeFileSync(path.join(target, 'whisper.dll'), pe())
  const changed = pe()
  changed[900] = 1
  fs.writeFileSync(path.join(dst, 'whisper.dll'), changed)
  assert.throws(() => stage(root), /Stale Windows Whisper/)
  assert.deepEqual(fs.readFileSync(path.join(target, 'whisper.dll')), pe())
  fs.mkdirSync(path.join(packaged, 'win-x64'))
  assert.throws(() => verify(moved), /Duplicate/)
  fs.writeFileSync(path.join(dst, 'stale.dll'), pe(), {flag:'wx'})
  assert.throws(() => stage(root), /Unexpected Windows Whisper files/)
})

test('never substitute another OS, architecture or an empty Windows directory', t => {
  const { root, dist, dst } = fixture(t, 'linux-x64')
  for (const wrong of ['mac-x64', 'darwin-x64', 'win32-arm64']) {
    fs.mkdirSync(path.join(dist, wrong))
    fs.writeFileSync(path.join(dist, wrong, 'whisper.node'), pe())
  }
  assert.throws(() => stage(root), /Missing Windows Whisper runtime/)
  assert.equal(fs.existsSync(dst), false)
  fs.mkdirSync(dst)
  assert.throws(() => stage(root), /Missing Windows whisper.node/)
})

test('require the binding and every adjacent 1.1.0 DLL before and after packaging', t => {
  for (const omitted of windowsFiles) {
    const { root, moved, pack } = fixture(t, 'win32-x64', windowsFiles.filter(name => name !== omitted))
    const missing = { message: 'Missing Windows ' + omitted }
    assert.throws(() => stage(root), missing)
    pack()
    assert.throws(() => verify(moved, root), missing)
    assert.throws(() => verify(moved), missing)
  }
})

test('reject non-PE, wrong CPU or truncated native files in either Windows layout', t => {
  for (const layout of ['win32-x64', 'win-x64']) {
    const { root, src } = fixture(t, layout)
    for (const file of ['whisper.node', 'libopenblas.dll']) {
      for (const data of [Buffer.from('7f454c46', 'hex'), Buffer.from('cffaedfe', 'hex'),
        pe(0xaa64), pe(0x14c), pe().subarray(0, 160)]) {
        fs.writeFileSync(path.join(src, file), data)
        assert.throws(() => stage(root), /PE x64 DLL/)
      }
      fs.writeFileSync(path.join(src, file), pe())
    }
    fs.writeFileSync(path.join(src, 'libggml.so.1'), 'foreign')
    assert.throws(() => stage(root), /Foreign Whisper library/)
  }
})

test('reject a junction before reading its contents, without creating a link', t => {
  const seen = []
  t.mock.method(fs, 'lstatSync', p => {
    const name = path.basename(p)
    seen.push(name)
    if (name === 'win-x64') return undefined
    return { isSymbolicLink: () => name === 'win32-x64', isDirectory: () => true }
  })
  t.mock.method(fs, 'readdirSync', () => assert.fail('must not list a junction'))
  assert.throws(() => verify('mock'), /Expected real Whisper directory/)
  assert.equal(seen.at(-1), 'win32-x64')
  assert.throws(() => stage('mock'), /Expected real Whisper directory/)
})
