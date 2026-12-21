"""The unpacked Sakutto runtime must match the pinned, unmodified ZIP byte by byte."""
from pathlib import Path
import hashlib,json,os,subprocess,zipfile
w=Path(os.environ.get('W','/Volumes/VLWeb471'))
archive=w/'sak.zip'
digest=hashlib.sha256(archive.read_bytes()).hexdigest()
assert digest=='e6f6a093efc35aba6ee12eb6f4df0faa0dc508c83999f3a52581f46aeddc37ae'
commit=subprocess.check_output(['git','-C',str(w/'upstream'),'rev-parse','HEAD'],text=True).strip()
assert commit=='f7ee8bc6d0f6d61a779ec4033042a9d3ad2ea141'
package=w/'sak'
with zipfile.ZipFile(archive) as z:
 items=[n for n in z.namelist() if not n.endswith('/')]
 files={p.relative_to(package).as_posix() for p in package.rglob('*') if p.is_file()}
 assert len(files)==len(items) and files==set(items)
 for n in items:assert not (package/n).is_symlink() and (package/n).read_bytes()==z.read(n),n
manifest=json.loads((package/'manifest.json').read_text())
assert manifest['version']=='1.15.2'
print('https://github.com/jammaru/sakutto/releases/download/v1.15.2/sakutto-1.15.2-chrome.zip')
print('sha256',digest)
print('commit',commit)
print('manifest',manifest['version'])
print('files matching ZIP',len(items),'extra files',len(files-set(items)))
