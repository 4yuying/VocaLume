import {header,page as prose} from './fixtures.mjs'
import assert from 'node:assert/strict'
export async function run({open,report,wait,save,worker,api,out}){
 const test=async(name,html,mode='bilingual',width=390)=>{
  const {page,command}=await open(html,width,710)
  const before=await page.locator('main').innerHTML()
  const job={name};report.pages.push(job)
  await command('start',{mode})
  let s
  for(let i=0;i<650;i++){
   await wait(200);s=await command('state')
   if(s.active&&s.total&&s.done+s.failed===s.total&&!s.pending)break
  }
  await wait(160)
  job.state=s
  job.html=await page.locator('main').innerHTML()
  job.result=await page.evaluate(()=>[...document.querySelectorAll('main p,main li,main h1,main figcaption')].map(el=>el.querySelector('.vlr-tr')?.textContent??el.textContent))
  job.extent=await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth])
  await command('restore')
  await wait(300)
  job.restored=before===await page.locator('main').innerHTML()
  job.left=await page.locator('vocalume-reader-ui,.vlr-tr,[data-vlr-block],[data-vlr-seg]').count()
  console.log(name,s,job.restored,job.left,job.result)
  await save();await page.close()
 }
 await test('english',prose('en',['The branch will reopen next Tuesday at ten.','You must not park in the loading area.']))
 await test('equipment',prose('ja',['図書館でタブレットを借りました。','端末の返却期限は来週の火曜日です。','公園で自転車を借りました。','自転車の返却期日は八月三日です。','銀行からローンを借りました。','返済日は毎月の十日です。']))
 await test('charts',header('en')+'<main><figure><figcaption>Visitors by quarter. The upper band is wider than the lower one.</figcaption></figure><figure><figcaption>The shaded band follows the median.</figcaption></figure><figure><figcaption>The jazz band will perform on the main stage this evening.</figcaption></figure><figure><figcaption>The narrow radio band is plotted below.</figcaption></figure></main>')
 await test('inline',header('en')+'<main><p>See the <a href="#route">northbound map</a> and <strong>check the time</strong>.</p><p>Keep <span translate="no">XL-37</span> dry.</p><textarea>My draft</textarea></main>','replace')
 const inline=report.pages.find(job=>job.name==='inline')
 assert.ok(inline.result[1].includes('XL-37')&&!inline.result[1].endsWith('XL-37')&&!report.requests.some(job=>job.text?.includes('XL-37')))
 assert.ok(inline.html.includes('<a href="#route">')&&inline.html.includes('<strong>')&&inline.html.includes('<textarea>My draft</textarea>'))
 await worker.evaluate(()=>chrome.storage.local.set({readerGlossary:{global:[{source:'青葉館',target:'青葉會館'}]}}))
 await test('custom',prose('ja',['青葉館では毎週水曜日に映画を上映します。','予約がなくても青葉館に入れます。']))
 await worker.evaluate(()=>chrome.storage.local.set({translationEnabled:false}))
 await wait(150)
 report.off=await api.evaluate(()=>chrome.runtime.sendMessage({type:'reader-translate',text:'A blocked request.',direction:'en-zh'}))
 await worker.evaluate(()=>chrome.storage.local.set({translationEnabled:true}))
 await wait(200)
 await test('back',prose('en',['The first bus stops near the ticket office.']))
 assert.equal(report.off.error,'TRANSLATION_DISABLED')
 assert.ok(report.pages.every(j=>j.restored&&j.left===0&&j.extent[0]===j.extent[1]&&j.state.failed===0&&j.state.total===j.state.done))
 assert.ok(!report.requests.some(j=>j.text==='A blocked request.'))
 const {across}=await import('./actions.mjs')
 await across({open,wait,report,save})
 const cross=report.pages.at(-1)
 assert.ok(cross.complete&&cross.before===cross.restored)
 const {interaction}=await import('./interaction.mjs')
 await interaction({open,report,wait,save,worker,out})
}
