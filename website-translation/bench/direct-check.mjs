import assert from 'node:assert/strict'
import { docs } from './fixtures.mjs'
export async function run({report,worker,suite,wait,open,save}) {
 if(suite==='port'){
  report.port=await worker.evaluate(()=>new Promise(resolve=>{
   const port=chrome.runtime.connectNative('org.jtl.companion')
   port.onDisconnect.addListener(()=>resolve({error:chrome.runtime.lastError?.message||'disconnected'}))
   port.onMessage.addListener(msg=>{resolve({ok:msg.ok,id:msg.id,enabled:msg.result?.translationEnabled,source:msg.result?.supportsTranscriptionOnly});port.disconnect()})
   port.postMessage({op:'status',id:8,launch:false})
   setTimeout(()=>resolve({error:'timeout'}),30000)
  }))
  console.log(report.port)
  assert.ok(report.port.ok&&report.port.id===8)
  return
 }
 if(suite==='interrupt'){
  const {page:html}=await import('./fixtures.mjs')
  const docsFor=(k)=>html('en', Array.from({length:10},(_,i)=>'On '+k+' the coastal shuttle to terminal '+(i+1)+' will depart at noon. Passengers with a reservation should wait outside the station until a member of staff arrives.'))+'<textarea>draft</textarea>'
  const a=await open(docsFor('Monday')), b=await open(docsFor('Friday'))
  const view=async tab=>tab.page.evaluate(()=>[...document.querySelectorAll('main p')].map(p=>[p.querySelectorAll('.vlr-tr').length,p.querySelector('.vlr-tr')?.textContent||'']))
  const arm=async tab=>{await tab.page.bringToFront();await tab.command('start',{mode:'bilingual'})}
  const baseline=tab=>tab.page.locator('main').innerHTML()
  const old=await Promise.all([baseline(a),baseline(b)])
  await a.page.locator('textarea').fill('Keep this draft.')
  const start=report.phases.length
  await arm(a)
  await a.page.waitForFunction(()=>document.querySelectorAll('main .vlr-tr').length>=3,null,{timeout:120000})
  for(let i=0;i<600&&!report.phases.slice(start).some(([,v])=>/page-batch \d+ [1-9]/.test(v));i++)await wait(40)
  report.shared=report.phases.slice(start).some(([,v])=>/page-batch \d+ [1-9]/.test(v))
  await arm(b);await wait(95)
  report.before=[await a.command('state'),await b.command('state')]
  await worker.evaluate(()=>chrome.storage.local.set({translationEnabled:false}))
  await wait(700)
  const off=await Promise.all([baseline(a),baseline(b)])
  report.offSame=off.map((s,i)=>s===old[i])
  assert.deepEqual(report.offSame,[true,true])
  report.draft=await a.page.locator('textarea').inputValue()
  assert.equal(report.draft,'Keep this draft.')
  report.forbidden=await a.command('start',{mode:'bilingual'}).catch(e=>String(e))
  await worker.evaluate(()=>chrome.storage.local.set({translationEnabled:true}))
  await wait(750)
  assert.deepEqual(await Promise.all([baseline(a),baseline(b)]),old)
  report.noReplay=true
  const changed='The library is now closed on Thursday.'
  await b.page.evaluate(text=>{document.querySelector('main').innerHTML='<p></p>';document.querySelector('main p').textContent=text},changed)
  await arm(b)
  await b.page.waitForFunction(()=>document.querySelector('main .vlr-tr')?.textContent?.includes('圖書館'),null,{timeout:30000})
  await wait(300)
  report.back=await view(b)
  assert.equal(report.back[0][0],1)
  assert.equal(report.back.length,1)
  await arm(a)
  await a.page.waitForFunction(()=>document.querySelectorAll('main .vlr-tr').length>=2)
  await a.page.evaluate(()=>{history.pushState({},'', '/next');document.querySelector('main').innerHTML='<p>The museum closes on Sunday.</p>'})
  await a.page.waitForFunction(()=>document.querySelector('main .vlr-tr')?.textContent?.includes('博物館'),null,{timeout:30000})
  await wait(1000)
  report.route=await view(a)
  assert.equal(report.route[0][0],1);assert.equal(report.route.length,1)
  assert.ok(!/車站|預約|週一/.test(report.route[0][1]))
  for(const tab of [a,b]){await tab.command('restore');assert.equal(await tab.page.locator('.vlr-tr').count(),0)}
  await save()
  assert.ok(report.shared)
 }
}
