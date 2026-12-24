// Test the real isolated window, its state transitions, and translation preferences.
const { _electron: electron } = require('playwright')
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const root = path.resolve(__dirname, '..')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-control-'))
const output = path.resolve(process.argv[2] || 'ui-results')
fs.mkdirSync(output,{recursive:true})
const report = {platform:process.platform, actions:[], switches:[], errors:[], closed:false}
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms))
async function test() {
  const instance = await electron.launch({
    args:[path.join(root,'e2e','isolated-bootstrap.cjs'),'--user-data-dir='+profile,
      '--disable-gpu','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
    env:{...process.env,JTL_UI_PROFILE:profile,JTL_UI_TEST_COMPANION:'0',JTL_UI_BUILD:'',
      ELECTRON_DISABLE_GPU:'1',SKIP_ONBOARDING:'1'},timeout:90000
  })
  // Read the child handle while Playwright still owns the live Electron endpoint.
  const child = instance.process()
  try {
    let page
    for (let i=0;i<450 && !page;i++) {
      page=instance.windows().find(w=>w.url().endsWith('/index.html'))
      if (!page) await pause(100)
    }
    assert(page,'settings')
    page.on('pageerror',e=>report.errors.push(e.name))
    await page.waitForSelector('.translation-switch[aria-disabled=false]')
    const win = await instance.browserWindow(page)
    async function transition(action,predicate) {
      await win.evaluate((window,method)=>{window[method]()},action)
      let last, stable=0
      for(let count=0;count<60;count++){
        const state = await win.evaluate(w=>({visible:w.isVisible(),minimized:w.isMinimized(),
          maximized:w.isMaximized(),bounds:w.getBounds(),content:w.getContentBounds()}))
        const key = JSON.stringify(state)
        stable = predicate(state) && key===last ? stable+1 : 0
        last = key
        if(stable>=3){
          report.actions.push({action,...state})
          return
        }
        await pause(100)
      }
      throw Error('window '+action+' timeout')
    }
    await transition('show',s=>s.visible)
    const initial = report.actions[0].bounds
    const restored=s=>s.visible && !s.minimized && !s.maximized &&
      Math.abs(initial.width-s.bounds.width)<4 && Math.abs(initial.height-s.bounds.height)<4 &&
      s.bounds.x+s.bounds.width>0 && s.bounds.y+s.bounds.height>0
    await transition('maximize',s=>s.maximized && s.bounds.width>=initial.width)
    await transition('unmaximize',restored)
    await transition('minimize',s=>s.minimized)
    await transition('restore',restored)
    assert.equal(await page.evaluate(()=>window.api.getPlatform()),process.platform)
    const power=page.locator('.translation-switch')
    const before=await page.evaluate(()=>window.api.getTranslationEnabled())
    assert.equal(typeof before,'boolean')
    for(const locale of ['en','zh-TW']){
      await page.locator('.interface-language select').selectOption(locale)
      await page.waitForFunction(l=>document.documentElement.lang===l,locale)
      for(const enabled of [!before,before]){
        await power.click({timeout:7000})
        await page.waitForSelector('.translation-switch[aria-disabled=false][aria-checked='+enabled+']',{timeout:7000})
        const state=await page.evaluate(()=>window.api.getTranslationEnabled())
        const visible=await power.locator('.power-state').innerText()
        assert.equal(state,enabled)
        assert.equal(visible,locale==='en'?(enabled?'On':'Off'):(enabled?'開啟':'關閉'))
        assert.equal(await page.locator('.power-error').count(),0)
        const name=locale+'-power-'+(enabled?'on':'off')
        report.switches.push({name,state,visible})
        await page.screenshot({path:path.join(output,name+'.png')})
      }
    }
    await win.evaluate(w=>{setImmediate(()=>w.close())})
    for(let i=0;i<60 && !page.isClosed();i++) await pause(100)
    report.closed=page.isClosed()
    assert(report.closed,'close')
  } finally {
    if (report.closed && child) {
      for (let n=0;n<20 && child.exitCode===null && !child.signalCode;n++) await pause(50)
    }
    if (!child || (child.exitCode===null && !child.signalCode)) await instance.close()
  }
}
test().catch(e=>{
  report.errors.push(String(e.message).split('\n')[0].replace(/[^a-zA-Z0-9 _-]/g,' ').slice(0,100))
  process.exitCode=1
}).finally(()=>{
  fs.writeFileSync(path.join(output,'controls.json'),JSON.stringify(report,null,2))
  if (report.errors.length) process.exitCode=1
  console.log('Window states',report.actions.length,'switches',report.switches.length,'close',report.closed)
})
