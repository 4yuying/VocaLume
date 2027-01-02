const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const child = require('node:child_process')
const audio = require('./mac-portaudio.cjs')

const symbols = ['_Pa_Initialize', '_Pa_GetDeviceCount', '_Pa_GetDeviceInfo', '_Pa_OpenStream', '_Pa_StartStream']
const binding = '/node_modules/naudiodon/build/Release/naudiodon.node'
const library = '/node_modules/naudiodon/build/Release/libportaudio.dylib'
const handler = '/node_modules/segfault-handler/build/Release/segfault-handler.node'
const files = new Set([binding, library, handler, '/node_modules/naudiodon/index.js',
  '/node_modules/naudiodon/package.json', '/node_modules/bindings/package.json', '/node_modules/segfault-handler/package.json'])

// Synthetic files and tool output only. Never load a driver or run a native command.
function fixture(t) {
  const root = path.resolve('Mac (fixture)')
  const options = { files: [{ filter: ['out/**/*', 'package.json', '!**/node_modules/example/**'] }] }
  const packager = { projectDir: root, platform: { name: 'mac' }, platformSpecificBuildOptions: options }
  const data = { dylib: 'i386 x86_64', addon: 'arm64', handler: 'arm64', imported: symbols, provided: symbols,
    link: '', rpath: '@loader_path', missing: '', symlink: '' }
  const matches = (file, suffix) => suffix && file.endsWith(path.normalize(suffix))
  t.mock.method(fs, 'lstatSync', (file, opts) => {
    if (matches(file, data.missing) && opts?.throwIfNoEntry === false) return undefined
    return { isDirectory: () => file === root, isSymbolicLink: () => Boolean(matches(file, data.symlink)) }
  })
  t.mock.method(fs, 'statSync', () => ({ isFile: () => true, size: 42 }))
  const run = t.mock.method(child, 'execFileSync', (command, args) => {
    const file = args.at(-1)
    if (command === '/usr/bin/lipo') return matches(file, library) ? data.dylib : matches(file, handler) ? data.handler : data.addon
    assert.equal(args[0], '-arch')
    assert(data.addon.split(' ').includes(args[1]))
    if (command === '/usr/bin/nm') return (args.includes('-uj') ? data.imported : data.provided).join('\n')
    assert.equal(command, '/usr/bin/otool')
    if (args.includes('-l')) return 'cmd LC_RPATH\n cmdsize 32\n path ' + data.rpath + ' (offset 12)'
    return file + ':\n /usr/lib/libSystem.B.dylib (compatibility version 1.0.0)\n' + data.link
  })
  return { data, options, packager, run, root }
}

test('filter only the broken arm64 pair, then restore the original matcher for Intel', t => {
  const { options, packager, run } = fixture(t)
  const original = options.files
  audio.configure({ packager, arch: 3 })
  assert.deepEqual(options.files[0].filter, [...original[0].filter, '!**/node_modules/{naudiodon,segfault-handler}{,/**/*}'])
  run.mock.resetCalls()
  audio.configure({ packager, arch: 1 })
  assert.equal(options.files, original)
  for (const name of ['linux', 'windows']) audio.configure({ packager: { ...packager, platform: { name } }, arch: 3 })
  assert.equal(run.mock.callCount(), 0)
})

test('do not suppress a compatible, absent, static or ambiguous backend', t => {
  const { options, packager, data } = fixture(t)
  const original = options.files
  for (const change of [{ dylib: 'arm64 x86_64' }, { missing: library }, { imported: [] },
    { imported: [...symbols, '_dlopen'] }, { link: '@rpath/other.dylib' }]) {
    const initial = { ...data }
    Object.assign(data, change)
    audio.configure({ packager, arch: 3 })
    assert.equal(options.files, original)
    Object.assign(data, initial)
  }
  data.symlink = '/node_modules/naudiodon'
  assert.throws(() => audio.configure({ packager, arch: 3 }), /Linked runtime path/)
})

test('accept complete target pairs and reject mismatches, unresolved imports and unsafe paths', t => {
  const { root, data } = fixture(t)
  const verify = () => audio.verify(root, files, 'arm64')
  assert.throws(verify, /architecture mismatch/)
  data.dylib = 'x86_64 arm64'
  assert.throws(verify, /Unresolved Pa_/)
  data.imported = []
  verify()
  data.provided = []
  assert.throws(verify, /static PortAudio symbols/)
  data.imported = data.provided = symbols
  data.link = '@rpath/libportaudio.dylib'
  verify()
  data.rpath = '/private/build'
  assert.throws(verify, /loader rpath/)
  data.link = '@loader_path/libportaudio.dylib'
  data.provided = symbols.slice(1)
  assert.throws(verify, /Missing PortAudio export: _Pa_Initialize/)
  data.provided = symbols
  data.handler = 'x86_64'
  assert.throws(verify, /architecture mismatch/)
  data.addon = 'x86_64'
  audio.verify(root, files, 'x64')
  data.symlink = library
  assert.throws(() => audio.verify(root, files, 'x64'), /Linked runtime path/)
})

test('only a verified self-contained binding may omit the PortAudio dylib', t => {
  const { root, data } = fixture(t)
  const entries = new Set(files)
  entries.delete(library)
  const verify = () => audio.verify(root, entries, 'arm64')
  data.missing = library
  assert.throws(verify, /Incomplete Mac PortAudio/)
  data.imported = []
  verify()
  data.provided = symbols.slice(1)
  assert.throws(verify, /static PortAudio symbols/)
  data.provided = symbols
  data.imported = ['_dlopen']
  assert.throws(verify, /Incomplete Mac PortAudio/)
  data.imported = []
  data.link = '@rpath/libportaudio.dylib'
  assert.throws(verify, /Incomplete Mac PortAudio/)
  data.link = ''
  data.missing = ''
  assert.throws(verify, /Incomplete Mac PortAudio/)
})

test('reject incomplete ASAR entries and stale unpacked modules', t => {
  const { root } = fixture(t)
  for (const drop of [binding, library, handler, '/node_modules/bindings/package.json']) {
    assert.throws(() => audio.verify(root, new Set([...files].filter(file => file !== drop)), 'arm64'),
      /Incomplete Mac PortAudio|Missing native segfault-handler/)
  }
  assert.throws(() => audio.verify(root, new Set(), 'arm64'), /Untracked unpacked PortAudio/)
})
