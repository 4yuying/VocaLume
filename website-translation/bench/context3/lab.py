from pathlib import Path
import os,sys,inspect,subprocess,shutil,time
C=Path(__file__).resolve().parent
sys.path.insert(0,str(C.parent/'context2'))
import trial as t
from trial import D,W,sha,save,read
R=D/'validation/語境三';q=W/'study3';work=q/'factorial';t.lab=q/'product'
assert q.resolve()==Path('/Volumes/VLWeb471/study3')
def variant(name):
 return t.lab/'extension' if name=='tail1' else q/name
def prepare():
 work.mkdir()
 t.provision(work,'dev')
 p=work/'suites.mjs'
 s=p.read_text().replace('  for(const {name,html} of articlePages(articles))', "  await doc('cold')\n  for(const {name,html} of articlePages(articles))")
 assert s!=p.read_text()
 p.write_text(s)
 for mode in ['tail','longer']:
  for ja in (0,1):
   name=mode+str(ja)
   if name=='tail1':continue
   v=variant(name)
   subprocess.run(['cp','-cR',str(variant('tail1')),str(v)],check=True)
   if not ja:
    p=v/'reader/content.js';s=p.read_text()
    a="!priority && (direction === 'en-zh' || direction === 'ja-zh') && owner?.matches('main > article > p')"
    assert s.count(a)==1
    p.write_text(s.replace(a,"!priority && direction === 'en-zh' && owner?.matches('main > article > p')"))
   if mode=='longer':
    p=v/'reader/text-tools.js';s=p.read_text()
    a='text.length <= (ja ? 56 : 80)'
    assert s.count(a)==1
    p.write_text(s.replace(a,'text.length <= (ja ? 56 : 112)'))
   for file in ['content','text-tools']:subprocess.run(['node','--check',str(v/('reader/'+file+'.js'))],check=True)
def configure(name,paired=True,short=True):
 t.variant=variant(name)
 for flag,value in [('VL_STUDY_SERIAL_SHORT',not paired),('VL_STUDY_FULL_PROBE',not short)]:
  if value:os.environ[flag]='1'
  else:os.environ.pop(flag,None)
code=inspect.getsource(t.run).replace("str(where/'extension')","str(variant if label=='candidate' else where/'extension')").replace("'dev':2","'dev':3")
exec(code,t.__dict__)
def model():
 assert sha(Path(os.environ['M']))=='70891ec70dc7ab4205745a38307867c2881b99239f20327927633abfe4bc9ec6'
def devrun():
 model()
 if not work.exists():prepare()
 for series,pairs in enumerate([['00','10','11','01'],['01','11','10','00']]):
  for i,flags in enumerate(pairs):
   fast=flags[0]=='1'
   mode=('tail' if i%2==0 else 'longer')+flags[1]
   short=i<2
   name=f'{series}-{flags}-{mode}-'+('short' if short else 'full')
   configure(mode,fast,short)
   r=t.run(work,name,'candidate','dev')
   print(name,[(p['metrics'].get('first'),p['metrics'].get('full'),p['metrics'].get('coverage')) for p in r['pages']],flush=True)
if __name__=='__main__':devrun()
