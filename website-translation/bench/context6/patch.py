"""Minimal research-only patches and independent, portable application checks."""
from native import variant, instrument
from lab import *
import difflib,zipfile,tempfile
prefix='desktop-app/src/main/'
desktop=['extension-companion.ts','page-pair.ts','page-metal.ts','plamo-3-prompt.ts','slm-worker.ts','worker-pool.ts']
browser=['extension/reader/content.js','extension/reader/text-tools.js']
files=browser+[prefix+x for x in desktop]+['desktop-app/scripts/plamo-page.mm']
tests=[prefix+'page-sense.test.ts',prefix+'page-capacity.test.ts']
def diff(f,a,b):
 before='a/'+f if a else '/dev/null'
 return ''.join(difflib.unified_diff(a.splitlines(keepends=True),b.splitlines(keepends=True),fromfile=before,tofile='b/'+f,n=3))
def create():
 web=B/'candidate'
 ts=B/'build/desktop-sensewide3'
 root=Path(tempfile.mkdtemp(prefix='apply-',dir=B/'tmp'))
 changes=[];spec=[];versions={}
 for f in files+tests:
  old='' if f in tests else (B/f).read_text()
  if f in browser:
   assert (B/'base'/f).read_text()==old
   new=(web/f).read_text()
  elif f.endswith('.mm'):
   new=variant('wide3')
   assert instrument(new)==(B/'build/wide3/plamo-page.mm').read_text()
   assert 'VL_SIX_TIMING_LABEL' not in new and '#include "time.inc"' not in new
  else:new=(ts/f).read_text()
  assert old!=new and (not old or old.endswith('\n')) and new.endswith('\n'),f
  if old:
   path=root/f;path.parent.mkdir(exist_ok=True,parents=True);path.write_text(old)
  h=lambda s:hashlib.sha256(s.encode()).hexdigest()
  versions[f]=dict(before=h(old) if old else None,after=h(new))
  (spec if f in tests else changes).append(diff(f,old,new))
 def dump(path,content):
  if path.exists():assert path.read_text()==content,path
  else:path.write_text(content)
 for name,bits in [('獨立研究.patch',changes),('研究測試.patch',spec)]:
  path=R/name
  dump(path,''.join(bits))
  for flag in [['--check'],[]]:
   sp.run(['git','apply','--whitespace=error',*flag,str(path)],cwd=root,check=True,env=env())
 for f,v in versions.items():
  assert sha(root/f)==v['after'],f
 archive=R/'研究基線與修補後原始碼.zip'
 if not archive.exists():
  with zipfile.ZipFile(archive,'x',compression=zipfile.ZIP_DEFLATED)as z:
   for f in files+tests:
    if f in files:z.write(B/f,'study5/'+f)
    z.write(root/f,'study6/'+f)
 with zipfile.ZipFile(archive)as z:
  assert z.testzip() is None
  for f in files+tests:
   assert hashlib.sha256(z.read('study6/'+f)).hexdigest()==versions[f]['after']
   if f in files:assert hashlib.sha256(z.read('study5/'+f)).hexdigest()==versions[f]['before']
 manifest=R/'修補核對.json'
 if not manifest.exists():save(manifest,versions)
 else:assert read(manifest)==versions
 print('Source and tests verified',len(changes),len(spec),sha(R/'獨立研究.patch'),sha(archive))
if __name__=='__main__':create()
