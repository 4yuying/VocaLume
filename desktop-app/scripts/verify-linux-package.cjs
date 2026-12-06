/** Validate native speech assets in an unpacked Linux x64 package. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const asar = require('@electron/asar')

const app = path.resolve(process.argv[2] || 'dist/linux-unpacked')
const archive = path.join(app, 'resources', 'app.asar')
const entries = new Set(asar.listPackage(archive).map(entry => entry.replaceAll('\\', '/')))
assert(entries.has('/out/main/korean-zipformer-worker.js'), 'Missing Korean Zipformer worker')
const executable = ['live-translate', 'vocalume', 'VocaLume'].map(name => path.join(app, name)).find(fs.existsSync)
assert(executable, 'Missing Linux application executable')
const script = `
  const assert = require('node:assert/strict')
  const path = require('node:path')
  const { createRequire } = require('node:module')
  const archive = process.argv[1]
  const load = createRequire(path.join(archive, 'package.json'))
  assert.equal(process.platform, 'linux')
  assert.equal(process.arch, 'x64')
  assert.equal(typeof load('sherpa-onnx-node').OnlineRecognizer, 'function')
`
execFileSync(executable, ['-e', script, archive], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', timeout: 45_000
})
console.log(JSON.stringify({ workerPresent: true, nativeLoadTested: true }))
