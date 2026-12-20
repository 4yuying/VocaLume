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
const model = 'plamo-3-translate-0.8b-Q4_K_M.gguf'
const installed = join(homedir(),'Library/Application Support/live-translate/models/gguf',model)
await access(installed)
await mkdir(join(dir,'models/gguf'),{recursive:true})
await symlink(installed,join(dir,'models/gguf',model))
await copyFile(join(root,'desktop/windows-host.cjs'),join(dir,'host.cjs'))
await writeFile(join(dir,'config.json'),JSON.stringify({translationEngine:'offline-plamo3',
  isFirstRun:false,hasCompletedSetup:true,uiLanguageChoice:'en',slmKvCacheQuant:true}))
const clock = Date.now()
const report = { phases:[], requests:[], events:[] }
const mark = value=>report.phases.push([Date.now()-clock,value])
let app, browser, host, running=true
const paragraphs=[
  '新しいマイクを使っているので、声が聞き取りにくかったら、チャットで教えてください。音量を調整してから、昨日の試合を一緒に振り返りたいと思います。',
  '来週の火曜日は配信しません。', '次の試合は土曜日に行われます。',
  '次回の予定については明日の朝にお知らせします。', '画面が止まったらページを更新してみてください。',
  '最初に参加してくれた皆さん、本当にありがとうございます。', 'このゲームは来月発売される予定です。',
  '新しい衣装を公開する前に、少しだけ休憩します。'
]
try {
  app=await electron.launch({args:[resolve('e2e/isolated-bootstrap.cjs'),'--use-fake-device-for-media-stream'],
    env:{...process.env,JTL_UI_PROFILE:dir,JTL_UI_TEST_COMPANION:'1',JTL_UI_BUILD:resolve(process.env.VL_MAIN || 'out/main/index.js'),VOCALUME_CAPTION_TIMING:'1',SKIP_ONBOARDING:'1'},timeout:60000})
  app.process().stdout.on('data',data=>{
    for(const line of String(data).split('\n')) if (/\[slm-worker\].*(Model phase|Model loaded|Getting llama|Loading model|inference budget)/.test(line))
      mark(line.replace(/Loading model:.*/,'Loading model'))
  })
  await app.firstWindow()
  for(let i=0;i<300 && !await access(join(dir,'desktop.sock')).then(()=>true,()=>false);i++)await wait(100)
  await access(join(dir,'desktop.sock'))
  mark('companion ready')
  browser=await chromium.launchPersistentContext(join(dir,'browser'),{channel:'chromium',headless:true,viewport:{width:1280,height:860},
    args:['--disable-background-networking','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except='+root,'--load-extension='+root]})
  const worker=browser.serviceWorkers()[0]||await browser.waitForEvent('serviceworker')
  await worker.evaluate(async()=>{
    await chrome.storage.local.set({speechMode:'desktop',languageSettings:{readTarget:'zh'},extensionEnabled:true})
    self.queueOut=[]
    chrome.runtime.connectNative=name=>{
      if(name!=='org.jtl.companion')throw Error('UI sync disabled for this benchmark')
      const port={onMessage:{addListener:f=>self.receive=f},onDisconnect:{addListener:()=>{}},
        postMessage:m=>self.queueOut.push(m),disconnect:()=>{}}
      return port
    }
  })
  const replies=[]
  const {decoder}=createRequire(import.meta.url)(join(root,'desktop/windows-host.cjs'))
  host=spawn(process.execPath,[join(dir,'host.cjs')],{stdio:['pipe','pipe','inherit']})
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
  const page=await browser.newPage()
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ja"><meta charset="utf-8"><body><main>'+paragraphs.map(t=>'<p>'+t+'</p>').join('')+'</main></body></html>'}))
  await page.goto('https://example.invalid/fixture')
  await page.waitForTimeout(500)
  const id=await worker.evaluate(async()=> (await chrome.tabs.query({url:'https://example.invalid/*'}))[0].id)
  const command=message=>worker.evaluate(([id,message])=>chrome.tabs.sendMessage(id,message),[id,message])
  await page.evaluate(()=>{
    window.observed=[]
    new MutationObserver(()=>{
      const lines=[...document.querySelectorAll('main p')].map(p=>p.querySelector('.vlr-tr')?.textContent||'')
      if(JSON.stringify(lines)!==JSON.stringify(window.observed.at(-1)?.lines)) window.observed.push({at:Date.now(),lines})
    }).observe(document.body,{childList:true,subtree:true,characterData:true})
  })
  const text=async (name,message)=>{
    const start=Date.now()
    const result=await command(message)
    report[name]={ms:Date.now()-start,result}
  }
  // Use an extension page as a sender for typed drafts and chat.
  const api=await browser.newPage()
  await api.goto(new URL('offscreen.html',worker.url()).href)
  await wait(500)
  mark('browser ready')
  const ask=async (name,message)=>{
    const start=Date.now()
    const result=await api.evaluate(m=>chrome.runtime.sendMessage(m),message)
    report[name]={ms:Date.now()-start,result}
  }
  const cold={type:'translate',direction:'ja-zh',text:'今日は少し早めに配信を終わります。'}
  await ask('cold',cold)
  if(!report.cold.result?.ok)throw Error(JSON.stringify(report.cold))
  await ask('cached',cold)
  await page.bringToFront()
  report.pageAt=Date.now()-clock
  await text('start',{type:'reader-page',action:'start',mode:'bilingual'})
  await wait(65)
  const selection={type:'reader-translate',direction:'ja-zh',text:'少しだけ待ってください。',priority:true,local:true}
  await Promise.all([ask('selectionDuringPage',selection),ask('draftDuringPage',{type:'make-draft',direction:'zh-ja',text:'我還沒下播，等我把這一場打完再一起看重播。'})])
  await page.waitForFunction(n=>[...document.querySelectorAll('main p .vlr-tr')].filter(el=>el.textContent&&!el.textContent.endsWith('…')).length===n,paragraphs.length,{timeout:60000})
  await ask('selectionWarm',{...selection,text:'会場の入り口はどこですか。'})
  await ask('selectionRepeat',selection)
  mark('done')
  // Independent language probes run after timing. No reference answers.
  for(const [name,direction,text] of [
    ['patch','en-zh','The patch only fixes the overlay. It does not change the microphone volume.'],
    ['clips','ja-zh','アーカイブは残すけど、切り抜きはまだ出さないでね。'],
    ['membership','ja-zh','ミナトさん、初見なのにメンバー登録までしてくれてありがとう！'],
    ['time','ja-zh','午後8時半に集合です。開演は9時なので間違えないでね。']
  ]) await ask(name,{type:'reader-translate',direction,text,priority:true,local:true})
} catch(error) {report.error=String(error);process.exitCode=1}
finally {
  running=false
  if(browser){
    const page=browser.pages().find(p=>p.url().includes('example.invalid'))
    report.observed=await page?.evaluate(()=>window.observed).catch(()=>[])||[]
    for (const event of report.observed) event.at-=clock+report.pageAt
    report.firstReadable=report.observed.find(e=>e.lines[0]?.match(/\p{Script=Han}/gu)?.length>=4)?.at
    report.firstParagraph=report.observed.find(e=>e.lines[0]&&!e.lines[0].endsWith('…'))?.at
    report.fullPage=report.observed.find(e=>e.lines.length===paragraphs.length&&e.lines.every(t=>t&&!t.endsWith('…')))?.at
    await browser.close().catch(()=>{})
  }
  host?.stdin.end()
  await app?.close().catch(()=>{})
  await writeFile(out,JSON.stringify(report,null,2))
  console.log(report.error||[report.cold?.ms,report.firstReadable,report.fullPage,report.selectionDuringPage?.ms,report.draftDuringPage?.ms])
}
