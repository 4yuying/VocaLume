"""Descriptive decomposition of measured waits. No inference calls."""
from stats import *
import datetime
timings=[['輪','組別','語言','標題','正文一','二','三','四','五','六','七','八','九','首段到正文完','正文收完後','整頁','雙路步數','前文']]
waits=[['輪','組別','冷頁首段','命令至工作器初始化','初始化至就緒','其中自檢','就緒至完整正文','命令前已啟動的毫秒','重疊取樣','記憶體警告取樣','外部程序取樣','取樣數']]
labels={'contrast':'語境三','candidate':'語境四','sak':'Sakutto'}
samples=[list(map(int,line.strip().split('\t'))) for file in (q/'logs').glob('pressure-*.tsv')for line in file.read_text().splitlines()[1:]]
for file in (q/'logs').glob('pressure-*.tsv'):
 shutil.copyfile(file,R/file.name)
for i in (1,2,3):
 for k in read(clock/'order.json'):
  f=clock/f'{i}-{k}.json'
  if not f.exists():continue
  r=read(f)
  if len(r['pages'])<6:continue
  a=audit(r);c=r['pages'][0]
  start=c['start']-r['clock'];first=c['metrics']['first']
  init=next((u-start for u,v in r['phases'] if 'Model phase init 'in v),None)
  ready=next((u-start for u,v in r['phases'] if 'Model phase ready 'in v),None)
  end=(r['pages'][-1]['start']+r['pages'][-1]['metrics']['full'])
  overlap=[s for s in samples if c['start']-500<=s[0]*1000<end+500]
  waits.append([i,labels[k],first,init,ready-init if ready else None,startup(r)[1],first-ready if ready else None,start,sum(z[2]>0 for z in r['activity']),sum(z[1]!=1 for z in overlap),sum(z[3]>0 for z in overlap),len(overlap)])
  for idx in (1,2):
   p=r['pages'][idx];m=p['metrics'];values=[x['ms']for x in p['rows']]
   assert m['first']==values[1] and m['body']==max(values[1:]) and m['full']==max(values)
   timings.append([i,labels[k],['','英','日'][idx],*values,m['body']-m['first'],m['full']-m['body'],m['full'],a[idx][3],a[idx][2]])
put('冷啟動拆分.tsv',waits);put('九段拆分.tsv',timings)
for x in waits:print(*x)
for name in labels.values():
 for lang in ('英','日'):
  rs=[x for x in timings if x[1:3]==[name,lang]]
  if rs:print(name,lang,len(rs),*[median([x[i]for x in rs])for i in (3,4,13,14,15)])
