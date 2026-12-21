"""Offline verification of handoff files, paths and included checksums."""
import re,hashlib,zipfile,json,os,subprocess
from pathlib import Path
os.chdir(Path(__file__).resolve().parents[1])
for filename in [*Path('.').glob('*.md'),*Path('validation').glob('*.md'),Path('bench/README.md'),Path('修訂/增量/直連候選說明.md')]:
 doc=filename.read_text()
 for link in re.findall(r'\]\(([^)]+)\)',doc):
  if '://' in link or link.startswith('#'):continue
  assert (filename.parent/link.split('#')[0]).exists(),(filename,link)
 if filename.name=='網站翻譯-對照報告.md':assert '<!--' not in doc
for f in ['holdout-before.txt','fresh-before.txt','匿名表雜湊.txt','姓名匿名表雜湊.txt','names-before.txt','quotation-regression-before.txt','articles-before.txt','文章匿名表雜湊.txt','articles-scored.txt','articles-key.txt','context-dev-before.txt','context-extra-before.txt','三組文章事前雜湊.txt','三組長文事前雜湊.txt','三組腳本雜湊.txt']:
 subprocess.run(['shasum','-a','256','-c','validation/'+f],check=True)
root=Path('release/extension')
manifest=json.loads((root/'manifest.json').read_text())
assert manifest['name']=='VocaLume — Multilingual Captions' and manifest['version']=='4.7.1'
with zipfile.ZipFile(next(Path('release').glob('*.zip'))) as z:
 assert not z.testzip() and len(z.namelist())==len(set(z.namelist()))
 assert set(z.namelist())=={f.relative_to(root).as_posix() for f in root.rglob('*') if f.is_file() and not any(p.startswith('.') for p in f.parts)}
 for name in z.namelist():
  assert 'pilot' not in name and not name.lower().endswith('.gguf')
  assert z.read(name)==(root/name).read_bytes()
 print(len(z.namelist()),'zip entries verified')
for name in ['建置9','直連候選']:
 info=json.loads((Path(name)/'核對.json').read_text())
 folder=Path(name)/'release'
 pkg=folder/'VocaLume-Extension-4.7.1.zip'
 assert hashlib.sha256(pkg.read_bytes()).hexdigest()==info['sha256']
 ext=folder/'extension'
 with zipfile.ZipFile(pkg)as z:
  assert z.read('manifest.json')==(root/'manifest.json').read_bytes()
  assert len(set(z.namelist()))==len(z.namelist())==info['count']==298
  assert set(z.namelist())=={str(p.relative_to(ext))for p in ext.rglob('*')if p.is_file()and not p.name.startswith('.')}
  for n in z.namelist():
   assert not n.lower().endswith('.gguf') and '..'not in Path(n).parts and not Path(n).is_absolute()
   assert z.read(n)==(ext/n).read_bytes()
 print(name,info['count'],'entries match',info['sha256'])
for f in Path('bench').rglob('*.py'):compile(f.read_text(),str(f),'exec')
for f in Path('validation').glob('*.json'):json.loads(f.read_text())
print('All Markdown links, Python syntax, validation JSON and package contents verified.')
