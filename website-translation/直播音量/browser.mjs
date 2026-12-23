// Run a real MV3 popup and offscreen module in a disposable Chromium profile.
// A generated oscillator stands in for a tab. No microphone or real page is opened.
import { chromium } from 'playwright'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve(process.env.LAB||'/Volumes/VLWeb471/study6')
const ext=path.resolve(process.env.EXT||path.join(root,'volume'))
const trace=await fs.mkdtemp(path.join(root,'tmp','audio-'))
console.log('trial',trace)
const errors=[],blocked=[]
const context=await chromium.launchPersistentContext(path.join(trace,'browser'),{
  headless:true,channel:'chromium',locale:'zh-TW',viewport:{width:460,height:580},deviceScaleFactor:1,
  args:['--use-mock-keychain','--disable-component-update','--disable-background-networking','--disable-sync','--no-first-run',
  '--host-resolver-rules=MAP * ~NOTFOUND','--mute-audio','--autoplay-policy=no-user-gesture-required',
  '--disable-extensions-except='+ext,'--load-extension='+ext]})
try{
  await context.route(/^https?:/,route=>{blocked.push(new URL(route.request().url()).hostname);return route.abort()})
  context.on('page',p=>p.on('pageerror',e=>{console.error('page error',e.message);errors.push(e.message)}))
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
  const prefix=new URL(worker.url()).host
  const send=m=>worker.evaluate(m=>chrome.runtime.sendMessage(m),m)
  const openURL=part=>'chrome-extension://'+prefix+'/'+part
  await worker.evaluate(()=>chrome.storage.local.set({'vocalume.uiLanguage':'zh-TW',speechMode:'browser',popupPanel:'speech'}))
  const audio=await context.newPage()
  await audio.addInitScript(()=>{
    // Keep model downloads and desktop connections out of the playback test.
    window.Worker=class {terminate(){} postMessage(){}}
    const ctx=new AudioContext()
    const osc=ctx.createOscillator(),sink=ctx.createMediaStreamDestination()
    osc.frequency.value=440;osc.connect(sink);osc.start()
    navigator.mediaDevices.getUserMedia=async constraints=>{
      if(constraints.audio?.mandatory?.chromeMediaSource!=='tab'||constraints.video!==false)throw Error('unexpected media source')
      await ctx.resume()
      return sink.stream.clone()
    }
    window.measurements={frames:0,rms:0}
    const connect=AudioNode.prototype.connect
    AudioNode.prototype.connect=function(dest,...args){
      if(this instanceof GainNode && dest instanceof AudioDestinationNode){
        const analyser=this.context.createAnalyser()
        analyser.fftSize=8192
        connect.call(this,analyser)
        window.output=analyser
      }
      if(this instanceof MediaStreamAudioSourceNode && dest instanceof AudioWorkletNode){
        dest.port.addEventListener('message',e=>{
          if(e.data instanceof Float32Array&&e.data.length){
            measurements.frames++
            measurements.rms=Math.sqrt(e.data.reduce((v,x)=>v+x*x,0)/e.data.length)
          }
        })
      }
      return connect.call(this,dest,...args)
    }
  })
  await audio.goto(openURL('offscreen.html'))
  const start=async session=>{
    const r=await send({type:'offscreen-start',tabId:7,mode:'browser',streamId:'synth',sourceLanguage:'ja',session})
    assert.equal(r?.ok,true,r?.error)
  }
  await start('synth-A')
  const popup=async(id=7,role='browser')=>{
    const p=await context.newPage()
    p.setDefaultTimeout(5000)
    await p.addInitScript(({id,role})=>{
      const original=chrome.runtime.sendMessage.bind(chrome.runtime)
      chrome.tabs.query=async()=>[{url:'https://example.invalid/stream',id}]
      window.testHealth={captureRole:role,captureTabId:7,running:true,modelStatus:'合成音訊測試',diagnostics:{}}
      chrome.runtime.sendMessage=(req,...args)=>{
        if(req.type==='health'){
          const cb=args.at(-1)
          const value={ok:true,text:window.testHealth}
          if(typeof cb==='function'){queueMicrotask(()=>cb(value));return}
          return Promise.resolve(value)
        }
        return original(req,...args)
      }
    },{id,role})
    await p.goto(openURL('popup.html'))
    await p.locator('main[aria-busy=false]').waitFor()
    return p
  }
  const results=[],layout=[]
  async function level(p,x){
    await p.waitForFunction(x=>!document.querySelector('#tabPlayback').hidden&&document.querySelector('#playbackValue').textContent===x+'%',x)
    const frames=await audio.evaluate(()=>measurements.frames)
    await audio.waitForFunction(n=>measurements.frames>=n+9,frames,{timeout:4000})
    const v=await audio.evaluate(()=>{
      const data=new Float32Array(output.fftSize)
      output.getFloatTimeDomainData(data)
      return {recognition:measurements.rms,playback:Math.sqrt(data.reduce((v,x)=>v+x*x,0)/data.length),frames:measurements.frames}
    })
    const point={requested:x,...v,relative:v.playback/v.recognition}
    results.push(point)
    console.log(JSON.stringify(point))
    assert.ok(v.recognition>0.60&&v.recognition<0.8)
    assert.ok(Math.abs(point.relative-x/100)<.016)
    if(x===0)assert.equal(v.playback,0)
  }
  const forbidden=await send({type:'tab-playback',action:'set',level:1,session:'synth-A',tabId:7}).catch(()=>undefined)
  assert.notEqual(forbidden?.ok,true,'a non-popup sender must not be able to change gain')
  let p=await popup()
  await level(p,100)
  const set=async v=>p.locator('#playbackLevel').evaluate((e,v)=>{e.valueAsNumber=v;e.dispatchEvent(new Event('input',{bubbles:true}))},v)
  await set(35)
  await level(p,35)
  await p.screenshot({path:path.join(trace,'popup.png')})
  await p.locator('#playbackToggle').click()
  await level(p,0)
  await p.close()
  p=await popup()
  await level(p,0)
  await p.locator('#playbackToggle').press('Enter')
  await level(p,35)
  await p.locator('#playbackLevel').press('ArrowRight')
  await level(p,36)
  await p.locator('#playbackLevel').evaluate(e=>{for(const x of [70,50,30,15,0,90,40,80,66]){e.valueAsNumber=x;e.dispatchEvent(new Event('input',{bubbles:true}))}})
  await level(p,66)
  for(const [language,label] of Object.entries({'en':'Tab volume','ja':'タブ音量','ko':'탭 음량','zh-CN':'分页音量','zh-TW':'分頁音量'})){
    await p.evaluate(language=>chrome.storage.local.set({'vocalume.uiLanguage':language}),language)
    await p.waitForFunction(label=>document.querySelector('#tabPlayback label').innerText===label,label)
    for(const width of [320,460]){
      await p.setViewportSize({width,height:580})
      const r=await p.evaluate(()=>{
        const bar=document.querySelector('#tabPlayback'),nodes=[...bar.children]
        const boxes=nodes.map(el=>el.getBoundingClientRect())
        return {labels:nodes.map(el=>el.innerText),slider:boxes[1].width,overflow:bar.scrollWidth-bar.clientWidth,inside:boxes.every(r=>r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight),collides:boxes.slice(0,3).some((b,i)=>b.right>boxes[i+1].left)}
      })
      console.log(language,width,r.slider,r.overflow,r.collides)
      layout.push({language,width,...r})
      assert.ok(r.inside&&!r.collides&&r.overflow===0&&r.slider>=50,JSON.stringify(r))
    }
  }
  await p.close()
  for (const [id,role] of [[8,'browser'],[7,'youtube'],[7,'shared']]){
    const q=await popup(id,role)
    assert.equal(await q.locator('#tabPlayback').isVisible(),false)
    await q.close()
  }
  p=await popup(7,'desktop')
  await level(p,66)
  await send({type:'offscreen-stop',drain:false})
  await p.locator('#tabPlayback').waitFor({state:'hidden'})
  await start('synth-B')
  await level(p,100)
  await send({type:'offscreen-stop',drain:false})
  assert.deepEqual(errors,[])
  await fs.writeFile(path.join(trace,'results.json'),JSON.stringify({browser:await p.evaluate(()=>navigator.userAgent),results,layout,errors,blocked},null,2))
  console.log('OK',trace)
}finally{await context.close()}
