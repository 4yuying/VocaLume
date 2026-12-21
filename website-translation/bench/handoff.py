"""Preserve the tested ZIP byte for byte. Source delta and archives stay independent of the Metal pilot."""
from pathlib import Path
import sys,hashlib,os,json,difflib,subprocess,zipfile,shutil
root=Path(__file__).resolve().parents[1]
os.chdir(root)
pack=str(int(sys.argv[1]))
candidate=Path('/Volumes/VLDesign471')/('candidate'+pack)
source=(Path(os.environ['W'])/'web-candidate9/src-base' if pack=='9' else candidate)/'extension'
archive=Path('/Volumes/VLDesign471')/('pack'+pack)/'VocaLume-Extension-4.7.1.zip'
target=root/('建置'+pack)
release=target/'release'
extension=release/'extension'
digest=hashlib.sha256(archive.read_bytes()).hexdigest()
assert digest==sys.argv[2]
extension.mkdir(exist_ok=True,parents=True)
if not (release/archive.name).exists():shutil.copyfile(archive,release/archive.name)
assert archive.read_bytes()==(release/archive.name).read_bytes()
different=[]
with zipfile.ZipFile(archive) as z:
 assert len(z.namelist())==len(set(z.namelist()))==298 and not z.testzip()
 for name in z.namelist():
  assert name and not name.startswith('/') and '..'not in Path(name).parts and not name.endswith('.gguf')
  b=z.read(name)
  if (source/name).is_file():assert b==(source/name).read_bytes(),name
  else:assert name in {'INSTALL.md','LICENSE','THIRD_PARTY_NOTICES.md','PRIVACY.md'}
  if pack=='9':assert b==(Path(os.environ['W'])/'web-candidate9/runtime/extension'/name).read_bytes()
  if not (extension/name).exists():
   (extension/name).parent.mkdir(exist_ok=True,parents=True)
   (extension/name).write_bytes(b)
  assert b==(extension/name).read_bytes()
  old=Path('修訂/release/extension')/name
  if not old.exists() or b!=old.read_bytes():different.append(name)
 assert {str(p.relative_to(extension))for p in extension.rglob('*')if p.is_file()and not p.name.startswith('.')}==set(z.namelist())
 assert z.read('manifest.json')==Path('release/extension/manifest.json').read_bytes()
print(pack,digest,different,flush=True)
log=dict(sha256=digest,origin=str(archive),changedFrom8=different,count=298)
for base,filename in [(root.parent/'VocaLume-4.7.1/source/extension','相對原交付-4.7.1.patch'),(root/'修訂/整合來源/extension','相對建置8.patch')]:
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
