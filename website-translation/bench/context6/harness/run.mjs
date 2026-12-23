// macOS test-only bridge. Chromium runs the real content script, MV3 service
// worker and NativeClient. Relay the port over Playwright to an isolated
// production host process instead of installing a native messaging manifest.
import { chromium, _electron as electron } from 'playwright'
import { access, copyFile, mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { setTimeout as wait } from 'node:timers/promises'
const out = process.argv[2]
if (!out || process.platform !== 'darwin') throw Error('Pass a report path on a Mac')
const root = resolve(process.env.VL_EXTENSION || '../extension')
const dir = await mkdtemp(join(tmpdir(),'vl-port-'))
if (!dir.startsWith('/Volumes/VLWeb471/tmp/vl-port-')) throw Error('Invalid temp location')
const model = 'plamo-3-translate-0.8b-Q4_K_M.gguf'
const installed = join(homedir(),'Library/Application Support/live-translate/models/gguf',model)
await access(installed)
await mkdir(join(dir,'models/gguf'),{recursive:true})
await symlink(installed,join(dir,'models/gguf',model))
const support=join(dir,'Library/Application Support/JapaneseLiveCaption')
await mkdir(support,{recursive:true})
await copyFile(join(root,'desktop/windows-host.cjs'),join(support,'bench-host.cjs'))
await writeFile(join(dir,'config.json'),JSON.stringify({translationEngine:'offline-plamo3',
  isFirstRun:false,hasCompletedSetup:true,uiLanguageChoice:'en',slmKvCacheQuant:true}))
const clock = Date.now()
const report = { phases:[], requests:[], events:[] }
const mark = value=>{report.phases.push([Date.now()-clock,value]);console.log(Date.now()-clock,value)}
let app, browser, host, running=true

const [kind,suite]=process.argv.slice(3)
const pilot=kind==='pilot', sak=kind==='sak', common=kind==='common', vl=!sak&&!common
const ext=sak?resolve('sak'):common?resolve('common'):root
let api, sampler, native
Object.assign(report,{kind,suite,root,clock,pages:[],network:[],errors:[]})
try {
 const {execFileSync:ps}=await import('node:child_process')
 const {loadavg}=await import('node:os')
 const competing=()=>/compare\/VocaLume.app|haas-ja|直播[^/]*版\/.*MacOS\/VocaLume$|(?:VocaLume471Fix|VL471Last).*MacOS\/VocaLume$/m.test(ps('/bin/ps',['-A','-o','pid=,comm='],{encoding:'utf8'})
  .split('\n').filter(line=>{const pid=Number.parseInt(line,10);return pid!==app?.process()?.pid&&pid!==host?.pid}).join('\n'))
 const active=()=>{
  const own=vl&&process.env.VL_APP_BIN?.split('/Contents/MacOS/')[0]
  const processes=ps('/bin/ps',['-A','-o','pcpu=,comm='],{encoding:'utf8'}).split('\n')
  const cpu=Math.round(processes.reduce((n,line)=>n+(parseFloat(line)||0),0))
  const busy=processes.filter(line=>!(own&&line.includes(own+'/Contents/'))&&/(?:\/VocaLume$|plamo-(?:metal|page)$|haas-ja|speech$|llama-(?:cli|server)$|worker-pairs|qemu|virtualmachine|Virtualization|ollama_runner|MLX.*[Tt]ranslate)/i.test(line))
  return [Date.now()-clock,cpu,busy.length]
 }
 report.activity=[]
 const functional=suite==='port'||(process.env.VL_FUNCTIONAL==='1'&&['regression','interrupt','compat','proof','fallback','replay92','articles','geometry','headings'].includes(suite))
 report.functional=functional
 while(loadavg()[0]>45||(!functional&&competing())){
  console.log('waiting for other benchmark',loadavg()[0]);await wait(6000)
 }
 report.load=loadavg()
 report.pressure=[]
 sampler=setInterval(()=>{
   const state=active()
   report.activity.push(state)
   report.pressure.push([Date.now()-clock,loadavg()[0],!!state[2]])
 },5000)
 if(!sak&&!pilot){
  const {execFileSync} = await import('node:child_process')
  const {strict:assert} = await import('node:assert')
  var binary=process.env.VL_APP_BIN
  report.app=resolve(binary)
  var env={...process.env, HOME:dir, CFFIXED_USER_HOME:dir, SKIP_ONBOARDING:'1', VOCALUME_CAPTION_TIMING:'1'}
  mark('profile check')
  const home=execFileSync(binary,['-p','require("node:os").homedir()'],{env:{...env,ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',timeout:145000}).trim()
  assert.equal(home,dir)
  mark("launch app")
  app=await electron.launch({executablePath:binary, args:['--user-data-dir='+dir,'--use-fake-device-for-media-stream','--use-mock-keychain','--no-first-run',
    '--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND'],env,timeout:135000})
  const info=await app.evaluate(({app})=>({packaged:app.isPackaged,version:app.getVersion(),profile:app.getPath('userData')}))
  assert.equal(info.profile,dir)
  assert.equal(info.version,'4.7.1')
  assert.equal(info.packaged,true)
  mark('packaged '+info.version)
  app.process().stdout.on('data',data=>{
    for(const line of String(data).split('\n')) if (/\[slm-worker\].*(Model phase|Model loaded|Direct decoder unavailable|Getting llama|Loading model|inference budget)/.test(line))
      mark(line.replace(/Loading model:.*/,'Loading model'))
  })
  await app.firstWindow()
  for(let i=0;i<300 && !await access(join(support,'desktop.sock')).then(()=>true,()=>false);i++)await wait(100)
  await access(join(support,'desktop.sock'))
  mark('companion ready')
  if(vl && process.env.VL_NATIVE==='1'){
    const {register}=await import('./native-port.mjs')
    native=await register({binary,root,dir,support})
    report.native={id:native.id,files:native.files}
    if(suite==='blind3'){
      const {watchTitles}=await import('./quality/audit.mjs')
      await app.evaluate(watchTitles,join(support,'desktop.sock'))
    }
  }
 }
  if(sak){
   const {execFileSync:copy}=await import('node:child_process')
   copy('/bin/cp',['-cR','officialBase',join(dir,'browser')],{timeout:120000})
  }
  mark('launch browser')
  browser=await chromium.launchPersistentContext(join(dir,'browser'),{channel:'chromium',...(native && {env}),headless:true,timeout:125000,viewport:{width:1140,height:790},
    locale:'zh-TW',args:['--use-mock-keychain','--disable-component-update','--disable-background-networking','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except='+ext,'--load-extension='+ext]})
  mark('chromium launched')
  const worker=browser.serviceWorkers()[0]||await browser.waitForEvent('serviceworker',{timeout:140000})

 mark('worker')
 report.ua=await browser.pages()[0].evaluate(()=>navigator.userAgent)
 browser.on('request',req=>{if(/^https?:/.test(req.url()))report.network.push(req.url())})
 browser.on('page',p=>{
  p.on('pageerror',e=>{console.log(String(e));report.errors.push(String(e))})
  p.on('console',m=>{if(m.type()==='error'||m.text().startsWith('RUNTIME'))console.log(m.text().slice(0,280))})
 })
 if(native){
  if(native.id!==new URL(worker.url()).hostname)throw Error('Extension ID mismatch '+worker.url())
  await worker.evaluate(async()=>{
    await chrome.storage.local.set({'vocalume.uiLanguage':'zh-TW',speechMode:'desktop',languageSettings:{readTarget:'zh'},extensionEnabled:true})
  })
  mark('direct native permission verified')
 }else if(!sak&&!pilot){
  await worker.evaluate(async()=>{
    await chrome.storage.local.set({'vocalume.uiLanguage':'zh-TW',speechMode:'desktop',languageSettings:{readTarget:'zh'},extensionEnabled:true})
    self.queueOut=[]
    chrome.runtime.connectNative=name=>{
      if(name!=='org.jtl.companion')throw Error('UI sync disabled for this benchmark')
      const port={onMessage:{addListener:f=>self.receive=f},onDisconnect:{addListener:()=>{}},
        postMessage:m=>self.queueOut.push(m),disconnect:()=>{}}
      return port
    }
  })
  mark('native port ready')
  const replies=[]
  const {decoder}=createRequire(import.meta.url)(join(root,'desktop/windows-host.cjs'))
  host=spawn(binary,[join(support,'bench-host.cjs')],{env:{...env,ELECTRON_RUN_AS_NODE:'1'},stdio:['pipe','pipe','inherit']})
  host.stdout.on('data',decoder(msg=>{
    report.events.push({at:Date.now()-clock,id:msg.id,event:msg.event||'reply',ok:msg.ok,text:msg.text||msg.result?.text||msg.error})
    replies.push(msg)
  }))
  const pump=async()=>{
    while(running){
      const jobs=await worker.evaluate(messages=>{
        for(const msg of messages) self.receive(msg)
        return self.queueOut.splice(0)
      },replies.splice(0))
      for(const job of jobs){
        report.requests.push({at:Date.now()-clock,...job})
        const body=Buffer.from(JSON.stringify({...job,launch:false}))
        const header=Buffer.alloc(4);header.writeUInt32LE(body.length)
        host.stdin.write(Buffer.concat([header,body]))
      }
      await wait(5)
    }
  }
  void pump().catch(e=>{if(running)console.error(e)})

 }
 api=await browser.newPage()
 await api.goto(new URL(sak?'manifest.json':pilot?'pilot.html':'offscreen.html',worker.url()).href)
 if(pilot){
  await api.waitForFunction(()=>!!globalThis.pilot)
  await api.locator('input').setInputFiles(installed)
  await worker.evaluate(async()=>{
   chrome.runtime.connectNative=name=>{
    if(name!=='org.jtl.companion')throw Error('No desktop access during SDK experiment')
    return chrome.runtime.connect({name:'pilot-local'})
   }
   await chrome.storage.local.set({'vocalume.uiLanguage':'zh-TW',speechMode:'desktop',languageSettings:{readTarget:'zh'},extensionEnabled:true})
  })
  mark('isolated SDK test only')
 }
 if(sak){
  report.settings=await worker.evaluate(async()=>{const {settings:s}=await chrome.storage.local.get('settings');return [s.display,s.targetLanguage,s.selectionReplace,s.selectedModelId,s.engineSource,await chrome.permissions.getAll()]})
  console.log(report.settings)
 }
 await wait(350)
 mark('browser ready')
 const open=async(html,width=1140,height=790)=>{
  const page=await browser.newPage()
  await page.setViewportSize({width,height})
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:html}))
  await page.goto('https://example.invalid/fixture')
  await page.bringToFront()
  await wait(300)
  const id=await worker.evaluate(async()=> (await chrome.tabs.query({url:'https://example.invalid/*',active:true}))[0].id)
  if(sak){
   await worker.evaluate(tabId=>chrome.scripting.executeScript({target:{tabId},files:['content-scripts/content.js']}),id)
   await wait(120)
  }
  const command=(op,options={})=>worker.evaluate(([id,m])=>chrome.tabs.sendMessage(id,m),[id,sak?op==='state'?{type:'page:state'}:{type:'page:command',command:({start:'toggle',select:'selection',swap:'bilingual'})[op]||op}:vl?{type:op==='select'?'reader-selection':op==='state'?'reader-state':'reader-page',action:op,...options}:{op,...options}])
  const ui=async()=>{
   const cdp=await browser.newCDPSession(page)
   try{
    const {root}=await cdp.send('DOM.getDocument',{depth:-1,pierce:true})
    const found=[]
    async function visit(node){
     if(['VOCALUME-READER-UI','SAKUTTO-POP'].includes(node.nodeName)){
      for(const region of node.shadowRoots||[]){
       const {object}=await cdp.send('DOM.resolveNode',{nodeId:region.nodeId})
       const {result}=await cdp.send('Runtime.callFunctionOn',{objectId:object.objectId,returnByValue:true,functionDeclaration:"function(){return [this.host,...this.querySelectorAll('.bubble,.fab,.pill,.card,[role=dialog]')].map(el=>[el.tagName,el.className,el.getBoundingClientRect().toJSON(),el.innerText])}"})
       found.push(...(result.value||[]))
      }
     }
     for(const child of node.children||[])await visit(child)
    }
    await visit(root)
    return found
   }finally{await cdp.detach()}
  }
  return {page,command,ui}
 }
 const save=async()=>{
  if(native&&suite==='blind3')report.headingAudit=await app.evaluate(()=>globalThis.__vlBlindAudit)
  if(pilot)report.pilot=await api.evaluate(()=>globalThis.pilot)
  if(sak)Object.assign(report,await api.evaluate(async()=>({backend:await chrome.runtime.sendMessage({type:'engine:status'})})))
  await writeFile(out,JSON.stringify(report,null,1))
 }
 const {run}=await import(suite==='port'||suite==='interrupt'?'./direct-check.mjs':suite==='compat'?'./compat.mjs':suite==='smoke'?'./smoke.mjs':'./suites.mjs')
 await run({report,open,wait,suite,vl,api,worker,save,out})
 if(native&&!(await native.started()).includes('org.jtl.companion'))throw Error('No native launch')
 await save()
} catch(e){report.error=String(e.stack);console.error(e);process.exitCode=1}
finally{
 clearInterval(sampler);running=false
 if(native)report.native.started=await native.started()
 if(pilot&&api){
  report.pilot=await api.evaluate(()=>globalThis.pilot).catch(()=>null)
  await api.evaluate(()=>globalThis.disposePilot()).catch(()=>{})
 }
 if(sak&&api)Object.assign(report,await api.evaluate(async()=>({backend:await chrome.runtime.sendMessage({type:'engine:status'})})).catch(()=>({})))
 await writeFile(out,JSON.stringify(report,null,1))
 await browser?.close().catch(()=>{})
 host?.stdin.end()
 await app?.close().catch(()=>{})
}
