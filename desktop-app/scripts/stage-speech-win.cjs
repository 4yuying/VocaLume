// Windows packaging only. Never execute the downloaded files or fetch speech models.
const fs = require('node:fs')
const path = require('node:path')
const https = require('node:https')
const { createHash } = require('node:crypto')

const release = 'https://github.com/nyosegawa/speech.cpp/releases/download/v0.10.1/speech-0.10.1-windows-x64-vulkan.zip'
const archiveHash = 'a8fe0e4b4f463c460e7ace9d38c363bec08b254cac5a7f764b7967af35d4fa1a'
const exeHash = '46f264e26fcaa60f433455c6c6092137c123af67fad956d67f250daf5ebaa893'
const exeSize = 46981632
const model = 'sakasegawa/Haas-ja-v1.0-GGUF'
const revision = '6b965d5007ba780585de51549d57a8c1c0d67c7e'
const notices = Object.freeze({
  'speech.cpp-LICENSE.txt': 'https://raw.githubusercontent.com/nyosegawa/speech.cpp/v0.10.1/LICENSE',
  'Haas-ja-LICENSE.txt': 'https://huggingface.co/' + model + '/resolve/' + revision + '/LICENSE'
})
const noticeDigests = {
  'Haas-ja-LICENSE.txt': 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  'speech.cpp-LICENSE.txt': '688f8aca0abe167966d277ed00bd594a5a51b028a4fbc1516ff9de7ef05c521a'
}
const names = ['speech.exe', ...Object.keys(notices)].sort()
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

class StageError extends Error {}
function check(ok, reason) {
  if (!ok) throw new StageError(reason)
}

function request(url, signal) {
  return new Promise((resolve, reject) => {
    https.get(url, {
      agent: false, rejectUnauthorized: true, minVersion: 'TLSv1.2', signal,
      headers: { 'User-Agent': 'VocaLume-Windows-stage', 'Accept-Encoding': 'identity' }
    }, resolve).on('error', reject)
  })
}

async function download(source, get = request) {
  const zip = source === release
  check(zip || Object.values(notices).includes(source), 'Unknown speech source')
  const limit = zip ? 128 * 1024 * 1024 : 256 * 1024
  const signal = AbortSignal.timeout(120000)
  let url = new URL(source)
  for (let hops = 0; ; hops++) {
    const asset = zip && ['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(url.hostname)
    const license = source === notices['Haas-ja-LICENSE.txt'] && url.hostname === 'huggingface.co' &&
      url.pathname === '/api/resolve-cache/models/' + model + '/' + revision + '/LICENSE'
    check(hops <= 4 && url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      !url.hash && (url.href === source || asset || license), 'Unexpected speech redirect')
    const res = await get(url, signal)
    try {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        check(res.headers.location, 'Missing redirect location')
        url = new URL(res.headers.location, url)
        continue
      }
      const length = res.headers['content-length']
      check(res.statusCode === 200 && !res.headers['content-range'] &&
        (!res.headers['content-encoding'] || res.headers['content-encoding'] === 'identity') &&
        (length === undefined || Number(length) <= limit), 'Unexpected speech response')
      let size = 0
      const parts = []
      for await (const chunk of res) {
        size += chunk.length
        check(size <= limit, 'Speech response too large')
        parts.push(chunk)
      }
      check(size > 0 && (length === undefined || Number(length) === size), 'Incomplete speech response')
      const bytes = Buffer.concat(parts, size)
      if (zip) {
        check(sha(bytes) === archiveHash, 'speech.zip SHA-256 mismatch')
      } else {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim()
        check(!text.startsWith('<') && !text.includes('\0') && /licen[cs]e|copyright|permission/i.test(text),
          'Invalid speech license response')
      }
      return bytes
    } finally {
      res.destroy()
    }
  }
}

// Reject links/junctions in every existing component, including the workspace itself.
function checked(target, file = false) {
  const absolute = path.resolve(target)
  const root = path.parse(absolute).root
  check(process.platform !== 'win32' || /^[a-z]:\\$/i.test(root), 'Expected a local drive')
  let current = root
  for (const part of absolute.slice(root.length).split(path.sep)) {
    current = path.join(current, part)
    const stat = fs.lstatSync(current)
    const leaf = file && current === absolute
    check(!stat.isSymbolicLink() && (leaf ? stat.isFile() && stat.size > 0 && stat.nlink === 1 : stat.isDirectory()),
      'Linked or invalid speech staging path')
  }
  check(path.relative(absolute, fs.realpathSync.native(absolute)) === '', 'Redirected speech staging path')
  return absolute
}

function checkLoader(project) {
  const dist = path.join(project, 'node_modules/electron/dist')
  let fd
  try {
    checked(path.join(dist, 'electron.exe'), true)
    fd = fs.openSync(checked(path.join(dist, 'vulkan-1.dll'), true), 'r')
  } catch {
    throw new StageError('Expected electron.exe and vulkan-1.dll together in node_modules/electron/dist')
  }
  try {
    const h = Buffer.alloc(64)
    check(fs.readSync(fd, h, 0, 64, 0) === 64 && h.readUInt16LE() === 0x5a4d, 'Missing Vulkan DOS header')
    const pe = h.readUInt32LE(60)
    check(pe >= 64 && fs.readSync(fd, h, 0, 26, pe) === 26 && h.readUInt32LE() === 0x4550 &&
      h.readUInt16LE(4) === 0x8664 && (h.readUInt16LE(22) & 0x2000) && h.readUInt16LE(24) === 0x20b,
      'Expected an x64 Electron Vulkan loader')
  } finally {
    fs.closeSync(fd)
  }
}

// The pinned ZIP has four root entries. Read the CLI into memory, never
// materialize member paths or unpack the unused copy of the C library.
function cliEntry(entries) {
  const pending = new Set(['speech.exe', 'speech.dll', 'speech.lib', 'speech.h'])
  let exe
  for (const entry of entries) {
    const type = (entry.externalFileAttributes >>> 16) & 0xf000
    check(pending.delete(entry.path) && entry.type === 'File' && !(entry.flags & 1) &&
      !(entry.externalFileAttributes & 0x410) && (type === 0 || type === 0x8000), 'Unexpected speech ZIP member')
    if (entry.path === 'speech.exe') exe = entry
  }
  check(!pending.size && exe && exe.uncompressedSize === exeSize, 'Unexpected speech ZIP layout')
  return exe
}

function validateExe(bytes) {
  check(bytes.length === exeSize && sha(bytes) === exeHash, 'speech.exe size or SHA-256 mismatch')
  return bytes
}

async function extract(archive) {
  check(sha(archive) === archiveHash, 'speech.zip SHA-256 mismatch')
  const { files } = await require('unzipper').Open.buffer(archive)
  return validateExe(await cliEntry(files).buffer())
}

function verifyDirectory(dir, files) {
  const actual = fs.readdirSync(checked(dir)).sort()
  check(actual.length === names.length && names.every((n, i) => actual[i] === n), 'Unexpected staged speech files')
  for (const name of names) {
    const p = checked(path.join(dir, name), true)
    check(fs.statSync(p).size === files[name].length && fs.readFileSync(p).equals(files[name]),
      'Staged speech file mismatch')
  }
}

async function stage(projectDir = process.cwd()) {
  check(process.platform === 'win32' && process.arch === 'x64', 'Windows x64 runner required')
  const project = checked(projectDir)
  const script = checked(path.join(project, 'scripts/stage-speech-win.cjs'), true)
  check(!path.relative(script, __filename) && (!process.env.GITHUB_WORKSPACE ||
    !path.relative(project, path.join(checked(process.env.GITHUB_WORKSPACE), 'desktop-app'))), 'Unexpected speech workspace')
  const vendor = checked(path.join(project, 'vendor'))
  const dest = path.join(vendor, 'haas-ja-win-x64')
  checkLoader(project)
  const exists = () => fs.lstatSync(dest, { throwIfNoEntry: false }) !== undefined
  const reuse = exists()
  let exe
  if (reuse) {
    const p = checked(path.join(dest, 'speech.exe'), true)
    check(fs.statSync(p).size === exeSize, 'Existing speech.exe size mismatch')
    exe = validateExe(fs.readFileSync(p))
  } else {
    exe = await extract(await download(release))
  }
  const files = { 'speech.exe': exe }
  for (const [name, source] of Object.entries(notices)) {
    const data = reuse ? fs.readFileSync(checked(path.join(dest, name), true)) : await download(source)
    check(sha(data) === noticeDigests[name], 'Windows speech notice SHA-256 mismatch')
    files[name] = data
  }
  checked(vendor)
  checkLoader(project)
  if (reuse) return verifyDirectory(dest, files)

  // Do not repair or delete an existing tree. A failed write can only leave an
  // explicitly incomplete sibling outside vendor, never a partial final tree.
  check(!exists(), 'Speech destination already exists')
  const scratch = fs.mkdtempSync(path.join(project, '.speech-win-incomplete-'))
  for (const name of names) fs.writeFileSync(path.join(checked(scratch), name), files[name], { flag: 'wx' })
  verifyDirectory(scratch, files)
  checked(vendor)
  check(!exists(), 'Speech destination changed')
  fs.renameSync(scratch, dest)
}

module.exports = { release, notices, download, validateExe, cliEntry, extract, stage, checked, checkLoader, verifyDirectory }

if (require.main === module) {
  stage().catch(error => {
    // Never log a signed redirect URL or response body.
    console.error('Windows speech staging failed:', error instanceof StageError ? error.message : error.code || 'invalid input')
    process.exitCode = 1
  })
}
