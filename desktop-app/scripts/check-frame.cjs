// macOS visual review, including the system frame. Only this test window is
// captured. No screen-wide screenshot, user profile, audio device or model.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const { spawnSync, execFileSync } = require('node:child_process')
if (!process.versions.electron) {
  if (process.platform !== 'darwin') throw Error('Use check-ui.cjs for cross-platform checks')
  const output = path.resolve(process.argv[2] || 'frame-results')
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vocalume-frame-'))
  fs.mkdirSync(output,{recursive:true})
  const status = spawnSync(require('electron'), [__filename,'--user-data-dir='+profile,'--disable-gpu',
    '--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'], {
    stdio:'inherit', timeout:180000, env:{...process.env, UI_FRAME_OUTPUT:output, JTL_UI_PROFILE:profile,
      SKIP_ONBOARDING:'1', JTL_UI_TEST_COMPANION:'0', JTL_UI_BUILD:process.env.UI_PACKAGED_MAIN || ''}
  })
  process.exit(status.status ?? 1)
}
const { app, BrowserWindow } = require('electron')
const output = process.env.UI_FRAME_OUTPUT
const report = {screens:[],errors:[]}
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms))
function finish(error) {
  if (error) report.errors.push(String(error.stack || error))
  fs.writeFileSync(path.join(output,'frame.json'),JSON.stringify(report,null,2))
  console.log({frames:report.screens.length,errors:report.errors})
  app.exit(report.errors.length ? 1 : 0)
}
process.on('uncaughtException',finish)
process.on('unhandledRejection',finish)
setTimeout(()=>finish(Error('Timed out')),170000)
app.on('browser-window-created',(_,win)=>{
  const wc=win.webContents
  wc.on('did-finish-load',async()=>{
    if (!wc.getURL().endsWith('/index.html')) return
    const js = s=>wc.executeJavaScript(s)
    const until = async test=>{
      for(let i=0;i<300;i++) { if(await js(test)) return; await delay(100) }
      throw Error(test)
    }
    await until('!!document.querySelector(".translation-switch[aria-disabled=false]")')
    const id = win.getMediaSourceId().split(':')[1]
    report.minimum=win.getMinimumSize()
    assert.deepEqual(report.minimum,[480,600])
    report.drag=win.isMovable()
    report.fullscreen=win.isFullScreenable()
    report.maximize=win.isMaximizable()
    async function capture(locale,width,off=false) {
      win.setSize(width,width>520?760:720)
      win.center()
      win.showInactive()
      if (locale!=='auto') {
        await js('(()=>{const el=document.querySelector(".interface-language select");el.value="'+locale+'";el.dispatchEvent(new Event("change",{bubbles:true}))})()')
        await until('document.documentElement.lang==="'+locale+'"')
      }
      if (off) {
        await js('document.querySelector(".translation-switch").click()')
        await until('!!document.querySelector(".translation-switch[aria-checked=false][aria-disabled=false]")')
      }
      await delay(420)
      const name='mac-'+locale+'-'+width+(off?'-off':'')
      const dom=await js(`(()=>{
        const get=s=>document.querySelector(s)
        const tab=get('[role=tab][aria-selected=true]')
        const selected=get('.interface-language option:checked')
        const names=Array.from(document.querySelectorAll('[role=tab]')).map(el=>el.innerText)
        const suffix=get('.device-suffix')
        return {title:document.title,current:tab.innerText,language:document.documentElement.lang,
          preference:selected.value,selected:selected.label,automatic:get('.interface-language option[value=auto]').label,
          switch:get('.translation-switch').getAttribute('aria-checked'),labels:names,
          suffixLines:suffix?suffix.getClientRects().length:0, width:innerWidth, height:innerHeight}
      })()`)
      report.screens.push({name,outer:win.getBounds(),content:win.getContentBounds(),...dom})
      execFileSync('/usr/sbin/screencapture',['-x','-o','-l',id,path.join(output,name+'.png')],{timeout:8000})
      assert.equal(dom.title,dom.current)
      assert.equal(dom.labels.length,6)
      assert.equal(dom.preference,locale)
      assert.equal(dom.switch,String(!off))
      assert(dom.suffixLines<2)
    }
    for(const locale of ['auto','en','zh-TW']) for(const width of [520,980]) await capture(locale,width)
    await capture('en',980,true)
    const overlay=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('#/subtitle'))
    assert(overlay)
    const sourceText='Transcription check'
    overlay.webContents.send('translation-result',{sourceText,translatedText:'',timestamp:Date.now(),transcriptionOnly:true})
    await delay(420)
    assert(await overlay.webContents.executeJavaScript('document.body.innerText.includes("Transcription check")'))
    report.transcriptionVisible=true
    win.minimize()
    await delay(550)
    assert(win.isMinimized())
    win.restore()
    await delay(550)
    assert(!win.isMinimized())
    report.restored=true
    finish()
  })
})
require('../e2e/isolated-bootstrap.cjs')
