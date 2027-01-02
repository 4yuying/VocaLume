// whisper-node-addon 1.1.0 ships Linux x64 binaries with absolute build paths.
// DT_RUNPATH only applies to direct dependencies. Update each local loader,
// including the libraries that load other GGML backends. Never alter node_modules.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { regularFile } = require('./verify-runtime-files.cjs')

function runtime(resources, arch) {
  assert.equal(arch, 'x64', 'Unsupported Linux Whisper architecture')
  const base = 'app.asar.unpacked/node_modules/@kutalia/whisper-node-addon/dist/linux-x64/'
  const names = [
    'whisper.node', 'libwhisper.so.1', 'libggml.so', 'libggml-base.so',
    'libggml-cpu.so', 'libggml-vulkan.so'
  ]
  // Also remove absolute paths from the unversioned and fully versioned copies, if present.
  const files = names.map(name => regularFile(resources, base + name))
  for (const name of ['libwhisper.so', 'libwhisper.so.1.7.6']) {
    const file = regularFile(resources, base + name, true)
    if (file) files.push(file)
  }
  for (const file of files) {
    assert.equal(fs.statSync(file).nlink, 1, 'Refusing to patch a shared Linux runtime file: ' + file)
  }
  return files
}

function check(files, run) {
  for (const file of files) {
    const lookup = run('patchelf', ['--print-rpath', file], { encoding: 'utf8' }).trimEnd()
    assert.equal(lookup, '$ORIGIN', 'Non-portable Linux Whisper search path: ' + file)
  }
}

exports.prepare = (resources, arch, run = execFileSync) => {
  const files = runtime(resources, arch)
  for (const file of files) run('patchelf', ['--set-rpath', '$ORIGIN', file], { stdio: 'inherit' })
  check(files, run)
}
exports.verify = (resources, arch, run = execFileSync) => check(runtime(resources, arch), run)
