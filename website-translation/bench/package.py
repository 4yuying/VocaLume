from pathlib import Path
import difflib,hashlib,json,subprocess,zipfile,os
base=Path(__file__).resolve().parents[1]
os.chdir(base)
orig=base.parent/'VocaLume-4.7.1'
release=Path('release/extension')
patch=Path('網站翻譯-4.7.1.patch')
zipname=Path('release/VocaLume-4.7.1-網站翻譯.zip')
def files(directory):
 return sorted(p for p in directory.rglob('*') if p.is_file() and not any(part.startswith('.') for part in p.parts))
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
assert json.loads((release/'manifest.json').read_text())['version']=='4.7.1'
assert (release/'manifest.json').read_bytes()==(orig/release/'manifest.json').read_bytes()
changes=[]
with patch.open('w') as f:
 for p in files(Path('source/extension')):
  other=orig/p
  if other.is_file() and other.stat().st_size==p.stat().st_size and digest(other)==digest(p):continue
  rel=p.relative_to('source').as_posix()
  if not rel.startswith('extension/tests/'):assert (Path('release')/rel).read_bytes()==p.read_bytes(),rel
  changes.append(rel)
  f.write('diff --git a/'+rel+' b/'+rel+'\n')
  if not other.is_file():f.write('new file mode 100644\n')
  f.writelines(difflib.unified_diff(other.read_text().splitlines(True) if other.exists() else [],p.read_text().splitlines(True),fromfile='a/'+rel if other.exists() else '/dev/null',tofile='b/'+rel))
subprocess.run(['git','-C',str(orig/'source'),'apply','--check',str(patch.resolve())],check=True)
print('patch',len(changes),changes)
if os.environ.get('PATCH_ONLY'):quit()
with zipfile.ZipFile(zipname,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as f:
 for path in files(release):
  assert not path.is_symlink()
  info=zipfile.ZipInfo(path.relative_to(release).as_posix(),date_time=(2026,12,19,0,0,0))
  info.external_attr=(0o100755 if os.access(path,os.X_OK) else 0o100644)<<16
  f.writestr(info,path.read_bytes(),compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)
with zipfile.ZipFile(zipname) as f:
 assert 'manifest.json' in f.namelist() and not f.testzip()
 for path in files(release):assert f.read(path.relative_to(release).as_posix())==path.read_bytes()
 print('zip',len(f.namelist()),zipname.stat().st_size,digest(zipname))
