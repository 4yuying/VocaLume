// Regenerate an auditable classic-script bundle. esbuild is the local UI2 build dependency.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const folder = __dirname
const esbuild = require(process.argv[2] || '/Volumes/VLWeb7/ui2/work/desktop-app/node_modules/esbuild')
if (esbuild.version !== '0.28.2') throw Error('Rebuild with UI2 esbuild 0.28.2')
const digests = {
  'LICENSE': '6276c39f361a47978fa8e0ce4310d246b9d2b9273827730f4baebe657d9eaafb',
  'sentences.ts': 'bbb9a1b94608898d955933896cfbfd6eefa2074c74e6e3beb8580905c48ee9d3',
  'tokens.ts': 'ddcfb35d18ed851b014bb387e251f59304f39c1789dfe1b9cd6522a28bd523da',
  'plan.ts': '6a990d44bffb1e957519dfe820e633c71cacbab70a58268574eed0f9c0b1dabe',
}
for (const [filename, expected] of Object.entries(digests)) {
  const buf = fs.readFileSync(path.join(folder, 'upstream', filename))
  if (crypto.createHash('sha256').update(buf).digest('hex') !== expected) throw Error(filename)
}
const header = '/* VocaLume page planner. Source: jammaru/sakutto v1.15.2\n' +
  ' * packages/core/src/engine/text/{sentences,tokens,plan}.ts\n *\n' +
  fs.readFileSync(path.join(folder, 'upstream/LICENSE'),'utf8').trimEnd()
    .split('\n').map(l => l ? ' * '+l : ' *').join('\n') + '\n */'
const result = esbuild.buildSync({
  absWorkingDir: folder, bundle: true, write: false, format: 'iife',
  charset: 'utf8', platform: 'browser', target: 'es2021', legalComments: 'none',
  stdin: {
    loader: 'ts', resolveDir: folder, sourcefile: 'VocaLumeReaderPlan.ts',
    contents: [
      "import {chunkForTranslation, joinTranslatedSentences} from './upstream/sentences'",
      "import {planWork} from './upstream/plan'",
      "import {estimateTokens, expectedCompletionTokens} from './upstream/tokens'",
      "publish({chunkForTranslation, joinTranslatedSentences, planWork, estimateTokens, expectedCompletionTokens})"
    ].join('\n')
  }
})
// Bind only inside the closure of text-tools.js. No module loader, eval or network fetch.
const body = result.outputFiles[0].text
if ((body.match(/publish\(/g)||[]).length !== 1 || !body.startsWith('(() => {')) throw Error('Unexpected bundle')
const data = header + '\nconst sakutto = ' +
  body.replace(/publish\((\{.*\})\);/, 'return $1;').trimEnd()+'\n'
if (data.includes('publish(') || data.includes(folder)) throw Error('Unexpected shim')
const file = path.join(folder,'planner.inc')
if (process.argv.includes('--write')) fs.writeFileSync(file,data,{flag:'wx'})
else require('node:assert/strict').equal(fs.readFileSync(file,'utf8'),data)
console.log('Verified three source files, MIT notice and bundle',Buffer.byteLength(data))
