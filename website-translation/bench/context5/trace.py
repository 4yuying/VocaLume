"""First-body timestamps for known document order; log aggregate timing only."""
from stats import *
tr=[['輪','版本','頁','App收首筆','首原生起估','首筆原生耗時','首筆原生日誌','首段完整','首筆原生日誌到DOM','首段到整頁','首段到正文收完','標題尾端','第一段收到前文','首段送出分組']]
for idx in (1,2,3):
 for label,arm in [('語境四','contrast'),('語境五','candidate')]:
  f=clock/f'{idx}-{arm}.json'
  if not f.exists():continue
  r=read(f)
  if len(r['pages'])!=6:continue
  for n,title in enumerate(['冷頁','英','日','長頁']):
   p=r['pages'][n];m=p['metrics']
   start=p['start'];end=r['pages'][n+1]['start']
   first=p['rows'][0]if n==0 else next(z for z in p['rows']if z['prose']and z['visible'])
   assert first['ms']==m['first']
   rows=[z for z in t.usage(r)if z['page']==n+1]
   events=[(dt+r['clock']-start,int(msg.split('native-timing ')[1].split()[5])/1000)for dt,msg in r['phases']if 'native-timing 'in msg and 'native-timing 1 'not in msg and start<=r['clock']+dt<end and ' done 'in msg]
   if not events or not rows or rows[0]['id']!=first['k']:continue
   done,cost=events[0]
   tr.append([idx,label,title,rows[0]['at']-start,round(done-cost,2),round(cost,2),done,m['first'],m['first']-done,m['full']-m['first'],m['body']-m['first'],m['full']-m['body'],bool(rows[0]['context']),rows[0]['group']])
put('首段時序.tsv',tr)
for z in tr[1:]:
 if z[2]in ('英','日'):print(*z[:9])
