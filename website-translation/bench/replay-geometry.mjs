// No model startup. Use only captured V6 native replies on the same test fixture.
import {chromium} from 'playwright'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {run} from './suites.mjs'
const D=process.env.D
const original=JSON.parse(fs.readFileSync(D+'/validation/V6.json'))
const source=original.pages.find(x=>x.name==='layout')
const replies=Object.fromEntries(original.requests.flatMap(m=>{
 if(!m.text||!source.rows.some(r=>r.orig===m.text))return []
 const record=original.events.find(e=>e.id===m.id&&e.event==='reply'&&e.ok)
 return record?[[m.text,record.text]]:[]
}))
assert.equal(Object.keys(replies).length,13)
// Replay the separate tagged native request used by replacement mode, too.
if(process.env.OPTIONAL_LAYOUT){
 for(const req of original.requests){
  if(!req.text?.includes('<i1>')||!source.rows.some(r=>r.orig===req.text.replace(/<\/?i\d+>/gu,'')))continue
  const ev=original.events.find(e=>e.id===req.id&&e.event==='reply'&&e.ok)
  if(ev)replies[req.text]=ev.text
 }
 assert.equal(Object.keys(replies).length,14)
}
const temp=fs.mkdtempSync(resolve(tmpdir(),'density-'))
const out=temp+'/density.json'
const ext=process.env.VL_EXTENSION
assert.ok(ext.startsWith(process.env.W+'/tmp/merged-')||ext.startsWith(process.env.W+'/layout-dev/'))
const report={type:'V6 DOM replay only',root:ext,pages:[],network:[]}
const save=()=>fs.writeFileSync(out,JSON.stringify(report,null,1))
console.log(out)
process.env.VL_GEOMETRY='1'
const context=await chromium.launchPersistentContext(temp+'/profile',{channel:'chromium',headless:true,locale:'zh-TW',hasTouch:true,viewport:{width:390,height:790},args:['--use-mock-keychain','--disable-component-update','--disable-background-networking','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND','--disable-extensions-except='+ext,'--load-extension='+ext]})
try{
 const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
 context.on('request',r=>{if(/^https?:/.test(r.url()))report.network.push(r.url())})
 await worker.evaluate(async replies=>{
  self.calls=[]
  chrome.runtime.connectNative=name=>{
   if(name!=='org.jtl.companion')throw Error('Not enabled in DOM test')
   let callback
   return {onMessage:{addListener:f=>callback=f},onDisconnect:{addListener(){}},disconnect(){},postMessage:m=>{
    if(m.op!=='translate'){callback({id:m.id,ok:true,result:{}});return}
    self.calls.push(m.text)
    if(!(m.text in replies))throw Error('Unexpected source')
    setTimeout(()=>callback({id:m.id,ok:true,result:{text:replies[m.text]}}),5)
   }}
  }
  await chrome.storage.local.set({'vocalume.uiLanguage':'zh-TW',speechMode:'desktop',languageSettings:{readTarget:'zh'},extensionEnabled:true})
 },replies)
 const open=async(html,width,height)=>{
  const page=await context.newPage()
  await page.setViewportSize({width,height})
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:html}))
  await page.goto('https://example.invalid/fixture');await page.bringToFront();await wait(300)
  const id=await worker.evaluate(async()=> (await chrome.tabs.query({url:'https://example.invalid/*',active:true}))[0].id)
  const command=(op,options={})=>worker.evaluate(([id,m])=>chrome.tabs.sendMessage(id,m),[id,{type:op==='state'?'reader-state':'reader-page',action:op,...options}])
  return {page,command}
 }
 await run({report,open,wait,suite:'geometry',vl:true,worker,save,out})
 assert.deepEqual([...new Set(report.network)],['https://example.invalid/fixture'])
 for(const p of report.pages){
  assert.equal(p.densityError,undefined)
  assert.deepEqual(p.diff,[])
  if(process.env.REVISION){assert.deepEqual(p.density.activation,['keyboard','touch']);assert.equal(p.density.base.rows.length,13)}
  assert.deepEqual(p.rows.map(r=>[r.orig,r.value]),source.rows.map(r=>[r.orig,r.value]))
  assert.ok(p.replaced.every(r=>r.lines===0&&r.orig!==r.value))
  if(process.env.OPTIONAL_LAYOUT){
   assert.ok(p.replaced.every(r=>r.value))
   const links=new Map(p.replaced.find(r=>r.k==='link').links)
   assert.ok(links.get('#hall').includes('規則')&&links.get(null).includes('票'))
  }
  for(const [label,res] of Object.entries(p.density))if(res.rows)console.log(res.width,label,res.shift,res.alerts)
 }
}finally{await context.close()}
