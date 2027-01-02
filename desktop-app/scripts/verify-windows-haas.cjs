// Check the unpacked x64 package, without loading code or searching the system PATH.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { regularFile } = require('./verify-runtime-files.cjs')

const speechHash = '46f264e26fcaa60f433455c6c6092137c123af67fad956d67f250daf5ebaa893'
const notices = ['Haas-ja-LICENSE.txt', 'speech.cpp-LICENSE.txt']

function x64File(app, name, dll) {
  const file = regularFile(app, name)
  const fd = fs.openSync(file, 'r')
  try {
    // Read only DOS, COFF and the PE32+ magic, even for the Electron executable.
    const b = Buffer.alloc(64)
    const error = 'Invalid Windows x64 PE: ' + name
    assert(fs.readSync(fd, b, 0, 64, 0) === 64 && b.readUInt16LE(0) === 0x5a4d, error)
    const pe = b.readUInt32LE(60)
    assert(pe >= 64 && fs.readSync(fd, b, 0, 26, pe) === 26, error)
    const sections = b.readUInt16LE(6)
    const optional = b.readUInt16LE(20)
    assert(b.readUInt32LE(0) === 0x4550 && b.readUInt16LE(4) === 0x8664 &&
      Boolean(b.readUInt16LE(22) & 0x2000) === dll && b.readUInt16LE(24) === 0x20b &&
      sections && optional >= 112 && pe + 24 + optional + 40 * sections <= fs.fstatSync(fd).size, error)
  } finally {
    fs.closeSync(fd)
  }
  return file
}

module.exports = function verifyWindowsHaas(app, project) {
  const executable = x64File(app, 'VocaLume.exe', false)
  x64File(app, 'vulkan-1.dll', true)
  const packed = 'resources/haas-ja/'
  const staged = 'vendor/haas-ja-win-x64/'
  const binaries = []
  for (const [root, dir] of [[app, packed], [project, staged]]) {
    const file = regularFile(root, dir + 'speech.exe')
    assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), [...notices, 'speech.exe'],
      'Unexpected Windows Haas payload: ' + dir)
    binaries.push(file)
  }
  for (const dir of [app, path.join(app, 'resources')]) {
    for (const name of fs.readdirSync(dir)) {
      assert(!/^(?:speech\.(?:exe|dll)|haas-ja-win-.*)$|\.gguf$/i.test(name), 'Misplaced Windows payload: ' + name)
    }
  }
  for (const name of notices) {
    const payload = fs.readFileSync(regularFile(app, packed + name))
    assert(payload.equals(fs.readFileSync(regularFile(project, staged + name))),
      'Changed Windows Haas notice: ' + name)
  }
  for (const file of binaries) {
    const size = fs.statSync(file).size
    assert(size <= 46981632, 'Oversized speech.exe')
    assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'), speechHash,
      'Unexpected speech.exe SHA-256')
    assert.equal(size, 46981632, 'Truncated speech.exe')
  }
  return executable
}
