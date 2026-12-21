"""Supplementary observations do not replace a trial. Flag affected readings at page granularity."""
from stats import *
import datetime
out=[['類別','配置','頁','首段完整','首屏','全頁','首段後','覆蓋','還原差異','CPU中位','CPU最高','記憶體警告','其他程序','整趟重疊','取樣數','至原版不同元素','時間']]
trials={}
watch=[list(map(int,l.split()))for f in(q/'logs').glob('*.tsv') for l in f.read_text().splitlines()[1:] if len(l.split())==6]
for tag,path in [('原測',q/'factors'),('補測',q/'supplement')]:
 for p in sorted(path.glob('*-???.json')):
  if not p.stem[-3:].isdigit()or not(path/(p.stem+'-usage.json')).is_file():continue
  r=read(p);arm=p.stem[-3:]
  assert len(r['pages'])==6
  if tag=='原測':trials[arm]=r
  assert not r.get('error')and not r['errors']
  for idx,z in enumerate(r['pages']):
   s=z['start'];m=z['metrics'];e=s+m['full']
   samples=[x for x in watch if s-2600<=x[0]*1000<=e+2600]
   cpus=[x[2]for x in samples]
   a=[r['verbatim']for r in z['rows']];b=[r['verbatim']for r in trials[arm]['pages'][idx]['rows']]
   assert m['coverage']==m['total'] and len(z['rows'])==len(b)and not z['diff']
   out.append([tag,arm,['冷頁','英文','日文','長頁','小頁','重譯'][idx],m['first'],m['screen'],m['full'],m['full']-m['first'],m['coverage'],len(z['diff']),median(cpus) if cpus else '',max(cpus,default=''),sum(v[1]!=1 for v in samples),sum(v[3]>0 for v in samples),sum(v[2]>0 for v in r['activity']),len(samples),sum(x!=y for x,y in zip(a,b)),datetime.datetime.fromtimestamp(s/1000).isoformat(timespec='seconds')])
for row in out[1:]:
 if row[2]=='長頁':print(*row[:14])
if len(out)==67:
 put('分解負載.tsv',out)
 for f in (q/'logs').glob('pressure-*.tsv'):shutil.copyfile(f,R/f.name)
