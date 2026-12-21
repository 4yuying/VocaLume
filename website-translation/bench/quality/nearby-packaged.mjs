// Confirm with the prompt builders that actually shipped in each laboratory ASAR.
// Use an isolated JS context without platform I/O, child process or model access.
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import vm from 'node:vm'
const {D,W}=process.env
const asar=createRequire(W+'/web-candidate9/desktop-app/package.json')('@electron/asar')
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'))
const digest=t=>createHash('sha256').update(t).digest('hex')
const root=D+'/validation/鄰段開發/'
const {buildTranslationPrompt}=await import(pathToFileURL(W+'/quality-dev/prompt-s.mjs'))
const labs=read(root+'三版介面.json')
const models={}
for(const [label,where]of [['vl','web-candidate9/candidate'],['heading','quality-dev/heading1']]){
 const p=W+'/'+where+'/VocaLume.app/Contents/Resources/app.asar'
 assert.equal(digest(fs.readFileSync(p)),labs[label].asar)
 const file=asar.listPackage(p).find(f=>/^\/out\/main\/translation-session-[^/]+\.js$/.test(f))
 const code=asar.extractFile(p,file.slice(1)).toString()
 const ctx={require:()=>({}),exports:{}}
 vm.runInNewContext(code,ctx,{timeout:1800})
 models[label]=ctx.exports.buildPlamo3Parts
 assert.equal(typeof models[label],'function')
}
const src=read(D+'/bench/quality/nearby-dev.json')
const pages=read(root+'核對.json')
const result=[]
for(const arm of ['baseline','heading','previous']){
 const matches=[]
 const data=read(root+arm+'.json')
 for(const [i,book]of src.entries()){
  const rows=pages[i].variants[arm].puts
  const events=data.headingAudit.rows.filter(r=>r.at>=data.pages[i+1].start&&r.at<(data.pages[i+2]?.start??Infinity))
  assert.equal(events.length,10)
  for(const [j,[input]] of book.items.entries()){
   const sent=events.filter(r=>r.textHash===digest(input))
   assert.equal(sent.length,1)
   const e=sent[0]
   assert.equal(e.direction,'en-zh');assert.equal(e.style,'general');assert.equal(e.quality,'fast');assert.equal(e.terms,false)
   const context=e.headingHash?(arm==='heading'?book.title:book.items[j-1][0]):''
   assert.equal(!!context,arm!=='baseline'&&j>=3)
   assert.equal(e.headingHash,context?digest(context):null)
   const v=models[arm==='baseline'?'vl':'heading'](input,'en','zh',[],{pageHeading:context}).map(x=>typeof x==='string'?x:x.special).join('')
   const s=buildTranslationPrompt({text:input,src:'en',tgt:'zh-hant',context:context||undefined})
   assert.equal(rows[j].raw,data.pages[i+1].rows[j+1].value)
   matches.push({page:i+1,paragraph:j+1,context:!!context,sourceHash:e.textHash,contextHash:e.headingHash,vl:digest(v),sakutto:digest(s),same:v===s,earlyAuditSame:rows[j].promptSame})
  }
 }
 console.log(arm,matches.length,'with context',matches.filter(x=>x.context).length,'matched',matches.filter(x=>x.same).length)
 result.push({arm,matches})
}
fs.writeFileSync(root+'封裝提示核對.json',JSON.stringify(result,null,1))
