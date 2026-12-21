  for(const v of ['SHOTS','VL_GEOMETRY','VL_REAL_LAYOUT','PILOT_AUDIT','VL_REPLAY_SET','FINAL_AUDIT'])delete process.env[v]
  const {run:scenario}=await import('./suites.mjs')
  const ephemeral={pages:[]}
  report.flow=[]
  const saveFlow=async()=>{
   report.flow=ephemeral.pages.map((p,i)=>{
    const m=p.metrics
    if(!m)return [i+1,p.ms??null,Number(p.before===p.restored)]
    return [i+1,m.coverage,m.total,m.first??null,m.screen??null,m.full??null,p.diff?.length??null,p.state?.failed??null]
   })
   save()
   if(ephemeral.pages.length===1){
    const p=ephemeral.pages[0]
    assert.ok(p.metrics?.coverage===2&&p.rows.every(r=>r.value!==r.orig&&/[一-鿿]/u.test(r.value)&&!/[ぁ-ゟ]/u.test(r.value)))
    report.coldOK=1
   }
  }
  const open=async(html,width=1140,height=790)=>{
   assert.ok(!aborted)
   const long=html===docs.long
   const marked=long||html===docs.cold
   report.stage=long?6:marked?4:5
   const page=await browser.newPage()
   await page.setViewportSize({width,height})
   await page.route('**/*',r=>{
    if(r.request().url()===url)return r.fulfill({contentType:'text/html',body:html})
    report.attempts++;return r.abort()
   })
   await page.goto(url,{timeout:12000})
   await page.bringToFront()
   await sleep(300)
   const tab=await worker.evaluate(async()=> (await chrome.tabs.query({url:'https://example.invalid/*',active:true}))[0].id)
   let current
   if(marked){
    assert.equal(await page.evaluate(observeDOM,long),1)
    current={number:+long+1,command:0,ack:0,worker:[],socket:[],native:[],dom:{},faults:0}
    report.passes.push(current)
   }
   const command=async(op,options={})=>{
    const req={type:op==='select'?'reader-selection':op==='state'?'reader-state':'reader-page',action:op,...options}
    if(marked&&op==='start'){
     const start=await worker.evaluate(async ([tab,req])=>{
      const w=globalThis.__vlPageTimes
      w.events=[];w.active=tab
      const command=Date.now()
      const result=await chrome.tabs.sendMessage(tab,req)
      return [command,Date.now(),Number(!!result?.ok&&!!result.active),result]
     },[tab,req])
     ;[current.command,current.ack,current.accepted]=start
     assert.equal(current.accepted,1)
     return start[3]
    }
    if(marked&&op==='restore'){
     const job=ephemeral.pages.at(-1)
     current.start=job.start
     current.dom=await page.evaluate(()=>({...window.__vlPassages,visible:window.__vlVisible()}))
     current.worker=await worker.evaluate(()=>globalThis.__vlPageTimes.events)
     const socket=await app.evaluate(()=>globalThis.__vlPassages)
     current.socket=socket.events.filter(a=>a[0]>=current.command)
     current.faults=socket.faults
     current.native=report.native.filter(a=>a[0]>=current.command)
     current.coverage=job.rows.map((r,i)=>[i+1,Number(r.visible),r.ms??null,Number(!!r.value&&r.value!==r.orig),r.lines,r.clipped.length])
     current.summary=summarize(current)
     save()
    }
    return worker.evaluate(([tab,req])=>chrome.tabs.sendMessage(tab,req),[tab,req])
   }
   return {page,command}
  }
  report.load=[]
  const sample=()=>{
   const lines=execFileSync('/bin/ps',['-A','-o','pcpu=,comm='],{encoding:'utf8',timeout:2000}).split('\n')
   const busy=lines.filter(s=>!s.includes(binary.split('/Contents/MacOS/')[0]+'/Contents/')&&/(?:\/VocaLume$|plamo-(?:metal|page)$|\/haas-ja\/speech$|llama-(?:cli|server)$|worker-pairs|qemu|Virtualization)/i.test(s))
   report.load.push([Date.now(),Math.round(lines.reduce((a,b)=>a+(parseFloat(b)||0),0)),busy.length])
  }
  sample()
  sampleTimer=setInterval(()=>{try{sample()}catch{}},5000)
  await sleep(350)
  const print=console.log
  console.log=()=>{}
  try{await scenario({report:ephemeral,open,wait:sleep,suite:'speed',vl:true,worker,save:saveFlow,out:''})}
  finally{console.log=print}
  const last=ephemeral.pages.at(-1)
  assert.ok(last.name==='long'&&last.metrics.total===44&&last.metrics.coverage===44&&last.diff.length===0)
  assert.ok(report.passes.length===2&&report.passes.every(c=>c.dom.firstFull&&c.worker.length&&c.socket.length))
  report.stage=7
