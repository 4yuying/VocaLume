// Read-only packaged code comparison. Never extract user configuration.
import fs from 'node:fs'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const {W,D}=process.env
const asar=createRequire(W+'/web-candidate9/desktop-app/package.json')('@electron/asar')
const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const files=JSON.parse(fs.readFileSync(D+'/validation/三組候選凍結.json'))
const data={}
for(const [arm,home]of Object.entries({installed:resolve(D,'../介面設計/交付/建置10'),vl:W+'/web-candidate9/candidate',heading:W+'/quality-dev/heading1'})){
 const res=home+'/VocaLume.app/Contents/Resources/'
 const archive=res+'app.asar'
 const expected=arm==='installed'?'d44ac628283f0e147369a73782f06ed39538a5463caeca4e7eae4829dddf691a':files.find(([label,n])=>label===arm&&n.endsWith('/app.asar'))[2]
 assert.equal(sha(archive),expected)
 const record=data[arm]={asar:expected,native:sha(res+'bridge-scripts/bin/plamo-page')}
 for(const script of ['index.js','slm-worker.js']){
  const text=asar.extractFile(archive,'out/main/'+script).toString()
  const found=record[script]={pageHeading:text.split('pageHeading').length-1,webGroup:text.split('webGroup').length-1,
   hasEmptyPrevious:/previousSegments:\s*\[\]/u.test(text),hasPrompt:/plamo:tag/u.test(text)}
  assert.equal(found.pageHeading>0,arm==='heading')
 }
}
assert.equal(data.vl.native,data.heading.native)
console.log(JSON.stringify(data,null,2))
