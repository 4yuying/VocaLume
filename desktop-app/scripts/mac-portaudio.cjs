// Inspect Mach-O files without importing naudiodon (which also installs a crash handler).
const assert = require('node:assert/strict')
const child = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { regularFile } = require('./verify-runtime-files.cjs')

const base = 'node_modules/naudiodon/build/Release/'
const addon = base + 'naudiodon.node'
const library = base + 'libportaudio.dylib'
const exclude = '!**/node_modules/{naudiodon,segfault-handler}{,/**/*}'
const originalFiles = new WeakMap()
const required = ['_Pa_Initialize', '_Pa_GetDeviceCount', '_Pa_GetDeviceInfo', '_Pa_OpenStream', '_Pa_StartStream']

function inspect(tool, ...args) {
  return child.execFileSync('/usr/bin/' + tool, args, { encoding: 'utf8', timeout: 10_000 }).trim()
}

function architectures(file) {
  return inspect('lipo', '-archs', file).split(/\s+/)
}

function imports(file, cpu) {
  const undefinedNames = inspect('nm', '-arch', cpu, '-uj', file).split(/\s+/)
  const symbols = undefinedNames.filter(s => s.startsWith('_Pa_'))
  const dynamicLookup = undefinedNames.some(s => /^_(?:dlopen|dlsym|uv_dlopen|uv_dlsym|CFBundle)/.test(s))
  const lines = inspect('otool', '-arch', cpu, '-L', file).split('\n')
  assert(lines[0].endsWith(':') && lines.length > 1, 'Cannot inspect PortAudio dependencies')
  const dependencies = lines.slice(1).map(line => line.trim().split(' (compatibility version ')[0])
    .filter(name => !name.startsWith('/usr/lib/') && !name.startsWith('/System/Library/'))
  return { symbols, dependencies, dynamicLookup }
}

function brokenArmPair(root) {
  const lib = regularFile(root, library, true)
  if (!lib || !architectures(lib).every(cpu => ['i386', 'x86_64'].includes(cpu))) return false
  const binding = regularFile(root, addon, true)
  if (!binding || !architectures(binding).includes('arm64')) return false
  const { symbols, dependencies, dynamicLookup } = imports(binding, 'arm64')
  // Only omit the known broken pair. A static build or an alternative provider
  // needs review, not a blanket arm64 exclusion.
  return !dynamicLookup && dependencies.length === 0 && required.every(symbol => symbols.includes(symbol))
}

// Keep exclusions on the same allowlist, including builder's normalized FileSet.
function withoutPortAudio(files) {
  const normalized = files.length === 1 && Array.isArray(files[0].filter)
  const patterns = normalized ? files[0].filter : files
  assert(patterns.includes('out/**/*') && patterns.every(p => typeof p === 'string'),
    'Unexpected Mac file matcher for PortAudio exclusion')
  const filtered = [...patterns, exclude]
  return normalized ? [{ ...files[0], filter: filtered }] : filtered
}
exports.withoutPortAudio = withoutPortAudio

exports.configure = function configure({ packager, arch }) {
  if (packager.platform.name !== 'mac') return
  const options = packager.platformSpecificBuildOptions
  // electron-builder can reuse one Mac packager for both target architectures.
  if (originalFiles.has(options)) {
    options.files = originalFiles.get(options)
    originalFiles.delete(options)
  }
  if (arch !== 3 || !brokenArmPair(packager.projectDir)) return
  const files = options.files
  options.files = withoutPortAudio(files)
  originalFiles.set(options, files)
  console.warn('[before-pack] Skipping optional naudiodon and segfault-handler for arm64: Intel-only PortAudio and unresolved Pa_* symbols')
}

exports.verify = function verify(resources, files, arch) {
  const cpu = arch === 'arm64' ? 'arm64' : 'x86_64'
  const unpacked = 'app.asar.unpacked/'
  const native = relative => regularFile(resources, unpacked + relative)
  const entries = [...files].filter(name => /\/node_modules\/(?:naudiodon|segfault-handler)(?:\/|$)/.test(name))
  if (!entries.length) {
    for (const name of ['naudiodon', 'segfault-handler']) {
      assert(!fs.lstatSync(path.join(resources, unpacked, 'node_modules', name), { throwIfNoEntry: false }),
        'Untracked unpacked PortAudio module: ' + name)
    }
    return
  }
  for (const relative of ['node_modules/naudiodon/package.json', 'node_modules/naudiodon/index.js',
    'node_modules/bindings/package.json', 'node_modules/segfault-handler/package.json', addon]) {
    assert(files.has('/' + relative), 'Incomplete Mac PortAudio package: ' + relative)
  }
  const handler = entries.find(name => /^\/node_modules\/segfault-handler\/build\/Release\/[^/]+\.node$/.test(name))
  assert(handler, 'Missing native segfault-handler for naudiodon')
  const binding = native(addon)
  const lib = files.has('/' + library) ? native(library) : undefined
  for (const file of [binding, native(handler.slice(1)), ...(lib ? [lib] : [])]) {
    assert(architectures(file).includes(cpu), 'Mac PortAudio architecture mismatch: ' + file)
  }
  const { symbols, dependencies, dynamicLookup } = imports(binding, cpu)
  // A self-contained static binding can omit the dylib. Still check all
  // required definitions below and reject a stale untracked copy.
  if (!lib) {
    assert(!symbols.length && !dynamicLookup && !dependencies.length &&
      !regularFile(resources, unpacked + library, true), 'Incomplete Mac PortAudio package: ' + library)
  }
  if (!symbols.length) {
    const defined = new Set(inspect('nm', '-arch', cpu, '-Uj', binding).split(/\s+/))
    assert(required.every(symbol => defined.has(symbol)), 'Cannot verify static PortAudio symbols')
    return
  }
  const loader = '@loader_path/libportaudio.dylib'
  const rpath = '@rpath/libportaudio.dylib'
  assert(dependencies.includes(loader) || dependencies.includes(rpath), 'Unresolved Pa_* imports without local PortAudio linkage')
  if (dependencies.includes(rpath)) {
    const commands = inspect('otool', '-arch', cpu, '-l', binding)
    const paths = [...commands.matchAll(/cmd LC_RPATH\s+cmdsize \d+\s+path (.+?) \(offset /g)].map(match => match[1])
    assert(paths.includes('@loader_path') && paths.every(p => p === '@loader_path' ||
      p.startsWith('/usr/lib/') || p.startsWith('/System/Library/')), 'Unsafe or missing PortAudio loader rpath')
  }
  const provided = new Set(inspect('nm', '-arch', cpu, '-gUj', lib).split(/\s+/))
  for (const symbol of symbols) assert(provided.has(symbol), 'Missing PortAudio export: ' + symbol)
}
