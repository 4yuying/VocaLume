/** Validate native speech assets in an unpacked Linux x64 package. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const verifyRuntimeFiles = require('./verify-runtime-files.cjs')
const asar = require('@electron/asar')

const app = path.resolve(process.argv[2] || 'dist/linux-unpacked')
const resources = path.join(app, 'resources')
const archive = path.join(resources, 'app.asar')
const entries = new Set(asar.listPackage(archive).map(entry => entry.replaceAll('\\', '/')))
verifyRuntimeFiles(resources, entries, 'linux', 'x64')
require('./linux-whisper.cjs').verify(resources, 'x64')
for (const name of ['careless-whisper-bridge.py', 'moonshine-tiny-ja-bridge.py', 'sensevoice-bridge.py']) {
  verifyRuntimeFiles.regularFile(resources, 'bridge-scripts/' + name)
}
const provenance = verifyRuntimeFiles.verifyCompiled(archive, path.resolve(__dirname, '..'))
for (const worker of ['korean-zipformer', 'sensevoice', 'whisper', 'audio-analysis']) {
  assert(entries.has('/out/main/' + worker + '-worker.js'), 'Missing Linux worker: ' + worker)
}
const executable = ['live-translate', 'vocalume', 'VocaLume'].map(name => path.join(app, name)).find(fs.existsSync)
assert(executable && fs.lstatSync(executable).isFile(), 'Missing or linked Linux application executable')
require('./verify-native-engines.cjs')(executable, archive, 'linux')
console.log(JSON.stringify({ version: provenance.version, workerPresent: true, nativeLoadTested: true }))
