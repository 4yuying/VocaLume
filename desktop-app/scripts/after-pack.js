// After-pack hook for electron-builder:
// Recreate whisper-node-addon symlinks and fix rpath in the unpacked asar directory.
// Windows packages carry a single physical loader directory.
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const verifyRuntimeFiles = require('./verify-runtime-files.cjs')

exports.default = async function afterPack(context) {
  const platform = context.packager.platform.name // 'mac', 'windows', 'linux'

  const resources = platform === 'mac'
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents/Resources')
    : path.join(context.appOutDir, 'resources')
  const arm64 = context.arch === 3
  if (!arm64 && context.arch !== 1) throw new Error('Unsupported packaged architecture: ' + context.arch)
  const nodePlatform = { mac: 'darwin', windows: 'win32', linux: 'linux' }[platform]
  const arch = arm64 ? 'arm64' : 'x64'
  // Check actual files before signing, including stable builds that publish from electron-builder.
  const entries = require('@electron/asar').listPackage(path.join(resources, 'app.asar'))
  verifyRuntimeFiles(resources, entries.map(entry => entry.replaceAll('\\', '/')),
    nodePlatform, arch)
  require('./verify-media.cjs').verify(context.packager.projectDir, 'before-sign', nodePlatform + '-' + arch, resources)

  if (platform === 'mac') {
    const helperDir = path.join(resources, 'bridge-scripts/bin')
    fs.mkdirSync(helperDir, { recursive: true })
    if (!arm64) fs.rmSync(path.join(helperDir, 'fluid-audio-bridge'), { force: true })
    // Build for the package architecture, including Intel packages on Apple Silicon.
    const target = `${arm64 ? 'arm64' : 'x86_64'}-apple-macos12.0`
    for (const [source, name] of [['voice-tone.swift', 'voice-tone-helper'], ['capture-claim.swift', 'capture-claim-helper']]) {
      execFileSync('/usr/bin/xcrun', ['swiftc', '-O', '-target', target,
        path.join(__dirname, source), '-o', path.join(helperDir, name)], { stdio: 'inherit' })
    }
    if (arm64) {
      require('./build-plamo-metal.cjs')(path.resolve(helperDir, '../..'))
      execFileSync('/usr/bin/xcrun', ['swiftc', '-O', '-target', target,
        path.join(__dirname, 'live-speaker.swift'), '-o', path.join(helperDir, 'live-speaker')], { stdio: 'inherit' })
    }
    // On-device recognizer for voice replies. SpeechTranscriber needs the macOS 26 SDK;
    // without it the package still builds and replies fall back to the caption recognizer.
    try {
      execFileSync('/usr/bin/xcrun', ['swiftc', '-O', '-target', `${arm64 ? 'arm64' : 'x86_64'}-apple-macos26.0`,
        path.join(__dirname, 'apple-stt/Sources/main.swift'), '-o', path.join(helperDir, 'apple-stt')], { stdio: 'inherit' })
    } catch (error) {
      if (arm64 && process.env.VOCALUME_REQUIRE_APPLE_STT === '1') throw error
      console.warn(`[after-pack] apple-stt skipped (needs the macOS 26 SDK): ${error.message}`)
    }
    fixMacOS(resources, arm64 ? 'arm64' : 'x64')
  } else if (platform === 'windows') {
    require('./windows-whisper.cjs').verify(context.appOutDir, context.packager.projectDir)
    require('./verify-windows-haas.cjs')(context.appOutDir, context.packager.projectDir)
  } else if (platform === 'linux') {
    // sharp's native loader uses $ORIGIN to find the matching version in @img.
    verifyRuntimeFiles.regularFile(resources, 'app.asar.unpacked/node_modules/@img/sharp-libvips-linux-x64/lib/libvips-cpp.so.8.18.7')
    require('./linux-whisper.cjs').prepare(resources, arch)
    fixLinuxPortAudio(context)
  }
}

function fixMacOS(resources, arch) {
  const base = 'app.asar.unpacked/node_modules/@kutalia/whisper-node-addon/dist'
  const dist = path.resolve(resources, base)
  const dir = path.join(dist, 'mac-' + arch)
  const alias = path.join(dist, 'darwin-' + arch)
  const whisperNode = verifyRuntimeFiles.regularFile(resources, base + '/mac-' + arch + '/whisper.node')
  const cpu = execFileSync('/usr/bin/lipo', ['-archs', whisperNode], { encoding: 'utf8' }).trim().split(/\s+/)
  if (!cpu.includes(arch === 'arm64' ? 'arm64' : 'x86_64')) throw Error('Wrong Whisper architecture: ' + arch)
  if (!fs.lstatSync(alias, { throwIfNoEntry: false })) fs.symlinkSync(path.basename(dir), alias, 'dir')
  const link = fs.readlinkSync(alias)
  if (path.isAbsolute(link) || path.resolve(dist, link) !== dir) throw Error('Non-portable macOS Whisper alias')

  // Remove build-machine search paths, including temporary checkouts.
  const commands = execFileSync('/usr/bin/otool', ['-l', whisperNode], { encoding: 'utf8' })
  const rpaths = [...commands.matchAll(/cmd LC_RPATH\n[\s\S]*?\n\s*path (.+?) \(offset /g)].map(match => match[1])
  for (const rpath of rpaths) {
    if (path.isAbsolute(rpath) && !rpath.startsWith('/usr/lib/') && !rpath.startsWith('/System/Library/')) {
      execFileSync('/usr/bin/install_name_tool', ['-delete_rpath', rpath, whisperNode])
    }
  }
  if (!rpaths.includes('@loader_path')) {
    execFileSync('/usr/bin/install_name_tool', ['-add_rpath', '@loader_path', whisperNode])
  }
}

function fixLinuxPortAudio(context) {
  const base = 'resources/app.asar.unpacked/node_modules/naudiodon'
  const relative = base + '/build/Release/naudiodon.node'
  if (!fs.lstatSync(path.join(context.appOutDir, relative), { throwIfNoEntry: false })) return
  const addon = verifyRuntimeFiles.regularFile(context.appOutDir, relative)
  const lib = path.join(path.dirname(addon), 'libportaudio.so.2')
  const root = fs.realpathSync(path.join(context.appOutDir, base))
  if (!fs.realpathSync(lib).startsWith(root + path.sep) || !fs.statSync(lib).isFile()) {
    throw new Error('PortAudio shared library must stay inside the packaged module')
  }
  // The upstream build embeds the build machine's absolute directory.
  execFileSync('patchelf', ['--set-rpath', '$ORIGIN', addon], { stdio: 'inherit' })
}
