"""Runtime guard against the retired frontend. Do not change the comparator or preload any article."""
from lab7 import *
from prepare import harness
def ui_source():return X/'ui2/work'
def ui_verify(root):
 assert root.parent==X and root.name.startswith('ui-') and (root/'.ready').is_file()
 assert sha(root/binfile)==(root/'.ready').read_text()
 for file in ['manifest.json','popup.js','popup.html','popup.css','reader/pdf.css','offscreen.js']:
  name='extension/'+file
  assert sha(root/name)==sha(ui_source()/name),file
 assert read(root/'extension/manifest.json')['version']=='4.7.2'
def uiharness():
 base=harness()
 digest=sha(Q/'uiharness.py')[:12]
 path=X/('harness-ui2-'+digest)
 for p in sorted(base.rglob('*')):
  if not p.is_file()or p.name.startswith('.'):continue
  s=p.read_text()
  if p.name=='run.mjs':
   s=replace(s,"assert.equal(info.version,'4.7.1')","assert.equal(info.version,'4.7.2')")
   s=replace(s,'  await app.firstWindow()',r"""  await app.firstWindow()
  // Observe the packaged renderer in parallel with normal companion start.
  // Check the actual loaded rules. Do not click tabs or enable downloads.
  const appUI=(async()=>{
    const expiry=Date.now()+20000
    let uiWindow
    // A caption overlay can be created first. It shares index.html with
    // settings, but the renderer URL ends in #/subtitle.
    while(Date.now()<expiry){
      uiWindow=app.windows().find(w=>!w.isClosed()&&w.url().endsWith('/index.html'))
      if(uiWindow)break
      await wait(25)
    }
    if(!uiWindow)throw Error('No settings window in the disposable application')
    await uiWindow.waitForSelector('.settings-shell .interface-language select',{timeout:Math.max(1,expiry-Date.now())})
    return uiWindow.evaluate(()=>{
      const menu=document.querySelector('.settings-shell .interface-language select')
      const style=getComputedStyle(menu)
      return {header:getComputedStyle(document.querySelector('.settings-header')).backgroundColor,
        inset:style.backgroundPositionX,padding:parseFloat(style.paddingInlineEnd),
        appUI:!!document.querySelector('#settings-tab-models'),
        current:[...document.styleSheets].some(sheet=>{
          try{return [...sheet.cssRules].some(rule=>rule.cssText.includes('--picker-space'))}catch{return false}
        })}
    })
  })().catch(e=>({error:String(e)}))
  report.ui={version:info.version}
  globalThis.readVLAppUI=async()=>{
    const ui=await appUI
    assert(ui.appUI&&ui.current&&ui.header==='rgb(45, 45, 45)'&&ui.padding>=34&&ui.inset.includes('12px'),JSON.stringify(ui))
    report.ui.renderer=ui
    // Hide only this disposable test window. The application keeps running.
    await app.evaluate(({BrowserWindow})=>{
     for(const w of BrowserWindow.getAllWindows()){
      if(w.webContents.getURL().endsWith('/index.html'))w.hide()
     }
    })
  }""")
   at="  mark('direct native permission verified')"
   s=replace(s,at,at+r"""
  const popup=await worker.evaluate(async()=>{
    const files={}
    for(const name of ['popup.css','popup.js','popup.html']){
      const bytes=await (await fetch(chrome.runtime.getURL(name))).arrayBuffer()
      files[name]=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))]
        .map(v=>v.toString(16).padStart(2,'0')).join('')
    }
    return {version:chrome.runtime.getManifest().version,files}
  })
  await globalThis.readVLAppUI()
  report.ui.popup=popup
  if(popup.version!=='4.7.2')throw new Error('Wrong extension UI')
  mark('UI2 verified')""")
  write(path/p.relative_to(base),s)
 return path
def check_ui(report):
 u=report['ui']
 assert u['version']==u['popup']['version']=='4.7.2' and u['renderer']['current'] and u['renderer']['appUI']
 assert u['popup']['files']=={name:sha(ui_source()/'extension'/name)for name in ('popup.css','popup.js','popup.html')}
if __name__=='__main__':
 print(uiharness())
