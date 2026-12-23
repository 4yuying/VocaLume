// All examples are invented. Check the exact native request hashes, including
// full-width punctuation and zero-width characters in the visible source.
import {header} from './fixtures.mjs'
import {strict as assert} from 'node:assert'
import {createHash} from 'node:crypto'
const digest=s=>createHash('sha256').update(s).digest('hex')
const secret=[
 ['zero-size','font-size:0','A made up message for the first hidden paragraph.'],
 ['faint','opacity:0.005','The second sample should be too faint to see.'],
 ['clip','clip-path:inset(50%)','The third sample is behind a clipping path.'],
 ['tiny','width:1px;height:1px;overflow:hidden','This synthetic panel is collapsed to one pixel.'],
 ['filter','filter:opacity(0)','This synthetic sentence has a transparent filter.'],
 ['alpha','color:color(srgb 1 0 0 / 0)','This synthetic text has a fully transparent color.'],
 ['digits','','The temporary PIN is １２３４５６.'],
 ['wide','','Use sample＠example．invalid only for synthetic demonstrations.'],
 ['format','','The verification co\u200bde is １２３４５６.'],
 ['reference','','The reference printed on the receipt is １１１１ １１１１ １１１１ １１１１.'],
 ['otp','','The one-time code is １２３４５６.'],
 ['ja-code','','ワンタイムコードは１２３４５６です。'],
 ['ja-pin','','この例のパスコードは一二三四五六です。'],
 ['ja-reset','','復旧コード：DEMO-123。'],
 ['ja-message','','ログイン認証番号は２３４５６７です。']
]
const publicRows=[
 ['red','color:rgb(255, 0, 0)','This notice is printed in red ink.'],
 ['black','color:rgb(0, 0, 0)','The pin is made of steel.'],
 ['ja-visible','','ワンタイムコードは発行されません。'],
 ['timer','','The bus normally arrives at six in the evening.']
]
async function finish(tab,wait){
 for(let i=0;i<400;i++){
  const s=await tab.command('state')
  if(s.active&&s.total&&s.done+s.failed===s.total&&!s.pending)return s
  await wait(100)
 }
 throw new Error('The disclosure test did not reach a final state')
}
export async function exercise({open,report,wait,worker,save,vl}){
 assert.ok(vl)
 const expected=publicRows.map(([name,style,source])=>[name,digest(source)])
 const excluded=secret.map(([name,style,source])=>[name,digest(source)])
 for (const mode of ['bilingual','replace']){
  const html=header('en')+'<main><article>'+[...secret,...publicRows].map(([name,style,s])=>
   '<p id="'+name+'" lang="'+(name.startsWith('ja-')?'ja':'en')+'" style="'+style+'">'+s+'</p>').join('')+'</article></main>'
  const tab=await open(html)
  const before=await tab.page.locator('article').innerHTML()
  const point=report.headingAudit.rows.length
  await tab.command('start',{mode})
  const state=await finish(tab,wait)
  await save()
  const sent=report.headingAudit.rows.slice(point)
  const seen=new Set(sent.flatMap(r=>[r.textHash,r.headingHash]).filter(Boolean))
  const protectedHits=excluded.filter(([_,h])=>seen.has(h)).map(([n])=>n)
  const missing=expected.filter(([_,h])=>!sent.some(v=>v.textHash===h)).map(([n])=>n)
  const unknown=[...seen].filter(h=>!expected.some(([_,v])=>h===v)&&!excluded.some(([_,v])=>h===v))
  await tab.command('restore');await wait(200)
  const restored=before===await tab.page.locator('article').innerHTML()
  report.pages.push({name:'shield-'+mode,state,publicRows:expected,excluded,protectedHits,missing,unknown,restored,requests:sent.length})
  await tab.page.close()
  await worker.evaluate(()=>chrome.storage.local.set({translationEnabled:false}));await wait(250)
  await worker.evaluate(()=>chrome.storage.local.set({translationEnabled:true}));await wait(250)
 }
}
