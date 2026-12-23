"""Synthetic controls for isolated Chromium. The fault injector is never bundled."""
from run7 import *
from recovery import deploy,selected

def runner():
 raw=uiharness()
 files=[*sorted((C/'controls').glob('*.mjs')),Q/'cold-control.mjs',Q/'functional7.py',Q/'uiharness.py']
 digest=hashlib.sha256(b''.join(t.read_bytes() for t in files)).hexdigest()[:12]
 path=X/('controls7-'+digest)
 if not path.exists():
  duplicate(raw,path)
  hook="  if(mode==='blind'){"
  s=(path/'suites.mjs').read_text()
  (path/'suites.mjs').write_text(replace(s,hook,"""  if(['compat','scroll','private','interrupt','miss'].includes(mode)){
   const {exercise}=await import(mode==='miss'?'./cold-control.mjs':'./fitness.mjs')
   return exercise({report,open,wait,worker,save,out,api,vl})
  }
"""+hook))
  for t in files:
   if t.suffix=='.mjs':shutil.copyfile(t,path/t.name)
 return path

def inject(web):
 web=web.copy()
 mark='  async function request(text, direction, priority, local, glossary, onPreview, prose, pageRun, pageHeading) {'
 web['content.js']=replace(web['content.js'],mark,mark+r"""
    // Fault injection limited to the disposable extension and synthetic HTTPS fixture.
    if (location.href.startsWith('https://example.invalid/') && document.body.dataset.scenario) {
      const {dataset}=document.body;
      const scenario=dataset.scenario;
      const probe=document.getElementById('probe');
      if (local === 'recover-lead') {
        dataset.retries=String(Number(dataset.retries||0)+1);
        if (scenario==='double') throw new Error('translate timed out');
        if (scenario==='inflight') {
          while (dataset.release!=='yes') await new Promise(resolve=>setTimeout(resolve,10));
        }
      } else if (probe?.firstChild?.nodeValue===text && !dataset.missed) {
        dataset.missed='yes';
        if (scenario==='delayed') await new Promise(resolve=>setTimeout(resolve,180));
        if (scenario==='deny') throw new Error('TRANSLATION_DISABLED');
        throw new Error('translate timed out');
      } else if (scenario.startsWith('guard-') && dataset.release!=='yes') {
        while (dataset.release!=='yes' && page.active && extensionOn) await new Promise(resolve=>setTimeout(resolve,10));
        if (!page.active || !extensionOn) throw new Error('cancelled');
      }
    }
""")
 return web

def exercise(label,arm,modes):
 for mode in modes:
  name=label+'-'+mode
  r=launch(name,arm,mode,extra={'VL_REAL_LAYOUT':'1',**({'SHOTS':'1'}if mode=='layout'else{})},js=runner())
  for p in r['pages']:
   if 'metrics'in p:print(mode,p['name'],p['metrics'],flush=True)
  print('OK',mode,len(r['pages']),flush=True)
if __name__=='__main__':
 label,arm,*modes=sys.argv[1:]
 if modes==['miss']:
  assert arm.startswith('ui-') and 'fault'in arm and (X/arm/'.ready').is_file()
 exercise(label,arm,modes or ['private','compat','scroll','interrupt','layout'])
