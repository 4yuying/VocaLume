// Isolated diagnostic. No patched browser APIs, text trace, network log, or app stdout dump.
// No arguments: exercise parsers only. Real run requires explicit paths and verified hashes.
import fs from 'node:fs'
import {join} from 'node:path'
import vm from 'node:vm'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
import {register} from './native-port.mjs'

function nativeTimes(out,now=Date.now){
 let rest=''
 return data=>{
  const lines=(rest+String(data)).split('\n')
  rest=lines.pop().slice(-512)
  for(const line of lines){
   const row=line.match(/\[slm-worker\].*Model phase native-timing (\d+) (done|cancelled) \d+ \d+ \d+ (\d+) (\d+)\b/)
   if(row&&out.native.length<64)out.native.push([now(),+row[1],+(row[2]==='done'),+row[3],+row[4]])
   if(/Model loaded .*decoder=direct/.test(line))out.direct=1
  }
 }
}
// Runs on the disposable test App's existing desktop socket. Only record receipts.
function observeDesktop({app},path){
 const home=app.getPath('userData')
 if(home!==process.env.HOME||!home.startsWith(process.env.W+'/tmp/vl-port-')||
    path!==home+'/Library/Application Support/JapaneseLiveCaption/desktop.sock')return 0
 const server=process._getActiveHandles().find(h=>h.listening&&h.address?.()===path)
 if(!server)return 0
 const stats=globalThis.__vlPassages={events:[],faults:0}
 server.on('connection',socket=>{
  if(!socket.listenerCount('data')){stats.faults++;return}
  let rest=''
  socket.on('data',chunk=>{
   const at=Date.now()
   const lines=(rest+String(chunk)).split('\n')
   rest=lines.pop()
   if(rest.length>2000000){stats.faults++;rest=''}
   for(const line of lines){
    try{
     const msg=JSON.parse(line)
     if(stats.events.length<64&&Number.isSafeInteger(msg.id)){
      const code=['translate','status','prepare-text','cancel-translation'].indexOf(msg.op)+1
      stats.events.push([at,msg.id,code,Number(!!msg.pageRun)])
     }
    }catch{stats.faults++}
   }
  })
 })
 return 1
}
function observeWorker(){
 const rec=globalThis.__vlPageTimes={events:[],active:-1,number:0}
 chrome.runtime.onMessage.addListener((msg,from)=>{
  if(from.tab?.id===rec.active&&msg?.type==='reader-translate'&&rec.events.length<64){
   rec.events.push([Date.now(),++rec.number,Number(msg.priority===true),Number(!!msg.pageRun)])
  }
 })
}
function observeDOM(isLong){
 const p=document.querySelector(isLong?'[data-bench-id="standfirst"]':'[data-k="p0"]')
 if(!p||!p.getClientRects().length||p.getBoundingClientRect().top>=innerHeight)return 0
 const t=window.__vlPassages={firstBlock:0,leadBlock:0,firstPreview:0,firstFull:0,lastFull:0,frames:0,visible:0,changes:0}
 const read=()=>{
  const now=Date.now()
  if(!t.firstBlock&&document.querySelector('[data-vlr-block]'))t.firstBlock=now
  if(!t.leadBlock&&p.hasAttribute('data-vlr-block'))t.leadBlock=now
  const line=p.querySelector(':scope > .vlr-tr')
  if(!line)return
  const v=line.textContent.trim()
  if(!/[\u3400-\u9fff]/u.test(v))return
  if(v.endsWith('…')){
   if(!t.firstPreview)t.firstPreview=now
   return
  }
  if(!t.firstFull){
   t.firstFull=now
   requestAnimationFrame(()=>requestAnimationFrame(()=>{t.frames=Date.now()}))
  }
  t.lastFull=now;t.changes++
 }
 const markers=new MutationObserver(()=>{if(!t.leadBlock)read();if(t.leadBlock)markers.disconnect()})
 markers.observe(document.body,{attributes:true,subtree:true,attributeFilter:['data-vlr-block']})
 new MutationObserver(read).observe(p,{subtree:true,childList:true,characterData:true})
 window.__vlVisible=()=>{
  const line=p.querySelector(':scope > .vlr-tr')
  if(!line)return 0
  const b=line.getBoundingClientRect()
  return Number(b.bottom>0&&b.top<innerHeight&&b.width>0&&b.height>0&&getComputedStyle(line).visibility==='visible'&&
   /[\u3400-\u9fff]/u.test(line.textContent)&&!line.textContent.trim().endsWith('…'))
 }
 return 1
}
function summarize(data){
 const rel=x=>x?x-data.command:null
 const bg=data.worker[0]?.[0]
 const app=data.socket.find(r=>r[2]===1)?.[0]
 const job=data.native.find(r=>r[2]&&r[0]>=app)
 const completed=data.dom.lastFull
 const estimate=job?job[0]-job[3]/1000:0
 return {firstBlock:rel(data.dom.firstBlock),leadBlock:rel(data.dom.leadBlock),worker:rel(bg),app:rel(app),
  nativeStartEstimate:job?Math.round((job[0]-data.command-job[3]/1000)*1000)/1000:null,
  nativeReceipt:rel(job?.[0]),nativeDurationUs:job?.[3]??null,stepMaxUs:job?.[4]??null,
  preview:rel(data.dom.firstPreview),firstFull:rel(data.dom.firstFull),lastFull:rel(completed),
  backgroundToAppMs:bg&&app?app-bg:null,backgroundToDOMMs:bg&&completed?completed-bg:null,
  possibleOrder:+(!!job&&estimate>=app-2&&job[0]<=completed+25)}
}
function numbersOnly(x){
 if(x===null||Number.isFinite(x))return
 assert.ok(x&&typeof x==='object')
 for(const val of Object.values(x))numbersOnly(val)
}
function selfTest(){
 let onMessage,connection,data
 const passive={chrome:{runtime:{onMessage:{addListener(fn){onMessage=fn}}}}}
 vm.runInNewContext('('+observeWorker.toString()+')()',passive)
 passive.__vlPageTimes.active=3
 onMessage({type:'reader-translate',text:'ignored'},{tab:{id:2}})
 onMessage({type:'reader-translate',text:'ignored'},{tab:{id:3}})
 assert.equal(passive.__vlPageTimes.events.length,1)
 numbersOnly(passive.__vlPageTimes)
 const home='/tmp/unit/tmp/vl-port-unit',path=home+'/Library/Application Support/JapaneseLiveCaption/desktop.sock'
 const server={listening:true,address:()=>path,on(k,fn){assert.equal(k,'connection');connection=fn}}
 const sandbox={app:{getPath:()=>home},path,process:{env:{HOME:home,W:'/tmp/unit'},_getActiveHandles:()=>[server]}}
 assert.equal(vm.runInNewContext('('+observeDesktop.toString()+')({app},path)',sandbox),1)
 connection({listenerCount:()=>1,on(k,fn){assert.equal(k,'data');data=fn}})
 data('{"id":57,"op":"tran')
 data('slate","text":"discard-me"}\n')
 assert.deepEqual(Array.from(sandbox.__vlPassages.events[0].slice(1)),[57,1,0])
 numbersOnly(sandbox.__vlPassages)
 const test={command:2000,worker:[[2021,1,0,0]],socket:[[2022,2,2,0],[2026,3,1,0]],dom:{firstBlock:2004,firstFull:2230,lastFull:2230},native:[],direct:0}
 const feed=nativeTimes(test,()=>2220)
 feed('non-numeric output not retained\n[slm-worker] Model loaded (backend=metal, decoder=direct, PLaMo 3)\n[slm-worker] Model phase nati')
 feed('ve-timing 5 done 370 0 0 192500 21700 0.1 4 0 0\n')
 const m=summarize(test)
 assert.equal(test.direct,1);assert.equal(m.nativeStartEstimate,27.5);assert.equal(m.backgroundToAppMs,5)
 assert.equal(m.backgroundToDOMMs,209);assert.equal(m.possibleOrder,1)
 assert.equal(summarize({...test,native:[]}).nativeDurationUs,null)
 numbersOnly(test);numbersOnly(m)
 assert.throws(()=>numbersOnly({...m,unexpected:'raw'}))
 for(const n of [42,43,44]){
  const prev=JSON.parse(fs.readFileSync(new URL('../validation/V'+n+'.json',import.meta.url)))
  const t=prev.pages.at(-1).start-prev.clock
  const out={native:[]}
  for(const [at,line]of prev.phases)nativeTimes(out,()=>at)(line+'\n')
  const first=out.native.find(r=>r[0]>t)
  assert.equal(first[1],25)
  assert.equal(Math.round(first[0]-t-first[3]/1000),[33,21,2804][n-42])
 }
 console.log('Offline parser and numeric-only checks passed. No App or browser launched.')
}
const prepare=String.raw`
from pathlib import Path
import sys,hashlib,re,stat,zipfile
app,archive,target=map(Path,sys.argv[1:4])
def verified(p,expected):
 assert re.fullmatch('[0-9a-f]{64}',expected)
 h=hashlib.sha256()
 with p.open('rb')as fp:
  for part in iter(lambda:fp.read(1024*1024),b''):h.update(part)
 assert h.hexdigest()==expected
verified(app.parent.parent/'Resources/app.asar',sys.argv[4])
verified(archive,sys.argv[5])
with zipfile.ZipFile(archive)as z:
 files=[i for i in z.infolist() if not i.is_dir()]
 assert len(files)==len(set(i.filename for i in files))==298
 assert sum(i.file_size for i in files)<100*1024*1024
 for i in files:
  p=Path(i.filename)
  assert not stat.S_ISLNK(i.external_attr>>16) and not p.is_absolute() and '..' not in p.parts
  out=target/p
  out.parent.mkdir(exist_ok=True,parents=True)
  with out.open('xb')as f:f.write(z.read(i))
`
async function run(){
 const w=process.env.W
 assert.equal(process.env.VL_DIAGNOSTIC,'isolated')
 assert.equal(w,'/Volumes/VLWeb471')
 assert.equal(process.env.TMPDIR,join(w,'tmp'))
 assert.equal(fs.realpathSync(join(w,'tmp')),join(w,'tmp'))
 const binary=fs.realpathSync(process.env.VL_APP_BIN)
 assert.ok(binary.startsWith('/Volumes/')&&binary.endsWith('/VocaLume.app/Contents/MacOS/VocaLume'))
 const archive=fs.realpathSync(process.env.VL_DIAG_ZIP)
 assert.ok(archive.endsWith('.zip'))
 const installed=join(process.env.HOME,'Library/Application Support/live-translate/models/gguf/plamo-3-translate-0.8b-Q4_K_M.gguf')
 fs.accessSync(installed)
 const dir=fs.mkdtempSync(join(w,'tmp/vl-port-'))
 const root=join(dir,'extension')
 const support=join(dir,'Library/Application Support/JapaneseLiveCaption')
 const report={stage:1,ok:0,direct:0,native:[],attempts:0,starts:0,passes:[]}
 const output=join(dir,'timing.json')
 const save=()=>{numbersOnly(report);fs.writeFileSync(output,JSON.stringify(report,null,1),{mode:0o600})}
 fs.writeFileSync(join(w,'tmp','dispatch-'+Date.now()+'.location'),dir,{flag:'wx',mode:0o600})
 const env={PATH:process.env.PATH,LANG:'en_US.UTF-8',W:w,TMPDIR:join(w,'tmp'),HOME:dir,CFFIXED_USER_HOME:dir,SKIP_ONBOARDING:'1',VOCALUME_CAPTION_TIMING:'1'}
 process.chdir(w)
 let app,browser,aborted=false
 const close=async()=>{
  await browser?.close().catch(()=>{})
  await app?.close().catch(()=>{})
 }
 const watchdog=setTimeout(async()=>{
  aborted=true;report.stage=-report.stage;save()
  await close()
 },85000)
 const stop=setTimeout(()=>{aborted=true;save();process.exit(2)},97000)
 try{
  execFileSync('/usr/bin/python3',['-c',prepare,binary,archive,root,process.env.VL_DIAG_ASAR_SHA,process.env.VL_DIAG_ZIP_SHA],{stdio:'ignore',timeout:18000})
  const manifest=JSON.parse(fs.readFileSync(join(root,'manifest.json')))
  assert.equal(manifest.version,'4.7.1')
  const {chromium,_electron:electron}=createRequire(join(w,'bench/run.mjs'))('playwright')
  const {docs}=await import('./fixtures.mjs')
  assert.ok(docs.long.includes('data-bench-id="standfirst"')||docs.long.includes("data-bench-id='standfirst'"))
  fs.mkdirSync(join(dir,'models/gguf'),{recursive:true})
  fs.symlinkSync(installed,join(dir,'models/gguf',installed.split('/').at(-1)))
  fs.mkdirSync(support,{recursive:true})
  fs.copyFileSync(join(root,'desktop/windows-host.cjs'),join(support,'bench-host.cjs'))
  fs.writeFileSync(join(dir,'config.json'),JSON.stringify({translationEngine:'offline-plamo3',isFirstRun:false,hasCompletedSetup:true,uiLanguageChoice:'en',slmKvCacheQuant:true}))
  assert.equal(execFileSync(binary,['-p','require("node:os").homedir()'],{env:{...env,ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',timeout:9000,stdio:['ignore','pipe','ignore']}).trim(),dir)
  report.stage=2
  const flags=['--use-mock-keychain','--no-first-run','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']
  app=await electron.launch({executablePath:binary,args:['--user-data-dir='+dir,'--use-fake-device-for-media-stream',...flags],env,timeout:18000})
  assert.ok(await app.evaluate(({app})=>app.isPackaged&&app.getVersion()==='4.7.1'&&app.getPath('userData')===process.env.HOME))
  app.process().stdout.on('data',nativeTimes(report))
  const path=join(support,'desktop.sock')
  for(let i=0;i<80&&!fs.existsSync(path);i++)await sleep(100)
  assert.equal(await app.evaluate(observeDesktop,path),1)
  const registration=await register({binary,root,dir,support})
  report.stage=3
  assert.ok(!aborted)
  browser=await chromium.launchPersistentContext(join(dir,'browser'),{channel:'chromium',env,headless:true,timeout:16000,viewport:{width:1140,height:790},locale:'zh-TW',args:[...flags,'--disable-component-update','--disable-sync','--disable-extensions-except='+root,'--load-extension='+root]})
  const worker=browser.serviceWorkers()[0]||await browser.waitForEvent('serviceworker',{timeout:9000})
  assert.equal(new URL(worker.url()).hostname,registration.id)
  await worker.evaluate(()=>chrome.storage.local.set({'vocalume.uiLanguage':'zh-TW',speechMode:'desktop',languageSettings:{readTarget:'zh'},extensionEnabled:true}))
  await worker.evaluate(observeWorker)
  const url='https://example.invalid/fixture'
  for(const long of [false,true]){
   report.stage=long?5:4
   assert.ok(!aborted)
   const page=await browser.newPage()
   await page.route('**/*',r=>{
    if(r.request().url()===url)return r.fulfill({contentType:'text/html',body:long?docs.long:docs.cold})
    report.attempts++;return r.abort()
   })
   await page.goto(url,{timeout:4000})
   await page.bringToFront()
   await sleep(300)
   const tab=await worker.evaluate(async()=> (await chrome.tabs.query({url:'https://example.invalid/*',active:true}))[0].id)
   assert.equal(await page.evaluate(observeDOM,long),1)
   const current={number:+long+1,command:0,ack:0,worker:[],socket:[],native:[],dom:{},faults:0}
   report.passes.push(current)
   const start=await worker.evaluate(async tab=>{
    const w=globalThis.__vlPageTimes
    w.events=[];w.active=tab
    const command=Date.now()
    const result=await chrome.tabs.sendMessage(tab,{type:'reader-page',action:'start',mode:'bilingual'})
    return [command,Date.now(),Number(result?.ok&&result.active)]
   },tab)
   ;[current.command,current.ack,current.accepted]=start
   assert.equal(current.accepted,1)
   try{
    await page.waitForFunction(long?()=>window.__vlPassages.frames:()=>document.querySelectorAll('p > .vlr-tr').length===2&&[...document.querySelectorAll('p > .vlr-tr')].every(e=>!e.textContent.trim().endsWith('…')),{},{timeout:long?13000:22000,polling:80})
    await sleep(140)
   }finally{
    current.dom=await page.evaluate(()=>({...window.__vlPassages,visible:window.__vlVisible()}))
    current.worker=await worker.evaluate(()=>globalThis.__vlPageTimes.events)
    const socket=await app.evaluate(()=>globalThis.__vlPassages)
    current.socket=socket.events.filter(a=>a[0]>=current.command)
    current.faults=socket.faults
    current.native=report.native.filter(a=>a[0]>=current.command)
    current.summary=summarize(current)
    save()
   }
   await worker.evaluate(tab=>chrome.tabs.sendMessage(tab,{type:'reader-page',action:'restore'}),tab)
   await page.close()
   assert.ok(current.dom.visible&&current.dom.firstFull&&current.worker.length&&current.socket.length)
  }
  report.starts=(await registration.started()).split('\n').filter(v=>v==='org.jtl.companion').length
  report.ok=Number(!aborted&&report.direct===1&&report.passes[1].summary.possibleOrder===1&&report.starts===1&&report.passes.every(p=>!p.faults)&&report.attempts===0)
 }finally{
  await close();clearTimeout(watchdog);clearTimeout(stop)
  save()
 }
}
if(process.argv.length===2)selfTest()
else if(process.argv.length===3&&process.argv[2]==='run'){
 process.umask(0o077)
 run().catch(()=>{process.exitCode=1})
}else process.exitCode=2
