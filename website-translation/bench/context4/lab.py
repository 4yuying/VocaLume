from pathlib import Path
import os,sys,inspect,subprocess,shutil,time,hashlib,re
C=Path(__file__).resolve().parent
sys.path.insert(0,str(C.parent/'context2'))
import trial as t
from trial import D,W,sha,save,read
R=D/'validation/語境四';q=W/'study4';work=q/'dev';t.lab=q/'product'
assert q.resolve()==Path('/Volumes/VLWeb471/study4')
prior=W/'study3'
def configure(arm):
 t.lab=prior/'product' if arm=='contrast' else q/'product'
 t.variant=prior/'final' if arm=='contrast' else q/'product/extension'
 for flag in ('VL_STUDY_SERIAL_SHORT','VL_STUDY_FULL_PROBE','VL_STUDY_WEB_KV'):os.environ.pop(flag,None)
 if arm=='candidate':os.environ['VL_STUDY_WEB_KV']='f16'
def model():
 assert sha(Path(os.environ['M']))=='70891ec70dc7ab4205745a38307867c2881b99239f20327927633abfe4bc9ec6'
usage2=t.usage
def usage(report):
 rows=usage2(report)
 digest=lambda x:hashlib.sha256(x.encode()).hexdigest()
 for event in rows:
  if event['context'] and not event['kind']:
   p=report['pages'][event['page']-1]
   title=next((z['orig']for z in p['rows']if z['k']=='h1'),None)
   prev=next((z['orig']for z in p['rows']if z['k']==str(int(event['id'])-1)),None)
   assert title and prev and event['direction']=='en-zh'
   for v in [prev]+[prev[m.end():]for m in re.finditer(r'[.?!]\s+',prev)]:
    if v and digest(title+'. '+v)==event['context']:
     event['kind']='topic-whole' if v==prev else 'topic-last'
   assert event['kind']
 return rows
t.usage=usage
code=inspect.getsource(t.run).replace("str(where/'extension')","str(variant if label=='candidate' else where/'extension')")
exec(code,t.__dict__)
def observer(target):
 scope=Path(t.speedlink.read_text())/'observer'
 meta=read(t.R/'交錯觀測修正.json')
 assert all(sha(scope/n)==h for n,h in meta['after'].items()) and sha(W/'upstream/bench/pages/long-article.html')==meta['fixture']
 shutil.copytree(scope,target)
def collect(path,name,arm,phase):
 configure(arm)
 report=t.run(path,name,'candidate' if arm in ['contrast','candidate','q8','oldgate'] else arm,phase)
 if arm in ('candidate','q8','oldgate'):
  mode='f16' if arm=='candidate' else 'q8'
  assert any('Model phase page-cache '+mode in z for _,z in report['phases'])
 return report
def probe():
 model()
 if not work.exists():observer(work)
 for arm in ('q8','candidate'):
  r=collect(work,arm,arm,'timing')
  print(arm,[(p['metrics']['first'],p['metrics']['full'],p['metrics']['coverage'])for p in r['pages']],flush=True)
  print([z['kind']for z in usage(r) if z['page']==2])
if __name__=='__main__':probe()
