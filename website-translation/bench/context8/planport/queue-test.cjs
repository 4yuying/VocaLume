// Exercise the actual content.js queue and callbacks with a controlled in-memory
// DOM. No Chrome profile, system speech, GPU, model or network requests.
'use strict'
const assert=require('node:assert/strict')
const vm=require('node:vm')
const eq=(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b))
const flush=()=>new Promise(resolve=>setImmediate(resolve))

function harness(js,api,options={}) {
  const calls=[],singles=[],blocks=new Map(),parent={}
  const location=new URL('https://reader.invalid/news')
  const window={}
  window.top=window
  let active=null
  const document={
    visibilityState:'visible',documentElement:{lang:'en'},
    createRange:()=>({selectNodeContents(node){active=node.owner},getClientRects(){return [{top:40,bottom:60,left:40,right:110,width:70,height:20}]}}),
    elementFromPoint(){return active}
  }
  const page={active:true,mode:'bilingual',lead:true,run:10,blocks,route:location.href}
  const settings={desktop:true,target:'zh',glossary:[]}
  const style={
    clipPath:'none',webkitLineClamp:'none',contentVisibility:'visible',clip:'auto',maskImage:'none',filter:'none',
    visibility:'visible',opacity:'1',fontSize:'14px',overflowX:'visible',overflowY:'visible',color:'black',webkitTextFillColor:'black'
  }
  const ctx={page,settings,window,document,location,innerHeight:500,innerWidth:600,
    getComputedStyle:node=>({...style,...node.style}),contextLost:false,extensionOn:true,
    chrome:{runtime:{async sendMessage(message){
      if (message.type==='reader-local-lines') {
        calls.push(message)
        return options.response ? options.response(message) : {ok:true,text:'[01] 時刻表\n[02] 乘車指南\n[03] 班次'}
      }
      singles.push(message)
      return {ok:true,text:'單獨翻譯'}
    }}},
    blockSource:node=>node.textContent,
    pageLang:()=>document.documentElement.lang,
    SKIP_SELECTOR:'forbidden',
    automaticPageAllowed:node=>!node.hidden,
  }
  ctx.T=api(ctx)
  const code=js.slice(js.indexOf('  const memo = new Map();'),js.indexOf('  // ---------- shared floating UI'))
  const h=vm.runInNewContext(code+'\n;({translate,pump,queue,urgent,wait(){running=4},start(){running=0;pump()},pending(){return running}})',ctx)
  for(let i=0;i<8;i++)blocks.set({},{})
  function group(texts,tag='LI'){
    const nodes=[]
    for(const text of texts){
      const first={nodeType:3,nodeValue:text}
      const current={tagName:tag,textContent:text,parentElement:parent,childNodes:[first],nodeType:1,isConnected:true,firstChild:first,children:[],
        matches(pattern){
          if(pattern==='forbidden')return false
          if(tag==='P')return pattern==='p'||pattern.includes('article > p')||pattern.includes('article > section > p')||pattern.includes('> section) > p')
          return pattern.includes('nav li')||pattern==='nav li'
        },
        closest(pattern){return pattern==='[lang]'?{lang:document.documentElement.lang}:pattern==='article'?{querySelector:()=>null}:null},
        contains(node){return node===this},checkVisibility(){return !this.hidden},querySelector(){return null},
        getBoundingClientRect(){return {top:40,left:40,bottom:60,right:110}}
      }
      first.owner=current
      blocks.set(current,{initial:true,run:page.run,state:'busy',source:text})
      if (nodes.length) {
        nodes.at(-1).nextElementSibling=current
        current.previousElementSibling=nodes.at(-1)
        current.previousSibling=nodes.at(-1)
      }
      nodes.push(current)
    }
    return nodes
  }
  return {
    ctx,page,settings,h,calls,singles,group,
    start(nodes){
      h.wait()
      const jobs=nodes.map(owner=>h.translate(owner.textContent,{owner}))
      const result=Promise.allSettled(jobs)
      h.start()
      return result
    }
  }
}

module.exports=async (source,labels,api)=>{
  const data=['Timetables','Riding tips','Schedule']
  const expected=['時刻表','乘車指南','班次']
  let count=0
  {
    const e=harness(source,api)
    const group=e.group(data)
    const answers=await e.start(group)
    eq(answers.map(r=>r.value),expected)
    await flush()
    assert.equal(e.calls.length,1)
    assert.equal(e.singles.length,0)
    assert.equal(e.h.pending(),0)
    eq(e.calls[0],{type:'reader-local-lines',pageRun:10,text:'[01] Timetables\n[02] Riding tips\n[03] Schedule',direction:'en-zh'})
    // The same text via a standalone selection must not hit a pack's memo.
    await e.h.translate(data[0],{priority:true})
    assert.equal(e.singles.length,1)
    count++
  }
  {
    const e=harness(source,api)
    e.page.lead=false
    const first=e.h.translate('The weather stayed calm all afternoon.',{owner:e.group(['The weather stayed calm all afternoon.'],'P')[0]})
    assert.equal(e.singles.length,1,'Lead must be sent synchronously')
    await first
    assert.equal(e.calls.length,0)
    count++
  }
  for(const adjust of [
    e=>{e.page.lead=false},
    e=>{e.settings.glossary=[{source:'nothing',target:'無'}]},
    e=>{e.settings.desktop=false},
    e=>{e.ctx.location.hash='#section'},
    e=>{e.ctx.location.pathname='/messages/'},
    e=>{e.ctx.document.visibilityState='hidden'},
    (e,n)=>{n[1].hidden=true},
    (e,n)=>{n[1].parentElement={}},
    (e,n)=>{n[1].style={clipPath:'inset(100%)'}},
    (e,n)=>{n[1].childNodes.push({nodeType:3,nodeValue:'private'})},
    (e,n)=>{n[1].nextElementSibling=null;n[0].nextElementSibling=null},
    (e,n)=>{n[1].textContent='login'},
    (e,n)=>{n[1].textContent='仮の情報です。'},
  ]){
    const e=harness(source,api),n=e.group(data)
    adjust(e,n)
    await e.start(n)
    assert.equal(e.calls.length,0,String(adjust))
    count++
  }
  for(const response of [
    ()=>({ok:true,text:'[01] 時刻表\n[02] 乘車指南'}),
    ()=>({ok:true,text:'[01] 時刻表\n[03] 班次\n[02] 乘車指南'}),
    ()=>({ok:false}),()=>undefined,()=>Promise.reject(Error('port closed'))
  ]) {
    const e=harness(source,api,{response})
    const results=await e.start(e.group(data))
    await flush()
    assert.equal(e.calls.length,1)
    eq(e.singles.map(s=>s.text),data)
    eq(results.map(r=>r.value),['單獨翻譯','單獨翻譯','單獨翻譯'])
    assert.equal(e.h.pending(),0)
    count++
  }
  for(const alter of [
    e=>{e.ctx.extensionOn=false},
    e=>{e.page.run++},
    e=>{e.page.active=false},
    e=>{e.ctx.location.pathname='/new'},
    e=>{e.settings.glossary=[{source:'Riding tips',target:'提示'}]}
  ]){
    let resolve
    const e=harness(source,api,{response:()=>new Promise(r=>{resolve=r})})
    const results=e.start(e.group(data))
    assert.equal(e.calls.length,1)
    alter(e)
    resolve({ok:true,text:'[01] 時刻表\n[02] 乘車指南\n[03] 班次'})
    eq((await results).map(r=>r.status),['rejected','rejected','rejected'])
    await flush()
    assert.equal(e.singles.length,0)
    assert.equal(e.h.pending(),0)
    count++
  }
  for(const [js,packs]of[[source,1],[labels,0]]) {
    const e=harness(js,api)
    const n=e.group(['Rain falls.','Birds fly.','Clouds gather.'],'P')
    await e.start(n)
    assert.equal(e.calls.length,packs)
    count++
  }
  console.log('PASS VocaLume queue scenarios',count)
}
