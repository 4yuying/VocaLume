/** Run only against a trusted, native x64 build in an isolated job. */
const path = require('node:path')
const { execFileSync } = require('node:child_process')

module.exports = function verifyNativeEngines(executable, archive, platform) {
  const smokeSetup = `
    const assert = require('node:assert/strict')
    const path = require('node:path')
    const { createRequire } = require('node:module')
    const { pathToFileURL } = require('node:url')
    const archive = process.argv[1]
    const fromApp = createRequire(path.join(archive, 'package.json'))
    function resolve(name) {
      const entry = fromApp.resolve(name)
      const packaged = [archive, archive + '.unpacked'].some(root => {
        const rel = path.relative(path.join(root, 'node_modules', name), entry)
        return rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
      })
      assert(packaged, 'Dependency resolved outside the package: ' + name)
      return entry
    }
    const load = name => fromApp(resolve(name))
    assert.equal(process.platform, process.argv[2])
    assert.equal(process.arch, 'x64')
  `
  const run = (command, args, env = process.env) => execFileSync(command, args, { env, stdio: 'inherit', timeout: 45_000, windowsHide: true })
  // Native packages are probed separately because some share DLL names.
  for (const smoke of [
    "assert.equal(typeof load('@kutalia/whisper-node-addon').transcribe, 'function')",
    `assert.equal(typeof load('sherpa-onnx-node').OfflineRecognizer, 'function')
     assert.equal(typeof load('sherpa-onnx-node').OnlineRecognizer, 'function')`,
    `const sharp = load('sharp')
     sharp({ create: { width: 2, height: 1, channels: 3, background: '#102030' } })
       .png().toBuffer().then(png => sharp(png).raw().toBuffer())
       .then(bytes => assert.deepEqual([...bytes], [16, 32, 48, 16, 32, 48])).catch(fail)`,
    `assert.equal(typeof load('onnxruntime-node').InferenceSession.create, 'function')
     assert.equal(typeof load('kokoro-js').KokoroTTS.from_pretrained, 'function')
     const entry = path.join(archive, 'node_modules/@huggingface/transformers/dist/transformers.node.mjs')
     import(pathToFileURL(entry).href).then(module => assert.equal(typeof module.pipeline, 'function')).catch(fail)`,
    `import(pathToFileURL(resolve('node-llama-cpp')).href).then(async ({ getLlama }) => {
       const llama = await getLlama({ gpu: false, build: 'never', skipDownload: true, maxThreads: 1 })
       assert.equal(llama.gpu, false)
       await llama.dispose()
     }).catch(fail)`
  ]) {
    const script = smokeSetup + `\nfunction fail(error) { console.error(error); process.exitCode = 1 }\n` + smoke
    run(executable, ['-e', script, archive, platform], { ...process.env, NODE_PATH: '', NODE_OPTIONS: '', ELECTRON_RUN_AS_NODE: '1' })
  }
  const ffmpeg = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  run(path.join(archive + '.unpacked', 'node_modules/ffmpeg-static', ffmpeg), ['-hide_banner', '-version'])
}
