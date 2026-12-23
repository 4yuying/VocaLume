"""Website trials. All writable test data live on a separate external APFS image."""
from pathlib import Path
import json,os,subprocess as sp,hashlib,sys,statistics,shutil,re,csv,time,tempfile,datetime,zipfile
Q=Path(__file__).resolve().parent
D=Q.parents[1];Y=D/'validation/語境七';C=D/'bench/context6';R=D/'validation/語境六'
X=Path('/Volumes/VLWeb7');W=Path('/Volumes/VLWeb471');B=W/'study6'
F=B/'build/desktop-fallback2'
A=Path('VocaLume.app/Contents/Resources');binfile=A/'bridge-scripts/bin/plamo-page'
libs=A/'app.asar.unpacked/node_modules/@node-llama-cpp/mac-arm64-metal/bins/mac-arm64-metal'
M=Path.home()/'Library/Application Support/live-translate/models/gguf/plamo-3-translate-0.8b-Q4_K_M.gguf'
modelsha='70891ec70dc7ab4205745a38307867c2881b99239f20327927633abfe4bc9ec6'
os.umask(0o077)
def assertlab():
 assert __debug__ and X.is_mount() and W.is_mount() and X.resolve()==X
 assert Path(os.environ['TMPDIR']).resolve().is_relative_to(X)
 assert shutil.disk_usage(X).free>3*2**30 and shutil.disk_usage(Path('/Volumes/Crucial X6')).free>10*2**30
def sha(p):
 a=hashlib.sha256()
 with Path(p).open('rb')as fp:
  for b in iter(lambda:fp.read(2**20),b''):a.update(b)
 return a.hexdigest()
def read(p):return json.loads(Path(p).read_text())
def write(p,s):
 p.parent.mkdir(parents=True,exist_ok=True)
 if p.exists():assert p.read_text()==s,p
 else:
  with p.open('x')as fp:fp.write(s)
def save(p,d):write(p,json.dumps(d,ensure_ascii=False,indent=1)+'\n')
def tsv(p,rows):
 import io
 buf=io.StringIO();csv.writer(buf,delimiter='\t',lineterminator='\n').writerows(rows)
 write(p,buf.getvalue())
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def env(home=None):
 h=home or X/'home'
 assert h.resolve().is_relative_to(X)
 return dict(PATH=os.environ['PATH'],HOME=str(h),CFFIXED_USER_HOME=str(h),LANG='en_US.UTF-8',TMPDIR=str(X/'tmp'),W=str(X),D=str(D),M=str(M),VL_NATIVE='1',PYTHONDONTWRITEBYTECODE='1',PLAYWRIGHT_BROWSERS_PATH=str(Path.home()/'Library/Caches/ms-playwright'),XDG_CACHE_HOME=str(h/'cache'),XDG_DATA_HOME=str(h/'data'),XDG_CONFIG_HOME=str(h/'config'))
def duplicate(a,b):
 assert b.resolve().is_relative_to(X)and not b.exists()and not b.is_symlink()
 sp.run(['cp','-cR' if a.resolve().is_relative_to(X)else'-pR',str(a),str(b)],check=True)
def replace(s,a,b,n=1):
 assert s.count(a)==n,(a,s.count(a))
 return s.replace(a,b)
def reference():
 if str(C)not in sys.path:sys.path.insert(0,str(C))
 import lab
 return lab
def observe(name=''):
 base=reference()
 return base.sample(name)+base.budget()
def ready(n=5):
 assertlab();seq=0;hist=[]
 for ix in range(180):
  v=observe();hist.append(v)
  valid=v[1]<360 and v[2]==1 and v[3]==0 and v[5]>1200 and v[9]>=48 and (len(hist)<2 or hist[-2][-1]==v[-1])
  seq=seq+1 if valid else 0
  if seq==n:return hist
  if ix%12==11:print('Load check',v,flush=True)
  time.sleep(5 if n>=5 else 2)
 raise RuntimeError('Machine busy, retry when no other inference is running')
if __name__=='__main__':assertlab();print(now(),observe());print(sha(M));print(sha(X/'old'/binfile))
