const { test } = require('node:test')
const assert = require('node:assert/strict')
const { Readable } = require('node:stream')
const fs = require('node:fs')
const path = require('node:path')
const { release, notices, download, validateExe, cliEntry, extract, checked, checkLoader, verifyDirectory } =
  require('./stage-speech-win.cjs')

function reply(statusCode, headers = {}, body = '') {
  return Object.assign(Readable.from([Buffer.from(body)]), { statusCode, headers })
}

test('follows the pinned HF license redirect only, without rewriting the notice', async () => {
  const source = notices['Haas-ja-LICENSE.txt']
  const location = '/api/resolve-cache/models/sakasegawa/Haas-ja-v1.0-GGUF/6b965d5007ba780585de51549d57a8c1c0d67c7e/LICENSE?x=1'
  const text = 'Fixture license\r\n'
  const result = await download(source, url => {
    if (url.href === source) return reply(307, { location })
    assert.equal(url.href, 'https://huggingface.co' + location)
    return reply(200, {}, text)
  })
  assert.deepEqual(result, Buffer.from(text))
  await assert.rejects(download(source, () => reply(200, {}, '<html>license</html>')), /license/)
  await assert.rejects(download(source, () => reply(200, { 'content-length': '90' }, text)), /Incomplete/)
})

test('blocks downgrade, foreign origin and userinfo before a second request', async () => {
  for (const location of ['http://release-assets.githubusercontent.com/x', 'https://example.invalid/x',
    'https://user@objects.githubusercontent.com/x', 'https://release-assets.githubusercontent.com:81/x']) {
    let requests = 0
    await assert.rejects(download(release, () => {
      requests++
      return reply(302, { location })
    }), /redirect/)
    assert.equal(requests, 1)
  }
})

test('rejects partial or corrupt ZIP and incorrect executable before staging', async () => {
  await assert.rejects(download(release, () => reply(206, {}, 'partial')), /response/)
  await assert.rejects(download(release, () => reply(200, { 'content-length': '999999999' })), /response/)
  await assert.rejects(download(release, url => url.href === release
    ? reply(302, { location: 'https://release-assets.githubusercontent.com/fixture' })
    : reply(200, {}, 'bad zip')), /zip SHA-256/)
  assert.throws(() => validateExe(Buffer.from('MZ')), /speech.exe/)
})

test('refuses linked ancestors, missing loader and an unexpected DLL in a reused stage', t => {
  const project = path.resolve('fixture', 'desktop-app')
  const ancestor = path.dirname(project)
  let linked = true
  t.mock.method(fs, 'lstatSync', p => ({
    isSymbolicLink: () => linked && p === ancestor,
    isDirectory: () => true,
    isFile: () => path.basename(p) === 'electron.exe', size: 1, nlink: 1
  }))
  t.mock.method(fs.realpathSync, 'native', p => p)
  assert.throws(() => checked(path.join(project, 'resources')), /Linked/)
  linked = false
  assert.throws(() => checkLoader(project), /vulkan-1.dll/)
  t.mock.method(fs, 'readdirSync', () => ['speech.exe', ...Object.keys(notices), 'speech.dll'])
  assert.throws(() => verifyDirectory(project, {}), /Unexpected staged/)
})

test('only a pinned archive with unique, ordinary root entries is allowed', async () => {
  await assert.rejects(extract(Buffer.from('invalid')), /SHA-256 mismatch/)
  const fixture = () => ['speech.exe', 'speech.h', 'speech.dll', 'speech.lib'].map(path => ({
    path, type: 'File', flags: 0, externalFileAttributes: 0x81a40000, uncompressedSize: 46981632
  }))
  const good = fixture()
  assert.equal(cliEntry(good), good[0])
  for (const change of [
    { path: '../speech.exe' }, { path: 'SPEECH.EXE' }, { type: 'Directory' },
    { flags: 1 }, { externalFileAttributes: 0xa0000000 }, { uncompressedSize: 1 }
  ]) {
    const files = fixture()
    Object.assign(files[0], change)
    assert.throws(() => cliEntry(files), /Unexpected speech ZIP/)
  }
  assert.throws(() => cliEntry([...good, good[0]]), /Unexpected speech ZIP/)
  assert.throws(() => cliEntry(good.slice(1)), /Unexpected speech ZIP/)
})
