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

function inventory(root) {
  const files = new Map()
  function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name)
      const st = fs.lstatSync(file)
      if (st.isSymbolicLink()) throw Error('Unexpected link in Whisper runtime')
      if (st.isDirectory()) walk(file)
      else if (st.isFile()) files.set(path.relative(root, file), st.size)
      else throw Error('Unexpected Whisper file type')
    }
  }
  walk(root)
  if (!files.get('whisper.node')) throw Error('Missing Windows whisper.node')
  return files
}

const parts = ['node_modules', '@kutalia', 'whisper-node-addon', 'dist']
const present = file => fs.lstatSync(file, { throwIfNoEntry: false })
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')

exports.stage = project => {
  const dist = directory(project, parts)
  const src = directory(dist, ['win-x64'])
  const dst = path.join(dist, 'win32-x64')
  const files = inventory(src)
  if (!present(dst)) {
    fs.cpSync(src, dst, { recursive: true, force: false, errorOnExist: true })
    return
  }
  const existing = inventory(directory(dist, ['win32-x64']))
  if (existing.size !== files.size) throw Error('Unexpected Windows Whisper files')
  for (const [name, size] of files) {
    if (existing.get(name) !== size || hash(path.join(src, name)) !== hash(path.join(dst, name))) {
      throw Error('Stale Windows Whisper copy; use a fresh isolated build')
    }
  }
}

exports.verify = (root, project) => {
  const dist = directory(root, ['resources', 'app.asar.unpacked', ...parts])
  if (present(path.join(dist, 'win-x64'))) throw Error('Duplicate Windows Whisper runtime')
  const packaged = inventory(directory(dist, ['win32-x64']))
  // Compare adjacent DLLs before signing can change their sizes.
  if (project) {
    const source = inventory(directory(project, [...parts, 'win-x64']))
    for (const [name, size] of source) {
      if (/\.(?:node|dll)$/i.test(name) && (!size || packaged.get(name) !== size)) {
        throw Error('Missing or truncated Windows Whisper file: ' + name)
      }
    }
  }
}
