"""Make one offline research package. Do not include browser profiles, weights or app binaries."""
from lab import *
import tempfile,zipfile,ast
def collect():
 paths=[D/'validation/語境六結果.md']
 for root in [C,R]:
  for p in root.rglob('*'):
   if p.is_dir()or p.name.startswith('.')or '__pycache__'in p.parts:continue
   assert p.is_file() and not p.is_symlink()and p.resolve().is_relative_to(root)
   assert p.suffix in {'.md','.mjs','.js','.cjs','.inc','.json','.m','.py','.ts','.tsv','.patch','.zip','.html','.png','.txt','.css'},p.name
   assert p.stat().st_size<=12*2**20
   if p.suffix!='.png'and p.suffix!='.zip':
    raw=p.read_bytes()
    assert os.fsencode(Path.home()) not in raw and not re.search(br'gh[pours]_[A-Za-z0-9]{29,}|github_pat_[A-Za-z0-9_]{25,}|-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----',raw),p
   if p.suffix=='.py':ast.parse(p.read_text())
   if p.suffix=='.zip':
    with zipfile.ZipFile(p)as z:
     assert z.testzip() is None
     assert all(not Path(x).is_absolute()and '..'not in Path(x).parts and Path(x).suffix in ['.json','.tsv','.js','.mjs','.ts','.mts','.mm'] for x in z.namelist()),p
   paths.append(p)
 names={p.relative_to(D).as_posix()for p in paths}
 assert len(names)==len(paths)
 for p in paths:
  if p.suffix!='.md':continue
  for href in re.findall(r'\]\(([^)]+)\)',p.read_text()):
   if href.startswith(('https://','http://','#')):continue
   u=(p.parent/href.split('#')[0]).resolve()
   assert u.is_relative_to(D)and u.exists(),(p.name,href)
   assert u.is_dir() or u.relative_to(D).as_posix()in names,(p.name,href)
 return sorted(paths)
def run():
 original=collect()
 temp=Path(tempfile.mkdtemp(prefix='distribute-',dir=B/'tmp'))
 checks=''.join(sha(p)+'  '+p.relative_to(D).as_posix()+'\n'for p in original)
 book='語境六-SHA256SUMS.txt';zipname='VocaLume-網站翻譯-語境六.zip';file=temp/zipname
 (temp/book).write_text(checks)
 with zipfile.ZipFile(file,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=8)as z:
  for p in original:z.write(p,p.relative_to(D).as_posix())
  z.write(temp/book,book)
 target=temp/'isolated'
 with zipfile.ZipFile(file)as z:
  assert z.testzip() is None and len(z.infolist())==len(original)+1
  z.extractall(target)
 sp.run([sys.executable,'-B',str(target/'bench/context6/verify.py'),'--apply',str(B/'tmp')],check=True,cwd=target,env=env())
 checksum=sha(file)
 (temp/(zipname+'.sha256')).write_text(checksum+'  '+zipname+'\n')
 print('Checked',file,len(original),'files',file.stat().st_size,'bytes',checksum)
 if '--deliver'in sys.argv:
  assert shutil.disk_usage(D).free>128*2**20+file.stat().st_size
  for n in [book,zipname,zipname+'.sha256']:
   dest=D/n
   if not dest.exists():
    with dest.open('xb')as stream:stream.write((temp/n).read_bytes())
   assert sha(dest)==sha(temp/n)
  sp.run(['/usr/bin/shasum','-a','256','-c',zipname+'.sha256'],cwd=D,env=env(),check=True)
if __name__=='__main__':run()
