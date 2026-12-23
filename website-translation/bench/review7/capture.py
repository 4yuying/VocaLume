"""Export byte-for-byte evidence of synthetic fixture runs, never browser profiles."""
from pathlib import Path
import json,sys,re,hashlib
from checks import read,h,locked
from paired import put

def copy_one(f,d,expect=None):
 assert f.is_file() and not f.is_symlink() and f.stat().st_size<4*2**20
 b=f.read_bytes()
 if expect:assert hashlib.sha256(b).hexdigest()==expect
 # Only embedded, synthetic test origins. Profiles and environment variables are never included.
 s=b.decode('utf8')
 assert not any(k in s.casefold()for k in ('/users/','/private/var/','/home/','/var/folders/','bearer ','-----begin ','ghp_','xoxb-','github_pat_','gho_','authorization:','set-cookie:','token=')),f.name
 assert not set(re.findall(r'https?://([a-zA-Z0-9.:-]+)',s))-{'example.invalid'},f.name
 assert all(m.startswith(('VLWeb7/','VLWeb471/')) for m in re.findall(r'/Volumes/([^" \n]+)',s)),f.name
 if d.exists():assert d.read_bytes()==b
 else:
  d.parent.mkdir(parents=True,exist_ok=True)
  with d.open('xb')as fp:fp.write(b)
 return h(d)
def export(p,x,functions=()):
 locked(p)
 assert x.is_mount() and x==Path('/Volumes/VLWeb7')
 out=p/'原始觀測'
 index=[['類別','測次','檔案','SHA256']]
 def capture(cat,label,name,expected=None):
  assert re.fullmatch(r'[a-z0-9-]+',label) and re.fullmatch(r'[a-z0-9-]+\.(tsv|json)',name)
  digest=copy_one(x/'runs'/name,out/name,expected)
  index.append([cat,label,name,digest])
 q=x/'sealed'/p.name
 for row in sorted(q.glob(p.name+'-*-*-*-*.json')):
  v=read(row);k=v['label']
  assert k==row.stem and row.name.startswith(p.name+'-')
  cat='正式'+v['mode']if v['accepted']else '未採計'+v['mode']
  capture(cat,k,k+'-load.json',v['load'])
  if v['sha']:capture(cat,k,k+'.json',v['sha'])
  for name,w in v.get('audit',{}).items():
   assert name in ('native','prompt')
   capture(cat,k,k+'-'+name+'.tsv',w)
  copy_one(row,out/'判定'/row.name)
 for k in functions:
  assert k.startswith(('accept7-','finalguard-','lead-ui2-','check7-','compat7-','recover7-'))
  for suffix in ['.json','-load.json','-native.tsv','-prompt.tsv']:
   if (x/'runs'/(k+suffix)).exists():capture('功能',k,k+suffix)
 put(out/'測試摘要.tsv',index)
 print(len(index)-1,'run files')
if __name__=='__main__':
 assert __debug__
 export(Path(sys.argv[1]),Path('/Volumes/VLWeb7'),sys.argv[2:])
