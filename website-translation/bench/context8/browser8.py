"""Run VocaLume with its *own* UI2 content and local browser-only engine.
Does not set native messaging permissions, relay to a desktop app, copy a profile,
load a user URL, accept a license or grant a host permission.
"""
from testbed8 import *
import re
def driver():
 base=uiharness()
 path=X/('pilot8-'+hashlib.sha256((sha(Path(__file__))+sha(base/'run.mjs')).encode()).hexdigest()[:14])
 for f in base.rglob('*'):
  if not f.is_file():continue
  text=f.read_text()
  if f.name=='run.mjs':
   old=text[text.index("   chrome.runtime.connectNative=name=>",text.index(' if(pilot){')):]
   old=old[:old.index("   await chrome.storage.local.set(")]
   assert 'pilot-local'in old
   text=replace(text,old,'')
   popup=text[text.index('  const popup=await worker.evaluate'):text.index('  await globalThis.readVLAppUI()')]
   text=replace(text,"  mark('isolated SDK test only')",popup+"""  report.ui={popup}
  report.preflight=await api.evaluate(()=>({started:globalThis.pilot.started,ready:globalThis.pilot.ready,
    count:globalThis.pilot.requests.length,permissions:chrome.runtime.getManifest().permissions}))
  if(report.preflight.started || report.preflight.ready || report.preflight.count ||
     report.preflight.permissions.includes('nativeMessaging'))throw Error('Browser preflight failed')
  mark('browser-only UI2 verified')""")
   text=replace(text,"  await api.locator('input').setInputFiles(installed)","""  await api.locator('input').setInputFiles(installed)
  await api.waitForFunction(()=>document.querySelector('input').files[0]?.size>0)""")
  write(path/f.relative_to(base),text)
 return path
def check_browser(r,mode):
 assert r['kind']=='pilot'and not r.get('error')and not r['errors']and not r.get('native') and not r.get('app')
 assert set(r['network'])=={'https://example.invalid/fixture'} and 'Chrome/145.'in r['ua']
 assert not any(r['preflight'][n]for n in ('started','ready','count'))and 'nativeMessaging'not in r['preflight']['permissions']
 u=r['ui']['popup']
 assert u['version']=='4.7.2'and set(u['files'])=={'popup.css','popup.html','popup.js'}
 for name,h in u['files'].items():assert h==sha(X/'ui2/work/extension'/name)
 b=r['pilot']
 assert b['release']=='1.15.2' and b['backend']=='webgpu' and not b['errors'],b.get('errors')
 assert b['requests'] and b['ready']>=b['started']>=b['requests'][0]['start']>=r['pages'][0]['start']
 assert r['pages'] and len(r['pages'])=={'blind':4,'speed':8,'layout':4}.get(mode,len(r['pages']))
 for p in r['pages']:
  if 'metrics'not in p:continue
  m=p['metrics']
  assert m['total']==m['coverage']==len(p['rows'])and not p['diff']and m['full'] is not None
  if p['name']=='long':assert m['total']==44
  for v in p['rows']:
   assert v['lines']==1 and not v['clipped']and v['value'].strip()and v['ms']is not None
   assert v['orig']==v['source']and not v['value'].endswith('…')
   if mode=='blind'or p['name']=='long':assert v['verbatim'].strip()==v['value'].strip()
 return r
def launch_browser(label,arm,mode='speed',source=None,formal=False):
 assertlab()
 assert re.fullmatch('[a-z0-9-]+',label)and re.fullmatch('ui-browser8[a-z0-9-]*',arm)
 assert mode in ('speed','blind','layout')
 root=X/arm/'extension'
 assert 'nativeMessaging'not in read(root/'manifest.json')['permissions']
 assert sha(M)==modelsha
 js=driver()
 source=source or js/'input.json'
 h=Path(tempfile.mkdtemp(prefix='web8-',dir=X/'home'))
 model=h/'Library/Application Support/live-translate/models/gguf'/M.name
 model.parent.mkdir(parents=True);model.symlink_to(M)
 for n in ['cache','config','data','Library/Caches']:(h/n).mkdir()
 out=X/'runs'/(label+'.json');log=X/'logs'/(label+'.log')
 assert not any(p.exists()for p in (out,log,X/'runs'/(label+'-load.json')))
 e=dict(env(h),VL_EXTENSION=str(root),ARTICLE_INPUT=str(source),STUDY_SIX=mode,VL_NATIVE='0')
 if mode=='layout':e.update(SHOTS='1',VL_REAL_LAYOUT='1')
 print('Browser trial',label,arm,mode,now(),flush=True)
 pre=quiet(5)if formal else ready(2)
 power=supply();during=[]
 with log.open('xb')as fp:
  p=sp.Popen(['node',str(js/'run.mjs'),str(out),'pilot','blind3'],env=e,cwd=X,stdout=fp,stderr=fp)
  while p.poll()is None:
   during.append(observe('/Chromium.app/'))
   try:p.wait(timeout=2)
   except sp.TimeoutExpired:pass
 save(X/'runs'/(label+'-load.json'),dict(before=pre,during=during,arm=arm,mode=mode,kv='browser',solo=False,input=sha(source),formal=formal,ended=now(),status=p.returncode,power=[power,supply()]))
 if p.returncode:raise RuntimeError('inspect test log '+label)
 r=check_browser(read(out),mode)
 print('Checked',len(r['pilot']['requests']),'requests',[(t['name'],t['metrics']['full'])for t in r['pages']if 'metrics'in t],flush=True)
 return r
if __name__=='__main__':
 for cmd in sys.argv[1:]:
  key,tag,mode,*more=cmd.split(',')
  launch_browser(key,tag,mode,N/f'development-{more[0]}.json'if mode=='blind'else None)
