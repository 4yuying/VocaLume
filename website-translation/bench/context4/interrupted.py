"""Keep pre-interruption timings apart, including all partial pages and launch errors."""
from stats import *
root=q/'clock'
rows=[['輪','版','最多相鄰取樣間距ms','頁','第一完整','首屏','整頁','覆蓋','總數','還原差異','狀態']]
names={'candidate':'語境四','contrast':'語境三','sak':'Sakutto'}
for n in (1,2,3):
 seq=read(root/'order.json')
 for x in seq[n-1:]+seq[:n-1]:
  file=root/f'{n}-{x}.json'
  if not file.exists():
   rows.append([n,names[x],*['']*8,'未開始'])
   continue
  r=read(file)
  if r.get('error'):
   assert 'Timeout' in r['error']
   rows.append([n,names[x],*['']*8,'瀏覽器啟動逾時'])
   continue
  a=[z[0] for z in r['activity']]
  for p in r['pages']:
   m=p['metrics']
   rows.append([n,names[x],max(t-s for s,t in zip(a,a[1:])),p['name'],m['first'],m['screen'],m['full'],m['coverage'],m['total'],len(p['diff']),'中斷批次，完整頁' if m['coverage']==m['total']else '中斷批次，缺段'])
put('跨時段中斷.tsv',rows)
backup(root,'中斷原始')
