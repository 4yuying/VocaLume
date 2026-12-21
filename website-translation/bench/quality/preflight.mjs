import fs from 'node:fs'
import assert from 'node:assert/strict'
import {watchTitles} from './audit.mjs'
import {createServer,createConnection} from 'node:net'
import {once} from 'node:events'
import {createHash} from 'node:crypto'
import {mkdtempSync} from 'node:fs'
const base=process.env.W??'/Volumes/VLWeb471'
process.chdir(base)
const {articlePages}=await import('./input.mjs')
for(const diagnostic of [false,true]){
 const reference=JSON.parse(fs.readFileSync(new URL(diagnostic?'./diagnostic16.json':'./unseen24.json',import.meta.url)))
 const pages=articlePages(reference,diagnostic)
 const count=diagnostic?8:6
 let index=0
 for(const [i,p] of pages.entries()){
  const src=reference[i]
  assert.equal((p.html.match(/<h1\b/g)||[]).length,1)
  assert.ok(p.html.includes((diagnostic?'<main><article>':'<main>')+'<h1 data-k="h1">'+src.title+'</h1>'))
  assert.equal((p.html.match(/<p\b/g)||[]).length,count)
  const tags=[...p.html.matchAll(/<p id="(\d+)" data-k="(\d+)" data-bench="prose">([^<]+)<\/p>/gu)]
  assert.equal(tags.length,count)
  assert.ok(p.html.includes('<html lang="'+src.lang+'">'))
  for(const [n,[,id,k,t]]of tags.entries()){
   assert.equal(++index,+id);assert.equal(+k,index)
   assert.equal(t,src.paras[n])
  }
  console.log(diagnostic?'diagnostic':'short','page',i+1,src.lang,'1 h1,',count,'p, IDs',index-count+1,'-',index,'source exact')
 }
 assert.equal(index,diagnostic?16:24)
}
console.log('No browser, model, translations, key or scoring packet created.')
// A self-contained Unix socket with test strings, never a running desktop application.
const root=mkdtempSync(base+'/tmp/vl-port-')
process.env.HOME=root
process.env.W=base
const path=root+'/Library/Application Support/JapaneseLiveCaption/desktop.sock'
fs.mkdirSync(root+'/Library/Application Support/JapaneseLiveCaption',{recursive:true})
let original=''
const server=createServer(socket=>{socket.setEncoding('utf8');socket.on('data',d=>{original+=d})})
server.listen(path)
await once(server,'listening')
try{
 watchTitles({app:{getPath:()=>root}},path)
 const client=createConnection(path)
 const msg=JSON.stringify({op:'translate',text:'離線',pageRun:'unit',pageHeading:'Unit test'})+'\n'
 client.end(msg)
 await once(client,'close')
 assert.equal(original,msg)
 const audit=globalThis.__vlBlindAudit
 assert.equal(audit.invalid,0)
 assert.equal(audit.rows.length,1)
 assert.equal(audit.rows[0].headingHash,createHash('sha256').update('Unit test').digest('hex'))
 assert.ok(!JSON.stringify(audit).includes('Unit test'))
 console.log('Synthetic socket test passed. Read-only listener saw one heading without copying raw text into its audit.')
}finally{server.close()}
