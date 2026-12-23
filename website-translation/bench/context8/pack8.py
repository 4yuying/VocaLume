"""Build and verify the website changes on UI2 in an independent workspace.
No user's branches, settings, model files or previous builds are written.
"""
from assemble8 import *
from trial8 import Study
from extract7 import make
import bridgebuild as builder
import prompt_audit
from uibridge import UI,original

def triplet(flags):
 prior=load()
 fresh=option(flags)
 assert set(prior)<=set(fresh)
 start={f:original(f)for f in fresh}
 old={**start,**prior}
 assert {f:v for f,v in start.items()if v and f in prior}==load('UI2')
 for path,value in fresh.items():
  assert value and path.startswith(('desktop-app/','extension/'))
  assert not re.search(r'(/Users/|/Volumes/|example\.invalid/fixture|development-[de]\.json)',value),path
 return start,old,fresh

def source(flags):
 assertlab()
 first,_,fresh=triplet(flags)
 def custom(base=False,options=(),layout='calm',fault=False):
  assert not base and not options and not fault and layout=='calm'
  return {f:b for f,b in fresh.items()if first[f]!=b}
 # In-process function parameters for the unchanged offline build helper.
 builder.EX=prompt_audit.EX=X/'bridge8'
 builder.integrate=custom
 folder=builder.project()
 assert folder.parent==X/'bridge8'
 for f,b in fresh.items():assert (folder/f).read_text()==b
 return folder

def runtime8(tag,flags):
 assert tag.startswith('ui-e8-')and re.fullmatch(r'ui-e8-[a-z0-9-]+',tag)
 folder=source(flags)
 _,last,current=triplet(flags)
 changed={k for k,v in current.items()if last[k]!=v}
 assert changed
 if changed<={CONTENT,TEXT}:
  root=web(tag,flags)
  assert (root/'VocaLume.app').resolve()==(ROOT/'VocaLume.app').resolve()
 else:
  # Full rebuild and ad-hoc local signature, followed by identical instrumentation.
  arm=builder.product(tag+'-clean')
  assert (arm/'source-project').read_text()==folder.name
  prompt_audit.prepare(tag,tag+'-clean')
  root=X/tag
  assert (root/'source-project').read_text()==folder.name
  assert sha(root/A/'app.asar')==sha(arm/A/'app.asar')
 for p in (folder/'extension').rglob('*'):
  if p.is_file():assert sha(p)==sha(root/p.relative_to(folder))
 assert sha(root/binfile)==(root/'.ready').read_text()
 print('Runtime verified',tag,sha(root/binfile),flush=True)
 return root

def export(name,tag,flags):
 assertlab()
 p=Study(name).P
 assert not(p/'候選封存.json').exists()
 root=runtime8(tag,flags)
 first,last,current=triplet(flags)
 sets=[make(first,current,p/'單獨修補.patch'),make(first,last,p/'對照修補.patch'),make(last,current,p/'第七至八輪.patch')]
 assert sets[1]['sha256']==sha(Y/'maple/單獨修補.patch')
 for label,group in [('UI2',first),('baseline',last),('candidate',current)]:
  for f,b in group.items():
   if b:write(p/'原始碼'/label/f,b)
 meta=read(D.parent/'介面設計/全頁控制項/修補/trees.json')['full']
 assert meta['after']=='b760ae2584d38666db55820c0f366a563907d9de'
 save(p/'修補核對.json',dict(uiTree=meta['after'],base=meta['before'],sha256UI=meta['sha256'],arm=tag,
       flags=flags,changes=sets,app=sha(root/A/'app.asar'),helper=sha(root/binfile),layout='calm'))
 for s in sets:print(s['file'],len(s['paths']),s['sha256'])
if __name__=='__main__':
 action,*args=sys.argv[1:]
 if action=='build':runtime8(args[0],args[1:])
 elif action=='export':export(args[0],args[1],args[2:])
 elif action=='source':source(args)
 elif action=='audit':print([len(d)for d in triplet(args)])
 else:raise ValueError(action)
