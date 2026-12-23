// Build into memory only. Run the same tests against UI2's actual support modules.
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const assert = require('node:assert/strict')
const {resolve,join,dirname} = path.posix
const inputs = JSON.parse(fs.readFileSync(0,'utf8'))
const ui = path.resolve(process.argv[2] || '/Volumes/VLWeb7/ui2/work')
const ts = require(path.join(ui,'desktop-app/node_modules/typescript'))
const loadSource = name => inputs[name] ?? fs.readFileSync(path.join(ui,name),'utf8')
const seen = new Map()
const tests = []
function load(name){
  if(seen.has(name)) return seen.get(name)
  const source = loadSource(name)
  const code = ts.transpileModule(source,{fileName:name, reportDiagnostics:true,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS, esModuleInterop:true, isolatedModules:true
  }})
  assert.deepEqual(code.diagnostics,[],name)
  const exports = {}
  seen.set(name,exports)
  const run = vm.runInThisContext('(function(exports,require){' + code.outputText + '\n})',{filename:name})
  run(exports,s=>{
    if(s==='node:assert/strict')return assert
    if(s==='vitest')return {it:(title,fn)=>tests.push([title,fn])}
    assert.ok(s.startsWith('.'))
    const key = path.posix.normalize(join(dirname(name),s))
    assert.ok(!key.startsWith('..'))
    if(key.endsWith('.mjs')) return require(path.join(ui,key))
    return load(key+'.ts')
  })
  return exports
}
for (const [k,s] of Object.entries(inputs)) {
  if(k.endsWith('.ts')) assert.deepEqual(ts.transpileModule(s,{fileName:k,reportDiagnostics:true,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,isolatedModules:true
  }}).diagnostics,[],k)
  if(k==='extension/background.js'){
    ts.createSourceFile(k,s,ts.ScriptTarget.ES2022,true,ts.ScriptKind.JS).parseDiagnostics.forEach(e=>{throw Error(e.messageText)})
  }
}
load('desktop-app/src/main/page-prompt.test.ts')
assert.ok(tests.length>=7)
for(const [title,fn]of tests){fn();console.log('ok',title)}
const v = load('desktop-app/src/main/page-prompt.ts')
const lines = load('desktop-app/src/main/plamo-3-prompt.ts')
const text = 'They moved to a smaller room.'
const prior = 'The hall was already full.'
const bytes = lines.buildPlamo3Parts(text,'en','zh',[],{pagePrompt:true,pageHeading:prior})
assert.equal(bytes.includes(prior),process.argv[3]==='with')
console.log('context',process.argv[3])
