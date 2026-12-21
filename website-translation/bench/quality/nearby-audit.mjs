import fs from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const {D,W}=process.env,base=D+'/validation/鄰段開發/'
const load=p=>JSON.parse(fs.readFileSync(p,'utf8'))
const digest=t=>createHash('sha256').update(t).digest('hex')
const lib=name=>import(pathToFileURL(W+'/quality-dev/'+name+'.mjs'))
const {buildTranslationPrompt}=await lib('prompt-s')
const {buildPlamo3Parts}=await lib('prompt-v')
const {chunkForTranslation}=await lib('chunk-s')
await import(pathToFileURL(W+'/tmp/adjacent-study/extension/reader/text-tools.js'))
const T=globalThis.VocaLumeReaderText
const src=load(D+'/bench/quality/nearby-dev.json')
const summary=[]
for(const [page,book]of src.entries()){
 const variants={}
 for(const arm of ['baseline','heading','previous']){
  const data=load(base+arm+'.json')
  const current=data.pages[page+1]
  assert.equal(current.rows.length,book.items.length+1)
  assert.equal(current.rows[0].orig,book.title)
  const events=data.headingAudit.rows.filter(r=>r.at>=current.start && r.at<(data.pages[page+2]?.start??Infinity))
  assert.equal(data.headingAudit.invalid,0)
  const ids=[]
  const puts=book.items.map(([input],j)=>{
   const row=current.rows[j+1]
   assert.equal(input,row.orig)
   const sent=events.filter(r=>r.textHash===digest(input))
   assert.equal(sent.length,1)
   const event=sent[0]
   assert.equal(event.direction,'en-zh')
   assert.equal(event.terms,false)
   assert.equal(event.quality,'fast')
   const ctx=event.headingHash?(arm==='heading'?book.title:book.items[j-1][0]):''
   if(ctx){
    assert.ok(arm!=='baseline'&&event.group)
    assert.equal(event.headingHash,digest(ctx));ids.push(j+1)
   }
   const parts=T.readerParts(input,420)
   assert.deepEqual(parts,[input]);assert.deepEqual(chunkForTranslation(input),parts)
   const from=T.directionFor(input,'zh','en').split('-')[0]
   const v=buildPlamo3Parts(input,from,'zh',[],{pageHeading:ctx}).map(x=>typeof x==='string'?x:x.special).join('')
   const s=buildTranslationPrompt({text:input,src:from,tgt:'zh-hant',context:ctx||undefined})
   return {id:j+1,ms:row.ms,promptSame:v===s,hash:digest(v),group:event.group,ctx:!!ctx,lang:event.direction,raw:row.value}
  })
  console.log(page+1,arm,ids.join(','),events.length,puts.filter(x=>x.promptSame).length)
  variants[arm]={metrics:current.metrics,restored:!current.diff.length,requests:events.length,ids,puts}
 }
 summary.push({page:page+1,title:book.title,variants})
}
fs.writeFileSync(base+'核對.json',JSON.stringify(summary,null,1))
