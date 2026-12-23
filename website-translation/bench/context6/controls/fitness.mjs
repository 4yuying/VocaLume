import {docs,header} from './fixtures.mjs'
import {strict as assert} from 'node:assert'
import {createHash} from 'node:crypto'
const hash=x=>createHash('sha256').update(x).digest('hex')
const final=async tab=> {
  for (let i=0;i<400;i++){
    const status=await tab.command('state')
    if(status.active&&status.total&&status.done+status.failed===status.total&&!status.pending)return status
    await new Promise(r=>setTimeout(r,100))
  }
  throw Error('page not complete')
}
export async function exercise({open,report,wait,worker,save,out,api,vl}){
  assert.ok(vl)
  const opts={open,report,wait,worker,save,out,api}
  if(process.env.STUDY_SIX==='compat'){
    const {run}=await import('./compat.mjs')
    await run(opts)
    const fields=report.pages.find(x=>x.name==='input')
    assert.ok(fields&&fields.edited==='我已修改原稿，請保留這段。'&&fields.disabled==='我保留自己的訊息。'&&fields.left===0)
    assert.match(fields.draft,/[ぁ-ヿ]/u)
    assert.ok(fields.resumed>0&&fields.newChat.some(t=>t.includes('等')))
    assert.notEqual(report.off.ok,true)
    const term=report.pages.find(x=>x.name==='custom')
    assert.ok(term.result.every(t=>t.includes('青葉會館')))
    return
  }
  if(process.env.STUDY_SIX==='interrupt'){
    const {run}=await import('./direct-check.mjs')
    await run({...opts,suite:'interrupt'})
    assert.ok(report.shared&&report.noReplay&&report.offSame.every(Boolean))
    return
  }
  if(process.env.STUDY_SIX==='private'){
    const previous='週末には庭園の奥で小さな展示会が開かれる予定です。'
    const target='この展示会には近所の子どもたちが作った作品が並びます。'
    const placeholder='Never send the synthetic text entered in this field.'
    const other='職員が案内する別の建物には、ゆったり休める場所もある。'
    const fillers=['午後は中庭で絵を描くこともできます。','小さな橋を渡れば駅に戻ることができます。','この場所は秋になると特ににぎわいます。','木の下には新しいベンチがあります。','朝は東の入口だけが開いています。','雨が降っても催しを中止する予定はありません。']
    for(const kind of ['allowed','hidden','private','editor','form','other-article','prior-route','sensitive','covered','chat','other-tab','glossary']){
      const attr=kind==='hidden'?' hidden':kind==='private'?' data-private':kind==='editor'?' contenteditable=true':kind==='covered'?' style="opacity:0"':''
      const prior=kind==='sensitive'?'口座の名義と暗証番号を記録するのはやめてください。':previous
      const html=header('ja')+'<main><article'+(kind==='chat'?' role="log"':'')+'><h1>庭園の催しについて</h1><p id=before'+attr+'>'+prior+'</p>'+
        (kind==='other-article'?'</article><article>':'')+
        '<p id=after>'+target+'</p>'+fillers.map(s=>'<p>'+s+'</p>').join('')+
        (kind==='form'?'<textarea>'+placeholder+'</textarea>':'')+'</article></main>'
      if(kind==='glossary')await worker.evaluate(()=>chrome.storage.local.set({readerGlossary:{global:[{source:'美術館',target:'美術館'}]}}))
      const tab=await open(html,1140,1300)
      const otherTab=kind==='other-tab'?await open(html.replace(previous,other),1140,1300):null
      if(otherTab)await tab.page.bringToFront()
      if(kind==='prior-route')await tab.page.evaluate(()=>history.pushState({},'','/private/message'))
      await save()
      const begin=report.headingAudit.rows.length
      await tab.command('start',{mode:'bilingual'})
      const state=await final(tab)
      await save()
      const lines=report.headingAudit.rows.slice(begin)
      const row=lines.find(l=>l.textHash===hash(target))
      assert.ok(row,kind+' probe not dispatched')
      const proof={name:kind,heading:row.headingHash,requests:lines.length,state,excluded:!lines.some(l=>l.headingHash===hash(placeholder)||l.textHash===hash(placeholder)||l.headingHash===hash(other))}
      report.pages.push(proof)
      assert.equal(row.headingHash,kind==='allowed'||kind==='other-tab'?hash(prior):null,kind)
      assert.ok(proof.excluded)
      if(['hidden','private','editor','sensitive','covered'].includes(kind))assert.ok(!lines.some(l=>l.textHash===hash(prior)||l.headingHash===hash(prior)),kind)
      if(otherTab){
        await otherTab.page.bringToFront()
        const split=report.headingAudit.rows.length
        await otherTab.command('start',{mode:'bilingual'})
        const next=await final(otherTab)
        await save()
        const seen=report.headingAudit.rows.slice(split)
        const peer=seen.find(l=>l.textHash===hash(target))
        assert.ok(peer,'other tab with identical target must keep a separate context')
        assert.equal(peer.headingHash,hash(other))
        assert.ok(!seen.some(l=>l.headingHash===hash(prior)||l.textHash===hash(prior)))
        report.pages.push({name:'other-context',state:next,heading:peer.headingHash,requests:seen.length,excluded:true})
        await otherTab.command('restore')
      }
      await tab.command('restore')
      await tab.page.close()
      if(otherTab)await otherTab.page.close()
      if(kind==='glossary')await worker.evaluate(()=>chrome.storage.local.set({readerGlossary:{global:[]}}))
      console.log(kind,'ok')
    }
    for(const mode of ['bilingual','replace']){
      const secret='この行は合成した検証用の秘密の文章であり読まないでください。'
      const password='The verification code is 504721.'
      const prefix='本日の確認事項です。'
      const fragment='<p style="opacity:0">'+secret+'</p><p data-sensitive>'+secret+'</p><p aria-hidden=true>'+secret+'</p>'+
        '<p>'+prefix+'<span style="display:none">'+secret+'</span></p><p>'+prefix+'<em data-private>'+secret+'</em></p>'+
        '<p style="color:transparent">'+secret+'</p><p>'+password+'</p><p><input value="'+placeholder+'">'+secret+'</p>'
      const publicText=mode==='bilingual'?'今日は山道を歩いて川まで行きます。':'明日は川から坂を登って森に入ります。'
      const tab=await open(header('ja')+'<main><article>'+fragment+'<p id="usable">'+publicText+'</p></article></main>')
      const before=await tab.page.locator('main').innerHTML()
      const split=report.headingAudit.rows.length
      await tab.command('start',{mode})
      const state=await final(tab)
      await save()
      const seen=report.headingAudit.rows.slice(split)
      assert.equal(state.failed,0)
      assert.equal(state.done,1)
      assert.ok(seen.length>0&&seen.every(l=>l.textHash===hash(publicText)&&!l.headingHash),mode+' unexpected private payload')
      await tab.command('restore');await wait(200)
      assert.equal(before,await tab.page.locator('main').innerHTML())
      report.pages.push({name:'private-'+mode,state,excluded:true,requests:seen.length,restored:true})
      await tab.page.close()
    }
    return
  }
  if(process.env.STUDY_SIX==='scroll'){
    const tab=await open(docs.list,390,690)
    const html=await tab.page.locator('main').innerHTML()
    await tab.command('start',{mode:'bilingual'})
    await tab.page.waitForFunction(()=>document.querySelector('li .vlr-tr')?.textContent)
    for(const part of [1,.15,.72,.48,0,1]){
      await tab.page.evaluate(v=>scrollTo(0,document.documentElement.scrollHeight*v),part);await wait(110)
    }
    for(const part of [0,.2,.4,.6,.8,1]){
      await tab.page.evaluate(v=>scrollTo(0,document.documentElement.scrollHeight*v),part);await wait(210)
    }
    const status=await final(tab)
    await wait(240)
    const values=await tab.page.evaluate(()=>[...document.querySelectorAll('li')].map(n=>({id:n.dataset.k,count:n.querySelectorAll('.vlr-tr').length,translation:n.querySelector('.vlr-tr')?.textContent})))
    await tab.command('restore')
    await wait(360)
    const restored=html===await tab.page.locator('main').innerHTML()
    report.pages.push({name:'scroll',values,status,restored})
    assert.equal(values.length,58);assert.equal(status.failed,0)
    assert.ok(restored&&values.every(x=>x.count===1&&/[一-龯]/u.test(x.translation)&&!x.translation.endsWith('…')))
    await tab.page.close()
    const dyn=await open(docs.spa,320,690)
    await dyn.command('start',{mode:'bilingual'});await final(dyn)
    const newText='明日の列車は午後から運転を再開する予定です。'
    await dyn.page.evaluate(s=>document.querySelector('main p').textContent=s,newText)
    await dyn.page.waitForFunction(()=>/列車|火車/.test(document.querySelector('main p .vlr-tr')?.textContent||''))
    const state=await final(dyn)
    const display=await dyn.page.locator('main p .vlr-tr').allTextContents()
    await dyn.command('restore');await wait(350)
    const original=await dyn.page.locator('main p').textContent()
    assert.ok(original===newText&&display.length===1&&!display[0].includes('…'))
    report.pages.push({name:'dynamic',display,original,state})
    await dyn.page.close()
    return
  }
  throw Error('Unknown study')
}
