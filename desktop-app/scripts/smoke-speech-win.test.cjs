'use strict'
// No subprocess, network, model, user files or Windows host required.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { requested, allowed, options, talk, reopen, plan, serve, japanesePcm } = require('./smoke-speech-win.cjs')

test('only an explicit download and public HTTPS destinations', () => {
  assert(requested(['dist/win-unpacked', '--download']))
  assert(!requested(['dist/win-unpacked']))
  assert(!requested(['somewhere', '--download']))
  assert(!requested(['dist/win-unpacked', '--download', 'recording.wav']))
  assert(allowed(new URL('https://cas-bridge.xethub.hf.co/file')))
  for (const url of ['http://huggingface.co/', 'https://huggingface.co.evil.invalid/',
    'https://user@huggingface.co/', 'https://huggingface.co:8080/', 'file:///D:/other']) {
    assert(!allowed(new URL(url)))
  }
})

test('exact Hugging Face delivery hosts can serve the pinned weights over HTTPS', () => {
  for (const host of ['us.aws.cdn.hf.co', 'us.gcp.cdn.hf.co']) {
    assert(allowed(new URL('https://' + host + '/objects/model?signature=example')))
    for (const link of ['http://' + host, 'https://' + host + '.invalid',
      'https://other.' + host, 'https://user@' + host, 'https://' + host + ':8443/',
      'https://' + host + '/#part', 'https://' + host + '@untrusted.invalid']) {
      assert(!allowed(new URL(link)))
    }
  }
  assert(!allowed(new URL('https://cdn.hf.co/')))
  assert(!allowed(new URL('https://other.cdn.hf.co/')))
})

test('no ambient PATH or credentials; only the package can be fallback', () => {
  const root = 'D:\\Test App', temp = 'D:\\Temp\\VL 模型 1', system = 'C:\\Windows'
  const env = { SystemRoot: system, WINDIR: system, TEMP: temp, TMP: temp, SPEECH_NO_UPDATE_CHECK: '1' }
  assert.deepEqual(options(root, temp, system, true), {
    cwd: root + '\\resources\\haas-ja', env, shell: false, windowsHide: true
  })
  assert.deepEqual(options(root, temp, system, false).env, { ...env, PATH: root })
  assert.throws(() => options('D:\\app;D:\\extra', temp, system, false))
})

test('a hard link must not make a worker or PATH route available only in the smoke', t => {
  const fs = require('node:fs')
  const { launchRoute } = require('./smoke-speech-win.cjs')
  const root = 'D:\\Test App', binary = root + '\\resources\\haas-ja\\speech.exe'
  const bundled = root + '\\vulkan-1.dll'
  let linked
  t.mock.method(fs, 'lstatSync', file => ({ isFile: () => true, nlink: file === linked ? 2 : 1, size: 1 }))
  t.mock.method(fs.realpathSync, 'native', file => file)
  t.mock.method(fs, 'accessSync', () => {})
  assert.equal(launchRoute(root, binary, bundled, { nlink: 1 }), true)
  assert.equal(launchRoute(root, binary, bundled, { nlink: 2 }), false)
  for (linked of [binary, root + '\\VocaLume.exe', bundled]) {
    assert.throws(() => launchRoute(root, binary, bundled, undefined), /unusable-launch-file/)
  }
})

function fake(id, signal = new AbortController().signal, clip) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new EventEmitter(), stderr: new EventEmitter(), stdout: new EventEmitter(),
    signalCode: null, exitCode: null, writes: [], killed: false
  })
  child.stderr.resume = () => {}
  child.stdin.write = (s, cb) => {
    child.writes.push(JSON.parse(s))
    queueMicrotask(cb)
    return true
  }
  child.stdin.end = () => { child.stdin.writableFinished = true }
  child.kill = () => {
    child.killed = true
    queueMicrotask(() => child.emit('close', null, 'SIGKILL'))
  }
  child.line = value => child.stdout.emit('data', Buffer.from(JSON.stringify(value) + '\r\n'))
  child.close = code => {
    child.stdout.emit('end')
    child.emit('exit', code, null)
    child.emit('close', code, null)
  }
  child.done = talk(child, id, signal, clip)
  return child
}
async function ready(id) {
  const child = fake(id)
  child.stdout.emit('data', Buffer.from('{"type":"rea'))
  child.stdout.emit('data', Buffer.from('dy","protocol":4,"version":"0.10.1"}\r\n'))
  await Promise.resolve()
  assert.deepEqual(child.writes, [
    { type: 'chunk', id, seq: 0, pcm: Buffer.alloc(32000).toString('base64') },
    { type: 'transcribe', id, sample_rate: 16000, language: 'en' }
  ])
  return child
}

test('two complete sessions, same local path verified before each', async () => {
  const file = 'D:\\Temp\\VL 模型 1\\model.gguf'
  const calls = []
  const passes = await reopen(file, async path => calls.push(path), async id => {
    calls.push(id)
    const child = await ready(id)
    child.line({ type: 'progress', id })
    child.line({ type: 'end', id, stop: 'complete', text: '' })
    assert.equal(child.stdin.writableFinished, true)
    child.close(0)
    return child.done
  })
  assert.deepEqual(calls, [file, '1', file, '2'])
  assert.deepEqual(passes, ['1', '2'].map(id => ({ id, ready: true, stop: 'complete', blank: true, exitCode: 0 })))
})

test('reject wrong protocol, stale ID, truncated reply and bad exit', async () => {
  const old = fake('1')
  old.line({ type: 'ready', protocol: 3, version: '0.10.1' })
  await assert.rejects(old.done, /bad-ready/)
  assert(old.killed)
  const stale = await ready('2')
  stale.line({ type: 'end', id: '1', stop: 'complete', text: '' })
  await assert.rejects(stale.done, /unexpected-reply/)
  for (const code of [0, 1]) {
    const child = await ready('1')
    child.line({ type: 'end', id: '1', stop: 'complete', text: '' })
    if (code === 0) child.stdout.emit('data', Buffer.from('{'))
    child.close(code)
    await assert.rejects(child.done, code ? /worker-exit/ : /truncated-output/)
  }
})

test('missing or changed model blocks the next start', async () => {
  let checks = 0
  const starts = []
  await assert.rejects(reopen('model', async (file, pin) => {
    assert.equal(file, 'model')
    assert.equal(pin.bytes, 841502336)
    assert.match(pin.sha, /^[0-9a-f]{64}$/)
    if (++checks === 2) throw new Error('model changed')
  }, async id => starts.push(id)), /model changed/)
  assert.deepEqual(starts, ['1'])
})

test('a stalled worker cannot pass on abort, even if it had been ready', async () => {
  const abort = new AbortController()
  const child = fake('1', abort.signal)
  child.line({ type: 'ready', version: '0.10.1', protocol: 4 })
  abort.abort()
  await assert.rejects(child.done, /interrupted/)
  assert(child.killed)
})

test('Haas Q5 is a separate explicit run, never an implicit second download', () => {
  const base = ['dist/win-unpacked', '--download']
  const file = 'D:\\Temp\\VL Haas 模型 1\\haas-q5.gguf'
  const haas = plan([...base, '--haas'])
  assert.equal(haas.spec.bytes, 428021280)
  assert.equal(haas.spec.sha, '880ee2d3068b98834d88cff5794442a7f36f1808a6b365a5f6188a060b689658')
  assert.match(haas.spec.url, /\/6b965d5007ba780585de51549d57a8c1c0d67c7e\/Haas-616M-ja-v1\.0-Q5_K\.gguf$/)
  assert.deepEqual(haas.argv(file, '2'), ['serve', file, '--host', '127.0.0.1', '--port', '0', '--device', 'auto', '--threads', '2'])
  assert.deepEqual(plan(base).argv('q', '2'), ['worker', 'q', '--device', 'auto', '--threads', '2'])
  assert.throws(() => plan([base[0], '--haas']))
  assert.throws(() => plan([...base, '--haas', 'local.wav']))
})

function fakeServe(clip) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new EventEmitter(), stdout: new EventEmitter(), stderr: new EventEmitter(),
    exitCode: null, signalCode: null, calls: [], kills: []
  })
  child.kill = signal => {
    child.kills.push(signal)
    queueMicrotask(() => {
      child.signalCode = signal
      child.emit('exit', null, signal)
      child.emit('close', null, signal)
    })
    return true
  }
  child.done = serve(child, new AbortController().signal, (opts, respond) => {
    const req = new EventEmitter()
    req.destroy = () => { child.destroyed = true }
    req.end = body => child.calls.push({ opts, body })
    child.reply = (statusCode, json) => {
      const res = Object.assign(new EventEmitter(), { statusCode, complete: true })
      respond(res)
      res.emit('data', Buffer.from(json))
      res.emit('end')
    }
    return req
  }, clip)
  child.ready = () => child.stderr.emit('data', Buffer.from('Ready at http://127.0.0.1:49123/\r\n'))
  return child
}

test('one direct loopback multipart POST, split readiness and owned termination', async () => {
  const c = fakeServe()
  c.stdout.emit('data', Buffer.from('Ready at http://0.0.0.0:49000/\n'))
  c.stderr.emit('data', Buffer.from('Ready at http://127.0.0.1:49'))
  c.stdout.emit('data', Buffer.from('123/'))
  assert.equal(c.calls.length, 0)
  c.stderr.emit('data', Buffer.from('123/\n'))
  c.ready()
  assert.equal(c.calls.length, 1)
  const { opts, body } = c.calls[0]
  assert.equal(opts.host, '127.0.0.1')
  assert.equal(opts.port, 49123)
  assert.equal(opts.agent, false)
  assert.equal(opts.method, 'POST')
  assert.equal(opts.path, '/v1/audio/transcriptions')
  assert.equal(opts.headers['Content-Length'], body.length)
  assert(body.includes('name="file"; filename="audio.wav"'))
  const wav = body.subarray(body.indexOf('\r\n\r\n') + 4)
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.readUInt32LE(24), 16000)
  assert.equal(wav.readUInt32LE(40), 32000)
  assert(wav.subarray(44, 32044).equals(Buffer.alloc(32000)))
  c.reply(200, '{"text":""}')
  assert.deepEqual(await c.done, { ready: true, http: 200, blank: true, stoppedByOwner: true })
  assert.deepEqual(c.kills, ['SIGTERM'])
})

test('the first complete Haas endpoint survives a long trailing log, as in the app', async () => {
  const h = fakeServe()
  h.stderr.emit('data', Buffer.from('Ready at http://127.0.0.1:49123/\r\n' + 'x'.repeat(8192)))
  h.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:49124/\n'))
  assert.equal(h.calls.length, 1)
  assert.equal(h.calls[0].opts.port, 49123)
  h.reply(200, '{"text":""}')
  await h.done
})

test('the public Japanese recording survives chunking and reaches both workers without hints', async () => {
  const clip = japanesePcm()
  assert.equal(clip.length, 171557 * 2)
  const text = 'こんにちは。ありがとう。'
  const q = fake('2', undefined, clip)
  q.line({ type: 'ready', version: '0.10.1', protocol: 4 })
  await new Promise(resolve => setImmediate(resolve))
  const messages = q.writes.slice(0, -1)
  assert.equal(messages.length, 11)
  messages.forEach((m, seq) => {
    assert.equal(m.type, 'chunk')
    assert.equal(m.seq, seq)
    assert.equal(m.id, '2')
  })
  assert(Buffer.concat(messages.map(m => Buffer.from(m.pcm, 'base64'))).equals(clip))
  assert.deepEqual(q.writes.at(-1), { type: 'transcribe', id: '2', sample_rate: 16000, language: 'ja' })
  q.line({ type: 'end', id: '2', stop: 'complete', text })
  q.close(0)
  assert.equal((await q.done).hits, 2)
  const h = fakeServe(clip)
  h.ready()
  const body = h.calls[0].body
  const wav = body.subarray(body.indexOf('RIFF'))
  assert.equal(wav.readUInt32LE(4), clip.length + 36)
  assert.equal(wav.readUInt32LE(40), clip.length)
  assert(wav.subarray(44, 44 + clip.length).equals(clip))
  h.reply(200, JSON.stringify({ text }))
  assert.equal((await h.done).hits, 2)
})

test('blank, unrelated or repeated single words do not validate a real recording', async () => {
  const clip = japanesePcm()
  for (const text of ['', 'unrelated', 'こんにちは、こんにちは']) {
    const q = fake('2', undefined, clip)
    q.line({ type: 'ready', version: '0.10.1', protocol: 4 })
    await new Promise(resolve => setImmediate(resolve))
    q.line({ type: 'end', id: '2', stop: 'complete', text })
    await assert.rejects(q.done, /worker-missing-phrases/)
    const h = fakeServe(clip)
    h.ready()
    h.reply(200, JSON.stringify({ text }))
    await assert.rejects(h.done, /haas-missing-phrases/)
  }
})

test('reject redirection, broken transcription, early exit and stalled HTTP', async t => {
  for (const [status, json] of [[307, '{"text":""}'], [200, '{'], [200, '{"text":false}']]) {
    const c = fakeServe()
    c.ready()
    c.reply(status, json)
    await assert.rejects(c.done, /haas-http|haas-transcription/)
    assert.deepEqual(c.kills, ['SIGKILL'])
    assert.equal(c.calls.length, 1)
  }
  const invalid = fakeServe()
  invalid.stdout.emit('data', Buffer.from('Ready at http://127.0.0.1:65536/'))
  await assert.rejects(invalid.done, /haas-port/)
  assert.equal(invalid.calls.length, 0)
  const early = fakeServe()
  early.exitCode = 0
  early.emit('exit', 0, null)
  early.emit('close', 0, null)
  await assert.rejects(early.done, /haas-early-exit/)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stalled = fakeServe()
  stalled.ready()
  t.mock.timers.tick(15000)
  await assert.rejects(stalled.done, /haas-http-timeout/)
  assert(stalled.destroyed)
  assert.deepEqual(stalled.kills, ['SIGKILL'])
})
