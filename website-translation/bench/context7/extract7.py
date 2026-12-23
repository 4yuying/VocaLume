"""Export web-only deltas. No user repository, refs, commits, credentials, or hooks.
A second, independent test tree for each patch must match the expected bytes."""
from uibridge import *
from trial7 import Study,CONTROL
def localgit(dst,*args,inp=None):
 assert dst.resolve().is_relative_to(X/'build')
 return sp.run(['git','-c','core.hooksPath=/dev/null','-c','core.autocrlf=false',*args],input=inp,cwd=dst,env={**env(),'GIT_CONFIG_GLOBAL':'/dev/null','GIT_CONFIG_NOSYSTEM':'1','GIT_TERMINAL_PROMPT':'0'},check=True,stdout=sp.PIPE).stdout
def checkout(files):
 work=Path(tempfile.mkdtemp(prefix='delta-',dir=X/'build'))
 localgit(work,'init','-q','--template=')
 for f,s in files.items():
  if s:
   write(work/f,s)
   if (UI/f).is_file()and os.access(UI/f,os.X_OK):(work/f).chmod(0o755)
 if any(files.values()):localgit(work,'add','--all')
 return work
def make(a,b,target):
 keys=sorted(f for f in a if a[f]!=b[f])
 assert keys and all(b[f]for f in keys)
 orig={f:a[f]for f in keys}
 root=checkout(orig)
 for f in keys:
  p=root/f
  p.parent.mkdir(exist_ok=True,parents=True);p.write_text(b[f])
 localgit(root,'add','-N','--',*keys)
 data=localgit(root,'diff','--binary','--full-index','--no-ext-diff','--no-textconv','--no-color','--',*keys)
 assert data and b'/Users/' not in data and b'example.invalid/fixture' not in data
 test=checkout(orig)
 for opts in [['--check'],[]]:
  localgit(test,'apply','--whitespace=error','--index',*opts,'-',inp=data)
 for f in keys:assert (test/f).read_bytes()==b[f].encode(),f
 localgit(test,'diff','--cached','--check')
 write(target,data.decode())
 assert sha(target)==hashlib.sha256(data).hexdigest()
 return {'file':target.name,'sha256':sha(target),'paths':keys,'appliedAndMatched':True}
def export(name,tag,opts,layout='calm'):
 assertlab()
 study=Study(name)
 assert not study.freeze_file.exists()
 base=integrate(True)
 cand=integrate(False,opts,layout)
 # Check every relevant file in the packaged research extension and the desktop source tree used to create the ASAR.
 for role,src in [(CONTROL,base),(tag,cand)]:
  root=X/role
  assert role.startswith('ui-') and root.resolve()==root and 'fault' not in role
  project=EX/((root/'VocaLume.app').resolve().parent/'source-project').read_text()
  assert sha(project/'local-pack/Contents/Resources/app.asar')==sha(root/A/'app.asar')
  for path in paths:
   file=(root if path.startswith('extension/')else project)/path
   data=file.read_text()if file.is_file()else''
   assert data==src.get(path,original(path)),(role,path)
   assert 'dataset.scenario' not in data
 allfiles=sorted(set(cand)|set(base));raw={f:original(f)for f in allfiles}
 sixth={**raw,**base};after={**raw,**cand}
 p=study.P
 changes=[make(raw,after,p/'單獨修補.patch'),make(raw,sixth,p/'對照修補.patch'),make(sixth,after,p/'第六至七輪.patch')]
 for kind,group in [('UI2',raw),('baseline',sixth),('candidate',after)]:
  for f,v in group.items():
   if v:write(p/'原始碼'/kind/f,v)
 sysinfo=read(D.parent/'介面設計/全頁控制項/修補/trees.json')['full']
 check=dict(uiTree=sysinfo['after'],sha256UI=sysinfo['sha256'],base=sysinfo['before'],arm=tag,flags=opts,layout=layout,changes=changes)
 save(p/'修補核對.json',check)
 for d in changes:print(d['file'],len(d['paths']),d['sha256'])
if __name__=='__main__':export(sys.argv[1],sys.argv[2],sys.argv[3:])
