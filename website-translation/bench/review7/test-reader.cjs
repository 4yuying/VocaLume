// Browser verification with a new profile, no website permissions or network.
'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {pathToFileURL}=require('node:url')
const assert=require('node:assert/strict')
const {createRequire}=require('node:module')
const {chromium}=createRequire(path.join(process.cwd(),'test-report.cjs'))('playwright')
const src=path.resolve(process.argv[2])
const results=path.resolve(process.argv[3])
async function check(){
 const lab='/Volumes/VLWeb7'
 assert.equal(fs.realpathSync(process.cwd()),lab)
 assert.equal(fs.realpathSync(process.env.TMPDIR),lab+'/tmp')
 const profile=fs.mkdtempSync(path.join(process.env.TMPDIR,'reader-ui2-'))
 const home=path.join(profile,'home')
 fs.mkdirSync(home)
 const env={HOME:home,CFFIXED_USER_HOME:home,PATH:process.env.PATH,TMPDIR:process.env.TMPDIR,LANG:'en_US.UTF-8'}
 const context=await chromium.launchPersistentContext(path.join(profile,'chromium'),{channel:'chromium',headless:true,env,
  args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--use-mock-keychain','--disable-sync'],
  offline:true,serviceWorkers:'block'})
 const rows=[['畫面','寬度','模式','英文','日文','分數差異','速度欄位','載入錯誤','外部請求','超出畫面']]
 try {
  const page=context.pages()[0]||await context.newPage()
  const network=[],errors=[]
  const url=pathToFileURL(src).href
  page.on('request',r=>{if(r.url()!==url)network.push(r.url())})
  page.on('pageerror',e=>errors.push(e.message))
  for(const width of [320,390,1140])for(const mode of ['light','dark']){
   await page.setViewportSize({width,height:830})
   await page.emulateMedia({colorScheme:mode})
   await page.goto(url)
   assert.deepEqual(errors,[])
   assert.equal(await page.locator('#list article').count(),36)
   assert.equal(await page.locator('#score tbody tr').count(),6)
   assert.equal(await page.locator('#list .trans').count(),108)
   assert.equal(await page.locator('#mainTable tbody tr').count(),7)
   assert.equal(await page.locator('#extra tbody tr').count(),26)
   const wide=()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
   assert.equal(await wide(),0)
   if([390,1140].includes(width)&&mode===(width===390?'dark':'light'))await page.screenshot({path:path.join(profile,width+'.png')})
   const total=await page.evaluate(()=>set.data.filter(d=>d.scores[1]!==d.scores[2]).length)
   for (const control of await page.locator('details summary').all())await control.click()
   assert.equal(await page.locator('#kvTable tbody tr').count(),11)
   assert.equal(await page.locator('#layout tbody tr').count(),6)
   await page.waitForFunction(()=>document.querySelectorAll('img').length===2&&[...document.images].every(x=>x.complete&&x.naturalWidth===320))
   assert.equal(await wide(),0)
   await page.locator('nav a[href="#pairs"]').click()
   for(const lang of ['en','ja','all']){
    const trigger=page.locator('button[data-lang="'+lang+'"]')
    await trigger.click()
    assert.equal(await trigger.getAttribute('aria-pressed'),'true')
    assert.equal(await page.locator('#list article').count(),lang==='all'?36:18)
    const a=await page.evaluate(l=>set.data.filter(d=>(l==='all'||d.lang===l)&&d.scores[1]!==d.scores[2]).length,lang)
    const toggle=page.locator('button[data-diff]')
    await toggle.focus()
    await page.keyboard.press('Space')
    assert.equal(await page.locator('#list article').count(),a)
    assert.equal(await wide(),0)
    await page.keyboard.press('Enter')
    assert.equal(await toggle.getAttribute('aria-pressed'),'false')
   }
   const overflow=await page.evaluate(()=>[...document.querySelectorAll('article,.trans,button')].filter(n=>{
    const r=n.getBoundingClientRect()
    return n.scrollWidth>n.clientWidth+1||r.left<0||r.right>innerWidth+1
   }).length)
   assert.equal(overflow,0)
   assert.deepEqual(errors,[]);assert.deepEqual(network,[])
   rows.push(['離線報告',width,mode,18,18,total,26,errors.length,network.length,overflow])
  }
 }finally{await context.close()}
 const report=rows.map(row=>row.join('\t')).join('\n')+'\n'
 if(fs.existsSync(results))assert.equal(fs.readFileSync(results,'utf8'),report)
 else fs.writeFileSync(results,report,{flag:'wx'})
 console.log('Verified',rows.length-1,'offline views',profile)
}
check().catch(err=>{console.error(err);process.exitCode=1})
