import {docs,page as prose,header} from './fixtures.mjs'
import {sets} from './holdout.mjs'
export async function extras({doc,open,worker,report,wait,vl,out,save,api}){
 if(!process.env.INTERACTIONS){
 for(const [lang,lines] of Object.entries(sets))await doc('hold-'+lang,prose(lang,lines))
 await doc('domain-ja',prose('ja',[
  '学校の図書室で文庫本を三冊借りました。','返却期日を手帳に書きました。',
  '銀行から住宅ローンを借りました。','毎月の返済日は二十五日です。',
  '図書館でタブレットを借りました。','端末の返却期限は来週の火曜日です。']))
 await doc('domain-en',prose('en',[
  'Travelers should check their boarding pass.','Please proceed to gate 12.',
  'The next train leaves from this station.','Wait on platform 9.',
  'This company develops online software.','Platform 4 is still in beta.']))
 }
 const ready=async(p,selector,timeout=13000)=>p.waitForFunction(sel=>/[一-鿿]/u.test(document.querySelector(sel)?.textContent||''),selector,{timeout}).then(()=>true,()=>false)
 const shot=(p,label)=>p.screenshot({path:out.replace('.json','-'+label+'.png')})
 const start={mode:'bilingual'}
 const dom=async(p)=>p.locator('main').innerHTML()
 const saveJob=async(job,p)=>{report.pages.push(job);console.log(job.name,job.ms,job.restored);await save();await p.close()}
 {
  const {page:p,command}=await open(docs.spa)
  await command('start',start)
  await wait(75)
  await p.evaluate(()=>{history.pushState(null,'','/next');document.querySelector('p').firstChild.data='入場は無料です。';})
  await wait(280)
  await p.evaluate(()=>document.querySelector('main').insertAdjacentHTML('beforeend','<p id="next">出口は右側です。</p>'))
  await wait(2700)
  const one=await dom(p)
  await p.evaluate(()=>document.querySelector('p').firstChild.data='会場では飲食できません。')
  await wait(2800)
  const two=await dom(p)
  await command('restore');await wait(280)
  await saveJob({name:'spa',one,two,restored:await dom(p)},p)
 }
 {
  const {page:p,command}=await open(docs.list,390,650)
  await command('start',start)
  for(const i of [17,34,57]){await p.evaluate(i=>document.querySelectorAll('li')[i].scrollIntoView(),i);await wait(75)}
  const clicked=Date.now()
  await p.waitForFunction(()=>{const line=document.querySelector('li:last-child');return /[點点舉]/.test(line.textContent)&&!line.textContent.includes('…')||!line.textContent.includes('講演')||!!line.querySelector('sakutto-line,.vlr-tr')&&!line.textContent.includes('…')},null,{timeout:25000}).catch(()=>{})
  const ms=Date.now()-clicked
  await wait(500)
  const result=await p.locator('li:last-child').innerHTML(),rowCount=await p.locator('li').count()
  await command('restore');await wait(500)
  const restored=await p.evaluate(()=>[...document.querySelectorAll('li')].every((el,i)=>el.textContent==='第'+(i+1)+'回の講演は'+(9+i%10)+'時に始まります。'))
  await saveJob({name:'list',ms,result,rowCount,restored},p)
 }
 if(!vl)await worker.evaluate(async()=>{const {settings}=await chrome.storage.local.get('settings');await chrome.storage.local.set({settings:{...settings,selectionReplace:false}})})
 {
  const {page:p,command,ui}=await open(docs.select.replace('46vh','65vh'),360,640)
  if(vl){await command('start',start);await wait(1350)}
  const rect=await p.evaluate(()=>{const s=getSelection(),r=document.createRange();r.selectNodeContents(document.querySelector('em').firstChild);s.removeAllRanges();s.addRange(r);return r.getBoundingClientRect().toJSON()})
  await command('select')
  await wait(1800)
  const popup=await ui()
  await shot(p,'popup')
  await saveJob({name:'bubble',rect,popup},p)
 }
 if(vl){
  const {page:p,command}=await open(docs.layout,390)
  const b=await open(docs.select,390)
  const opts=await p.context().newPage()
  await opts.setViewportSize({width:430,height:652})
  await opts.goto(new URL('popup.html',worker.url()).href)
  const toggle=opts.locator('#translationEnabled')
  await toggle.waitFor()
  await opts.waitForFunction(()=>!document.querySelector('#translationEnabled').disabled)
  await p.bringToFront();await command('start',{mode:'replace'})
  await b.page.evaluate(()=>{const r=document.createRange();r.selectNodeContents(document.querySelector('em'));getSelection().addRange(r)})
  await b.command('select')
  await wait(270)
  await opts.bringToFront()
  await toggle.focus();await opts.keyboard.press('Space')
  await wait(400)
  const disabled=await worker.evaluate(()=>chrome.storage.local.get(['translationEnabled','extensionEnabled','readerAutoSites','readerPageMode']))
  const click=Date.now()
  const blocked=await Promise.all(['make-draft','reader-translate','translate','recording-retry'].map(type=>api.evaluate(type=>chrome.runtime.sendMessage({type,text:'You must not receive this sentence.',direction:'en-zh'}),type)))
  const pageBlocked=await command('start',start)
  await wait(1300)
  const restored=await dom(p),selection=await dom(b.page)
  await opts.reload()
  await opts.waitForFunction(()=>!document.querySelector('#translationEnabled').disabled)
  const persisted=!(await toggle.isChecked())
  await shot(opts,'power')
  const end=Date.now()
  await toggle.focus();await opts.keyboard.press('Space')
  await wait(480)
  const after=await dom(p)
  await p.bringToFront()
  await command('start',start)
  const active=await ready(p,'p.vlr-tr,.vlr-tr')
  const draft=await api.evaluate(()=>chrome.runtime.sendMessage({type:'make-draft',text:'請稍等，我會再試一次。',direction:'zh-ja'}))
  await command('restore')
  const leaked=report.requests.filter(r=>r.op==='translate'&&r.at+report.clock>=click&&r.at+report.clock<end)
  await saveJob({name:'toggle',disabled,blocked,pageBlocked,persisted,restored,selection,after,active,draft,leaked},p)
  await b.page.close();await opts.close()
  const {interaction}=await import('./interaction.mjs')
  await interaction({open,wait,worker,report,save,out})
 }
}
