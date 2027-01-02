const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { spawnSync } = require('node:child_process')

test('Mac speech verifier checks complete install names before accepting static exports',
  { skip: process.platform === 'win32' }, t => {
    const app = mkdtempSync(join(tmpdir(), 'VocaLume fixture '))
    t.after(() => rmSync(app, { recursive: true, force: true }))
    const resources = join(app, 'Contents/Resources/haas-ja')
    mkdirSync(resources, { recursive: true })
    for (const file of ['speech', 'libspeech.4.dylib', 'Haas-ja-LICENSE.txt', 'speech.cpp-LICENSE.txt']) {
      writeFileSync(join(resources, file), 'fixture', { mode: 0o755 })
    }
    const tool = (name, body) => writeFileSync(join(app, name), '#!/bin/sh\n' + body + '\n', { mode: 0o755 })
    tool('lipo', 'echo arm64')
    tool('otool', 'echo "speech:"; echo "    $LINK (compatibility version 4.0.0, current version 4.0.0)"')
    tool('nm', 'echo _speech_api_version_major; echo _speech_model_load; echo "$ASR"')
    function verify(link, asr = '_speech_transcribe') {
      const result = spawnSync('bash', [join(__dirname, 'verify-bundled-haas-mac.sh'), app], {
        env: { PATH: app + ':' + process.env.PATH, LINK: link, ASR: asr }, encoding: 'utf8'
      })
      assert.ifError(result.error)
      return result.status
    }
    assert.equal(verify('/usr/lib/libSystem.B.dylib'), 0)
    assert.equal(verify('@loader_path/libspeech.4.dylib', ''), 0)
    assert.equal(verify('/tmp/build folder/libspeech.4.dylib'), 1)
    assert.equal(verify('/usr/lib/libSystem.B.dylib', ''), 1)
  })
