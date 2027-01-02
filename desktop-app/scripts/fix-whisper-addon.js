// Fix whisper-node-addon platform-specific issues:
// macOS: 1. Directory naming (mac-arm64 → darwin-arm64 symlink)
//        2. dylib rpath (hardcoded build paths → local rpath)
// Windows: 3. Stage the native runtime under the wrapper name
// All platforms: 4. Copy vad-web assets to renderer public dir for serving
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

// This entry point runs both during postinstall and in Windows CI.
require('./fix-universal-plist.cjs')

const addonDist = path.join(__dirname, '..', 'node_modules', '@kutalia', 'whisper-node-addon', 'dist')

if (!fs.existsSync(addonDist)) throw new Error('Missing required Whisper addon')

// Fix 1: Create symlinks for platform naming (macOS)
if (process.platform === 'darwin') {
  const symlinkMappings = [
    { from: 'mac-arm64', to: 'darwin-arm64' },
    { from: 'mac-x64', to: 'darwin-x64' }
  ]

  for (const { from, to } of symlinkMappings) {
    const source = path.join(addonDist, from)
    const target = path.join(addonDist, to)

    if (fs.existsSync(source) && !fs.existsSync(target)) {
      fs.symlinkSync(from, target, 'dir')
      console.log(`[fix-whisper-addon] Created symlink: ${to} -> ${from}`)
    }
  }
}

// Fix 2: Add rpath for dylib loading (macOS only)
if (process.platform === 'darwin') {
  const archDir = process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64'
  const addonDir = path.join(addonDist, archDir)
  const whisperNode = path.join(addonDir, 'whisper.node')

  if (fs.existsSync(whisperNode)) {
    try {
      const commands = execFileSync('/usr/bin/otool', ['-l', whisperNode], { encoding: 'utf8' })
      if (!/^\s*path @loader_path \(offset /m.test(commands)) {
        execFileSync('/usr/bin/install_name_tool', ['-add_rpath', '@loader_path', whisperNode])
      }
    } catch (e) {
      console.warn(`[fix-whisper-addon] Failed to add rpath: ${e.message}`)
    }
  }
}

// Build the real wrapper path before the ASAR index is written.
if (process.platform === 'win32') require('./windows-whisper.cjs').stage(path.join(__dirname, '..'))

// Fix 4: Copy vad-web assets to renderer public directory
const vadSrc = path.join(__dirname, '..', 'node_modules', '@ricky0123', 'vad-web', 'dist')
const vadDest = path.join(__dirname, '..', 'src', 'renderer', 'public', 'vad')

if (fs.existsSync(vadSrc)) {
  fs.mkdirSync(vadDest, { recursive: true })
  const assetsToCopy = [
    'silero_vad_legacy.onnx',
    'silero_vad_v5.onnx',
    'vad.worklet.bundle.min.js'
  ]
  for (const file of assetsToCopy) {
    const src = path.join(vadSrc, file)
    const dest = path.join(vadDest, file)
    // A stale public copy must not hide a missing npm input.
    fs.copyFileSync(src, dest)
    console.log(`[fix-whisper-addon] Copied VAD asset: ${file}`)
  }

  // MicVAD uses onnxruntime-web/wasm. Resolve its own loader and matching WASM,
  // even when Transformers installs a different ORT version at the root.
  const ortAssets = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']
  for (const file of ortAssets) {
    const source = require.resolve(`onnxruntime-web/${file}`, { paths: [vadSrc] })
    fs.copyFileSync(source, path.join(vadDest, file))
    console.log(`[fix-whisper-addon] Copied ORT runtime asset: ${file}`)
  }
  // Both speech models are used. Only the unused WASM loader variants
  // are excluded from the renderer assets.
  for (const file of fs.readdirSync(vadDest)) {
    if (/^ort-wasm-simd-threaded\.(?:jsep|jspi|asyncify)\.(?:wasm|mjs)$/.test(file)) {
      fs.rmSync(path.join(vadDest, file), { force: true })
    }
  }
} else if (process.env?.npm_lifecycle_event === 'prebuild') {
  throw new Error('Missing required build dependency @ricky0123/vad-web')
} else {
  console.log('[fix-whisper-addon] vad-web not installed, skipping asset copy')
}
