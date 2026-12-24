// Build against the exact headers that accompany the packaged node-llama-cpp.
// Use only its local git bundle. A changed ABI needs a matching source review.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
module.exports = function buildLocalHelpers(resources) {
  const lib = 'app.asar.unpacked/node_modules/@node-llama-cpp/mac-arm64-metal/bins/mac-arm64-metal'
  const bundle = path.resolve(__dirname, '../node_modules/node-llama-cpp/llama/gitRelease.bundle')
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'plamo-headers-'))
  execFileSync('git', ['clone', '-q', '--no-checkout', bundle, src])
  const revision = execFileSync('git', ['-C', src, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  if (revision !== 'eaced9a156dcfc8133231a0a292cda094b9fdc78') throw Error('Review llama.cpp ABI before upgrading')
  execFileSync('git', ['-C', src, 'checkout', '-q', 'HEAD', '--', 'include/', 'ggml/include/'])
  const bin = path.join(resources, 'bridge-scripts/bin')
  fs.mkdirSync(bin, { recursive: true })
  const helpers = process.env.VL_PAGE_PAIR === '0' ? ['plamo-metal'] : ['plamo-metal', 'plamo-page']
  // An identifier gives each decoder its own Metal cache. Programs without one share a cache that
  // others fill, and compiling the kernels again takes 4 to 6 seconds.
  const identify = name => {
    const file = path.join(src, name + '.plist')
    fs.writeFileSync(file, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.jtl.desktop.${name}</string><key>CFBundleName</key><string>${name}</string></dict></plist>
`)
    return '-Wl,-sectcreate,__TEXT,__info_plist,' + file
  }
  for (const name of helpers) execFileSync('/usr/bin/xcrun', ['clang++', '-O3', '-std=c++17', '-fobjc-arc', '-target', 'arm64-apple-macos14.0',
    '-framework', 'Accelerate', '-framework', 'Foundation', '-I' + src + '/include', '-I' + src + '/ggml/include',
    '-L' + path.join(resources, lib), '-lllama.metal.v0.9.0', '-lggml-base', '-lggml.metal.v0.9.0',
    '-Wl,-rpath,@executable_path/../../' + lib, identify(name), path.join(__dirname, name + '.mm'), '-o', path.join(bin, name)], { stdio: 'inherit' })
  const modelDir = path.join(__dirname, '../resources/overlap')
  const model = fs.readFileSync(path.join(modelDir, 'convtasnet_sepnoisy_16k.onnx'))
  if (crypto.createHash('sha256').update(model).digest('hex') !== '3fa85c7bb2537ced4bb7acb2ea91255c7d6b222fd3d0fae5088e8a3999a963fd') throw Error('Unexpected separation model')
  fs.cpSync(modelDir, path.join(resources, 'overlap'), { recursive: true })
}
if (require.main === module) module.exports(process.argv[2])
