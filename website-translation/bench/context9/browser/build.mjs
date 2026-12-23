// Build a disposable Chromium study only. Do not install in a personal profile.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {existsSync,readFileSync,realpathSync,writeFileSync,cpSync,mkdirSync} from 'node:fs'
import {resolve,dirname,basename,join} from 'node:path'
import {fileURLToPath} from 'node:url'
const here = dirname(fileURLToPath(import.meta.url))
const lab = '/Volumes/VLWeb7', prior = '/Volumes/VLWeb471'
const src = join(prior,'upstream'), sak = join(prior,'sak')
const read = f => readFileSync(f,'utf8')
const object = f => JSON.parse(read(f))
const digest = b => createHash('sha256').update(b).digest('hex')
const [baseArg,outArg,...flags] = process.argv.slice(2)
assert.ok(baseArg && outArg && flags.every(f=>['--context','--check','--sdk-lines'].includes(f)))
const direct = flags.includes('--sdk-lines')
const onlyCheck = flags.includes('--check')
const context = flags.includes('--context')
const base = realpathSync(baseArg), out = resolve(outArg)
assert.ok(base.startsWith(lab+'/') && basename(base) === 'extension')
assert.match(out,/^\/Volumes\/VLWeb7\/ui-[a-z0-9-]+\/extension$/)
assert.notEqual(base,out)
if (!onlyCheck) {
  assert.equal(realpathSync(lab),lab)
  assert.ok(!existsSync(out))
  if (existsSync(dirname(out))) assert.equal(realpathSync(dirname(out)),dirname(out))
}
const manifest = object(join(base,'manifest.json'))
assert.equal(manifest.version,'4.7.2')
assert.ok(manifest.name.startsWith('VocaLume'))
assert.equal(object(join(sak,'manifest.json')).version,'1.15.2')
assert.equal(object(join(src,'package.json')).version,'1.15.2')
assert.equal(read(join(src,'.git/HEAD')).trim(),'f7ee8bc6d0f6d61a779ec4033042a9d3ad2ea141')
for (const name of ['core','runtime-wllama']) {
  const meta = object(join(src,'packages',name,'package.json'))
  assert.equal(meta.version,'1.15.1')
  assert.equal(meta.license,'MIT')
}
const assets = join(sak,'vendor/wllama')
const checks = read(join(assets,'wllama-build.json'))
assert.equal(digest(checks),'425f5dd694c22c68d4dc88483746fc1d040180a71ae2e236a0f69bb789bd7144')
for (const [name,meta] of Object.entries(JSON.parse(checks).files)) {
  assert.equal(basename(name),name)
  assert.equal(digest(readFileSync(join(assets,name))),meta.sha256)
}
const reader = manifest.content_scripts.filter(item=>item.js?.includes('reader/content.js'))
assert.equal(reader.length,1)
manifest.host_permissions = ['https://example.invalid/*']
delete manifest.optional_host_permissions
manifest.permissions = manifest.permissions.filter(s=>s!=='nativeMessaging')
manifest.content_scripts = [{...reader[0],matches:manifest.host_permissions,all_frames:false}]
manifest.web_accessible_resources = []
manifest.cross_origin_embedder_policy = {value:'require-corp'}
manifest.cross_origin_opener_policy = {value:'same-origin'}
manifest.content_security_policy.extension_pages += "; connect-src 'self' blob:"
const client = read(join(base,'native-client.mjs'))
const original = 'this.runtime.connectNative(this.hostName)'
assert.equal(client.split(original).length,2)
const routed = client.replace(original,"this.runtime.connect({name:this.hostName==='org.jtl.companion'?'pilot-local':'pilot-no-sync'})")
assert.ok(!routed.includes('connectNative'))
// The desktop decoder refills one free lane at a time, so its reader sends four requests.
// The browser runtime starts a wave when the last sequence of the previous one has ended.
// Sakutto priority.ts therefore keeps one wave running and one waiting (4 slots + 4 queued).
const reading = read(join(base,'reader/content.js'))
const limits = /    const available = \(\) => \{\n      if \(!inArticle\(\)\) return 2;\n(?:      \/\/.*\n)+      if \(single \|\| !page\.lead\) return 1;\n      return 4;\n    \};/
assert.equal(reading.split(limits).length,2)
const sized = "Math.max(2, Math.min(4, Math.ceil(waiting / 4)))"
assert.equal(reading.split(sized).length,2)
// Two to four lines keep the desktop's four decode lanes busy. A wave costs its
// widest step here, so the browser keeps Sakutto's four lines to a request.
const wide = reading.replace(sized,'4').replace(limits,`    // The browser runtime itself gives its first wave to one sequence. It starts over
    // when it falls idle, so followers queue behind the first text instead of waiting here.
    const available = () => jumped ? 4 : 8;`)
const {build} = createRequire(join(prior,'package.json'))('esbuild')
const result = await build({
  entryPoints:[join(here,'entry.mjs')],write:false,bundle:true,platform:'browser',format:'esm',
  tsconfigRaw:{compilerOptions:{target:'ES2022'}},minifyWhitespace:true,legalComments:'inline',
  define:{USE_PAGE_CONTEXT:String(context),USE_SDK_LINES:String(direct)},metafile:true,
  alias:{
    '@sakutto/core/errors':join(src,'packages/core/src/errors.ts'),
    '@sakutto/core/runtime':join(src,'packages/core/src/runtime.ts'),
    '@sakutto/core':join(src,'packages/core/src/index.ts'),
    '@sakutto/runtime-wllama':join(src,'packages/runtime-wllama/src/index.ts')
  }
})
const inputs = Object.keys(result.metafile.inputs).map(path=>realpathSync(path))
for (const name of ['prompt/pfml3','text/plan','text/sentences','text/sanitize']) {
  assert.ok(inputs.includes(join(src,'packages/core/src/engine',name+'.ts')),name)
}
assert.equal(result.outputFiles.length,1)
const script = result.outputFiles[0].contents
assert.ok(!result.outputFiles[0].text.includes('/Users/'))
const report = {context,direct,release:'1.15.2',sdk:'1.15.1',sha256:digest(script),assets:digest(checks),sourceFiles:inputs.length}
if (!onlyCheck) {
  mkdirSync(dirname(out),{recursive:true})
  assert.equal(realpathSync(dirname(out)),dirname(out))
  for (const [from,to] of [[base,out],[assets,join(out,'vendor/wllama')],[join(sak,'licenses'),join(out,'pilot-licenses')]]) {
    cpSync(from,to,{recursive:true,force:false,errorOnExist:true,filter:f=>{
      assert.equal(realpathSync(f),f)
      return !basename(f).startsWith('.')
    }})
  }
  writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n')
  writeFileSync(join(out,'native-client.mjs'),routed)
  writeFileSync(join(out,'reader/content.js'),wide)
  const fresh = (path,body) => writeFileSync(join(out,path),body,{flag:'wx'})
  fresh('pilot-licenses/Sakutto-MIT.txt',read(join(src,'LICENSE')))
  fresh('pilot-licenses/THIRD_PARTY_NOTICES.md',read(join(src,'THIRD_PARTY_NOTICES.md')))
  fresh('pilot.html','<!doctype html><meta charset="utf-8"><title>VocaLume · WebGPU study</title><label>Local GGUF <input type="file"></label><p>Built with PLaMo</p><script type="module" src="pilot.js"></script>')
  fresh('pilot.js',script)
  fresh('pilot-build.json',JSON.stringify(report,null,2)+'\n')
  for (const name of ['popup.css','popup.html','popup.js','reader/text-tools.js']) {
    assert.equal(digest(readFileSync(join(base,name))),digest(readFileSync(join(out,name))))
  }
}
console.log(JSON.stringify(report))
