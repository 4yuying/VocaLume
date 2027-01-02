// Windows x64, from desktop-app: node scripts/smoke-speech-win.cjs dist/win-unpacked --download [--haas]
// Probe a packaged CLI, never the user's model store. There is no audio input option.
'use strict'
const fs = require('node:fs')
const win = require('node:path').win32
const os = require('node:os')
const { createHash } = require('node:crypto')
const { spawn } = require('node:child_process')
const { pipeline } = require('node:stream/promises')

// Keep in sync with src/engines/stt/qwen-speech-library.ts and speech.cpp v0.10.1.
const name = 'Qwen3-ASR-0.6B-Q8_0.gguf'
const url = 'https://huggingface.co/sakasegawa/Qwen3-ASR-0.6B-GGUF/resolve/e6744a19008a6296a361d58868077101e85d210b/' + name
const model = { name, url, bytes: 841502336, sha: '416e10c15b4a3d9002bd337d18fc450233fdf68502b6e10d1379d2789838afd0' }
// See src/engines/stt/haas-library.ts, haasModels.haas5.
const haas5 = {
  name: 'haas-q5.gguf', bytes: 428021280, sha: '880ee2d3068b98834d88cff5794442a7f36f1808a6b365a5f6188a060b689658',
  url: 'https://huggingface.co/sakasegawa/Haas-ja-v1.0-GGUF/resolve/6b965d5007ba780585de51549d57a8c1c0d67c7e/Haas-616M-ja-v1.0-Q5_K.gguf'
}
const worker = { bytes: 46981632, sha: '46f264e26fcaa60f433455c6c6092137c123af67fad956d67f250daf5ebaa893' }
const hosts = new Set(['huggingface.co', 'cas-bridge.xethub.hf.co', 'cdn-lfs.huggingface.co',
  'cdn-lfs.hf.co', 'cdn-lfs-us-1.hf.co', 'cdn-lfs-eu-1.hf.co',
  // Exact CDN hosts from https://huggingface.co/docs/hub/en/models-downloading
  'us.aws.cdn.hf.co', 'us.gcp.cdn.hf.co'])

class Check extends Error {}
function need(ok, reason) { if (!ok) throw new Check(reason) }
async function stage(label, action) {
  try { return await action() } catch (e) {
    // Native output, signed URLs and local paths must never reach the CI log.
    throw new Check(label + ': ' + (e instanceof Check ? e.message : 'unavailable'))
  }
}
function local(path) {
  need(typeof path === 'string' && /^[a-z]:\\/i.test(path) && !path.includes(';') &&
    !path.split(/[\\/]/).includes('..'), 'local-path')
  return win.normalize(path)
}
function regular(file, directory = false) {
  const stat = fs.lstatSync(local(file))
  need((directory ? stat.isDirectory() : stat.isFile()) &&
    fs.realpathSync.native(file).toLowerCase() === win.resolve(file).toLowerCase(), 'unexpected-link-or-type')
  return stat
}
async function digest(file, spec) {
  const size = regular(file).size
  need(size > 0 && (!spec || size === spec.bytes), 'size-mismatch')
  const hash = createHash('sha256')
  for await (const bytes of fs.createReadStream(file)) hash.update(bytes)
  const sha = hash.digest('hex')
  need(!spec || sha === spec.sha, 'sha256-mismatch')
  return sha
}
function loader(file) {
  regular(file)
  const fd = fs.openSync(file, 'r')
  try {
    const b = Buffer.alloc(64)
    need(fs.readSync(fd, b, 0, 64, 0) === 64 && b.readUInt16LE(0) === 0x5a4d, 'loader-mz')
    const pe = b.readUInt32LE(60)
    need(fs.readSync(fd, b, 0, 26, pe) === 26 && b.readUInt32LE(0) === 0x4550 &&
      b.readUInt16LE(4) === 0x8664 && (b.readUInt16LE(22) & 0x2000) &&
      b.readUInt16LE(24) === 0x20b, 'loader-not-x64-dll')
  } finally { fs.closeSync(fd) }
}

// Mirror windowsSpeechLaunchOptions. A standalone Node process has no process.resourcesPath.
function options(root, work, system, systemLoader) {
  const env = { SystemRoot: local(system), WINDIR: local(system), TEMP: local(work), TMP: local(work), SPEECH_NO_UPDATE_CHECK: '1' }
  if (!systemLoader) env.PATH = local(root)
  return { cwd: win.join(local(root), 'resources', 'haas-ja'), windowsHide: true, shell: false, env }
}
// Match windows-speech.ts: a hard link can pass realpath and byte checks but
// the app refuses it. Keep the PE checks on every existing loader below.
function launchRoute(root, binary, bundled, systemStat) {
  const useSystem = systemStat?.nlink === 1
  const files = [win.join(root, 'VocaLume.exe'), binary]
  if (!useSystem) files.push(bundled)
  for (const file of files) {
    const stat = regular(file)
    need(stat.nlink === 1 && stat.size > 0, 'unusable-launch-file')
    fs.accessSync(file, fs.constants.R_OK)
  }
  return useSystem
}

async function packaged(root, system) {
  regular(root, true)
  regular(win.join(root, 'VocaLume.exe'))
  const dir = win.join(root, 'resources', 'haas-ja')
  regular(dir, true)
  const files = ['Haas-ja-LICENSE.txt', 'speech.cpp-LICENSE.txt', 'speech.exe']
  need(JSON.stringify(fs.readdirSync(dir).sort()) === JSON.stringify(files), 'unexpected-worker-payload')
  for (const file of files) need(regular(win.join(dir, file)).size > 0, 'empty-payload')
  const binary = win.join(dir, 'speech.exe')
  await digest(binary, worker)
  // A system Vulkan installation must not mask an incomplete distribution.
  const bundled = win.join(root, 'vulkan-1.dll')
  await stage('electron-vulkan', () => loader(bundled))
  const dll = win.join(system, 'System32', 'vulkan-1.dll')
  const systemStat = fs.lstatSync(dll, { throwIfNoEntry: false })
  if (systemStat) await stage('system-vulkan', () => loader(dll))
  const systemLoader = launchRoute(root, binary, bundled, systemStat)
  return { binary, systemLoader, bundledSha: await digest(bundled) }
}

function allowed(target) {
  return target.protocol === 'https:' && hosts.has(target.hostname) &&
    !target.username && !target.password && !target.port && !target.hash
}
async function acquire(file, spec, abort, created) {
  const signal = AbortSignal.any([abort, AbortSignal.timeout(300_000)])
  let target = new URL(spec.url)
  for (let n = 0; n <= 5; n++) {
    need(allowed(target), 'model-origin')
    const res = await new Promise((resolve, reject) => {
      const req = require('node:https').get(target, { signal, agent: false, rejectUnauthorized: true }, resolve)
      req.on('error', reject)
      req.setTimeout(30_000, () => req.destroy(new Check('model-idle-timeout')))
    })
    if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
      res.destroy()
      need(res.headers.location, 'missing-redirect')
      target = new URL(res.headers.location, target)
      continue
    }
    if (res.statusCode !== 200 || /text\/|json/i.test(res.headers['content-type'] || '') ||
        (res.headers['content-length'] !== undefined && Number(res.headers['content-length']) !== spec.bytes)) {
      res.destroy()
      throw new Check('model-http-or-length')
    }
    let output
    try {
      const fd = fs.openSync(file, 'wx', 0o600)
      try {
        created(fs.fstatSync(fd, { bigint: true }))
        output = fs.createWriteStream(file, { fd, autoClose: true })
      } catch (e) { fs.closeSync(fd); throw e }
    } catch (e) { res.destroy(); throw e }
    let size = 0
    await pipeline(res, async function * limit(source) {
      for await (const chunk of source) {
        size += chunk.length
        need(size <= spec.bytes, 'model-too-large')
        yield chunk
      }
    }, output, { signal })
    need(size === spec.bytes, 'model-incomplete')
    return n + 1
  }
  throw new Check('too-many-redirects')
}

// Use the existing public checkout only. Its pinned mono PCM16/16kHz RIFF
// includes a FLLR block, so the samples start at 4096, not at byte 44.
const fixtureSha = '9509e4d83358abda97b1b7c4b7ab38fbcf937c1f0ea7386ba8fbbd21a668acde'
function japanesePcm() {
  const file = require('node:path').resolve(__dirname, '../../extension/tests/japanese-fixture.wav')
  const stat = fs.lstatSync(file)
  need(stat.isFile() && stat.size === 347210, 'bad-fixture')
  const wav = fs.readFileSync(file)
  need(createHash('sha256').update(wav).digest('hex') === fixtureSha, 'wrong-fixture')
  return wav.subarray(4096)
}

// Two different phrases from the public example are enough to rule out an
// empty or unrelated response. This is a smoke check, not a quality score.
function phraseHits(text) {
  const value = text.normalize('NFKC')
  return [/こんにちは/, /ゲーム/, /ちょっと待/, /魚|さかな/, /ありがとう/]
    .filter(pattern => pattern.test(value)).length
}

// Exactly one protocol-4 request per process. Never print native output or a transcript.
function talk(child, id, signal, clip) {
  return new Promise((resolve, reject) => {
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let phase = 'ready', text = '', blank, hits, failed, timer, exited = false, eof = false, done = false
    function deadline(ms) {
      clearTimeout(timer)
      timer = setTimeout(() => fail(phase + '-timeout'), ms)
    }
    function finish() {
      if (done) return
      done = true
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      if (failed) reject(new Check(failed))
      else resolve({ id, ready: true, stop: 'complete', blank, exitCode: 0, ...(clip && { hits }) })
    }
    function fail(reason) {
      if (failed || done) return
      failed = reason
      clearTimeout(timer)
      timer = setTimeout(() => {
        failed = 'worker-close-unconfirmed'
        for (const stream of [child.stdin, child.stdout, child.stderr]) stream.destroy()
        child.unref()
        finish()
      }, 5000)
      if (child.exitCode === null && child.signalCode === null) {
        try { child.kill('SIGKILL') } catch { /* bounded wait for close */ }
      }
    }
    function abort() { fail('interrupted') }
    function write(msg, next) {
      child.stdin.write(JSON.stringify(msg) + '\n', err => {
        if (err) return fail('stdin')
        if (!failed && !done && next) {
          try { next() } catch { fail('transcribe-write') }
        }
      })
    }
    function receive(m) {
      if (phase === 'ready') {
        if (m.type !== 'ready' || m.version !== '0.10.1' || m.protocol !== 4) return fail('bad-ready')
        phase = 'chunk'
        deadline(60_000)
        const audio = clip || Buffer.alloc(32000)
        let offset = 0
        function next() {
          if (offset < audio.length) {
            const seq = offset / 32000
            const pcm = audio.toString('base64', offset, offset + 32000)
            offset += 32000
            write({ type: 'chunk', id, seq, pcm }, next)
          } else {
            phase = 'result'
            write({ type: 'transcribe', id, sample_rate: 16000, language: clip ? 'ja' : 'en' })
          }
        }
        next()
        return
      }
      if (phase !== 'result' || m.id !== id) return fail('unexpected-reply')
      if (m.type === 'progress') return
      if (m.type !== 'end' || m.stop !== 'complete' || typeof m.text !== 'string') return fail('bad-terminal')
      blank = !m.text.trim()
      if (clip && (hits = phraseHits(m.text)) < 2) return fail('worker-missing-phrases')
      phase = 'shutdown'
      deadline(10_000)
      child.stdin.end()
    }
    deadline(60_000)
    child.on('error', () => fail('worker-error'))
    for (const stream of [child.stdout, child.stderr, child.stdin]) stream.on('error', () => fail('pipe'))
    child.stderr.resume()
    child.stdout.on('data', chunk => {
      if (failed || done) return
      try {
        text += decoder.decode(chunk, { stream: true })
        let end
        while (!failed && (end = text.indexOf('\n')) >= 0) {
          if (end > 1048576) return fail('oversized-reply')
          const line = text.slice(0, end)
          text = text.slice(end + 1)
          receive(JSON.parse(line))
        }
        if (text.length > 1048576) fail('oversized-reply')
      } catch { fail('worker-framing') }
    })
    child.stdout.once('end', () => {
      try { eof = phase === 'shutdown' && text + decoder.decode() === '' } catch { eof = false }
      if (!eof) fail('premature-or-truncated-output')
    })
    child.once('exit', (code, sig) => {
      exited = phase === 'shutdown' && code === 0 && sig === null
      if (!exited) fail(Number.isInteger(code) ? 'worker-exit-' + (code >>> 0) : 'worker-exit')
    })
    child.once('close', (code, sig) => {
      if (!exited || !eof || code !== 0 || sig !== null || !child.stdin.writableFinished) failed ||= 'unclean-close'
      finish()
    })
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
  })
}

// Same file field as HaasJaEngine.decode without hints.
function audioBody(boundary, clip = Buffer.alloc(32000)) {
  const wav = Buffer.alloc(44 + clip.length)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16000, 24)
  wav.writeUInt32LE(32000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(clip.length, 40)
  clip.copy(wav, 44)
  return Buffer.concat([
    Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\nContent-Type: audio/wav\r\n\r\n'),
    wav, Buffer.from('\r\n--' + boundary + '--\r\n')
  ])
}

// Unlike the protocol-4 worker, serve stays alive until its owner stops it.
function serve(child, signal, request = require('node:http').request, clip) {
  return new Promise((resolve, reject) => {
    let timer, req, failed, blank, hits, exit, done = false, stopping = false
    const pipes = ['', '']
    function limit(ms, reason) {
      clearTimeout(timer)
      timer = setTimeout(() => fail(reason), ms)
    }
    function abort() { fail('interrupted') }
    function finish() {
      if (done) return
      done = true
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      req?.destroy()
      if (failed) reject(new Check(failed))
      else resolve({ ready: true, http: 200, blank, stoppedByOwner: true, ...(clip && { hits }) })
    }
    function fail(reason) {
      if (done || failed) return
      failed = reason
      clearTimeout(timer)
      timer = setTimeout(() => {
        failed = 'haas-close-unconfirmed'
        for (const stream of [child.stdin, child.stdout, child.stderr]) stream.destroy()
        child.unref()
        finish()
      }, 5000)
      req?.destroy()
      if (child.exitCode === null && child.signalCode === null) {
        try { child.kill('SIGKILL') } catch { /* require close or fail */ }
      }
    }
    function response(res) {
      res.on('error', () => fail('haas-response'))
      if (res.statusCode !== 200) return fail('haas-http')
      const chunks = []
      let bytes = 0
      res.on('data', chunk => {
        bytes += chunk.length
        if (bytes > 65536) return fail('haas-response-size')
        chunks.push(chunk)
      })
      res.once('end', () => {
        if (done || failed) return
        try {
          const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
          if (!res.complete || typeof data?.text !== 'string') return fail('haas-transcription')
          blank = !data.text.trim()
          if (clip && (hits = phraseHits(data.text)) < 2) return fail('haas-missing-phrases')
        } catch { return fail('haas-transcription') }
        if (child.exitCode !== null || child.signalCode !== null) return fail('haas-early-exit')
        limit(5000, 'haas-stop-timeout')
        try { stopping = child.kill('SIGTERM') } catch { return fail('haas-stop') }
        if (!stopping) fail('haas-stop')
      })
    }
    function read(i, chunk) {
      if (done || failed || req) return
      const output = pipes[i] + chunk.toString()
      pipes[i] = output.slice(-4096)
      const match = output.match(/Ready at http:\/\/127\.0\.0\.1:(\d+)\//)
      if (!match) return
      const port = Number(match[1])
      if (!Number.isInteger(port) || port < 1 || port > 65535) return fail('haas-port')
      limit(15_000, 'haas-http-timeout')
      const boundary = 'VocaLumeHaasFixture'
      const body = audioBody(boundary, clip)
      try {
        // Direct IP socket, no redirect handling, proxy agent or caller-supplied URL.
        req = request({ host: '127.0.0.1', port, agent: false, method: 'POST', path: '/v1/audio/transcriptions',
          headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary, 'Content-Length': body.length }
        }, response)
        req.on('error', () => fail('haas-request'))
        req.end(body)
      } catch { fail('haas-request') }
    }
    limit(60_000, 'haas-ready-timeout')
    child.on('error', () => fail('haas-child'))
    for (const stream of [child.stdout, child.stderr, child.stdin]) stream.on('error', () => fail('haas-pipe'))
    child.stdout.on('data', chunk => read(0, chunk))
    child.stderr.on('data', chunk => read(1, chunk))
    child.once('exit', (code, sig) => {
      if (!stopping || !((sig === 'SIGTERM' && code === null) || (sig === null && code === 0))) return fail('haas-early-exit')
      exit = { code, sig }
    })
    child.once('close', (code, sig) => {
      if (!exit || code !== exit.code || sig !== exit.sig) failed ||= 'haas-unclean-close'
      finish()
    })
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
  })
}

async function reopen(file, check, run) {
  const results = []
  for (const id of ['1', '2']) {
    await check(file, model)
    results.push(await run(id))
  }
  return results
}

function requested(args) {
  return (args.length === 2 || (args.length === 3 && args[2] === '--haas')) &&
    args[0].replaceAll('\\', '/') === 'dist/win-unpacked' && args[1] === '--download'
}
function plan(args) {
  need(requested(args), 'usage: node scripts/smoke-speech-win.cjs dist/win-unpacked --download [--haas]')
  const haas = args[2] === '--haas'
  function argv(file, threads) {
    const command = haas ? ['serve', file, '--host', '127.0.0.1', '--port', '0'] : ['worker', file]
    return [...command, '--device', 'auto', '--threads', threads]
  }
  return { haas, spec: haas ? haas5 : model, argv }
}
async function main(args) {
  const { haas, spec, argv } = plan(args)
  need(process.platform === 'win32' && process.arch === 'x64', 'windows-x64-required')
  const root = win.resolve(__dirname, '..', 'dist', 'win-unpacked')
  need(win.resolve(args[0]).toLowerCase() === root.toLowerCase(), 'unexpected-package')
  const temp = local(process.env.RUNNER_TEMP)
  const system = local(process.env.SystemRoot || process.env.WINDIR)
  regular(temp, true)
  regular(system, true)
  const { binary, systemLoader, bundledSha } = await stage('package', () => packaged(root, system))
  const clip = japanesePcm()
  const work = fs.mkdtempSync(win.join(temp, haas ? 'VL Haas 模型 ' : 'VL Qwen 模型 '))
  regular(work, true)
  const file = win.join(work, spec.name)
  let owned
  function sameFile() {
    const stat = fs.lstatSync(file, { bigint: true })
    need(stat.isFile() && stat.dev === owned.dev && stat.ino === owned.ino, 'model-replaced')
  }
  const cancel = new AbortController()
  const stop = () => cancel.abort()
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  try {
    const requests = await stage('download', () => acquire(file, spec, cancel.signal, stat => { owned = stat }))
    const threads = String(Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 2))))
    const check = (p, pin) => stage('model', () => digest(p, pin))
    const run = id => stage('pass-' + id, async () => {
      sameFile()
      const latest = await packaged(root, system)
      need(latest.binary === binary && latest.systemLoader === systemLoader && latest.bundledSha === bundledSha,
        'package-changed')
      cancel.signal.throwIfAborted()
      const child = spawn(binary, argv(file, threads),
        options(root, work, system, systemLoader))
      child.once('spawn', () => {
        if (child.pid > 0 && child.pid !== process.pid && child.exitCode === null && child.signalCode === null) {
          try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL) } catch { /* best effort */ }
        }
      })
      return haas ? serve(child, cancel.signal, undefined, clip)
        : talk(child, id, cancel.signal, id === '2' ? clip : undefined)
    })
    if (haas) await check(file, spec)
    const passes = haas ? [await run('haas')] : await reopen(file, check, run)
    cancel.signal.throwIfAborted()
    const proof = haas ? { api: '/v1/audio/transcriptions' } : { protocol: 4, localReopen: true }
    return { version: '0.10.1', ...proof, model: spec.name, exeSha256: worker.sha, modelSha256: spec.sha,
      bundledVulkanSha256: bundledSha, loaderSearch: systemLoader ? 'system' : 'electron',
      downloadGetCount: requests, fixtureSha, samplesPerRequest: haas ? [clip.length / 2] : [16000, clip.length / 2], passes,
      networkIsolationVerified: false }
  } finally {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
    // Only this invocation's private scratch directory. Never recurse into arbitrary files.
    regular(work, true)
    await stage('cleanup', () => {
      if (owned) {
        regular(file)
        sameFile()
        fs.unlinkSync(file)
      }
      fs.rmdirSync(work)
    })
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(result => console.log(JSON.stringify(result)), error => {
    console.error('Windows speech smoke failed:', error instanceof Check ? error.message : 'local I/O, download or launch')
    process.exitCode = 1
  })
} else {
  module.exports = { requested, allowed, options, launchRoute, talk, reopen, plan, serve, japanesePcm }
}
