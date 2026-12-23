from measure import *
from collections import defaultdict
def report():
 ix=defaultdict(list)
 rows=[['方案','語言','路數','趟數','中位數 ms','最快 ms','最慢 ms','不同輸出總數','樣本位置總數']]
 cancels=[['引擎','取消序號（從 0 開始）','狀態（原位置順序）','下一批和原批相同']]
 for row in list(csv.reader((R/'解碼器單項.tsv').open(),delimiter='\t'))[1:]:
  ix[tuple(row[1:4])].append((float(row[4]),int(row[-1])))
 for key,data in ix.items():
  times=[r[0]for r in data]
  rows.append([*key,len(data),stats.median(times),min(times),max(times),sum(r[1] for r in data),len(data)*18])
 for name in ['nthree','nfour']:
  checks=read(B/'runs'/('core-'+name+'-0.json'))['cancellation']
  assert len(checks)==5
  for x in checks:
   assert all(y==('cancelled'if j in x['cancel']else 'done') for j,y in enumerate(x['status']))and x['fresh']
   cancels.append([name,','.join(map(str,x['cancel'])),','.join(x['status']),x['fresh']])
 tsv(R/'解碼器中位數.tsv',rows);tsv(R/'取消隔離.tsv',cancels)
 print([(s[0],s[3],s[4],s[7]) for s in rows if s[1]=='en'])
if __name__=='__main__':report()
