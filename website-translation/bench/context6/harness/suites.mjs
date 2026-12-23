import {docs,page as prose,header} from './fixtures.mjs'
import fs from 'node:fs'
const observe=()=>{
 const norm=s=>s.replace(/\s+/g,' ').trim()
 const nodes=[...document.querySelectorAll('[data-k],[data-bench-id]')]
 const box=el=>{const {x,y,width,height}=el.getBoundingClientRect();return [x,y,width,height].map(Math.round)}
 const selector='.vlr-tr,sakutto-line'
 window.data=nodes.map(el=>{
   const r=el.getBoundingClientRect()
   return {k:el.dataset.k||el.dataset.benchId,orig:norm(el.textContent),prose:el.dataset.bench==='prose',visible:r.bottom>0&&r.top<innerHeight,initial:box(el),trace:[]}
 })
 const read=(el,i)=>{
  const d=data[i],line=el.querySelector(selector)
  const value=norm(line?.textContent||el.textContent)
  if(!line&&value===d.orig)return ''
  return value
 }
 window.snap=()=>{
  for(const [i,el] of nodes.entries()){
   const s=read(el,i), t=data[i].trace
   if((t.at(-1)?.[1]||'')!==s)t.push([Date.now(),s])
  }
 }
 window.final=()=>nodes.map((el,i)=>{
  const line=el.querySelector(selector)
  const rect=line?.getBoundingClientRect()
  const copy=el.cloneNode(true)
  copy.querySelectorAll(selector).forEach(n=>n.remove())
  const range=document.createRange()
  range.selectNodeContents(el)
  if(line&&line.parentElement===el)range.setEndBefore(line)
  const sr=range.getBoundingClientRect()
  const clipped=[]
  if(rect)for(let a=line.parentElement;a&&a!==document.body;a=a.parentElement){
    const b=a.getBoundingClientRect()
    if(/hidden|clip/.test(getComputedStyle(a).overflowY)&&(rect.bottom>b.bottom+1||rect.top<b.top-1))clipped.push(a.tagName)
  }
  return {...data[i],value:read(el,i),box:box(el),line:line&&box(line),source:norm(copy.textContent),
    gap:rect?Math.round(rect.top-sr.bottom):null,clipped,lines:el.querySelectorAll(selector).length,engine:el.getAttribute('data-sakutto-engine'),
    links:[...el.querySelectorAll('a,strong')].map(a=>[a.getAttribute('href'),a.innerText])}
 })
 new MutationObserver(window.snap).observe(document.body,{subtree:true,childList:true,characterData:true})
}
function timing(rows,start){
 for(const r of rows){
  const trace=r.trace.map(([t,x])=>[t-start,x])
  r.trace=trace
  const valid=/[\u3400-\u9fff]/u.test(r.value)&&!r.value.endsWith('…')&&r.value!==r.orig
  r.ms=valid?trace.at(-1)?.[0]??null:null
 }
 const first=rows.find(r=>r.prose&&r.visible)
 const done=list=>list.length&&list.every(r=>r.ms!=null)?Math.max(...list.map(r=>r.ms)):null
 return {coverage:rows.filter(r=>r.ms!=null).length,total:rows.length,preview:first?.trace.find(([,s])=>(s.match(/[\u3400-\u9fff]/gu)||[]).length>=4)?.[0],first:first?.ms,screen:done(rows.filter(r=>r.visible)),body:done(rows.filter(r=>r.prose)),full:done(rows)}
}
export async function run({report,open,wait,suite,vl,api,worker,save,out}){
 const shots=process.env.SHOTS
 async function doc(name,html=docs[name],width=1140,{cache=false,busy=false}={}){
  const {page:p,command}=await open(html,width,name.startsWith('blind-')?2600:790)
  const shot=async label=>{if(shots)await p.screenshot({path:out.replace('.json','-'+label+'.png'),fullPage:label.includes('layout')})}
  const baseline=()=>p.evaluate(()=>[...document.querySelectorAll('[data-k],[data-bench-id]')].map(e=>e.innerHTML))
  const original=await baseline()
  for(const cycle of cache?[name,name+'Cache']:[name]){
   await p.evaluate(observe)
   const start=Date.now(), job={name:cycle,start}
   report.pages.push(job)
   job.initial=await command('start',{mode:'bilingual'})
   if(busy){
    await wait(85)
    await p.evaluate(()=>{const sel=getSelection(),r=document.createRange(),node=document.querySelector('#sel em').firstChild;r.selectNodeContents(node);sel.removeAllRanges();sel.addRange(r)})
    job.click=Date.now()
    await command('select')
   }
   let state,lastScroll=0,last=0,quiet=0
   const timeout=name==='long'||name.startsWith('blind-')?195000:cycle==='cold'?95000:45000
   for(;Date.now()-start<timeout;){
    await wait(145)
    state=await command('state')
    const {n,ok,scroll,atEnd,sel}=await p.evaluate(()=>{
     const n=data.length,filled=data.filter(d=>d.trace.at(-1)?.[1]&&!d.trace.at(-1)[1].endsWith('…')).length
     return {n,ok:filled,scroll:scrollY,atEnd:innerHeight+scrollY>=document.documentElement.scrollHeight-3,sel:document.querySelector('#sel em')?.textContent}
    })
    if(busy&&!job.selected&&/[一-鿿]/.test(sel))job.selected=[Date.now()-job.click,sel]
    const ready=state?.active&&state.done>=state.total&&state.total>0&&!state.pending
    if(ok===last)quiet++;else quiet=0
    last=ok
    if(ready&&quiet>=2||ok===n&&quiet>=3&&!state.pending)break
    if(name==='long'&&!atEnd&&Date.now()-lastScroll>=1000&&Date.now()-start>1400){
      await p.evaluate(()=>scrollBy(0,innerHeight*0.65));lastScroll=Date.now()
    }
    if(quiet>32&&ok>0&&!state?.pending&&name!=='long')break
    if(quiet>72&&ok>0&&!state?.pending)break
   }
   if(suite==='geometry' && process.env.STABLE_LAYOUT==='1') {await wait(2300);state=await command('state')}
   job.state=state
   job.rows=await p.evaluate(()=>window.final())
   if(suite==='blind3'){
    const verbatim=await p.evaluate(()=>[...document.querySelectorAll('[data-k],[data-bench-id]')].map(el=>{
     const tr=el.querySelector('.vlr-tr,sakutto-line')
     return (tr||el).textContent
    }))
    if(verbatim.length!==job.rows.length)throw Error('Unexpected number of DOM elements')
    job.rows.forEach((r,i)=>{r.verbatim=r.value?verbatim[i]:''})
   }
   job.metrics=timing(job.rows,start)
   job.overflow=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth,document.querySelector('textarea')?.value])
   console.log(cycle,job.metrics,job.selected||'',job.rows.filter(r=>r.ms==null).map(r=>r.k))
   if(name==='layout'||name==='en'&&cycle===name)await shot(name+width)
   if(name==='layout'){
    // Record glyph ranges after completion. A negative vertical gap can
    // denote horizontal adjacency when both phrases share a single line.
    const labelBoxes=()=>p.evaluate(()=>[...document.querySelectorAll('[data-k]')].map(el=>{
     const line=el.querySelector('.vlr-tr,sakutto-line')
     if(!line)return {k:el.dataset.k,parallel:false}
     const r=document.createRange()
     r.selectNodeContents(el);r.setEndBefore(line)
     const boxes=[...r.getClientRects()].filter(b=>b.width>0&&b.height>0)
     const orig=r.getBoundingClientRect()
     r.selectNodeContents(line)
     const text=r.getBoundingClientRect()
     const translated=[...r.getClientRects()].filter(b=>b.width>0&&b.height>0)
     const intersects=boxes.some(a=>translated.some(b=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1))
     const inline=Math.min(orig.bottom,text.bottom)-Math.max(orig.top,text.top)>1
     return {k:el.dataset.k,parallel:true,inline,orig:orig.toJSON(),text:text.toJSON(),intersects,
      size:getComputedStyle(el).fontSize,translatedSize:getComputedStyle(line).fontSize,
      gap:Math.round(inline?text.left-orig.right:text.top-orig.bottom),indent:Math.round(text.left-orig.left)}
    }))
    if(process.env.VL_REAL_LAYOUT==='1')job.positions=await labelBoxes()
    if(process.env.VL_GEOMETRY==='1'&&vl){
     const {density}=await import('./density.mjs')
     try{job.density=await density(p,width,out)}catch(e){job.densityError=String(e.stack);console.error(e)}
    }
    await command(vl?'mode':'swap',{mode:'replace'})
    await wait(400)
    for(let i=0;i<65;i++){const s=await command('state');if(s.done>=s.total&&!s.pending)break;await wait(190)}
    if(suite==='geometry' && process.env.STABLE_LAYOUT==='1')await wait(2300)
    job.replaced=await p.evaluate(()=>window.final())
    if(process.env.VL_REAL_LAYOUT==='1')job.afterPositions=await labelBoxes()
    await shot('replace'+width)
   }
   await command('restore'); await wait(250)
   const restored=await baseline()
   job.diff=original.flatMap((s,i)=>s===restored[i]?[]:[[i,s,restored[i]]])
   await save()
  }
  await p.close()
 }
 const extra=async()=>{const {extras}=await import('./additional.mjs');await extraWrapper(extras)}
 const extraWrapper=extras=>extras({doc,open,worker,report,wait,vl,out,save,api})
 const scorePages=async()=>{
  const groups=JSON.parse(fs.readFileSync(process.env.BLIND_INPUT,'utf8'))
  const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  for(const [lang,n] of Object.entries(process.env.NAME_PACKET==='1'?{ja:12,en:2}:{ja:12,en:12,ko:2,es:2})){
   const lines=groups[lang]
   if(!Array.isArray(lines)||lines.length!==n||lines.some(s=>typeof s!=='string'||!s.trim()||s.length>1200))throw Error('Invalid blind set '+lang)
   await doc('blind-'+lang,prose(lang,lines.map(escape)))
  }
 }
 if(suite==='blind')return scorePages()
 if(suite==='headings'){
  const dev=['dev','extra'].flatMap(f=>JSON.parse(fs.readFileSync(process.env.D+'/bench/quality/'+f+'.json'))).filter(([lang])=>lang==='en')
  if(dev.length!==14||dev.some(([,title,text])=>/[<>&]/u.test(title+text)))throw Error('unexpected source')
  const html=header('en')+'<main><p data-bench="prose" data-k="lead">Here are excerpts from several announcements and stories published this week.</p>'+
    dev.map(([,title,text],i)=>'<h2 data-k="h'+i+'">'+title+'</h2><p data-bench="prose" data-k="p'+i+'">'+text+'</p>').join('')+'</main>'
  await doc('blind-heading',html)
  return
 }
 if(suite==='blind3'){
  const {articlePages}=await import('./quality/input.mjs')
  const articles=JSON.parse(fs.readFileSync(process.env.ARTICLE_INPUT,'utf8'))
  const mode=process.env.STUDY_SIX
  if(mode==='blind'){
    for(const {name,html} of articlePages(articles)) await doc(name,html)
    return
  }
  if(mode==='layout'){
    for (const width of [320,390,1140]) await doc('layout',docs.layout,width)
    const {across}=await import('./actions.mjs')
    await across({open,wait,report,save})
    return
  }
  await doc('cold')
  for(const {name,html} of articlePages(articles)) await doc(name,html)
  if(mode!=='dev') await doc('long')
  await doc('en',docs.en,1140,{cache:true})
  if(mode==='speed'){
   const {select}=await import('./actions.mjs')
   for(const busy of [false,true])await select({open,wait,report,save,vl,out},busy)
  }
  return
 }
 if(suite==='articles'){
  const books=JSON.parse(fs.readFileSync(process.env.ARTICLE_INPUT,'utf8'))
  if(books.length!==2||books.map(b=>b.lang).join()!=='en,ja')throw Error('Invalid article input')
  const escape=t=>t.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  let id=0
  for(const {title,lang,paras}of books){
   if(paras.length!==8||!title||paras.some(s=>typeof s!=='string'||!s.trim()))throw Error('Invalid article')
   const html=header(lang)+'<main><h1 data-k="h1">'+escape(title)+'</h1>'+paras.map(t=>'<p id="'+(++id)+'" data-k="'+id+'" data-bench="prose">'+escape(t)+'</p>').join('')+'</main>'
   await doc('blind-'+lang,html)
  }
  return
 }
 if(suite==='proof'||suite==='fallback'){
  await doc('cold')
  if(suite==='proof')await doc('long')
  else await doc('en')
  return
 }
 if(suite==='replay92'){
  const {sets}=await import('./holdout.mjs')
  for(const [lang,lines] of Object.entries(sets))await doc('hold-'+lang,prose(lang,lines))
  await scorePages()
  const {fresh}=await import('./fresh.mjs')
  for(const [lang,items] of Object.entries(fresh))await doc('fresh-'+lang,prose(lang,items.map(([source])=>source)))
 }
 if(suite==='regression'||suite==='replay92'){
  const set=JSON.parse(fs.readFileSync(process.env.D+'/bench/quotation-regression.json','utf8'))
  const old=JSON.parse(fs.readFileSync(process.env.D+'/bench/names-input.json','utf8'))
  for(const [name,lang,lines] of [['quotes','ja',set.ja],['names-ja','ja',old.ja],['names-en','en',old.en]])await doc(name,prose(lang,lines))
  return
 }
 if(suite==='geometry'){
  for(const w of [390,1140,320,768])await doc('layout',docs.layout,w)
  return
 }
 if(suite==='extras'){await doc('cold');return extra()}
 if(suite==='holdout'){const {sets}=await import('./holdout.mjs');for(const [lang,lines]of Object.entries(sets))await doc(lang,prose(lang,lines));return}
 await doc('cold')
 if(suite==='short')return
 if(suite==='across'){
  const {across}=await import('./actions.mjs')
  await across({open,wait,report,save})
  const {fresh}=await import('./fresh.mjs')
  for(const [lang,items] of Object.entries(fresh))await doc('fresh-'+lang,prose(lang,items.map(([source])=>source)))
  return
 }
 await doc('en',docs.en,1140,{cache:true})
 await doc('ja',docs.ja,1140,{cache:true})
 const {select}=await import("./actions.mjs");for(const busy of [false,true])await select({open,wait,report,save,vl,out},busy)
 if(suite!=='speed'){
  await doc('layout',docs.layout,390)
  await doc('layout')
 }
 if(['all','speed'].includes(suite))await doc('long')
 if(suite==='speed'&&process.env.PILOT_AUDIT){
  const {sets}=await import('./holdout.mjs')
  for(const [lang,lines] of Object.entries(sets))await doc('hold-'+lang,prose(lang,lines))
 }
 if(suite==='speed'&&process.env.VL_REPLAY_SET==='1'){
  await scorePages()
  const {fresh}=await import('./fresh.mjs')
  for(const [lang,items] of Object.entries(fresh))await doc('fresh-'+lang,prose(lang,items.map(([source])=>source)))
 }
 if(suite==='speed'&&(process.env.VL_GEOMETRY==='1'||process.env.VL_REAL_LAYOUT==='1')&&!process.env.FINAL_AUDIT){
  await doc('layout',docs.layout,390)
  await doc('layout')
 }
 if(suite==='speed'&&process.env.FINAL_AUDIT){
  await doc('layout',docs.layout,390)
  await doc('layout')
  const {across}=await import('./actions.mjs')
  await across({open,wait,report,save})
  await extra()
 }
 if(suite==='all'){
  try{await extra()}catch(e){report.extrasError=String(e.stack);console.error(e)}
 }
}
