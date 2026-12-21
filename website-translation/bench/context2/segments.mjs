import fs from 'node:fs'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const base=process.env.W
const {estimateTokens}=await import(pathToFileURL(base+'/upstream/packages/core/src/engine/text/tokens.ts'))
await import(pathToFileURL(base+'/web-candidate9/candidate/extension/reader/text-tools.js'))
const T=globalThis.VocaLumeReaderText
const read=e=>JSON.parse(fs.readFileSync(process.env.D+'/validation/末次複驗/'+e+'.json'))
const vl=read('vl'),sak=read('sak')
const {createHash}=await import('node:crypto')
const hash=s=>createHash('sha256').update(s).digest('hex')
const out=sak.pages.flatMap((p,i)=>p.rows.slice(1).map((r,j)=>{
 const v=vl.pages[i].rows[j+1]
 assert.equal(v.orig,r.orig)
 const requests=vl.headingAudit.rows.filter(e=>e.textHash===hash(v.orig))
 const inferred=T.directionFor(v.orig,'zh',p.state.pageLanguage)
 return {id:r.k,language:p.state.pageLanguage,estimated:estimateTokens(r.orig),firstDOM:r.trace[0][0],fullDOM:r.ms,visible:r.visible,vlSourceReconstruction:inferred,vlRequests:requests.length,vlGroupTagged:requests[0]?.group}
}))
console.log(JSON.stringify(out,null,1))
