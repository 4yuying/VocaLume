from pathlib import Path
import shutil, difflib
root=Path(__file__).resolve().parent
src=root.parents[1]/'VocaLume-4.7.2/repo/extension'
lab=Path('/Volumes/VLWeb471/study6')
assert (lab/'volume-base').is_dir() and (lab/'volume').is_dir()
patch=''
for p in sorted((root/'extension').rglob('*')):
 if not p.is_file() or p.name.startswith('.'):continue
 name=p.relative_to(root/'extension')
 q=src/name
 if q.exists():
  assert q.read_bytes()==(lab/'volume-base'/name).read_bytes()
  old=q.read_text()
 else:
  assert name.as_posix()=='tests/tab-playback.test.mjs'
  old=''
 out=lab/'volume'/name
 assert not out.is_symlink() and out.resolve().is_relative_to(lab/'volume')
 shutil.copyfile(p,out)
 patch+=f'diff --git a/extension/{name} b/extension/{name}\n'+('' if old else 'new file mode 100644\n')
 patch+=''.join(difflib.unified_diff(old.splitlines(keepends=True),p.read_text().splitlines(keepends=True),fromfile=f'a/extension/{name}' if old else '/dev/null',tofile=f'b/extension/{name}'))
(root/'直播音量.patch').write_text(patch)
