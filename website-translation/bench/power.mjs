// Browser lifecycle test. Only protocol errors and status flags are simulated.
// Its answers never enter A/B scores.
import {chromium} from 'playwright'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const D=process.env.D
const profile=fs.mkdtempSync(resolve(tmpdir(),'power-'))
const ext=process.env.VL_EXTENSION||D+'/release/extension',suffix=process.env.VL_EXTENSION?'-merge':'',out=D+'/validation/power'+suffix+'.json'
const report={calls:[],labels:[],network:[]}
for(const first of [true,false]){
 const context=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,timeout:130000,locale:'zh-TW',viewport:{width:418,height:690},args:['--use-mock-keychain','--disable-component-update','--disable-background-networking','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND','--disable-extensions-except='+ext,'--load-extension='+ext]})
 try{
  context.on('request',r=>{if(/^https?:/.test(r.url()))report.network.push(r.url())})
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker',{timeout:130000})
  await worker.evaluate(async first=>{
   self.calls=[];self.appEnabled=true
   chrome.runtime.connectNative=name=>{
    if(name!=='org.jtl.companion')throw Error('unavailable')
    let callback
    return {onMessage:{addListener:f=>callback=f},onDisconnect:{addListener(){}},disconnect(){},postMessage:m=>{
     self.calls.push(m)
     if(m.op==='translate'&&m.text==='Delay until cancellation.')return
     if(m.op==='translate'&&!self.appEnabled)callback({id:m.id,ok:false,error:'TRANSLATION_DISABLED',code:'TRANSLATION_DISABLED'})
     else callback({id:m.id,ok:true,result:m.op==='status'?{translationEnabled:self.appEnabled,supportsTranscriptionOnly:true}:{}})
    }}
   }
   if(first)await chrome.storage.local.set({'vocalume.uiLanguage':'zh-TW',extensionEnabled:true,speechMode:'desktop',readerAutoSites:{'example.invalid':true},websiteTextOptInEnabled:true})
  },first)
  const p=await context.newPage()
  await p.goto(new URL('popup.html',worker.url()).href)
  const ready=()=>p.waitForFunction(()=>!document.querySelector('#translationEnabled').disabled&&!document.querySelector('#controls').disabled)
  await ready()
  const toggle=p.locator('#translationEnabled')
  const flip=async()=>{await toggle.focus();await p.keyboard.press('Space');await p.waitForTimeout(220);await ready()}
  const send=text=>p.evaluate(text=>chrome.runtime.sendMessage({type:'reader-translate',direction:'en-zh',text}),text)
  if(first){
   assert.ok(await toggle.isChecked())
   for(const locale of ['en','ja','ko','zh-CN','zh-TW']){
    await worker.evaluate(locale=>chrome.storage.local.set({'vocalume.uiLanguage':locale}),locale)
    await p.reload();await ready()
    report.labels.push([locale,...await p.evaluate(()=>['#translationLabel','#translationState','#uiLanguage option[value=auto]'].map(s=>document.querySelector(s)?.textContent))])
   }
   const pending=send('Delay until cancellation.')
   await p.waitForTimeout(400)
   await flip()
   report.pending=await pending
   assert.equal(report.pending.error,'TRANSLATION_DISABLED')
   await p.screenshot({path:D+'/validation/disabled'+suffix+'.png'})
   assert.ok(!await toggle.isChecked())
  }else{
   report.saved=await worker.evaluate(()=>chrome.storage.local.get(['translationEnabled','extensionEnabled','readerAutoSites','websiteTextOptInEnabled']))
   assert.equal(report.saved.translationEnabled,false)
   assert.equal(report.saved.readerAutoSites['example.invalid'],true)
   assert.ok(!await toggle.isChecked())
   report.blocked=await send('A new page must remain unchanged.')
   assert.equal(report.blocked.error,'TRANSLATION_DISABLED')
   const page=await context.newPage()
   await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<html lang=en><main><p>Nothing should happen on startup.</p></main>'}))
   await page.goto('https://example.invalid/power')
   await page.waitForTimeout(550)
   report.remaining=await page.locator('vocalume-reader-ui,.vlr-tr,[data-vlr-block]').count()
   assert.equal(report.remaining,0)
   assert.deepEqual(await worker.evaluate(()=>self.calls.filter(x=>x.op==='translate'||x.op==='prepare-text')),[])
   await p.bringToFront();await flip();await p.waitForTimeout(400)
   assert.ok(await toggle.isChecked())
   assert.deepEqual(await worker.evaluate(()=>self.calls.filter(x=>x.op==='translate')),[])
   await worker.evaluate(()=>{self.appEnabled=false})
   report.appPaused=await send('The desktop switch is disabled.')
   assert.equal(report.appPaused.error,'TRANSLATION_DISABLED')
   await p.waitForFunction(()=>!document.querySelector('#translationNote').hidden)
   report.hint=await p.locator('#translationNote').innerText()
   await worker.evaluate(()=>{self.appEnabled=true})
   await p.waitForFunction(()=>document.querySelector('#translationNote').hidden)
   report.recovered=true
  }
  report.calls.push(await worker.evaluate(()=>self.calls))
 }finally{fs.writeFileSync(out,JSON.stringify(report,null,1));await context.close()}
}
assert.ok(report.calls[0].some(m=>m.op==='cancel-translation'&&m.launch===false))
assert.equal(report.calls[1].filter(x=>x.op==='translate').length,1)
console.log('restart, page suppression, cancellation, status and recovery passed',report.labels)
