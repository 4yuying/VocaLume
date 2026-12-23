"""One supplemental rotation after a disk stall. Does not replace any primary result."""
import csv
from trial import check_frozen, check_questions, one, mapping, ROLE, S, read, save, B, R, dt
from formal import checks, values, columns
from measure import tsv
import statistics as stats
def plan():
 frozen=check_frozen(False);check_questions()
 official=read(S/'speed.json');assert len(official)==9
 record=S/'supplement-order.json'
 if not record.exists():
  save(record,dict(time=dt.datetime.now(dt.timezone.utc).isoformat(),order=frozen['speed'][0],reason='External volume stalled. Preserve the first three rounds.'))
 assert read(record)['order']==frozen['speed'][0]
 return read(record)['order']
def collect():
 seq=plan()
 check_frozen()
 data=[]
 for arm in seq:
  name=one('extra-4-'+arm,arm,'speed');data.append([4,arm,name])
 p=S/'supplement.json'
 if not p.exists():save(p,data)
 else:assert read(p)==data
def report():
 seq=plan();more=read(S/'supplement.json');orig=read(S/'speed.json')
 assert [a[1]for a in more]==seq
 by={n:[]for n in ROLE}
 table=[['輪','對照','測次','起跑 CPU 峰值','執行 CPU 峰值','記憶體壓力峰值','競爭程序峰值','最大取樣間距 ms','長頁位置']+columns()]
 for i,arm,tag in orig+more:
  r=read(B/'runs'/(tag+'.json'));checks(r,tag)
  obs=values(tag);by[arm].append(obs)
  load=read(B/'runs'/(tag+'-load.json'))
  a,b=load['before'][-5:],load['during']
  assert len(a)==5 and max(x[1]for x in a)<430 and all(x[2:4]==[1,0]for x in a+b)
  gap=max(y[0]-x[0] for x,y in zip(b,b[1:]))
  table.append([i,mapping[arm],tag,max(x[1]for x in a),max(x[1]for x in b),max(x[2]for x in b),max(x[3]for x in b),gap,len(r['pages'][3]['rows'])]+obs)
 tsv(R/'額外交錯逐趟.tsv',table)
 med=[['對照','指標 ms','原三趟中位數','第四趟','四趟中位數']]
 for a in ROLE:
  for idx,name in enumerate(columns()):
   data=[v[idx]for v in by[a]]
   if any(x is None for x in data):continue
   med.append([mapping[a],name,stats.median(data[:3]),data[3],stats.median(data)])
 tsv(R/'額外交錯敏感度.tsv',med)
 print('Supplementary rotation verified. The primary series is unchanged.')
if __name__=='__main__':collect();report()
