// Runs the packaged Haas-ja runtime on the Japanese fixture (Windows and Linux).
import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = resolve(process.argv[2])
for (const name of ['haas-q8.gguf', 'Haas-ja-LICENSE.txt', 'speech.cpp-LICENSE.txt']) {
  if (!statSync(join(directory, name)).size) throw new Error(`Missing ${name}`)
}
const fixture = fileURLToPath(new URL('../../extension/tests/japanese-fixture.wav', import.meta.url))
const transcript = execFileSync(
  join(directory, process.platform === 'win32' ? 'speech.exe' : 'speech'),
  ['asr', join(directory, 'haas-q8.gguf'), '--device', 'cpu', '--format', 'text', fixture],
  { encoding: 'utf8', env: { ...process.env, LD_LIBRARY_PATH: directory } }
)
if (!/[ぁ-んァ-ン一-龯]/.test(transcript)) throw new Error('Haas-ja produced no Japanese text')
console.log('Bundled Haas-ja transcribed the Japanese fixture.')
