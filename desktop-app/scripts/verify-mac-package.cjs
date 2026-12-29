/** Verify the archive actually contains the tested runtime before installation. */
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const asar = require('@electron/asar')
const verifyRuntimeFiles = require('./verify-runtime-files.cjs')
const app = path.resolve(process.argv[2] || 'dist/mac-arm64/VocaLume.app')
const build = path.resolve(process.argv[3] || 'out')
const executable = path.join(app, 'Contents/MacOS/VocaLume')
const appArchitectures = execFileSync('lipo', ['-archs', executable], { encoding: 'utf8' }).trim()
const arch = { arm64: 'arm64', x86_64: 'x64' }[appArchitectures]
assert(arch, `Expected a single supported Mac architecture, received ${appArchitectures}`)
const resources = path.join(app, 'Contents/Resources')
for (const name of ['voice-tone-helper', 'capture-claim-helper']) {
  const helper = path.join(resources, 'bridge-scripts/bin', name)
  fs.accessSync(helper, fs.constants.X_OK)
  const architectures = execFileSync('lipo', ['-archs', helper], { encoding: 'utf8' }).trim()
  assert.equal(architectures, appArchitectures, `Mismatched helper architecture: ${name}`)
}
const archive = path.join(resources, 'app.asar')
const entries = asar.listPackage(archive)
verifyRuntimeFiles(resources, entries, 'darwin', arch)
verifyRuntimeFiles.verifyCompiled(archive, path.dirname(build))
for (const entry of entries) {
  assert(!/(?:^|\/)(?:\.test-out|(?:speech-)?benchmark-[^/]*|[^/]*\.gguf)(?:\/|$)/.test(entry), `Test artifact in package: ${entry}`)
  assert(!/^\/out\/.*(?:\.(?:test|spec)\.|\.tsbuildinfo$|\.d\.ts(?:\.map)?$)/.test(entry), 'Development artifact in package: '+entry)
  assert(!/\/node_modules\/@ricky0123\/vad-web(?:\/|$)/.test(entry), `Build-only VAD dependency in package: ${entry}`)
  assert(!/\/node_modules\/(?:onnxruntime-web|flatbuffers|guid-typescript|platform|protobufjs|long)(?:\/|$)/.test(entry), `Browser-only dependency in Mac package: ${entry}`)
  assert(!/\/node_modules\/@huggingface\/transformers\/(?:src|types)(?:\/|$)/.test(entry), `Transformers development files in Mac package: ${entry}`)
  const transformersBuild = entry.match(/\/node_modules\/@huggingface\/transformers\/dist\/(.+)/)
  if (transformersBuild) assert(['transformers.node.mjs', 'transformers.node.cjs'].includes(transformersBuild[1]), `Unused Transformers build: ${entry}`)
  assert(!/\/node_modules\/kokoro-js\/(?:types(?:\/|$)|dist\/kokoro\.web\.js$)/.test(entry), `Unused Kokoro file in Mac package: ${entry}`)
  assert(!entry.endsWith('/node-llama-cpp/llama/gitRelease.bundle'), `llama.cpp source bundle in Mac package: ${entry}`)
  assert(!/\/node_modules\/naudiodon\/(?:src|scratch|portaudio|binding\.gyp)(?:\/|$)/.test(entry), `Unused PortAudio file in Mac package: ${entry}`)
  assert(!/^\/out\/renderer\/vad\/ort-wasm-simd-threaded\.(?:jsep|jspi|asyncify)\.(?:wasm|mjs)$/.test(entry), `Unused VAD backend in package: ${entry}`)
  const ort = entry.match(/\/node_modules\/onnxruntime-node\/bin\/napi-v3\/([^/]+)(?:\/([^/]+))?/)
  if (ort) assert(ort[1] === 'darwin' && (!ort[2] || ort[2] === arch), `Foreign ONNX Runtime file in package: ${entry}`)
  const whisper = entry.match(/\/node_modules\/@kutalia\/whisper-node-addon\/dist\/((?:darwin|mac|linux|win|win32)-[^/]+)/)
  if (whisper) assert([`mac-${arch}`, `darwin-${arch}`].includes(whisper[1]), `Foreign Whisper file in package: ${entry}`)
}
for (const file of ['main/index.js', 'main/slm-worker.js', 'preload/index.js', 'renderer/index.html']) {
  assert.deepEqual(asar.extractFile(archive, 'out/' + file), fs.readFileSync(path.join(build, file)), `Runtime mismatch: ${file}`)
}
const html = asar.extractFile(archive, 'out/renderer/index.html').toString()
for (const match of html.matchAll(/(?:src|href)="(\.\/assets\/[^"?#]+)"/g)) {
  assert(asar.extractFile(archive, 'out/renderer/' + match[1].slice(2)).length, `Missing renderer asset: ${match[1]}`)
}
const version = JSON.parse(asar.extractFile(archive, 'package.json')).version
assert.equal(version, JSON.parse(fs.readFileSync('package.json')).version)
assert.deepEqual(fs.readFileSync(path.join(resources, 'bridge-scripts/mlx-whisper-bridge.py')), fs.readFileSync('resources/mlx-whisper-bridge.py'), 'Recognition bridge mismatch')
const nodeModules = path.join(resources, 'app.asar.unpacked/node_modules')
const ortBinding = path.join(nodeModules, 'onnxruntime-node/bin/napi-v3/darwin', arch, 'onnxruntime_binding.node')
const whisperDir = path.join(nodeModules, '@kutalia/whisper-node-addon/dist')
const addon = path.join(whisperDir, `mac-${arch}/whisper.node`)
const addonAlias = path.join(whisperDir, `darwin-${arch}/whisper.node`)
assert.equal(fs.realpathSync(addonAlias), fs.realpathSync(addon), 'Whisper loader alias points to a different binding')
const ffmpeg = path.join(nodeModules, 'ffmpeg-static/ffmpeg')
const bridgeBin = path.join(resources, 'bridge-scripts/bin')
if (arch === 'arm64') {
  const worker = asar.extractFile(archive, 'out/main/overlap-worker.js').toString()
  assert(worker.includes('onnxruntime-node') && !worker.includes('commonjsRequire'), 'Use the native ONNX package at runtime')
  const weights = fs.readFileSync(path.join(resources, 'overlap/convtasnet_sepnoisy_16k.onnx'))
  const hash = require('node:crypto').createHash('sha256').update(weights).digest('hex')
  assert.equal(hash, '3fa85c7bb2537ced4bb7acb2ea91255c7d6b222fd3d0fae5088e8a3999a963fd')
  assert(fs.readFileSync(path.join(resources, 'overlap/NOTICE.txt'), 'utf8').includes(hash))
}
const appleStt = path.join(bridgeBin, 'apple-stt')
if (fs.existsSync(appleStt) || (arch === 'arm64' && process.env.GITHUB_ACTIONS === 'true')) {
  fs.accessSync(appleStt, fs.constants.X_OK)
  assert.equal(execFileSync('lipo', ['-archs', appleStt], { encoding: 'utf8' }).trim(), appArchitectures)
}
const diarizer = path.join(bridgeBin, 'fluid-audio-bridge')
assert.equal(fs.existsSync(diarizer), arch === 'arm64', 'FluidAudio must only ship with the Apple Silicon package')
for (const binary of [ortBinding, addon, ffmpeg, ...(arch === 'arm64' ? [diarizer, path.join(bridgeBin, 'live-speaker'), path.join(bridgeBin, 'plamo-metal'), ...(process.env.VL_PAGE_PAIR === '0' ? [] : [path.join(bridgeBin, 'plamo-page')])] : [])]) {
  const architectures = execFileSync('lipo', ['-archs', binary], { encoding: 'utf8' }).trim().split(/\s+/)
  assert(architectures.includes(appArchitectures), `Native architecture mismatch: ${binary} (${architectures.join(', ')})`)
}
const dylibs = execFileSync('otool', ['-L', addon], {encoding:'utf8'})
assert(!/\/(?:Users|home)\//.test(dylibs.split('\n').slice(1).join('\n')), 'Developer library path in native addon')
const commands = execFileSync('otool', ['-l', addon], {encoding:'utf8'})
const rpaths = [...commands.matchAll(/cmd LC_RPATH\n[\s\S]*?\n\s*path (.+?) \(offset /g)].map(m => m[1])
assert(rpaths.includes('@loader_path') && rpaths.every(p => !path.isAbsolute(p) || p.startsWith('/usr/lib/') || p.startsWith('/System/Library/')), 'Non-portable addon search path')
execFileSync('codesign', ['--verify', '--deep', '--strict', app], {stdio:'pipe'})
const nativeLoadTested = process.arch === arch
const portAudioPackaged = entries.includes('/node_modules/naudiodon/index.js')
// Mirror VirtualMicManager's Darwin 25+ guard, including in the native probe.
const portAudioImportTested = nativeLoadTested && portAudioPackaged &&
  Number(require('node:os').release().split('.')[0]) < 25
if (process.env.GITHUB_ACTIONS === 'true') assert(nativeLoadTested, 'Use a native Mac runner for the package architecture')
if (nativeLoadTested) {
  const nativeEnv = { ...process.env, NODE_PATH: '', NODE_OPTIONS: '', ELECTRON_RUN_AS_NODE: '1' }
  // Keep Sherpa's shared libraries out of the separate ONNX Runtime probe.
  execFileSync(executable, ['-e', `
    const sherpa = require(require('node:path').join(process.argv[1], 'node_modules/sherpa-onnx-node'))
    require('node:assert/strict').equal(typeof sherpa.OfflineRecognizer, 'function')
  `, archive], { env: nativeEnv, stdio: 'pipe', timeout: 45_000 })
  execFileSync(executable, ['-e', `
    const assert = require('node:assert/strict')
    const path = require('node:path')
    const { pathToFileURL } = require('node:url')
    const modules = path.join(process.argv[1], 'node_modules')
    assert.equal(typeof require(path.join(modules, 'onnxruntime-node')).InferenceSession.create, 'function')
    assert.equal(typeof require(path.join(modules, '@kutalia/whisper-node-addon')).transcribe, 'function')
    if (${portAudioImportTested}) {
      const portAudio = require(path.join(modules, 'naudiodon'))
      assert.equal(typeof portAudio.AudioIO, 'function')
      assert.equal(typeof portAudio.getDevices, 'function')
    }
    const load = (entry) => import(pathToFileURL(path.join(modules, entry)).href)
    async function verifyEngines() {
      const transformers = await load('@huggingface/transformers/dist/transformers.node.mjs')
      assert.equal(typeof transformers.pipeline, 'function')
      const kokoro = await load('kokoro-js/dist/kokoro.js')
      assert.equal(typeof kokoro.KokoroTTS.from_pretrained, 'function')
      const { getLlama } = await load('node-llama-cpp/dist/index.js')
      const llama = await getLlama({ gpu: 'auto', build: 'never', skipDownload: true })
      await llama.dispose()
    }
    verifyEngines().catch(error => { console.error(error); process.exitCode = 1 })
  `, archive], {env:nativeEnv, stdio:'pipe', timeout: 60_000})
  execFileSync(ffmpeg, ['-version'], {stdio:'pipe'})
}
console.log(JSON.stringify({version, arch, entries:entries.length, runtimeMatches:true, sourceMatches:true, rendererAssetsPresent:true, signatureValid:true, portableAddon:true, nativeLoadTested, portAudioPackaged, portAudioImportTested}))
