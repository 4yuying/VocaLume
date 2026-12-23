"""Reconstruct wall time from the last reply in each independently dispatched batch."""
from trial7 import *
from collections import defaultdict
from statistics import median

def report(prefix):
 p=Y/'開發'/(prefix+'.tsv')
 rows=lines(p)[1:];proof=read(X/'runs'/(prefix+'-resource.json'))
 assert len(rows)==len(proof)*36
 base={};batch=defaultdict(list)
 for row in rows:
  n,pos,arm,kv,lng,idx,count,us,first,tok,again,kb,src,prior,v=row
  base.setdefault((lng,idx),(src,prior,v))
  assert base[lng,idx][:2]==(src,prior)
  batch[int(n),int(pos),arm,kv,lng].append(row)
 detail=[['輪','順序','臂','KV','語言','18 段 ms','平均首詞 ms','重算','取樣 RSS 峰值 MiB','異於首組的譯文數','改序','個別取消']]
 store=defaultdict(list)
 for k,items in batch.items():
  n,pos,arm,kv,lng=k
  test=next(v for v in proof if v['label']==f'{prefix}-{n}-{arm}-{kv}')
  assert test['cancel']==test['reverse']=='OK'
  assert len(items)==18 and [int(t[5])for t in items]==list(range(1,19))
  j=us=0
  while j<len(items):
   size=int(items[j][6])
   assert 1<=size<=4
   us+=max(int(t[7])for t in items[j:j+size]);j+=size
  metrics=[round(us/1000,2),round(sum(int(t[8])for t in items)/len(items)/1000,2),sum(int(t[10])for t in items),round(max(int(t[11])for t in items)/1024,1),sum(base[lng,t[5]][-1]!=t[-1]for t in items)]
  detail.append([*k,*metrics,test['reverse'],test['cancel']])
  store[arm,kv,lng].append(metrics)
 summary=[['臂','KV','語言','趟數','18 段中位數 ms','首詞均時中位數 ms','最低 ms','最高 ms','RSS 峰值中位數 MiB','總重算','差異筆數']]
 for key,rr in store.items():
  times=[t[0]for t in rr]
  summary.append([*key,len(rr),median(times),median(r[1]for r in rr),min(times),max(times),median(r[3]for r in rr),sum(r[2]for r in rr),sum(r[4]for r in rr)])
 for suffix,data in [('各輪',detail),('統計',summary)]:tsv(Y/'開發'/(prefix+suffix+'.tsv'),data)
 print(len(rows),'replies',len(proof),'sessions')
 for k in summary[1:]:print(k[0],k[2],k[4],k[-2],k[-1])
if __name__=='__main__':
 for name in sys.argv[1:]:report(name)
