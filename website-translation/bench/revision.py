"""Apply just three reader runtime changes to an isolated copy of a verified UI package."""
import os,hashlib,subprocess,json,tempfile,zipfile,stat,sys
from pathlib import Path
D=Path(__file__).resolve().parents[1]
W=Path(os.environ.get('W','/Volumes/VLWeb471'))
base=json.loads((D/('validation/'+sys.argv[1]+'.json')).read_text())
orig=Path(base['testPath'])
patch=D/'修訂/網站翻譯-短標籤與人名增量.patch'
parent=Path(tempfile.mkdtemp(dir=W/'tmp',prefix='merged-rev-'))
target=parent/'extension'
subprocess.run(['/bin/cp','-cR',str(orig),str(target)],check=True)
subprocess.run(['git','-C',str(parent),'apply','--exclude=extension/tests/*',str(patch)],check=True)
hash=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
files=sorted(p.relative_to(target).as_posix() for p in target.rglob('*') if p.is_file())
assert len(files)==298
diffs=[n for n in files if hash(target/n)!=hash(orig/n)]
assert set(diffs)=={'reader/content.js','reader/content.css','reader-background.mjs'},diffs
archive=parent/'VocaLume-Extension-4.7.1.zip'
with zipfile.ZipFile(archive,'w') as z:
 for name in files:
  p=target/name
  assert not p.is_symlink()
  entry=zipfile.ZipInfo(name,date_time=(2026,12,19,0,0,0))
  entry.external_attr=(0o100755 if p.stat().st_mode&stat.S_IXUSR else 0o100644)<<16
  z.writestr(entry,p.read_bytes(),compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)
with zipfile.ZipFile(archive) as z:
 assert not z.testzip() and all(z.read(f)==(target/f).read_bytes() for f in files)
print(json.dumps({'archive':str(archive),'sha256':hash(archive),'baseline':base['sha256'],'patch':hash(patch),'count':len(files),'different':diffs,'testPath':str(target)},ensure_ascii=False,indent=1))
