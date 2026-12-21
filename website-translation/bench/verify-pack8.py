"""Check both local archives, the exact runtime used, and the source-only incremental patch."""
import hashlib,difflib,json,zipfile,subprocess,os
from pathlib import Path
root=Path(__file__).resolve().parents[1]
os.chdir(root)
revision=Path('修訂')
ref=Path('source/extension')
old=root.parent/'VocaLume-4.7.1/source/extension'
source=revision/'整合來源/extension'
runtime=revision/'release/extension'
record=json.loads(Path('validation/pack8.json').read_text())
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
archive=revision/'release/VocaLume-Extension-4.7.1.zip'
assert sha(archive)==record['sha256']=='d2ab6bb12cdeb90e0c73f028e0e428bb75b9b17d633377b2b885cb3e30cf9d6b'
print('ZIP',sha(archive))
tested=Path(record['testPath'])
with zipfile.ZipFile(archive) as z:
 assert len(z.namelist())==len(set(z.namelist()))==298 and not z.testzip()
 assert {p.relative_to(runtime).as_posix() for p in runtime.rglob('*') if p.is_file() and not p.name.startswith('.')}==set(z.namelist())
 notices={'INSTALL.md','LICENSE','THIRD_PARTY_NOTICES.md','PRIVACY.md'}
 for n in z.namelist():
  blob=z.read(n)
  assert (runtime/n).read_bytes()==blob,n
  if tested.is_dir():assert (tested/n).read_bytes()==blob,n
  if n not in notices:assert (source/n).read_bytes()==blob,n
  else:assert (Path('release/extension')/n).read_bytes()==blob,n
 assert z.read('manifest.json')==(Path('release/extension')/'manifest.json').read_bytes()
 print('All',len(z.namelist()),'entries match. Actual test folder mounted:',tested.is_dir())
for base,name in [(old,'合併版相對原交付-4.7.1.patch'),(ref,'合併版相對網站凍結版.patch')]:
 diff=[]
 for p in sorted(source.rglob('*')):
  if not p.is_file() or p.name.startswith('.'):continue
  n=p.relative_to(source)
  b=base/n
  if b.exists() and p.read_bytes()==b.read_bytes():continue
  rel='extension/'+n.as_posix()
  diff.append('diff --git a/'+rel+' b/'+rel+'\n')
  if not b.exists():diff.append('new file mode 100644\n')
  diff.extend(difflib.unified_diff(b.read_text().splitlines(True) if b.exists() else [],p.read_text().splitlines(True),fromfile='a/'+rel if b.exists() else '/dev/null',tofile='b/'+rel))
 dest=revision/name
 blob=''.join(diff)
 if dest.exists():assert dest.read_text()==blob
 else:dest.write_text(blob)
 subprocess.run(['git','-C',str(base.parent),'apply','--check',str(dest.resolve())],check=True)
 print(dest,sha(dest),len([x for x in diff if x.startswith('diff --git')]),'paths')
