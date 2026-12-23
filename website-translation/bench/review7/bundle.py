"""Local, reproducible ZIP of explicitly allowed synthetic study material. No network."""
import sys,os,zipfile,hashlib,json,io,re,subprocess,tempfile
from pathlib import Path
from checks import h,read,table

D=Path(__file__).resolve().parents[2]
Y=D/'validation/語境七'
Q=D/'bench/context7'
V=D/'bench/review7'
X=Path('/Volumes/VLWeb7')
UI=D.parent/'介面設計/全頁控制項/修補'
safe={'.md','.mm','.inc','.py','.js','.mjs','.cjs','.css','.html','.json','.ts','.mts','.patch','.tsv','.txt','.png'}
def files(p):
 for f in sorted(p.rglob('*')):
  ps=f.relative_to(p).parts
  if any(k.startswith('.')or k in ('__pycache__','node_modules','tmp','logs','browser','profiles','home') for k in ps):continue
  if f.is_file():
   assert f.suffix in safe and not f.is_symlink(),f
   yield f
def check(b):
 assert 0<len(b)<=6*1024**2
 if b.startswith(b'\x89PNG\r\n\x1a\n'):return
 s=b.decode('utf8')
 bad=[r'/Users/[^/ \n]{1,72}/(Library|Documents|Desktop|Downloads)/',r'/private/var/'+'folders/',r'github_pat_[A-Za-z0-9_]{20,}',r'gh[oprsu]_[A-Za-z0-9]{25,}',r'(?i:bearer [A-Za-z0-9_-]{20,})',r'-----BEGIN (?:[A-Za-z]+ )?PRIVATE KEY-----',r'AKIA[A-Z0-9]{16}']
 assert not any(re.search(pattern,s)for pattern in bad),'Check input for private material before including it'
def put(data,key,b):
 assert key not in data and not Path(key).is_absolute() and '..' not in Path(key).parts
 try:check(b)
 except Exception as e:raise ValueError(key)from e
 data[key]=b
def add_all(roots,data):
 for item in roots:
  for f in (files(item)if item.is_dir()else [item]):
   put(data,f.relative_to(D).as_posix(),f.read_bytes())
def collect(p,final=False):
 c=D/'bench/context6';baseline=D/'validation/語境六'
 roots=[Q,V,c/'harness',c/'controls',D/'bench/context5/material.tsv',D/'bench/context5/development.tsv',
   baseline/'正式中位數.tsv',baseline/'同模型核對.json',D/'validation/語境五結果.md',Y/'開發',p]
 roots.extend(c/n for n in ('lab.py','stages.py','trial.py','formal.py','layout.py','measure.py','weight_check.py','native.py','variants.py','direct.py','pack-local.cjs','time.inc','material.tsv'))
 if final:
  roots.append(D/'validation/語境七結果.md')
  for n in ('逐句對照.tsv','分數.tsv','評分封存.json','解盲.json','逐段查閱.html','全部測次.tsv','功能/實機版位總表.tsv','原始觀測/測試摘要.tsv','測速/封存順序.json'):
   assert (p/n).is_file(),n
 data={}
 add_all(roots,data)
 for n in ('full.patch','trees.json'):
  put(data,'UI2/'+n,(UI/n).read_bytes())
 assert h(UI/'full.patch')==read(p/'修補核對.json')['sha256UI']
 if (V/'README.md').exists():put(data,'README.md',(V/'README.md').read_bytes())
 elif final:raise ValueError('Missing README')
 if final:
  frozen=read(p/'候選封存.json')
  for name,expected in frozen['items'].items():
   if name.startswith('source/'):
    assert hashlib.sha256(data[name[7:]]).hexdigest()==expected,name
   elif name.startswith('VLWeb7/harness-ui2-'):
    target=name.split('/',1)[1]
    f=X/target
    if not f.is_file():f=D/'bench/verified7'/target
    assert h(f)==expected
    put(data,'bench/verified7/'+target,f.read_bytes())
  if (Y/'先行測次').is_dir():add_all([Y/'先行測次',Y/'spring'],data)
 return data
def checksum(data):
 return ''.join(hashlib.sha256(b).hexdigest()+'  '+name+'\n' for name,b in sorted(data.items())).encode('utf8')
def save(p,b):
 if p.exists():assert p.read_bytes()==b,p
 else:
  with p.open('xb')as f:f.write(b)
def build(p,dest):
 data=collect(p,True)
 put(data,'SHA256SUMS.txt',checksum(data))
 output=io.BytesIO()
 with zipfile.ZipFile(output,'w') as z:
  for n,b in sorted(data.items()):
   record=zipfile.ZipInfo(n,(2026,12,21,0,0,0))
   record.create_system=3
   record.external_attr=0o100644<<16
   z.writestr(record,b,compress_type=zipfile.ZIP_DEFLATED,compresslevel=7)
 payload=output.getvalue()
 with zipfile.ZipFile(io.BytesIO(payload))as z:
  assert len(z.namelist())==len(data) and not z.testzip()
  assert all(z.read(n)==b for n,b in data.items())
 save(dest,payload)
 digest=hashlib.sha256(payload).hexdigest()
 save(dest.with_suffix(dest.suffix+'.sha256'),(digest+'  '+dest.name+'\n').encode('utf8'))
 print(len(data),'files',len(payload),'bytes',digest)
def verify(bundle,name):
 assert X.is_mount()and Path(os.environ['TMPDIR']).resolve().is_relative_to(X)
 tmp=Path(tempfile.mkdtemp(prefix='validate7-'))
 assert tmp.is_relative_to(X)
 with zipfile.ZipFile(bundle)as z:
  info={a.filename:a for a in z.infolist()}
  assert len(info)==len(z.infolist()) and len(info)<2000
  assert sum(a.file_size for a in info.values())<80*1024**2
  for n,a in info.items():
   assert '..'not in Path(n).parts and not Path(n).is_absolute()and (a.external_attr>>16)==0o100644
   t=tmp/n;t.parent.mkdir(exist_ok=True,parents=True)
   with t.open('xb')as fp:fp.write(z.read(n))
 def validate():
  for row in (tmp/'SHA256SUMS.txt').read_text().splitlines():
   digest,n=row.split('  ',1)
   assert n in info and h(tmp/n)==digest,n
 validate()
 env={'LANG':'en_US.UTF-8','HOME':str(tmp),'TMPDIR':os.environ['TMPDIR'],'PATH':os.environ['PATH'],'PYTHONDONTWRITEBYTECODE':'1'}
 for script,extra in [('checks.py',['--apply']),('replay.py',[]),('paired.py',[]),('diagnose.py',[]),('queueing.py',[]),('functionality.py',[]),('reader.py',[])]:
  subprocess.run([sys.executable,'-B',str(tmp/'bench/review7'/script),str(tmp/'validation/語境七'/name),*extra],cwd=tmp,env=env,check=True)
 validate()
 assert {f.relative_to(tmp).as_posix()for f in tmp.rglob('*')if f.is_file()}==set(info)
 print('Independent ZIP verification passed',len(info),tmp.name)
if __name__=='__main__':
 assert __debug__
 name=sys.argv[1]
 assert re.fullmatch('[a-z0-9]+',name)
 p=Y/name
 if len(sys.argv)==2:
  a=collect(p);print('Source audit',len(a),sum(map(len,a.values())))
 else:
  dest=Path(sys.argv[2]).resolve()
  assert dest.suffix=='.zip'
  build(p,dest)
  verify(dest,name)
