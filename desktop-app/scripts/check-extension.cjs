const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {chromium}=require('playwright')
const root=path.resolve(process.argv[2] || path.join(__dirname,'../../extension'))
const directory=path.resolve(process.argv[3] || 'extension-results')
fs.mkdirSync(directory,{recursive:true})
const label=path.join(directory,'popup')
const profile=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'vocalume-mv3-'))
const stage=path.join(profile,'extension')
const result={label,measurements:[],errors:[]}
fs.cpSync(root,stage,{recursive:true,mode:fs.constants.COPYFILE_FICLONE})
const manifest=JSON.parse(fs.readFileSync(stage+'/manifest.json'))
// Explicitly disable the native bridge on this disposable copy only.
manifest.permissions=manifest.permissions.filter(p=>p!=='nativeMessaging')
fs.writeFileSync(stage+'/manifest.json',JSON.stringify(manifest))
;(async()=>{
 const ctx=await chromium.launchPersistentContext(path.join(profile,'browser'),{headless:true,channel:'chromium',locale:'en-US',viewport:{width:460,height:580},args:['--disable-extensions-except='+stage,'--load-extension='+stage,'--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking','--disable-gpu'],timeout:90000})
 try{
 const sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:35000})
 const url='chrome-extension://'+new URL(sw.url()).host+'/'
 const page=await ctx.newPage()
 page.on('pageerror',err=>result.errors.push(String(err)))
 await page.goto(url+'popup.html')
 const language=page.locator('#uiLanguage')
 await language.waitFor()
 await page.waitForFunction(()=>document.querySelector('main').getAttribute('aria-busy')!=='true')
 await page.waitForTimeout(300)
 const snap=async n=>page.screenshot({path:label+'-'+n+'.png'})
 await snap('auto')
 result.auto=await language.locator('option:checked').innerText()
 assert.equal(result.auto,'Automatic')
 const toggle=page.locator('#translationEnabled')
 await page.waitForSelector('#translationEnabled:enabled')
 for (const lang of process.env.EXT_FAST ? ['en','zh-TW'] : ['en','zh-TW','ja','ko','zh-CN']){
  await language.selectOption(lang)
  await page.waitForFunction(l=>document.documentElement.lang===l,lang)
  const labels=await page.evaluate(()=>({
    translate:document.querySelector('#translationLabel').textContent,
    page:document.querySelector('#readerPage').textContent,
    note:document.querySelector('#translationNote').textContent
  }))
  assert.deepEqual([labels.translate,labels.page],({
    en:['Translation','Translate page'],'zh-TW':['翻譯','翻譯此頁'],'zh-CN':['翻译','翻译此页'],
    ja:['翻訳','ページを翻訳'],ko:['번역','페이지 번역']
  })[lang])
  for (const w of process.env.EXT_FAST ? [460] : [460,360]){
   await page.setViewportSize({width:w,height:580})
   for(const tab of ['text','speech','settings']){
    await page.click('#tab-'+tab)
    await page.waitForTimeout(110)
    const reading=await page.evaluate(()=>{
      const issues=[]
      const selected=Array.from(document.querySelectorAll('[role=tab]')).map(e=>e.innerText)
      const root=document.querySelector('main')
      const visible=e=>!!e.getClientRects().length&&!e.closest('[hidden]')
      for(const e of document.querySelectorAll('main,.workspace,.switch,.reader-actions,button,h1,.task-tabs,.app-header,.translation-power,.task-panel')){
       if(!visible(e))continue
       if(e.clientWidth&&e.scrollWidth>e.clientWidth+1)issues.push((e.id||e.className||e.tagName)+' overflow')
      }
      const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT)
      const range=document.createRange()
      let n
      while((n=walker.nextNode())){
       if(!visible(n.parentElement)||n.parentElement.closest('select,style,textarea,script')) continue
       for(const word of n.textContent.matchAll(/[a-zA-Z]{2,}/g)){
        range.setStart(n,word.index);range.setEnd(n,word.index+word[0].length)
        if(new Set([...range.getClientRects()].filter(r=>r.width).map(r=>Math.round(r.y))).size>1)issues.push('word '+word[0])
       }
      }
      return {selected,auto:document.querySelector('#uiLanguage option[value=auto]').textContent,issues,enabled:document.querySelector('#translationEnabled').checked}
    })
    assert.equal(reading.auto,({en:'Automatic','zh-TW':'自動',ja:'自動',ko:'자동','zh-CN':'自动'})[lang])
    result.measurements.push({lang,w,tab,labels,...reading})
    if(reading.issues.length||['en','zh-TW'].includes(lang)&&w===460)await snap(lang+'-'+w+'-'+tab)
    if(tab==='text'&&w===460&&lang==='en'){await page.locator('#readerTools').scrollIntoViewIfNeeded();await snap('read')}
   }
  }
 }
 await page.setViewportSize({width:460,height:580})
 await language.selectOption('en')
 await page.click('#tab-text')
 await page.evaluate(async()=>chrome.storage.local.set({websiteTextOptInEnabled:true}))
 await toggle.focus();await page.keyboard.press('Space')
 await page.waitForFunction(async()=> (await chrome.storage.local.get('translationEnabled')).translationEnabled===false)
 await page.reload();await page.waitForSelector('#translationEnabled:enabled:not(:checked)')
 await page.waitForTimeout(260)
 await snap('off')
 assert(await page.locator('#websiteText').isChecked(),'stored website choice should survive the pause')
 result.pausedPreference = await page.locator('.master-switch .switch-track').evaluate(e=>getComputedStyle(e).backgroundColor)
 assert.notEqual(result.pausedPreference,'rgb(1, 101, 221)')
 await language.selectOption('zh-TW')
 assert.equal(await page.locator('#translationNote').textContent(),'翻譯已暫停，保留原文與記錄。')
 assert.equal(await page.locator('#readerPage').textContent(),'翻譯此頁')
 await page.waitForFunction(async()=> (await chrome.storage.local.get('vocalume.uiLanguage'))['vocalume.uiLanguage']==='zh-TW')
 await page.waitForTimeout(260)
 assert.equal(await page.locator('#translationNote').textContent(),'翻譯已暫停，保留原文與記錄。')
 await snap('off-zh')
 await toggle.focus();await page.keyboard.press('Space')
 await page.waitForFunction(async()=> (await chrome.storage.local.get('translationEnabled')).translationEnabled===true)
 result.restored=await toggle.isChecked()
 await page.click('#tab-settings')
 const preview=page.locator('#captionPreview')
 await preview.scrollIntoViewIfNeeded()
 await page.evaluate(()=>{
   for (const [key,value] of Object.entries({fontSize:14, japaneseColor:'#ffc355', chineseColor:'#82e1ff', outlineColor:'#330d28',outlineWidth:4})) {
     const el=document.getElementById(key)
     el.value=String(value)
     el.dispatchEvent(new Event('input',{bubbles:true}))
   }
 })
 // popup.js defers input handlers to a microtask. Read styles after the
 // setting is observable by a newly opened view, not during dispatch.
 await page.waitForFunction(async()=>{
   const saved=(await chrome.storage.local.get('subtitleSettings')).subtitleSettings
   return saved?.japaneseColor==='#ffc355'&&saved.chineseColor==='#82e1ff'&&saved.outlineWidth===4&&saved.outlineColor==='#330d28'&&saved.fontSize===14
 })
 result.caption=await page.evaluate(()=>{
   return [...document.querySelectorAll('#captionPreview span')].map(el=>{
     const s=getComputedStyle(el)
     return {color:s.color,shadow:s.textShadow,stroke:s.webkitTextStrokeWidth,order:s.paintOrder}
   })
 })
 assert.deepEqual(result.caption.map(x=>x.color),['rgb(255, 195, 85)','rgb(130, 225, 255)'])
 assert(result.caption.every(x=>x.shadow.includes('4px') && x.shadow.includes('rgb(51, 13, 40)')))
 assert(result.caption.every(x=>x.order.startsWith('stroke')))
 await page.reload()
 await page.waitForFunction(()=>document.querySelector('main').getAttribute('aria-busy')!=='true')
 await page.click('#tab-settings')
 await preview.scrollIntoViewIfNeeded()
 assert.deepEqual(await preview.locator('span').evaluateAll(els=>els.map(el=>getComputedStyle(el).color)),result.caption.map(x=>x.color))
 await snap('custom-outline')
 await page.locator('#showOutline').evaluate(el=>el.click())
 await page.waitForFunction(()=>getComputedStyle(document.querySelector('#captionPreview')).textShadow==='none')
 await page.setViewportSize({width:980,height:700})
 await page.goto(url+'reader/pdf.html')
 await page.waitForTimeout(400)
 await snap('pdf')
 assert(result.restored)
 }finally{await ctx.close()}
})().catch(e=>result.errors.push(e.stack)).finally(()=>{
 fs.writeFileSync(label+'.json',JSON.stringify(result,null,2))
 const problems=result.measurements.filter(r=>r.issues.length)
 console.log({measurements:result.measurements.length,problems:problems.slice(0,4),errors:result.errors})
 if(problems.length||result.errors.length)process.exitCode=1
})
