// Real Chromium + real packaged MV3 code. Modes:
//  player: real <video>, real captureStream(), content script -> capture document.
//  float : another site, tab sound (synthetic stream), floating caption window.
// Only the network translator is replaced by the local PLaMo decoder.
// Test-only manifest change: host permission for the fixture sites, standing in
// for the activeTab grant the user gives by clicking the VocaLume button.
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {chromium} from 'playwright'
import fs from 'node:fs'
import {createServer} from 'node:http'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const mode=process.argv[2],here=new URL('.',import.meta.url).pathname
assert.ok(['player','float'].includes(mode))
const src=here+'ext',ext=here+'run-'+mode,profile=here+'profile-'+mode
for(const p of [ext,profile])fs.rmSync(p,{recursive:true,force:true})
fs.cpSync(src,ext,{recursive:true})
const manifest=JSON.parse(fs.readFileSync(ext+'/manifest.json'))
manifest.host_permissions.push('https://live.example.test/*')
fs.writeFileSync(ext+'/manifest.json',JSON.stringify(manifest))
const url=mode==='player'?'https://www.youtube.com/watch?v=VLfixture09':'https://live.example.test/stream'
const folder='/Volumes/Crucial X6/VocaLume-75-ASR/onnx-community'
const wav=fs.readFileSync(here+'sample.wav')
const decode=spawn('python3',['-B',here+'translate.py',process.env.VL_CONTEXT6],{stdio:['pipe','pipe','inherit']})
const lines=createInterface({input:decode.stdout})[Symbol.asyncIterator]()
const deliveries=[]
const srv=createServer(async(req,res)=>{
 const cors={'access-control-allow-origin':'*','access-control-allow-private-network':'true','cache-control':'no-store'}
 if(req.url.startsWith('/t?')){
  const text=new URL(req.url,'http://x').searchParams.get('q')
  decode.stdin.write(text+'\n');const r=JSON.parse((await lines.next()).value)
  deliveries.push({text,output:r.value});res.writeHead(200,{'content-type':'application/json',...cors});return res.end(JSON.stringify([[[r.value]]]))
 }
 const file=folder+decodeURIComponent(req.url)
 if(!/^\/whisper-(small|base|tiny)\/[\w./-]+$/.test(req.url)||req.url.includes('..')||!fs.existsSync(file))return res.writeHead(404,cors).end()
 res.writeHead(200,{'content-type':file.endsWith('.json')?'application/json':'application/octet-stream','content-length':fs.statSync(file).size,...cors})
 if(req.method!=='GET')return res.end()
 fs.createReadStream(file).pipe(res)
})
await new Promise(r=>srv.listen(0,'127.0.0.1',r))
const origin='http://127.0.0.1:'+srv.address().port
const log={mode,sample:createHash('sha256').update(wav).digest('hex'),blocked:[],errors:[],deliveries,checks:{}}
let at='decoder';const t0=Date.now(),step=x=>{at=x;console.log(((Date.now()-t0)/1000).toFixed(1),x)}
const timeout=setTimeout(async()=>{console.error('TIMEOUT at',at);try{console.log(JSON.stringify(await Promise.race([ctx.pages().find(p=>p.url().includes('offscreen')).evaluate(()=>[window.events,window.health]),new Promise(r=>setTimeout(r,2000))])).slice(0,1500))}catch(e){}
 decode.kill();await Promise.race([ctx?.close(),new Promise(r=>setTimeout(r,3000))]);process.exit(3)},280000)
let ctx
try{
 assert.equal((await lines.next()).value,'ready')
 step('launch')
 ctx=await chromium.launchPersistentContext(profile,{headless:true,executablePath:process.env.CHROME,ignoreDefaultArgs:['--disable-extensions','--headless=old'],args:['--headless=new','--use-mock-keychain','--no-first-run','--mute-audio','--disable-sync','--disable-component-update','--disable-background-networking','--autoplay-policy=no-user-gesture-required','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--disable-extensions-except='+ext,'--load-extension='+ext]})
 await ctx.route(/^https?:/,r=>{
  const u=r.request().url()
  if(u.startsWith(origin))return r.continue()
  if(u===url)return r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ja"><meta charset="utf-8"><title>fixture</title><style>body{background:#102031;color:#a8c2db;font:18px system-ui;height:900px}</style><body>'+(mode==='player'?'<div id="movie_player"><video class="html5-main-video" width="640" height="360"></video></div><audio id="other"></audio>':'<button id="fs">Full screen</button><div id="stage" style="width:600px;height:300px;background:#333"></div>')})
  const m=u.match(/^https:\/\/huggingface\.co\/onnx-community\/(whisper-(?:small|base|tiny)\/)resolve\/main\/(.*)$/)
  if(m)return r.fulfill({status:307,headers:{location:origin+'/'+m[1]+m[2],'access-control-allow-origin':'*'}})
  log.blocked.push(new URL(u).hostname);return r.abort()
 })
 step('worker')
 const sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker')
 const id=new URL(sw.url()).hostname
 await sw.evaluate(async({origin,mode})=>{
  await chrome.storage.local.set({extensionEnabled:true,captionStyleV34:true,speechMode:'browser',subtitleSettings:{captionInput:mode==='player'?'player':'auto',captionMode:'realtime',holdSeconds:8},languageSettings:{speechSource:'ja',speechTarget:'zh'}})
  chrome.runtime.connectNative=()=>{throw new Error('Specified native messaging host not found.')}
  chrome.offscreen.hasDocument=async()=>true
  globalThis.tabCaptures=0
  chrome.tabCapture.getMediaStreamId=async()=>{globalThis.tabCaptures++;return 'synthetic'}
  const real=globalThis.fetch.bind(globalThis)
  globalThis.fetch=(u,o)=>{u=new URL(u);if(u.origin!=='https://translate.googleapis.com')throw Error('refused '+u.origin);return real(origin+'/t?q='+encodeURIComponent(u.searchParams.get('q')),{signal:o?.signal})}
 },{origin,mode})
 step('view')
 const view=await ctx.newPage();view.on('pageerror',e=>log.errors.push(e.message));await view.goto(url)
 const tabId=await sw.evaluate(async url=>(await chrome.tabs.query({})).find(t=>t.url===url)?.id,url)
 step('capture page')
 const page=await ctx.newPage();page.on('pageerror',e=>log.errors.push(e.message))
 await page.addInitScript(b64=>{
  window.mics=0;window.events=[]
  const a=new AudioContext(),d=a.createMediaStreamDestination(),clip=a.decodeAudioData(Uint8Array.from(atob(b64),x=>x.charCodeAt(0)).buffer)
  window.speak=async()=>{await a.resume();const n=a.createBufferSource();n.buffer=await clip;n.connect(d);n.start()}
  navigator.mediaDevices.getUserMedia=async()=>{window.mics++;await a.resume();return d.stream.clone()}
  const send=chrome.runtime.sendMessage.bind(chrome.runtime)
  chrome.runtime.sendMessage=m=>{if(m.type==='audio-health')window.health=m;else if(/^speech|^model/.test(m.type))window.events.push([m.type,m.text||m.error,m.final===true]);return send(m)}
 },wav.toString('base64'))
 await page.goto('chrome-extension://'+id+'/offscreen.html')
 const call=m=>page.evaluate(m=>chrome.runtime.sendMessage(m),m)
 await view.bringToFront()
 if(mode==='player')await view.evaluate(async b64=>{const v=document.querySelector('video');v.src=URL.createObjectURL(new Blob([Uint8Array.from(atob(b64),x=>x.charCodeAt(0))],{type:'audio/wav'}));await new Promise(r=>v.onloadedmetadata=r)},wav.toString('base64'))
 step('start')
 const start=await call({type:'subtitle-control',action:'start',tabId})
 assert.ok(start?.ok&&start.text.running,JSON.stringify(start))
 step('models')
 await page.waitForFunction(()=>window.health?.ready,null,{timeout:200000})
 step('play')
 log.framesIdle=await page.evaluate(()=>window.health.frames)
 const play=()=>mode==='player'?view.evaluate(()=>{const v=document.querySelector('video');v.currentTime=0;return v.play()}):page.evaluate(()=>window.speak())
 await play()
 const shown=()=>view.waitForFunction(()=>/天氣/.test(document.querySelector('#jtl-subtitles.jtl-visible')?.innerText||''),null,{timeout:25000})
 await shown()
 step('caption')
 log.events=await page.evaluate(()=>window.events)
 log.overlay=await view.locator('#jtl-subtitles').innerText()
 log.checks={tabCaptures:await sw.evaluate(()=>globalThis.tabCaptures),getUserMedia:await page.evaluate(()=>window.mics),windows:await view.locator('#jtl-subtitles').count()}
 assert.equal(log.checks.windows,1)
 if(mode==='player'){
  assert.equal(log.checks.tabCaptures,0);assert.equal(log.checks.getUserMedia,0)
  log.checks.stillAudible=await view.evaluate(()=>{const v=document.querySelector('video');return !v.muted&&v.volume===1})
  assert.ok(log.checks.stillAudible)
  // YouTube replaces the element when the viewer opens another video.
  const n=deliveries.length
  await view.evaluate(async()=>{const o=document.querySelector('video'),v=o.cloneNode();v.src=o.src;o.replaceWith(v);await new Promise(r=>v.onloadedmetadata=r)})
  await view.waitForTimeout(2500);await play()
  for(let i=0;i<100&&deliveries.length===n;i++)await view.waitForTimeout(200)
  log.checks.afterVideoSwap=deliveries.length>n;assert.ok(log.checks.afterVideoSwap,'no captions after the player changed')
 }else{
  await view.evaluate(()=>{document.querySelector('#fs').onclick=()=>document.querySelector('#stage').requestFullscreen()})
  await view.click('#fs')
  log.checks.fullscreen=await view.waitForFunction(()=>document.fullscreenElement?.contains(document.querySelector('#jtl-subtitles')),null,{timeout:4000}).then(()=>true)
  await view.evaluate(()=>document.exitFullscreen())
  log.checks.returned=await view.waitForFunction(()=>document.querySelector('#jtl-subtitles')?.parentElement===document.body,null,{timeout:4000}).then(()=>true)
 }
 await view.screenshot({path:here+mode+'.png'})
 assert.ok((await call({type:'subtitle-control',action:'stop'})).ok)
 await view.waitForFunction(()=>!document.querySelector('#jtl-subtitles.jtl-visible'),null,{timeout:4000})
 log.checks.clearedOnStop=true
 if(mode==='float'){assert.equal(await view.locator('#jtl-subtitles').count(),0)
  // Starting again must inject a fresh window.
  assert.ok((await call({type:'subtitle-control',action:'start',tabId})).ok);await page.waitForFunction(()=>window.health?.ready,null,{timeout:60000});await view.waitForSelector('#jtl-subtitles',{state:'attached',timeout:4000});log.checks.restart=true
  await call({type:'subtitle-control',action:'stop'})}
 assert.deepEqual(log.errors,[]);assert.deepEqual(log.blocked,[])
 log.ok=true;console.log('PASS',mode,JSON.stringify(log.checks),log.overlay.replace(/\n/g,' / '))
}catch(e){log.failure=e.message;console.log('FAIL',mode,e.message.slice(0,500));process.exitCode=1}
finally{
 clearTimeout(timeout)
 if(!log.ok&&ctx)try{log.events=await ctx.pages().find(p=>p.url().includes('offscreen'))?.evaluate(()=>[window.events,window.health])}catch{}
 fs.writeFileSync(here+mode+'.json',JSON.stringify(log,null,1));if(!log.ok)console.log(JSON.stringify(log).slice(0,1500))
 await ctx?.close();srv.close();decode.stdin.end()
}
