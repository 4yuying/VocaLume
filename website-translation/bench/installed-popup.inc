  report.stage=4
  const page=await browser.newPage()
  await page.route('**/*',r=>{
   if(r.request().url()===url)return r.fulfill({contentType:'text/html',body:docs.cold})
   report.attempts++;return r.abort()
  })
  await page.goto(url,{timeout:12000});await page.bringToFront();await sleep(300)
  const tab=await worker.evaluate(async()=> (await chrome.tabs.query({url:'https://example.invalid/*',active:true}))[0].id)
  assert.equal(await page.evaluate(observeDOM,false),1)
  await worker.evaluate(id=>{globalThis.__vlPageTimes.active=id},tab)
  const baseDOM=await page.evaluate(()=>[...document.querySelectorAll('[data-k]')].map(e=>e.innerHTML))
  const session=await browser.newCDPSession(page)
  const popupURL='chrome-extension://'+registration.id+'/popup.html'
  const findPopup=async()=> (await session.send('Target.getTargets')).targetInfos.find(t=>t.url===popupURL)
  assert.ok(!await findPopup())
  const event=report.panel={launch:0,opened:0,method:1}
  const snapshot=async()=>{
   const state=await app.evaluate(()=>globalThis.__vlPassages)
   event.socket=state.events;event.faults=state.faults
   event.worker=await worker.evaluate(()=>globalThis.__vlPageTimes.events)
   event.dom=await page.evaluate(()=>({...window.__vlPassages,visible:window.__vlVisible()}))
   save()
  }
  try {
   report.stage=5
   ;[event.launch,event.opened,event.openOK]=await worker.evaluate(async()=>{
    const t=Date.now()
    try{await chrome.action.openPopup();return [t,Date.now(),1]}catch{return [t,Date.now(),0]}
   })
   let target
   for(let i=0;i<50&&!target;i++){target=await findPopup();if(!target)await sleep(60)}
   if(!target&&!event.openOK){
    const state=await app.evaluate(()=>globalThis.__vlPassages)
    assert.ok(!state.events.length&&!report.native.length)
    event.method=2
    event.launch=await worker.evaluate(async()=>{
     const t=Date.now()
     await chrome.tabs.create({url:chrome.runtime.getURL('popup.html'),active:false})
     return t
    })
    for(let i=0;i<60&&!target;i++){target=await findPopup();if(!target)await sleep(60)}
   }
   assert.ok(target);event.discovered=Date.now()
   event.pageType=+(target.type==='page')
   const view=browser.pages().find(p=>p.url()===popupURL)
   let call
   if(view){
    const cdp=await browser.newCDPSession(view)
    call=(method,params)=>cdp.send(method,params)
   }else{
    const {sessionId}=await session.send('Target.attachToTarget',{targetId:target.targetId,flatten:false})
    let num=0
    call=(method,params)=>new Promise((resolve,reject)=>{
     const id=++num
     const listener=m=>{
      if(m.sessionId!==sessionId)return
      const a=JSON.parse(m.message)
      if(a.id!==id)return
      clearTimeout(timer);session.off('Target.receivedMessageFromTarget',listener)
      if(a.error)reject(Error('panel driver'));else resolve(a.result)
     }
     const timer=setTimeout(()=>reject(Error('panel event')),3000)
     session.on('Target.receivedMessageFromTarget',listener)
     session.send('Target.sendMessageToTarget',{sessionId,message:JSON.stringify({id,method,params})}).catch(reject)
    })
   }
   const read=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result.value
   const locate=async()=>read(`(()=>{
    const b=document.getElementById("readerPage")
    if(!b||b.matches(':disabled')||document.getElementById('panel-text').hidden||document.getElementById('readTarget').value!=='zh')return null
    const r=b.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2
    if(!b.contains(document.elementFromPoint(x,y)))return null
    return [x,y,Math.round(performance.timeOrigin),Math.round(performance.timeOrigin+performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd)]
   })()`)
   report.stage=6
   let point
   for(let i=0;i<140&&!point;i++){point=await locate();if(!point)await sleep(75)}
   assert.ok(point)
   event.enabled=Date.now()
   ;[event.navigation,event.contentReady]=point.slice(2)
   await read(`document.getElementById('readerPage').addEventListener('click',event=>{window.__vlClick=[Date.now(),+event.isTrusted]},{capture:true,once:true});1`)
   // Predetermined period for choosing a feature, independent of the model's readiness.
   event.planned=4000
   await sleep(Math.max(0,event.launch+event.planned-Date.now()))
   const press=async()=>{
    const [x,y]=await locate()
    for(const type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1})
   }
   report.stage=7
   await press()
   ;[event.click,event.trusted]=await read('window.__vlClick')
   assert.ok(event.trusted)
   await snapshot()
   report.stage=8
   await page.waitForFunction(()=>window.__vlPassages.frames&&document.querySelectorAll('p > .vlr-tr').length===2&&[...document.querySelectorAll('p > .vlr-tr')].every(e=>/[一-鿿]/u.test(e.textContent)&&!/[ぁ-ゟ]/u.test(e.textContent)&&!e.textContent.trim().endsWith('…')),{},{timeout:25000,polling:40})
   await sleep(170);await snapshot()
   event.coverage=await page.evaluate(()=>document.querySelectorAll('p > .vlr-tr').length)
   assert.ok(event.dom.visible&&event.dom.atFrame&&event.dom.firstFull&&event.worker.length&&event.socket.length)
   report.stage=9
   await press();await page.waitForFunction(()=>!document.querySelector('.vlr-tr'),{},{timeout:3000})
   event.restored=+(JSON.stringify(baseDOM)===JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll('[data-k]')].map(e=>e.innerHTML))))
   assert.equal(event.restored,1)
  }finally{if(report.stage<9)await snapshot()}
  report.starts=(await registration.started()).split('\n').filter(v=>v==='org.jtl.companion').length
  report.ok=Number(!aborted&&report.direct===1&&event.restored&&report.starts===1&&!event.faults&&report.attempts===0)
