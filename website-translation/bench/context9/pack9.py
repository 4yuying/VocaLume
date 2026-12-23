"""Round 9 candidates. Round 8 tools are imported unchanged."""
import sys,os
from pathlib import Path
H=Path(__file__).resolve().parent
os.environ.setdefault('TMPDIR','/Volumes/VLWeb7/tmp')
sys.path[:0]=[str(H),str(H.parent/'context8'),str(H.parent/'context7')]
import pack8,assemble8
from join.transform import apply as joined
prior=assemble8.option
BASE8=['guard','pfml','plan','lines','body','fair']
def option(flags):
 assert len(flags)==1 and flags[0]in('B','C'),flags
 files=prior(list(BASE8))
 for f in ('extension/taiwan-chinese.mjs','extension/taiwan-chinese.d.mts'):files.setdefault(f,pack8.original(f))
 return joined(files,flags[0])
pack8.option=assemble8.option=option
# The user's own dependency folder is parked in an archive. Its verified copy
# on the research volume is linked instead. Older trees are left untouched.
OLD='/Users/LOCAL/Documents/ChatGPT/日文/VocaLume-4.7.2/repo/desktop-app/node_modules/'
DEPS=Path('/Volumes/VLWeb7/deps472')
builder=pack8.builder
made=builder.project
def project(*a,**k):
 root=made(*a,**k)
 mods=root/'desktop-app/node_modules'
 base=next(p.parent for p in (DEPS/'typescript',DEPS/'node_modules/typescript')if p.is_dir())
 for p in mods.iterdir():
  if p.is_symlink()and os.readlink(p).startswith(OLD):
   real=base/p.name;assert real.exists(),p.name
   p.unlink();p.symlink_to(real)
 return root
builder.project=project
def swap(tag,flag,base):
 """New reader files on an unchanged, already signed App. Refuses if any App source differs."""
 import subprocess as sp
 X=pack8.X;sha=pack8.sha
 new=pack8.source([flag]);old=X/'bridge8'/(X/base/'source-project').read_text()
 def files(r):
  return {str(p.relative_to(r)):sha(p) for top in ('desktop-app','extension') for p in walk(r/top)}
 def walk(r):
  for d,sub,names in os.walk(r):
   sub[:]=[x for x in sub if x not in ('node_modules','out','dist','release','.vite')and not os.path.islink(os.path.join(d,x))]
   for n in names:
    p=Path(d)/n
    if not p.is_symlink()and not n.startswith('r1-'):yield p
 a,b=files(new),files(old)
 diff=sorted(k for k in a if a[k]!=b.get(k))
 assert diff and set(diff)<={'extension/reader/content.js','extension/reader/text-tools.js'},diff # the App bundles taiwan-chinese.mjs too: a full build is required
 root=X/tag;assert not root.exists()
 sp.run(['cp','-cR',str(X/base),str(root)],check=True)
 for k in diff:(root/k).write_bytes((new/k).read_bytes())
 (root/'source-project').write_text(new.name)
 for p in (new/'extension').rglob('*'):
  if p.is_file():assert sha(p)==sha(root/p.relative_to(new)),p
 assert sha(root/pack8.binfile)==(root/'.ready').read_text()
 assert sha(root/pack8.A/'app.asar')==sha(X/base/pack8.A/'app.asar')
 print('Swapped',tag,diff,new.name,flush=True)
if __name__=='__main__':
 action,*a=sys.argv[1:]
 if action=='build':pack8.runtime8(a[0],a[1:])
 elif action=='swap':swap(*a)
 elif action=='source':print(pack8.source(a))
 elif action=='export':pack8.export(a[0],a[1],a[2:])
