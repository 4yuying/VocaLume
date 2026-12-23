"""Build a local preview using the verified release file list. Never edit the original ZIPs."""
from pathlib import Path
import hashlib,zipfile,copy,json
here=Path(__file__).resolve().parent
src=here.parents[1]/'VocaLume-4.7.2/release'
lab=Path('/Volumes/VLWeb471/study6')
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
expected={s.split()[1]:s.split()[0] for s in (src/'SHA256SUMS-local.txt').read_text().splitlines() if s}
change={p.name:p.read_bytes() for p in (here/'extension').glob('*.*')}
assert len(change)==9 and 'manifest.json' not in change
for suffix in ('','-windows'):
 name='vocalume-extension'+suffix+'.zip'
 assert expected[name]==sha(src/name)
 dst=here/('VocaLume-tab-volume-4.7.2-preview'+suffix+'.zip')
 folder=lab/('audio-preview'+suffix)
 with zipfile.ZipFile(src/name)as z:
  names=z.namelist()
  assert len(names)==len(set(names)) and all(k in names for k in change)
  assert all((lab/'volume-base'/k).read_bytes()==z.read(k) for k in change)
  assert json.loads(z.read('manifest.json'))['version']=='4.7.2'
  if not dst.exists():
   with zipfile.ZipFile(dst,'x',compression=zipfile.ZIP_DEFLATED)as pack:
    for entry in z.infolist():
     k=entry.filename
     assert not Path(k).is_absolute() and '..' not in Path(k).parts
     data=change[k] if k in change else z.read(k)
     if k in change:
      info=zipfile.ZipInfo(k,(2026,12,21,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED;info.external_attr=0o100644<<16
     else:info=copy.copy(entry)
     pack.writestr(info,data)
  with zipfile.ZipFile(dst)as new:
   assert new.testzip()==None and names==new.namelist()
   assert set(n for n in names if new.read(n)!=z.read(n))==set(change)
   assert all(new.read(k)==v for k,v in change.items())
   if not folder.exists():new.extractall(folder)
   assert all((folder/n).read_bytes()==new.read(n) for n in names if not n.endswith('/'))
   print(dst.name,len(names),sha(dst))
