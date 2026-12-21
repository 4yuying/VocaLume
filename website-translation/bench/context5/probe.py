"""Reproduce fixed two-lane jobs and cleanly cancel operations using only disposable helper processes."""
from helper import *
import importlib.util,base64,json,statistics
def sample():
 path=C.parent/'context4/native.py'
 spec=importlib.util.spec_from_file_location('sample4',path)
 n=importlib.util.module_from_spec(spec)
 spec.loader.exec_module(n);n.q=q;n.R=R
 return n
def cancel(helper,jobs):
 # Complete a new pair after each cancellation without recycling ids.
 with (q/'logs'/'cancel.log').open('xb') as f:
  p=subprocess.Popen([helper,os.environ['M'],lib,'f16'],env=dict(os.environ,HOME=str(q/'home'),CFFIXED_USER_HOME=str(q/'home')),stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=f)
  try:
   assert p.stdout.readline().strip()==b'ready'
   def send(job):
    p.stdin.write(json.dumps(job,ensure_ascii=False).encode()+b'\n')
   result=[]
   for i,skip in enumerate([[0],[],[0,1],[],[1],[]]):
    ids=[200+2*i+j for j in range(2)];active=set(ids)
    for j,x in enumerate(ids):send(dict(jobs[j],id=x))
    p.stdin.flush();ends={};count=0;sent=False
    while active:
     parts=p.stdout.readline().split()
     assert len(parts)>=2
     x=int(parts[0]);assert x in active
     if parts[1].startswith(b't'):
      count+=1
      if count>=9 and not sent:
       for ix in skip:send(dict(id=ids[ix],cancel=True))
       p.stdin.flush();sent=True
     else:
      assert parts[1].decode()==('cancelled' if ids.index(x)in skip else 'done')
      ends[x]=parts[1].decode()
      active.remove(x)
    result.append(ends)
  finally:p.stdin.close();p.wait(timeout=10)
  assert p.returncode==0
  save(R/'原生取消.json',result)
def execute():
 model()
 build()
 for name,digest in read(R/'原生比較封存.json').items():assert sha(Path(name))==digest
 n=sample()
 data=read(q/'probe-data.json')
 assert len(data)==48 and len({x['id'] for x in data})==48
 v=n.data['all']
 assert len(v)==42
 pairs=[('pair',[v[i],v[i+1]],0)for i in range(0,len(v),2)]
 for x,y in [(51,58),(50,51),(51,50),(58,51)]:
  for offset in (0,7):pairs.append(('stress',[n.pool[x],n.pool[y]],offset))
 for i in range(0,len(data),2):pairs.append(('dev',data[i:i+2],0))
 for i in (0,1):pairs.append(('solo',[v[i]],0))
 for arm in ['base','quick','reverse','control']:
  rows=list(reversed(pairs))if arm in ('reverse','control')else pairs
  file=q/'compiled' if arm in ('quick','reverse') else q/'product'/binary
  if not (R/(arm+'.json')).exists():n.run(file,arm,rows,'f16')
  r=read(R/(arm+'.json'))['jobs']
  print(arm,len(r),sum(j['ms']for j in r),sum(int(z['stats'][-2]) for j in r for z in j['results'].values()),flush=True)
 if not (R/'原生取消.json').exists():
  t.idle(True);cancel(q/'compiled',[n.pool[50],n.pool[51]])
 for ai,bi in [('base','quick'),('control','reverse')]:
  a,b=[read(R/(n+'.json'))['jobs'] for n in (ai,bi)]
  diff=[]
  for x,y in zip(a,b):
   assert x['order']==y['order']
   for k,z in x['results'].items():
    if z['output']!=y['results'][k]['output']:diff.append([x['label'],k])
  print(ai,bi,'differences',diff,flush=True)
if __name__=='__main__':execute()
