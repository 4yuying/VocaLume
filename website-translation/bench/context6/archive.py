"""Save only allowlisted, generated tests. No model, app, profile, socket data or logs."""
from trial import *
from zipfile import ZipFile,ZIP_DEFLATED
import re
def clear(source):
 contents=source.read_bytes()
 assert b'/Users/' not in contents and b'BEGIN PRIVATE KEY' not in contents and not re.search(rb'gh[pousr]_[0-9A-Za-z]{25,}|github_pat_|(access_token|refresh_token|session_cookie|authorization|password)"\s*:\s*"[^"]+',contents,re.I),source.name
 return contents
def export():
 check_frozen(False);check_questions()
 assert (R/'評分封存.json').is_file() and (R/'逐句對照.tsv').is_file() and (S/'speed.json').is_file()
 paths=set()
 for p in (B/'runs').iterdir():
  if not p.name.endswith(('.json','-native.tsv')) or not p.is_file():continue
  if p.name.startswith(('extra-4-','post-','check-lex-','privacy-grid-lexical','lexproof-','confirm-','devlex-','en-source-check')):paths.add(p)
  if p.name.startswith(('blind-','speed-','dev-','kv','window-','study-','check-v6-','check-prev-','check-sak-','check-guardv1-','core-','verify-ntiming','privacy-grid-candidate','finalkv')):paths.add(p)
 for p in S.glob('*.json'):paths.add(p)
 if (R/'詞界後測/獨立盲測/評分封存.json').exists():
  paths.add(B/'sealed-lexical/order.json')
 zipped=R/'實機證據.zip'
 with ZipFile(zipped,'w',compression=ZIP_DEFLATED,compresslevel=8)as z:
  for path in sorted(paths):
   assert not path.is_symlink()
   data=clear(path)
   if path.suffix=='.json':
    r=json.loads(data)
    if 'network' in r:
     assert all(n=='https://example.invalid/fixture'for n in r['network']),path
   z.writestr('VLWeb471/study6/'+str(path.relative_to(B)),data)
 with ZipFile(zipped)as z:
  assert z.testzip() is None
  for name,expected in read(R/'盲評封存.json')['items'].items():
   if name.startswith('VLWeb471/'):assert hashlib.sha256(z.read(name)).hexdigest()==expected
 print(len(paths),'verified evidence files',zipped.stat().st_size)
def shots():
 out=R/'版位';out.mkdir(exist_ok=True)
 for arm,name in [('v6','第六輪'),('prev','第五輪'),('sak-reset','Sakutto'),('sak','模式檢查-Sakutto')]:
  for size in [320,390,1140]:
   for mode,label in [('layout','雙語'),('replace','切換後')]:
    source=B/'runs'/f'check-{arm}-layout-{mode}{size}.png'
    assert source.is_file()
    target=out/f'{name}-{label}-{size}.png'
    if not target.exists():shutil.copyfile(source,target)
    assert sha(target)==sha(source)
if __name__=='__main__':export();shots()
