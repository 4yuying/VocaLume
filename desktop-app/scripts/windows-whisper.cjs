// Only used on a private, quiescent build tree. Never repair a junction in place.
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')

function directory(base, names) {
  for (const name of names) {
    base = path.join(base, name)
    const st = fs.lstatSync(base)
    if (st.isSymbolicLink() || !st.isDirectory()) throw Error('Expected real Whisper directory: ' + name)
  }
  return base
}

// Native files shipped together by @kutalia/whisper-node-addon 1.1.0.
// Review this set alongside the npm lock when upgrading the addon.
const runtime = new Set([
  'whisper.node', 'whisper.dll', 'ggml.dll', 'ggml-base.dll', 'ggml-blas.dll',
  'ggml-cpu.dll', 'ggml-vulkan.dll', 'libopenblas.dll'
])

// Check the PE signature, AMD64 machine and PE32+ DLL headers without loading code.
function checkBinary(data, name) {
  const pe = data.length >= 64 && data.readUInt16LE(0) === 0x5a4d ? data.readUInt32LE(60) : 0
  if (pe < 64 || pe + 26 > data.length || data.readUInt32LE(pe) !== 0x4550 ||
      data.readUInt16LE(pe + 4) !== 0x8664 || !(data.readUInt16LE(pe + 22) & 0x2000) ||
      data.readUInt16LE(pe + 24) !== 0x20b || data.readUInt16LE(pe + 20) < 112 ||
      !data.readUInt16LE(pe + 6) || pe + 24 + data.readUInt16LE(pe + 20) + 40 * data.readUInt16LE(pe + 6) > data.length) {
    throw Error('Invalid or truncated Windows Whisper PE x64 DLL: ' + name)
  }
}

function inventory(root) {
  const files = new Map()
  function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name)
      const st = fs.lstatSync(file)
      if (st.isSymbolicLink()) throw Error('Unexpected link in Whisper runtime')
      if (st.isDirectory()) walk(file)
      else if (st.isFile()) {
        if (/\.(?:dylib|so(?:\.\d+)*)$/i.test(name)) throw Error('Foreign Whisper library: ' + name)
        const relative = path.relative(root, file)
        if (/\.(?:node|dll)$/i.test(name) && !runtime.has(relative)) {
          throw Error('Unexpected Windows Whisper files: ' + relative)
        }
        const data = fs.readFileSync(file)
        if (runtime.has(relative)) checkBinary(data, name)
        files.set(relative, createHash('sha256').update(data).digest('hex'))
      } else throw Error('Unexpected Whisper file type')
    }
  }
  walk(root)
  for (const name of runtime) {
    if (!files.has(name)) throw Error('Missing Windows ' + name)
  }
  return files
}

const parts = ['node_modules', '@kutalia', 'whisper-node-addon', 'dist']
const present = file => fs.lstatSync(file, { throwIfNoEntry: false })

// npm ci checks the archive integrity. Accept only the two Windows x64 layouts.
// If the legacy source exists it must validate, even when a staged copy exists.
function source(project) {
  const dist = directory(project, parts)
  const legacy = !!present(path.join(dist, 'win-x64'))
  if (!legacy && !present(path.join(dist, 'win32-x64'))) {
    throw Error('Missing Windows Whisper runtime: expected dist/win32-x64 or dist/win-x64 after npm ci')
  }
  const root = directory(dist, [legacy ? 'win-x64' : 'win32-x64'])
  return { dist, legacy, root, files: inventory(root) }
}

exports.stage = project => {
  const { dist, legacy, root, files } = source(project)
  if (!legacy) return
  const dst = path.join(dist, 'win32-x64')
  if (!present(dst)) {
    fs.cpSync(root, dst, { recursive: true, force: false, errorOnExist: true })
  }
  const existing = inventory(directory(dist, ['win32-x64']))
  if (existing.size !== files.size) throw Error('Unexpected Windows Whisper files')
  for (const [name, digest] of files) {
    if (existing.get(name) !== digest) {
      throw Error('Stale Windows Whisper copy; use a fresh isolated build')
    }
  }
}

exports.verify = (root, project) => {
  const dist = directory(root, ['resources', 'app.asar.unpacked', ...parts])
  if (present(path.join(dist, 'win-x64'))) throw Error('Duplicate Windows Whisper runtime')
  const packaged = inventory(directory(dist, ['win32-x64']))
  for (const name of fs.readdirSync(dist)) {
    if (/^(?:darwin|mac|linux|win|win32)-/i.test(name) && name !== 'win32-x64') {
      throw Error('Foreign Windows Whisper runtime: ' + name)
    }
  }
  // Compare native bytes only before signing. A signed payload may have new bytes.
  if (project) {
    const { files } = source(project)
    for (const name of runtime) {
      if (packaged.get(name) !== files.get(name)) throw Error('Missing or changed Windows Whisper file: ' + name)
    }
  }
}
