"""Browser-only WebGPU build against stock Sakutto, then desktop and browser together.
Not part of the blind choice. Same start gate and page checks as the formal speed test.
usage: web10.py seal | web [ROUNDS] | mix [ROUNDS] CTAG"""
import sys,statistics,io,contextlib
from pathlib import Path
H=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(H/'context10'))
import trial10
from trial10 import *
import trial8
from browser8 import launch_browser,check_browser,driver as webdriver
TAG='ui-browser8-c9';P=D/'validation/語境十/birch/瀏覽器與混合';P.mkdir(exist_ok=True);SEAL=P/'瀏覽器版封存.json'
def prints():return fingerprint(packet(X/TAG/'extension')+packet(webdriver())+packet(Path(__file__).parent))
def run(role,key):
 log=X/'runs'/(key+'-load.json');o=X/'runs'/(key+'.json')
 if not log.exists():
  try:
   with contextlib.redirect_stdout(io.StringIO()):
    launch_browser(key,TAG,'speed',None,formal=True)if role=='web'else launch(key,'sak','speed',None,formal=True,kv='f16')
  except Exception:
   if not log.exists():raise
 load=read(log);err=valid_load(load)
 if load['power']!=['交流電','交流電']:err='電源條件變更'
 if not err:
  try:
   r=check_browser(read(o),'speed')if role=='web'else check(read(o),True,'speed','f16');fixture_check(r,'speed')
  except Exception as e:err='驗證未完整 '+type(e).__name__+' '+str(e)[:80]
 return err
def web(n=3):
 assert read(SEAL)['items']==prints()
 rec=[['輪','順序','版本','測次','有效','原因','頁','首段','首屏','全文','有譯文','總段數']];good={}
 for i in range(n):
  for j,role in enumerate(('web','sak')if i%2==0 else('sak','web'),1):
   for a in (1,2,3):
    key=f'birch-web-{i+1}-{j}-{a}';err=run(role,key);print(key,role,err or 'OK',flush=True)
    if err:rec.append([i+1,j,role,key,False,err]+['']*6);continue
    for p in read(X/'runs'/(key+'.json'))['pages']:
     m=p.get('metrics')
     if m:rec.append([i+1,j,role,key,True,'',p['name'],m['first'],m['screen'],m['full'],m['coverage'],m['total']]);good.setdefault((p['name'],role),[]).append(m)
    break
   else:raise RuntimeError('Three failures')
 tsv(P/'WebGPU逐趟.tsv',rec);t=[['頁','項目','VocaLume WebGPU','Sakutto 1.15.2']]
 for page in dict.fromkeys(k[0]for k in good):
  for m,l in (('first','首段'),('screen','首屏'),('full','全文')):t.append([page,l]+[statistics.median(v[m]for v in good[page,r])for r in('web','sak')])
 tsv(P/'WebGPU中位數.tsv',t)
 for r in t:print(*r)
def mix(tag,n=3):
 import mix9,dev9
 mix9.gate=lambda n=2:quiet()
 rec=[['輪','引擎','單獨首段','單獨首屏','單獨整頁','同時首段','同時首屏','同時整頁','整頁倍率','重疊 ms','若理想分工 ms']]
 for i in range(1,n+1):
  f=X/f'runs/mix9-birch{i}.json'
  if not f.exists():mix9.main(f'birch{i}',tag,TAG)
  d=read(f);a,b=d['both']['app']['full'],d['both']['web']['full']
  for k in('app','web'):
   s,t=d['solo'][k],d['both'][k];rec.append([i,k,s['first'],s['screen'],s['full'],t['first'],t['screen'],t['full'],round(t['full']/s['full'],2),round(d['overlap']),round(1/(1/a+1/b))if k=='app'else''])
 tsv(P/'混合排程逐輪.tsv',rec)
 for r in rec:print(*r)
if __name__=='__main__':
 op,*a=sys.argv[1:]
 if op=='seal':assert not SEAL.exists();save(SEAL,dict(time=now(),tag=TAG,items=prints()));print(sha(SEAL))
 elif op=='web':web(int(a[0])if a else 3)
 else:mix(a[0],int(a[1])if len(a)>1 else 3)
