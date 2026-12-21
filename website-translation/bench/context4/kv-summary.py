"""Read extra evidence independently of the nine speed results."""
from stats import *
scope=q/'kv-bg'
out=[['次','快取','頁','首完整','首段後','首屏','整頁','覆蓋','還原差異','解碼步','含雙路步','最長步ms','外部樣本','CPU中位','含除夕','譯文不同於第一趟的段數','起點ms','終點ms','外部記號ms','頁內外部取樣','含前後2500ms外部取樣']]
first={}
for k,arm in enumerate(read(scope/'plan.json')['sequence'],1):
 f=scope/f'{k}-{arm}.json'
 if not f.is_file():continue
 r=read(f)
 if len(r['pages'])!=6:continue
 assert all(not p['diff']and p['metrics']['coverage']==p['metrics']['total']for p in r['pages'])
 for j,p in enumerate(r['pages'][:4]):
  prev=0 if j==0 else total
  start=p['start'];end=r['pages'][j+1]['start']
  jobs=[s.split('native-timing ')[1].split()for dt,s in r['phases']if 'native-timing 'in s and start<=r['clock']+dt<end]
  total=int(jobs[-1][2]);m=p['metrics']
  texts=[z['verbatim']for z in p['rows']]
  first.setdefault(j,texts)
  s=start-r["clock"];e=s+m["full"];active=[z[0]for z in r["activity"]if z[2]]
  out.append([k,('Q8'if arm=='q8'else 'F16'),p['name'],m['first'],m['full']-m['first'],m['screen'],m['full'],m['coverage'],len(p['diff']),total-prev,audit(r)[j][3],max(int(z[6])/1000 for z in jobs),sum(z[2]>0 for z in r['activity']),median(z[1]for z in r['activity']),int(any('除夕'in x for x in texts)),sum(a!=b for a,b in zip(texts,first[j])),s,e," ".join(map(str,active)),sum(s<=z<=e for z in active),sum(s-2500<=z<=e+2500 for z in active)])
put('快取單因子.tsv',out)
for z in out:print(*z)
