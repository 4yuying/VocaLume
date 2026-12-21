"""Keep complete timing and paired comparisons visible in a short offline report."""
from stats import *
import datetime
def rows(name):
 with (R/name).open() as f:return list(csv.reader(f,delimiter='\t'))[1:]
changes=[['輪','版','頁','當地時間','取樣數','最大觀測間距ms','外部','覆蓋','可見','首個正文','首屏最後','首屏正文完成','首屏其他等待','首屏','整頁最後','整頁','首屏集合']]
single=[['頁','參考版','項目','各輪差值ms','差值中位','新較早','新較晚','持平']]
versions={'contrast':'語境四','candidate':'語境五','sak':'Sakutto'}
for i in [1,2,3]:
 for k,name in versions.items():
  r=read(clock/f'{i}-{k}.json')
  stamps=[s[0]for s in r['activity']]
  for p in r['pages']:
   m=p['metrics'];vs=[z for z in p['rows']if z['visible']];vp=[z for z in vs if z['prose']]
   end=max(x['ms']for x in vp)
   assert end<=m['screen'] and m['first']==vp[0]['ms']
   changes.append([i,name,p['name'],datetime.datetime.fromtimestamp(p['start']/1000).isoformat(timespec='seconds'),len(stamps),max([b-a for a,b in zip(stamps,stamps[1:])]or[0]),sum(x[2]>0 for x in r['activity']),len(p['rows']),len(vs),vp[0]['k'],','.join(z['k']for z in vs if z['ms']==m['screen']),end,m['screen']-end,m['screen'],','.join(z['k']for z in p['rows']if z['ms']==m['full']),m['full'],','.join(z['k']for z in vs)])
put('首屏拆分.tsv',changes)
data=rows('交錯明細.tsv')
for n in ('冷頁','英文','日文','長頁','小頁','小頁重譯'):
 for t0 in ('語境四','Sakutto'):
  for idx,title in [(4,'首見四字'),(5,'首完整'),(6,'首屏'),(7,'整頁'),(8,'首段後')]:
   def val(v):return [int(r[idx]) if r[idx]else None for r in data if r[2:4]==[v,n]]
   a=val('語境五');b=val(t0)
   if None in a+b:continue
   assert len(a)==len(b)==3
   d=[x-y for x,y in zip(a,b)]
   single.append([n,t0,title,'/'.join(map(str,d)),median(d),sum(x<0 for x in d),sum(x>0 for x in d),d.count(0)])
put('同輪差值.tsv',single)
for n in ('英','日','長頁'):
 for v in ('語境四','語境五'):
  f=[x for x in rows('首段時序.tsv')if x[1:3]==[v,n]]
  print(n,v,'收件、起估、耗時、首段、尾端送達',*[median(float(x[i])for x in f)for i in (3,4,5,7,8)])
for r in changes[1:]:
 if r[2]=='long':print(' '.join(str(z)for z in r[:16]))
