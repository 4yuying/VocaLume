import {docs} from './fixtures.mjs'
export async function select({open,wait,report,save,vl,out},busy){
 const a=busy?await open(docs.busy):null
 const {page:p,command}=await open(busy?docs.select.replace('The last ferry leaves before sunset.','No bicycles are allowed on this train.'):docs.select,390,680)
 const shot=async()=>{if(process.env.SHOTS)await p.screenshot({path:out.replace('.json','-selection.png')})}
 const prep=()=>p.evaluate(()=>{
   const e=document.querySelector('em'),r=document.createRange(),sel=getSelection()
   r.selectNodeContents(e.firstChild);sel.removeAllRanges();sel.addRange(r)
   window.before=document.querySelector('#sel').innerHTML
   window.at=0
   new MutationObserver(()=>{if(/[一-鿿]/.test(e.textContent))window.at=Date.now()}).observe(e,{childList:true,characterData:true,subtree:true})
   return r.getBoundingClientRect().toJSON()
 })
 if(a){await a.page.bringToFront();await a.command('start',{mode:'bilingual'});await wait(90);await p.bringToFront()}
 const box=await prep()
 const click=Date.now()
 const answer=await command('select')
 await p.waitForFunction(()=>window.at>0,null,{timeout:12500}).catch(()=>{})
 await wait(300)
 const job={name:busy?'busy':'selection',answer,box,click,...await p.evaluate(()=>({ms:at?at-Date.now():null,at,html:document.querySelector('#sel').innerHTML,before,after:document.querySelector('em').getBoundingClientRect().toJSON()}))}
 job.ms=job.at?job.at-click:null
 if(!busy)await shot()
 await p.locator('#sel em').click({timeout:1800}).catch(()=>{})
 await wait(230)
 job.restored=await p.locator('#sel').innerHTML()
 if(a){await a.page.bringToFront();for(let i=0;i<130;i++){const s=await a.command('state');if(s.total&&s.done===s.total&&!s.pending)break;await wait(160)}
 job.other=await a.page.locator('main').innerHTML();await a.page.close()}
 console.log(job.name,job.ms,job.html,job.restored===job.before)
 report.pages.push(job)
 await p.close();await save()
}

// One native browser selection crossing two blocks, with unselected neighbours.
export async function across({open,wait,report,save}){
 const {page,command,ui}=await open('<!doctype html><html lang="en"><meta charset="utf-8"><main><p>Start. <em>The blue door is closed.</em></p><p><strong>Please take the stairs.</strong> End.</p></main>',390,680)
 const before=await page.locator('main').innerHTML()
 const selection=await page.evaluate(()=>{
  const r=document.createRange(),s=getSelection()
  r.setStart(document.querySelector('em').firstChild,0)
  const last=document.querySelector('strong').firstChild
  r.setEnd(last,last.length);s.removeAllRanges();s.addRange(r)
  return s.toString()
 })
 const start=Date.now()
 const answer=await command('select')
 const complete=await page.waitForFunction(()=>['em','strong'].every(s=>/[一-鿿]/.test(document.querySelector(s)?.textContent)),null,{timeout:9000}).then(()=>true,()=>false)
 await wait(450)
 const popup=await ui()
 const html=await page.locator('main').innerHTML()
 const rects=await page.evaluate(()=>[...document.querySelectorAll('main p,main em,main strong')].map(el=>el.getBoundingClientRect().toJSON()))
 await command('restore');await wait(330)
 const restored=await page.locator('main').innerHTML()
 report.pages.push({name:'across',start,answer,selection,complete,before,html,rects,restored,popup})
 console.log('across',complete,html,restored===before)
 await page.close();await save()
}
