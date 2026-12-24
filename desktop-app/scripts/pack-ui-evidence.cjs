// Accept a small, finite set of rendered views only. Never package a profile or logs.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const verify = process.argv[2] === '--verify'
const source = verify ? 'ui-evidence' : 'ui-results'
const dest = 'ui-evidence'
const limit = 16 * 1024 * 1024
const tabs = ['translate', 'text', 'files', 'subtitles', 'models', 'more']
const sizes = ['480-1', '520-1', '980-1', '1152-1', '520-1.25', '520-1.5', '980-1.5']
const matrix = ['en','zh-TW'].flatMap(locale => sizes.flatMap(size => tabs.map(tab => [locale,size,tab].join('-'))))
const expected = new Set(matrix)
assert(!fs.lstatSync(source).isSymbolicLink())
function read(name, max) {
  const file = path.join(source, name)
  const stat = fs.lstatSync(file)
  assert(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= max)
  return fs.readFileSync(file)
}
const report = JSON.parse(read('report.json', 1024 * 1024))
assert.equal(report.platform, process.platform)
assert(Array.isArray(report.screens) && Array.isArray(report.failures))
const names = report.screens.map(view => view.name)
assert(names.every(name => expected.has(name)) && names.length === new Set(names).size)
const png = name => {
  const buf = read(name + '.png', 4 * 1024 * 1024)
  assert.equal(buf.subarray(0,8).toString('hex'), '89504e470d0a1a0a')
  assert.equal(buf.toString('ascii',12,16), 'IHDR')
  assert(buf.readUInt32BE(16)>0 && buf.readUInt32BE(20)>0)
  return buf
}
const required = matrix.filter(name => name.endsWith('-translate') || name.startsWith('en-980-1-'))
const details = ['520-1','980-1','520-1.5','980-1.5'].map(s=>'en-'+s+'-subtitles-controls')
required.unshift(...details)
required.unshift('default','en-power-on','en-power-off','zh-TW-power-on','zh-TW-power-off')
const controls = fs.existsSync(path.join(source,'controls.json')) ? JSON.parse(read('controls.json',65536)) : null
if (verify) {
  assert(controls && controls.platform === process.platform && controls.closed && !controls.errors.length)
  assert.deepEqual(controls.actions.map(a=>a.action),['show','maximize','unmaximize','minimize','restore'])
  assert.equal(controls.switches.length,4)
  assert.equal(report.automatic,'auto')
  assert.equal(names.length, matrix.length)
  for (const name of required) {
    const image=png(name)
    const screen=report.screens.find(v=>v.name===name.replace(/-controls$/,''))
    if(screen) {
      const content=screen.bounds.content
      const w=image.readUInt32BE(16), h=image.readUInt32BE(20)
      assert(w>=content.width-2 && h>=content.height-2, 'cropped screenshot: '+name)
      assert(Math.abs(w/content.width-h/content.height)<0.02, 'wrong aspect: '+name)
    }
  }
  for (const screen of report.screens.filter(v=>v.name.endsWith('-subtitles'))) {
    const button=screen.resetSize
    assert(button && button.client>0 && button.scroll<=button.client+1,'reset button: '+screen.name)
  }
  assert.equal(report.failures.length, 0)
  assert(report.screens.every(v=>v.labels.length === 6 && v.problems.length === 0))
  console.log('Both locales, all sizes and all tabs verified')
} else {
  const sha = process.env.GITHUB_SHA
  assert(/^[a-f0-9]{40}$/.test(sha))
  // Error stacks can contain system paths. No raw stacks or system strings in the artifact.
  const clean = (_, s) => typeof s === 'string'
    ? s.split(/\r?\n/)[0].replace(/(?:[a-z]:[\\/]|\/)(?:[^\s]*[\\/])+\S*/gi,'[path]').slice(0,300)
    : s
  const data = Buffer.from(JSON.stringify(report, clean, 2))
  const metadata = {sha, platform: process.platform, arch: process.arch, node: process.version,
    electron: require('electron/package.json').version, sha256: {}, omitted: []}
  let stored = 65536
  fs.mkdirSync(dest)
  function save(name, buf) {
    assert(stored + buf.length <= limit)
    fs.writeFileSync(path.join(dest,name),buf,{flag:'wx'})
    metadata.sha256[name]=crypto.createHash('sha256').update(buf).digest('hex')
    stored += buf.length
  }
  save('report.json',data)
  if (controls) save('controls.json',Buffer.from(JSON.stringify(controls,clean,2)))
  for (const name of new Set([...required,...names])) {
    if (!fs.existsSync(path.join(source,name+'.png'))) continue
    const buf=png(name)
    if (stored + buf.length > limit) metadata.omitted.push(name)
    else save(name+'.png',buf)
  }
  const body = JSON.stringify(metadata,null,2)
  assert(Buffer.byteLength(body)<65536)
  fs.writeFileSync(path.join(dest,'manifest.json'),body,{flag:'wx'})
}
