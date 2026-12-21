"""Package the browser files actually tested. Keep original signed/distributed builds intact."""
from pathlib import Path
import os,hashlib,zipfile,difflib,subprocess,json
root=Path(__file__).resolve().parents[1]
os.chdir(root)
work=Path(os.environ.get('W','/Volumes/VLWeb471'))/'web-candidate9'
source=work/'extension'
tested=work/'candidate/extension'
first=root/'建置9/release'
folder=root/'直連候選'
target=folder/'release'
target.mkdir(exist_ok=True,parents=True)
archive=target/'VocaLume-Extension-4.7.1.zip'
previous=first/archive.name
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
assert sha(previous)=='88fe71206f0d8f26d215ac395df786a5a3445803269498f1064a47595732da3f'
ext=target/'extension'
changed=[]
if not ext.exists():
 subprocess.run(['cp','-cR',str(first/'extension'),str(ext)],check=True)
with zipfile.ZipFile(previous)as z:
 names=z.namelist()
 assert len(set(names))==len(names)==298
 for name in names:
  item=ext/name
  assert not item.is_symlink() and '..' not in Path(name).parts and not name.startswith('/')
  data=(tested/name).read_bytes()
  if (source/name).is_file():assert data==(source/name).read_bytes(),name
  if data!=z.read(name):
   changed.append(name)
   assert name in ['background.js','reader/content.js','reader-background.mjs','translation-policy.mjs']
   if item.read_bytes()!=data:
    assert item.read_bytes()==z.read(name)and not archive.exists()
    item.write_bytes(data)
  assert item.read_bytes()==data
 assert len(changed)==4
 assert {str(p.relative_to(ext))for p in ext.rglob('*')if p.is_file()}==set(names)
 if not archive.exists():
  with zipfile.ZipFile(archive,'x')as out:
   for entry in z.infolist():out.writestr(entry,(ext/entry.filename).read_bytes())
with zipfile.ZipFile(archive)as z:
 assert z.namelist()==names and not z.testzip()
 for name in names:assert z.read(name)==(tested/name).read_bytes()==(ext/name).read_bytes()
log={'sha256':sha(archive),'count':len(names),'changedFrom9':changed}
target=folder
for base,filename in [(root.parent/'VocaLume-4.7.1/source/extension','相對原交付-4.7.1.patch'),(work/'src-base/extension','相對建置9-擴充.patch')]:
 parts=[]
 for p in sorted(source.rglob('*')):
  n=p.relative_to(source)
  if not p.is_file()or any(x.startswith('.') or x=='node_modules'for x in n.parts):continue
  b=base/n
  if b.exists() and (b.read_bytes()==p.read_bytes()):continue
  rel='extension/'+n.as_posix()
  parts.append('diff --git a/'+rel+' b/'+rel+'\n')
  if not b.exists():parts.append('new file mode 100644\n')
  parts.extend(difflib.unified_diff(b.read_text().splitlines(True)if b.exists()else [],p.read_text().splitlines(True),fromfile='a/'+rel if b.exists()else '/dev/null',tofile='b/'+rel))
 patch=target/filename
 blob=''.join(parts)
 if patch.exists():assert patch.read_text()==blob
 else:patch.write_text(blob)
 subprocess.run(['git','-C',str(base.parent),'apply','--check',str(patch)],check=True)
 log[filename]=dict(count=blob.count('diff --git'),hash=hashlib.sha256(patch.read_bytes()).hexdigest())
 print(filename,log[filename],flush=True)
(target/'核對.json').write_text(json.dumps(log,ensure_ascii=False,indent=2)+'\n')
print(log)
