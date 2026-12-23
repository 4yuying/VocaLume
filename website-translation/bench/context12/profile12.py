"""A saved browser profile for VocaLume, as the harness always had for Sakutto (officialBase).
The old harness gave VocaLume an empty profile and chose the desktop engine 0.4 s before the first
page, so a load at browser start could not happen. The profile is made without the app, a model or a
page. It holds the four settings the harness wrote anyway."""
import sys,shutil,subprocess as sp
from pathlib import Path
H=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(H/'context10'))
from trial10 import *
MAKE='''import { chromium } from 'playwright'
const [dir,ext]=process.argv.slice(2)
const b=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:true,args:['--use-mock-keychain','--disable-component-update','--disable-background-networking','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND','--disable-extensions-except='+ext,'--load-extension='+ext]})
const w=b.serviceWorkers()[0]||await b.waitForEvent('serviceworker')
await w.evaluate(async()=>{await chrome.storage.local.set({'vocalume.uiLanguage':'zh-TW',speechMode:'desktop',languageSettings:{readTarget:'zh'},extensionEnabled:true})})
await new Promise(r=>setTimeout(r,3000));console.log(w.url());await b.close()
'''
def harness12():
 js=X/'checked12-harness'
 if not js.exists():
  shutil.copytree(uiharness(),js,symlinks=True);s=(js/'run.mjs').read_text()
  a="    const {register}=await import('./native-port.mjs')\n";assert s.count(a)==1
  s=s.replace(a,"    const {execFileSync:copy}=await import('node:child_process')\n    copy('/bin/cp',['-cR','profile12-'+root.split('/').at(-2),join(dir,'browser')],{timeout:120000})\n"+a)
  # macOS checks a script the first time it runs. An installed host was checked long ago, the harness
  # writes a new one per run. A wrong argument ends it on its first test, before it connects.
  q=(js/'native-port.mjs').read_text();a="    await writeFile(path,script,{mode:0o700,flag:'wx'})\n";assert q.count(a)==1
  (js/'native-port.mjs').write_text(q.replace(a,a+"    assert.equal(spawnSync(path,['checked']).status,1)\n").replace("import { createHash } from 'node:crypto'\n","import { createHash } from 'node:crypto'\nimport { spawnSync } from 'node:child_process'\n"))
  (js/'run.mjs').write_text(s);(js/'make12.mjs').write_text(MAKE)
 return js
def base(tag):
 out=X/('profile12-'+tag)
 if not out.exists():
  js=harness12();e=run8.env(X/'home');sp.run(['node',str(js/'make12.mjs'),str(out),str(X/tag/'extension')],check=True,env=dict(e))
  for n in ('SingletonLock','SingletonCookie','SingletonSocket'):(out/n).unlink(missing_ok=True)
 return out
import run8
if __name__=='__main__':
 for t in sys.argv[1:]:print(base(t))
