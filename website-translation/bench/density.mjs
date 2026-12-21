// DOM-only diagnostic after the real 13 translations, never part of the timing.
import assert from 'node:assert/strict'
const spacing=`
[data-vlr-block] > .vlr-tr[data-vlr] {
  margin-block: .14em 0 !important;
}`
// Short labels only. Keep body paragraphs, input and interaction styles untouched.
const compact=`
:is(header a, nav a, aside p, h1, h2, h3, th, td, [role="heading"], [role="log"] > div)[data-vlr-block]:not([data-vlr-wrap]) > .vlr-tr[data-vlr] {
  display: inline-block !important;
  vertical-align: baseline !important;
  box-sizing: border-box !important;
  max-inline-size: 100% !important;
  margin: 0 !important;
  padding-inline-start: .65em !important;
  text-align: start !important;
}`
export async function density(p,width,out){
 const capture=async()=>p.evaluate(()=>{
  const rect=r=>[r.x,r.y,r.width,r.height].map(Math.round)
  const rows=window.final().map((r,i)=>{
   const node=document.querySelectorAll('[data-k]')[i], tr=node.querySelector('.vlr-tr')
   const range=document.createRange()
   range.selectNodeContents(node)
   range.setEndBefore(tr)
   const source=range.getBoundingClientRect()
   const sourceLines=[...range.getClientRects()].filter(b=>b.width>1&&b.height>1)
   range.selectNodeContents(tr)
   if(range.toString().trim()!==r.value)throw Error('Range text mismatch on '+r.k)
   const dest=range.getBoundingClientRect()
   const glyphs=document.createRange()
   glyphs.selectNodeContents(tr.querySelector('[data-vlr-phrase]')||tr)
   const glyphLines=new Set([...glyphs.getClientRects()].filter(r=>r.width>0).map(r=>Math.round(r.y))).size
   const font=getComputedStyle(tr)
   const x=dest.left-source.right, y=dest.top-source.bottom
   return {id:r.k,glyphLines,box:r.box,source:rect(source),dest:rect(dest),sourceSize:getComputedStyle(node).fontSize,size:font.fontSize,
    leading:font.lineHeight,space:font.marginTop,delta:r.box[1]-r.initial[1],value:r.value,
    horizontalGap:Math.round(x),verticalGap:Math.round(y),overlap:sourceLines.some(b=>b.left<dest.right-.5&&b.right>dest.left+.5&&b.bottom>dest.top+.5&&b.top<dest.bottom-.5),
    clipped:r.clipped,lines:r.lines}
  })
  return {rows,width:document.documentElement.scrollWidth,viewport:innerWidth,shift:rows.at(-1).delta}
 })
 const results={}
 if(process.env.REVISION){
  const inspect=async()=>{
   const info=await capture()
   info.alerts=info.rows.filter(r=>r.clipped.length||r.lines!==1||r.overlap||r.dest[0]<0||r.dest[0]+r.dest[2]>width+1).map(r=>r.id)
   if(info.width>width)info.alerts.push('width')
   info.fontMismatches=info.rows.filter(r=>r.sourceSize!==r.size).map(r=>r.id)
   info.labels=await p.evaluate(()=>[...document.querySelectorAll('[data-vlr-label]')].map(el=>el.closest('[data-k]').dataset.k))
   return info
  }
  results.base=await inspect()
  if(process.env.OPTIONAL_LAYOUT){
   results.base.toolbar=await p.evaluate(()=>{
    const host=document.querySelector('vocalume-reader-ui'),header=document.querySelector('header')
    const area=host.getBoundingClientRect(),head=header.getBoundingClientRect()
    const sheet=document.createElement('style')
    sheet.textContent='header{position:sticky;top:0;z-index:2}'
    document.head.append(sheet)
    const nav=header.querySelector('a');nav.focus()
    const overlap=area.bottom-header.getBoundingClientRect().top
    const active=document.activeElement===nav
    sheet.remove()
    return {height:area.height,top:area.top,bottom:area.bottom,header:head.top,active,overlap}
   })
   for(const [key,w]of [['narrow',320],['wide',1140],['original',width]]){
    await p.setViewportSize({width:w,height:790})
    await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    const x=await capture()
    results.base.toolbar[key]=x.rows.filter(v=>['fig','c1','c2','comment'].includes(v.id)).map(v=>[v.id,v.source,v.dest,v.overlap,v.clipped])
   }
  }
  if(width===390||width===1140)await p.screenshot({path:out.replace('.json','-reader'+width+'.png'),fullPage:true})
  await p.evaluate(()=>{
   window.testKinds=[]
   document.querySelector('header a').addEventListener('click',e=>{e.preventDefault();testKinds.push(e.detail===0?'keyboard':'touch')})
  })
  const a=p.locator('header a')
  await a.focus()
  await p.keyboard.press('Enter')
  await a.locator('.vlr-tr').tap()
  results.activation=await p.evaluate(()=>window.testKinds)
  for(const percent of [125,150,200]){
   const tag=await p.addStyleTag({content:'body{font-size:'+percent+'%!important}'})
   try{results['zoom'+percent]=await inspect()}finally{await tag.evaluate(el=>el.remove())}
  }
  results.restored=await inspect()
  return results
 }
 for(const [label,css] of Object.entries({base:'',spacing,compact,combined:spacing+compact})){
  const style=css?await p.addStyleTag({content:css}):null
  try{
   await p.evaluate(async()=>{await document.fonts.ready;await new Promise(f=>requestAnimationFrame(()=>requestAnimationFrame(f)))})
   const result=results[label]=await capture()
   assert.equal(result.viewport,width)
   result.alerts=result.rows.filter((r,i)=>r.clipped.length||r.lines!==1||r.size!==results.base.rows[i].size||r.value!==results.base.rows[i].value||r.overlap||
     r.dest[0]<0||r.dest[0]+r.dest[2]>width+1).map(r=>r.id)
   if(result.width>width)result.alerts.push('width')
   for(const [a,b] of [['card1','card2'],['c1','c2'],['th','td']]){
    const [l,r]=[a,b].map(id=>result.rows.find(x=>x.id===id))
    if(Math.abs(l.box[1]-r.box[1])>1||l.dest[0]+l.dest[2]>r.box[0]+1)result.alerts.push(a+' alignment')
   }
   if(['base','compact'].includes(label))await p.screenshot({path:out.replace('.json','-'+label+width+'.png'),fullPage:true})
  }finally{if(style)await style.evaluate(el=>el.remove())}
 }
 assert.deepEqual((await capture()).rows,results.base.rows)
 return results
}
