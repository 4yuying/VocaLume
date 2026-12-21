// DOM lifecycle only. Replays two recorded native replies, never a benchmark.
import {chromium} from 'playwright'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const D=process.env.D
const original=JSON.parse(fs.readFileSync(D+'/validation/V6.json'))
const source=original.pages.find(x=>x.name==='across')
const replies=Object.fromEntries(original.requests.flatMap(m=>{
 if(!m.text||!source.before.includes(m.text))return []
 const record=original.events.find(e=>e.id===m.id&&e.event==='reply'&&e.ok)
 return record?[[m.text,record.text]]:[]
}))
assert.equal(Object.keys(replies).length,2)
const profile=fs.mkdtempSync(resolve(tmpdir(),'selection-'))
const ext=D+'/release/extension'
const context=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,locale:'zh-TW',viewport:{width:390,height:680},args:['--use-mock-keychain','--disable-component-update','--disable-background-networking','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND','--disable-extensions-except='+ext,'--load-extension='+ext]})
try{
 const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
 await worker.evaluate(async replies=>{
  self.calls=[];self.late=[]
  chrome.runtime.connectNative=name=>{
   if(name!=='org.jtl.companion')throw Error('Not enabled in DOM test')
   let callback
   return {onMessage:{addListener:f=>callback=f},onDisconnect:{addListener(){}},disconnect(){},postMessage:m=>{
    if(m.op!=='translate'){callback({id:m.id,ok:true,result:{}});return}
    self.calls.push(m.text)
    if(!(m.text in replies))throw Error('Unexpected source')
    const deliver=()=>callback({id:m.id,ok:true,result:{text:replies[m.text]}})
    if(Object.keys(replies)[0]===m.text)deliver();else self.late.push(deliver)
   }}
  }
  await chrome.storage.local.set({'vocalume.uiLanguage':'zh-TW',speechMode:'desktop',languageSettings:{readTarget:'zh'},extensionEnabled:true})
 },replies)
 for(const action of ['restore','off','edited','complete']){
  await worker.evaluate(async()=>chrome.storage.local.set({translationEnabled:true}))
  const p=await context.newPage()
  await p.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="en"><meta charset="utf-8"><main>'+source.before+'</main></html>'}))
  await p.goto('https://example.invalid/race');await p.waitForTimeout(300)
  const id=await worker.evaluate(async()=> (await chrome.tabs.query({url:'https://example.invalid/*',active:true}))[0].id)
  const send=msg=>worker.evaluate(([id,m])=>chrome.tabs.sendMessage(id,m),[id,msg])
  const release=()=>worker.evaluate(()=>self.late.splice(0).forEach(f=>f()))
  await p.evaluate(()=>{
   const r=document.createRange(),s=getSelection()
   r.setStart(document.querySelector('em').firstChild,0)
   const end=document.querySelector('strong').firstChild
   r.setEnd(end,end.length);s.removeAllRanges();s.addRange(r)
  })
  await send({type:'reader-selection'})
  await p.waitForFunction(()=>/[一-鿿]/.test(document.querySelector('em').textContent),null,{timeout:7500})
  if(action==='complete'){
   await release()
   await p.waitForFunction(()=>/[一-鿿]/.test(document.querySelector('strong').textContent))
  }
  if(action==='edited')await p.evaluate(()=>document.querySelector('em').firstChild.data='Changed on the site.')
  if(action==='off')await worker.evaluate(()=>chrome.storage.local.set({translationEnabled:false}))
  else await send({type:'reader-page',action:'restore'})
  await p.waitForTimeout(120)
  const expected=action==='edited'?source.before.replace(/<em>.*?<\/em>/,'<em>Changed on the site.</em>'):source.before
  assert.equal(await p.locator('main').innerHTML(),expected)
  await release();await p.waitForTimeout(300)
  assert.equal(await p.locator('main').innerHTML(),expected)
  assert.equal(await p.locator('vocalume-reader-ui').count(),0)
  console.log(action,'immediate and late DOM verified')
  await p.close()
  await worker.evaluate(()=>chrome.storage.local.set({translationEnabled:false}))
  await new Promise(r=>setTimeout(r,110))
 }
}finally{await context.close()}
