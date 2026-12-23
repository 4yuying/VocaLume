import {header} from './fixtures.mjs'
import {strict as assert} from 'node:assert'
import {createHash} from 'node:crypto'

const hash=x=>createHash('sha256').update(x).digest('hex')
const firstEn='The public garden will reopen at noon after the inspection on Monday.'
const firstJa='点検が終わったら、午後から庭園に入れるようになります。'
const filler=['The small gate will stay closed until Tuesday morning.',
  'Please leave enough time to return the borrowed equipment.',
  'There is a shelter at the top of the hill.',
  'The next walk starts at the old station.',
  'Staff have already moved the tables inside.',
  'You can download the map before leaving home.',
  'Each ticket is valid for two days.']
const fillersJa=['西の門は火曜日まで閉まっています。','貸し出した道具は夕方までにお返しください。','丘の上には小さな休憩所があります。','次の見学会は旧駅舎から出発します。','係員は机をすでに屋内に運びました。','出発の前に地図を保存できます。','この券は二日間使えます。']
async function until(tab,test,msg) {
  const limit=Date.now()+40000
  let s
  while(Date.now()<limit) {
    s=await tab.command('state')
    if(s?.active && s.done+s.failed>s.total)throw Error(msg+' stale counter '+JSON.stringify(s))
    if (test(s))return s
    await new Promise(r=>setTimeout(r,70))
  }
  throw Error(msg+' '+JSON.stringify(s))
}
export async function exercise({report,open,wait,worker,save,vl}){
  assert.ok(vl)
  const cases=['recover','delayed','japanese','deny','double','guard-hidden','guard-private','guard-editor',
    'guard-form','guard-change','guard-route','guard-restore','guard-disabled','guard-background',
    'guard-detach','guard-covered','guard-glossary','inflight','numbered']
  const locations=['public','community','nearby','neighbourhood','new','small','large','shaded','east','west','south','central','city','botanical','hilltop','waterfront','school','main']
  for(const [i,name] of cases.entries()){
    const ja=name==='japanese',lead=ja?firstJa:name==='numbered'?firstEn.replace('Monday','Monday, December 1'):firstEn.replace('public',locations[i])
    const html=header(ja?'ja':'en').replace('<body>','<body data-scenario="'+name+'">')+
       '<main><article><h1>'+(ja?'庭園利用のお願い':'Garden opening times')+'</h1><p id=probe>'+lead+'</p>'+
       (ja?fillersJa:filler).map(t=>'<p>'+t+'</p>').join('')+'</article></main>'
    const tab=await open(html,1140,1100)
    const {page,command}=tab
    await save()
    const before=report.headingAudit.rows.length
    await command('start',{mode:'bilingual'})
    await page.waitForFunction(()=>document.body.dataset.missed==='yes',null,{timeout:7000})
    let second
    if(name.startsWith('guard-')){
      const change=name.slice(6)
      if(change==='restore')await command('restore')
      if(change==='background'){
        const initial=await worker.evaluate(async()=>(await chrome.tabs.query({active:true,url:'https://example.invalid/*'}))[0].id)
        second=await worker.evaluate(async initial=>{
          const old=await chrome.tabs.get(initial)
          const other=await chrome.tabs.create({windowId:old.windowId,url:'about:blank',active:true})
          return {id:other.id,changed:!(await chrome.tabs.get(initial)).active}
        },initial)
        assert.ok(second.changed,'test must actually change active tab')
      }
      if(change==='glossary'){
        await worker.evaluate(()=>chrome.storage.local.set({readerGlossary:{global:[{source:'garden',target:'庭院'}]}}))
        await wait(250)
      }
      if(change==='disabled'){
        await worker.evaluate(()=>chrome.storage.local.set({extensionEnabled:false}))
        await until(tab,s=>!s.active,name)
      }
      await page.evaluate(change=>{
        const p=document.getElementById('probe')
        if(change==='hidden')p.hidden=true
        if(change==='editor')p.contentEditable='true'
        if(change==='private')p.dataset.private='yes'
        if(change==='form')p.append(document.createElement('input'))
        if(change==='covered')p.style.opacity='0'
        if(change==='route')history.pushState({},'','/other')
        if(change==='change')p.firstChild.nodeValue='The garden has a new name.'
        if(change==='detach')p.remove()
        document.body.dataset.release='yes'
      },change)
    }
    if(name==='inflight'){
      await page.waitForFunction(()=>document.body.dataset.retries==='1',null,{timeout:40000})
      await command('restore')
      await page.evaluate(()=>{document.body.dataset.release='yes'})
      await wait(500)
    }
    const interrupted=['guard-restore','guard-disabled','inflight'].includes(name)
    await until(tab,s=>interrupted?!s.active:s.total>0&&s.done+s.failed===s.total&&!s.pending,name)
    await wait(210)
    const status=await until(tab,s=>interrupted?!s.active:s.total>0&&s.done+s.failed===s.total&&!s.pending,name)
    await save()
    const proof=await page.evaluate(()=>({
      retries:Number(document.body.dataset.retries||0),
      count:document.querySelectorAll('#probe > .vlr-tr').length,
      value:document.querySelector('#probe > .vlr-tr')?.textContent||'',
      visible:document.visibilityState
    }))
    const requests=report.headingAudit.rows.slice(before).filter(x=>x.textHash===hash(lead))
    report.pages.push({name,status,proof,requests:requests.length})
    await save()
    const success=['recover','delayed','japanese'].includes(name)
    assert.equal(proof.retries,success||['double','inflight'].includes(name)?1:0,name)
    if(success){
      assert.ok(proof.value&&proof.value!==lead&&proof.count===1,name)
      assert.equal(status.failed,0,name)
      assert.equal(status.done,status.total,name)
      assert.equal(requests.length,1,name)
    }else if(!['guard-change','guard-glossary'].includes(name)){
      assert.equal(proof.count,0,name)
      if(name!=='guard-route')assert.equal(requests.length,0,name)
    }
    if(['deny','double'].includes(name))assert.equal(status.failed,1,name)
    if(second)await worker.evaluate(id=>chrome.tabs.remove(id),second.id)
    if(!interrupted)await command('restore')
    assert.equal(await page.locator('.vlr-tr').count(),0,name)
    await page.close()
    if(name==='guard-disabled')await worker.evaluate(()=>chrome.storage.local.set({extensionEnabled:true}))
    if(name==='guard-glossary')await worker.evaluate(()=>chrome.storage.local.remove('readerGlossary'))
  }
}
