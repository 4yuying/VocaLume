"""Recover the exact changed sources without any intermediate experimental build.
"verify" only reads the archived text and the local UI2 source. "project" and
"build" require the prepared, isolated macOS laboratory. Never use a live app."""
from pathlib import Path
import sys,hashlib
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'context7'))
import bridgebuild as bb
from lab7 import read,sha,assertlab,X,Y
def textfiles(p):
 return {k.relative_to(p).as_posix():k.read_bytes() for k in p.rglob('*')if k.is_file() and not k.name.startswith('.')}
def recover(p,ui,role):
 assert __debug__ and role in ('baseline','candidate')
 spec=read(p/'修補核對.json')
 original=textfiles(p/'原始碼/UI2');target=textfiles(p/('原始碼/'+role))
 manifest=spec['changes'][int(role=='baseline')]
 assert sha(p/manifest['file'])==manifest['sha256']
 assert set(original)<=set(target)
 records={}
 for name,b in target.items():
  f=ui/name
  assert f.resolve().is_relative_to(ui.resolve()) and not f.is_symlink()
  assert (f.read_bytes()if f.exists()else None)==original.get(name),name
  if original.get(name)!=b:
   assert b and name.startswith(('extension/','desktop-app/'))
   records[name]=b.decode('utf8')
 assert set(records)==set(manifest['paths'])
 return records
def main(p,mode,ui):
 assert mode in ('verify','project','build')
 groups={}
 for role in ('baseline','candidate'):
  groups[role]=recover(p,ui,role)
  print(role,len(groups[role]),'source files match UI2',flush=True)
 if mode=='verify':return
 assertlab()
 assert ui.resolve()==bb.UI.resolve()
 # Substitute source material only. Keep the ordinary build, runtime and timing guard.
 def archived(base=False,options=(),layout='calm',fault=False):
  assert not fault and not options and layout=='calm'
  return groups['baseline'if base else'candidate'].copy()
 bb.integrate=archived
 for base,role in [(True,'baseline'),(False,'candidate')]:
  root=bb.project(base)
  for name,data in textfiles(p/('原始碼/'+role)).items():assert (root/name).read_bytes()==data
  if mode=='build':
   from prompt_audit import prepare
   label='ui-snapshot-'+role
   bb.product(label,base)
   prepare('ui-snapshot-'+('control' if base else 'study'),label)
if __name__=='__main__':
 main(Path(sys.argv[1]).resolve(),sys.argv[2],Path(sys.argv[3]).resolve() if len(sys.argv)>3 else bb.UI)
