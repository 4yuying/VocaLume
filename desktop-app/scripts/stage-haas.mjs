// Downloads the pinned speech.cpp runtime and Haas-ja model for the Windows and Linux installers.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, createReadStream, createWriteStream, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const windows = process.platform === 'win32'
if ((!windows && process.platform !== 'linux') || process.arch !== 'x64') {
  throw new Error('Haas-ja staging supports Windows x64 and Linux x64. macOS uses stage-haas-mac.sh.')
}
const release = 'https://github.com/nyosegawa/speech.cpp/releases/download/v0.10.1'
const model = 'https://huggingface.co/sakasegawa/Haas-ja-v1.0-GGUF/resolve/6b965d5007ba780585de51549d57a8c1c0d67c7e'
// Linux uses the CPU build, which does not depend on a system Vulkan loader.
const runtime = windows
  ? { name: 'speech-0.10.1-windows-x64-vulkan.zip', sha256: 'a8fe0e4b4f463c460e7ace9d38c363bec08b254cac5a7f764b7967af35d4fa1a', files: ['speech.exe', 'speech.dll'] }
  : { name: 'speech-0.10.1-linux-x64-cpu.zip', sha256: '3396d6b2ec38c2922ff0f24a760f7b45c4ac601788f53f03eb77134393bc768b', files: ['speech', 'libspeech.so', 'libspeech.so.4'] }

async function download(url, path, sha256) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${response.status} for ${url}`)
  await pipeline(Readable.fromWeb(response.body), createWriteStream(path))
  if (!sha256) return
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  if (hash.digest('hex') !== sha256) throw new Error(`Checksum mismatch for ${url}`)
}

const destination = fileURLToPath(new URL('../resources/haas-ja-x64/', import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), 'haas-'))
try {
  const archive = join(scratch, runtime.name)
  await download(`${release}/${runtime.name}`, archive, runtime.sha256)
  rmSync(destination, { recursive: true, force: true })
  mkdirSync(destination, { recursive: true })
  if (windows) {
    // Windows ships bsdtar, which reads zip files. Git's tar on PATH does not.
    execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', archive, '-C', destination, ...runtime.files])
  } else {
    execFileSync('unzip', ['-q', archive, ...runtime.files, '-d', destination])
    chmodSync(join(destination, 'speech'), 0o755)
  }
  await download(`${model}/Haas-616M-ja-v1.0-Q8_0.gguf`, join(destination, 'haas-q8.gguf'),
    'cd5f60b2f1c411404b83fca4a65e3ce30a26d9e951b6a346529e65f22758afeb')
  await download(`${model}/LICENSE`, join(destination, 'Haas-ja-LICENSE.txt'))
  await download('https://raw.githubusercontent.com/nyosegawa/speech.cpp/v0.10.1/LICENSE', join(destination, 'speech.cpp-LICENSE.txt'))
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
