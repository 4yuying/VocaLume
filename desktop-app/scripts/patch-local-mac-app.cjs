// Local testing only: copy an installed VocaLume.app and replace the compiled
// out/ inside its app.asar with this checkout's build, keeping the copy's
// prebuilt native modules. Every entry keeps the unpacked flag it had in the
// original archive; new vad assets are unpacked as electron-builder.yml asks.
// The copy is then signed ad hoc, as the beta packages are, but with a
// designated requirement that keeps macOS privacy permissions across patches.
// Usage: node scripts/patch-local-mac-app.cjs <source.app> <destination.app>
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync } = require('node:child_process')

const UNPACKED_OUTPUT = 'out/renderer/vad/'
/** A designated requirement that survives re-signing: the bundle identifier, not the code hash. */
function stableRequirement(identifier) {
  if (!/^[A-Za-z0-9.-]+$/.test(identifier)) throw new Error(`Unexpected bundle identifier: ${identifier}`)
  return `=designated => identifier "${identifier}"`
}
// Same exclusions as the mac "files" list in electron-builder.yml.
const EXCLUDED_OUTPUT = [
  /^out\/main\/(benchmark|verify|soak)-[^/]*\.cjs$/,
  /^out\/(benchmark-|speech-benchmark-)/,
  /\.(test|spec)\.[^/]*$/,
  /\.(tsbuildinfo|d\.ts|d\.ts\.map)$/
]

/** Paths (posix, relative) the original archive header marks as unpacked. */
function unpackedEntries(node, prefix = '', found = new Set()) {
  for (const [name, entry] of Object.entries(node.files ?? {})) {
    const relative = prefix ? `${prefix}/${name}` : name
    if (entry.unpacked) found.add(relative)
    if (entry.files) unpackedEntries(entry, relative, found)
  }
  return found
}

/** Every directory, file and link below root, parents first. */
function walk(root, prefix = '', entries = []) {
  for (const name of fs.readdirSync(path.join(root, prefix)).sort()) {
    const relative = prefix ? `${prefix}/${name}` : name
    const stat = fs.lstatSync(path.join(root, relative))
    entries.push({ relative, stat })
    if (stat.isDirectory()) walk(root, relative, entries)
  }
  return entries
}

async function main() {
  const asar = await import('@electron/asar')
  const [source, destination] = process.argv.slice(2).map(value => value && path.resolve(value))
  if (!source || !destination) throw new Error('Usage: node scripts/patch-local-mac-app.cjs <source.app> <destination.app>')
  if (fs.existsSync(destination)) throw new Error(`Destination already exists: ${destination}`)
  const projectRoot = path.resolve(__dirname, '..')
  const built = path.join(projectRoot, 'out')
  if (!fs.existsSync(path.join(built, 'main', 'index.js'))) throw new Error('Run npm run build first')

  const sourceArchive = path.join(source, 'Contents', 'Resources', 'app.asar')
  const keepUnpacked = unpackedEntries(asar.getRawHeader(sourceArchive).header)

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'vocalume-asar-'))
  const tree = path.join(work, 'app')
  const packed = path.join(work, 'app.asar')
  try {
    asar.extractAll(sourceArchive, tree)
    fs.rmSync(path.join(tree, 'out'), { recursive: true, force: true })
    fs.mkdirSync(path.join(tree, 'out'))
    for (const { relative, stat } of walk(built)) {
      const target = path.join(tree, 'out', relative)
      if (stat.isDirectory()) { fs.mkdirSync(target, { recursive: true }); continue }
      if (EXCLUDED_OUTPUT.some(pattern => pattern.test(`out/${relative}`))) continue
      fs.copyFileSync(path.join(built, relative), target)
    }

    const isUnpacked = relative => relative.startsWith('out/')
      ? relative.startsWith(UNPACKED_OUTPUT) || `${relative}/` === UNPACKED_OUTPUT
      : keepUnpacked.has(relative)
    const streams = walk(tree).map(({ relative, stat }) => {
      const absolute = path.join(tree, relative)
      const unpacked = isUnpacked(relative)
      if (stat.isDirectory()) return { type: 'directory', path: relative, unpacked }
      const streamGenerator = () => fs.createReadStream(absolute)
      if (stat.isSymbolicLink()) return { type: 'link', path: relative, unpacked, stat, streamGenerator, symlink: fs.readlinkSync(absolute) }
      return { type: 'file', path: relative, unpacked, stat, streamGenerator }
    })
    await asar.createPackageFromStreams(packed, streams)

    // The repacked archive must keep every original non-out/ unpacked file.
    const fresh = new Set(walk(`${packed}.unpacked`).map(entry => entry.relative))
    const original = new Set(walk(`${sourceArchive}.unpacked`).map(entry => entry.relative))
    const missing = [...original].filter(relative => !relative.startsWith('out/') && !fresh.has(relative))
    if (missing.length) throw new Error(`Unpacked files missing after repack: ${missing.slice(0, 5).join(', ')}`)

    execFileSync('/usr/bin/ditto', [source, destination])
    const resources = path.join(destination, 'Contents', 'Resources')
    fs.rmSync(path.join(resources, 'app.asar'))
    fs.rmSync(path.join(resources, 'app.asar.unpacked'), { recursive: true, force: true })
    execFileSync('/usr/bin/ditto', [packed, path.join(resources, 'app.asar')])
    execFileSync('/usr/bin/ditto', [`${packed}.unpacked`, path.join(resources, 'app.asar.unpacked')])
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
  // Only Resources changed, so the nested helpers keep their signatures.
  // An ad hoc signature names the app by its hash, which every patch changes,
  // and macOS then silently ignores the Screen & System Audio Recording and
  // Microphone permissions granted to the previous build: capture records
  // silence. Naming the app by its bundle identifier instead keeps a
  // permission granted once valid for every later patched build.
  const identifier = execFileSync('/usr/libexec/PlistBuddy',
    ['-c', 'Print :CFBundleIdentifier', path.join(destination, 'Contents', 'Info.plist')], { encoding: 'utf8' }).trim()
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--options', 'runtime',
    `--requirements=${stableRequirement(identifier)}`,
    '--entitlements', path.join(projectRoot, 'build', 'entitlements.mac.plist'), destination], { stdio: 'inherit' })
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', destination], { stdio: 'inherit' })
  console.log(`Patched ${destination}`)
}

main().catch(error => { console.error(error.message); process.exit(1) })
