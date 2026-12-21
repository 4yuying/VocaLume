// Prepare only a disposable browser experiment. No changes to the shipping extension.
import {build} from 'esbuild'
import {readFileSync,writeFileSync,cpSync,mkdirSync,mkdtempSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const p=mkdtempSync(resolve('tmp','webgpu-pilot-'))
const file=f=>readFileSync(f,'utf8'),read=f=>JSON.parse(file(f))
assert.equal(execFileSync('git',['-C','upstream','rev-parse','HEAD'],{encoding:'utf8'}).trim(),'f7ee8bc6d0f6d61a779ec4033042a9d3ad2ea141')
for(const name of ['core','runtime-wllama'])assert.equal(read('upstream/packages/'+name+'/package.json').version,'1.15.1')
for(const [asset,meta] of Object.entries(read('sak/vendor/wllama/wllama-build.json').files)){
 assert.equal(createHash('sha256').update(readFileSync('sak/vendor/wllama/'+asset)).digest('hex'),meta.sha256)
}
cpSync(process.env.D+'/release/extension',p,{recursive:true})
cpSync('sak/vendor/wllama',p+'/vendor/wllama',{recursive:true})
cpSync('sak/licenses',p+'/pilot-licenses',{recursive:true})
cpSync('upstream/LICENSE',p+'/pilot-licenses/Sakutto-MIT.txt')
const slots=Number(process.env.PILOT_SLOTS||6)
assert.ok([2,4,6,8].includes(slots))
const reader=p+'/reader/content.js'
const original=file(reader)
assert.ok(original.includes('running < 2 && queue.length'))
writeFileSync(reader,original.replace('running < 2 && queue.length','running < '+slots+' && queue.length').replace('running < 4 && urgent.length','running < '+(slots+2)+' && urgent.length'))
writeFileSync(p+'/pilot.html','<!doctype html><meta charset="utf-8"><title>VocaLume · Local experiment</title><input type="file"><p>Built with PLaMo</p><script type="module" src="pilot.js"></script>')
await build({entryPoints:['bench/pilot-entry.mjs'],outfile:p+'/pilot.js',bundle:true,platform:'browser',format:'esm',alias:{
 '@sakutto/core/errors':resolve('upstream/packages/core/src/errors.ts'),
 '@sakutto/core/runtime':resolve('upstream/packages/core/src/runtime.ts'),
 '@sakutto/core':resolve('upstream/packages/core/src/index.ts'),
 '@sakutto/runtime-wllama':resolve('upstream/packages/runtime-wllama/src/index.ts')
}})
console.log(p)
