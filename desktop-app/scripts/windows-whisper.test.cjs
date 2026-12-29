const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { stage, verify } = require('./windows-whisper.cjs')

test('only the real loader directory is needed after relocation', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-whisper-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const relative = 'node_modules/@kutalia/whisper-node-addon/dist'
  const dist = path.join(root, relative)
  const src = path.join(dist, 'win-x64')
  const dst = path.join(dist, 'win32-x64')
  fs.mkdirSync(src, { recursive: true })
  for (const file of ['whisper.node', 'helper.dll']) fs.writeFileSync(path.join(src, file), 'mock', {flag:'wx'})
  stage(root)
  stage(root)
  const moved = path.join(root, 'New install')
  const packaged = path.join(moved, 'resources/app.asar.unpacked', relative)
  fs.mkdirSync(packaged, { recursive: true })
  const target = path.join(packaged, 'win32-x64')
  fs.cpSync(dst, target, { recursive:true, force:false, errorOnExist:true })
  verify(moved, root)
  fs.writeFileSync(path.join(target, 'helper.dll'), 'bad')
  assert.throws(() => verify(moved, root), /truncated Windows Whisper/)
  fs.writeFileSync(path.join(target, 'helper.dll'), 'mock')
  fs.writeFileSync(path.join(dst, 'helper.dll'), 'same')
  assert.throws(() => stage(root), /Stale Windows Whisper/)
  assert.equal(fs.readFileSync(path.join(target, 'helper.dll'), 'utf8'), 'mock')
  fs.mkdirSync(path.join(packaged, 'win-x64'))
  assert.throws(() => verify(moved), /Duplicate/)
  fs.writeFileSync(path.join(dst, 'stale.dll'), 'mock', {flag:'wx'})
  assert.throws(() => stage(root), /Unexpected Windows Whisper files/)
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
})
