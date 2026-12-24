// Additional coverage for first launch, real disclosure contents, help text,
// keyboard focus and the inspector. No models or personal profiles.
const fs=require('node:fs'), os=require('node:os'), path=require('node:path')
const assert=require('node:assert/strict')
const { _electron:electron }=require('playwright')
const output=path.resolve(process.argv[2] || 'ui-panels')
fs.mkdirSync(output,{recursive:true})
const report={checks:[],failures:[]}
function measure(){
  const issues=[]
  const shell=document.querySelector('.settings-shell,.setup-shell')
  for (const el of [shell,...shell.querySelectorAll('button,summary,label,select,textarea,details,main,header,.workspace-canvas,.inspector,.settings-content,.control-section,.settings-disclosure,.file-media,.settings-grid,[role=tabpanel]')]) {
    const box=el.getBoundingClientRect()
    if (!box.width || !box.height || el.closest('[hidden]') || !el.checkVisibility()) continue
    if(el.clientWidth && el.scrollWidth>el.clientWidth+1)
      issues.push([el.id||el.className||el.tagName,el.innerText.slice(0,42),el.clientWidth,el.scrollWidth])
  }
  return issues
}
async function visit(setup) {
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'vl-panel-'))
  const app=await electron.launch({
    args:[path.join(__dirname,'../e2e/isolated-bootstrap.cjs'),'--user-data-dir='+profile,'--disable-gpu','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
    env:{...process.env,JTL_UI_PROFILE:profile,JTL_UI_TEST_COMPANION:'0',JTL_UI_BUILD:process.env.UI_PACKAGED_MAIN||'',SKIP_ONBOARDING:setup?'':'1'},timeout:90000
  })
  try {
    let page
    for(let i=0;i<450&&!page;i++) {
      page=app.windows().find(w=>w.url().endsWith('/index.html'))
      if(!page)await new Promise(resolve=>setTimeout(resolve,100))
    }
    assert(page)
    page.on('pageerror',e=>report.failures.push(e.message))
    await page.waitForSelector(setup?'.setup-shell':'.settings-tabs')
    const sw=page.locator('.translation-switch')
    await sw.waitFor()
    const inspect=async (name,takeShot=false)=>{
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
      const problems=await page.evaluate(measure)
      report.checks.push(name)
      if(problems.length)report.failures.push([name,problems])
      if(takeShot||problems.length) {
        const encoded=await app.evaluate(async ({BrowserWindow})=>{
          const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/index.html'))
          return (await win.capturePage()).toPNG().toString('base64')
        })
        fs.writeFileSync(path.join(output,name+'.png'),Buffer.from(encoded,'base64'))
      }
    }
    for (const lang of ['en','zh-TW','ja','ko']) {
      await page.locator('.interface-language select').selectOption(lang)
      await page.waitForFunction(lang=>document.documentElement.lang===lang,lang)
      for (const [width,zoom] of [[980,1],[520,1],[480,1.5]]) {
        const tag=lang+'-'+width
        await app.evaluate(({BrowserWindow},[width,zoom])=>{
          const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/index.html'))
          win.setSize(width,width===980?760:width===520?720:600)
          win.webContents.setZoomFactor(zoom)
        },[width,zoom])
        await page.waitForTimeout(180)
        if(setup) { await inspect(tag+'-setup',lang==='en'||lang==='zh-TW'); continue }
        await page.click('#settings-tab-translate')
        if(width===980) {
          const toggle=page.locator('.inspector-toggle')
          const language=await page.locator('.interface-language select').boundingBox()
          const button=await toggle.boundingBox()
          assert(language && button && button.x-language.x-language.width>=12,tag+' language and inspector gap')
          assert(Math.abs(button.y+button.height/2-language.y-language.height/2)<2,tag+' inspector alignment')
          await toggle.focus()
          await page.keyboard.press('Space')
          await page.waitForSelector('.settings-shell[data-inspector=false]')
          assert(!await page.isVisible('#settings-panel-translate .inspector'))
          await inspect(tag+'-collapsed', lang==='en')
          await page.keyboard.press('Enter')
          await page.waitForSelector('#settings-panel-translate .inspector')
        }
        for(const tab of ['translate','subtitles','models','more','text','files']) {
          await page.click('#settings-tab-'+tab)
          const active=page.locator('#settings-panel-'+tab)
          const open=async value=>active.evaluate((el,value)=>{
            for(const item of el.querySelectorAll('details')) {
              if(value) item.dataset.wasOpen=String(item.open)
              item.open=value||item.dataset.wasOpen==='true'
              if(!value) delete item.dataset.wasOpen
            }
            document.querySelector('.settings-content').scrollTop=0
            document.querySelector('.settings-shell').scrollTop=0
          },value)
          await open(true)
          await inspect(tag+'-'+tab,lang==='en'&&width===980)
          await open(false)
        }
      }
    }
  } finally { await app.close() }
}
visit(true).then(()=>visit(false)).catch(e=>report.failures.push(e.stack)).finally(()=>{
  fs.writeFileSync(path.join(output,'panels.json'),JSON.stringify(report,null,2))
  console.log({checks:report.checks.length,failures:report.failures.length})
  if(report.failures.length)process.exitCode=1
})
