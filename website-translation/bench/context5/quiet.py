"""Additional low-pressure validation of the affected third rotation. Identical observer, modes and order."""
import compare as c
from stats import *
extra=q/'quiet'
def run():
 c.clock=clock
 c.check(clock)
 seq=read(clock/'order.json');order=seq[2:]+seq[:2]
 assert order==['contrast','candidate','sak']
 if not extra.exists():
  observer(extra)
  for v in ('before.json','order.json'):shutil.copyfile(clock/v,extra/v)
 c.clock=extra
 c.check(extra)
 for idx,k in enumerate(order):
  c.collect(extra,'q-'+k,k,'timing')
  print(idx+1,'補測',flush=True)
 c.check(extra)
 backup(extra,'第三輪補測原始')
def report():
 labels={'contrast':'語境四','candidate':'語境五','sak':'Sakutto'}
 samples=[list(map(int,l.split()))for p in (q/'logs').glob('quiet-*.tsv') for l in p.read_text().splitlines()[1:] if len(l.split())==6]
 out=[['版本','頁',*fields,'警告','外部重疊','CPU中位','CPU最高','取樣','和原第三輪不同譯文數']]
 three=[['版本','頁','首段','首屏','全頁','首段後','前兩輪與補測均無警告及外部重疊']]
 for k,l in labels.items():
  r=read(extra/f'q-{k}.json');a=read(clock/f'3-{k}.json')
  first=[read(clock/f'{i}-{k}.json') for i in [1,2]]
  assert not r.get('error') and not r['errors'] and r['ua']==a['ua']
  sel=[x for x in samples if r['pages'][0]['start']-500<=x[0]*1000<=r['pages'][-1]['start']+r['pages'][-1]['metrics']['full']+500]
  warn=sum(x[1]!=1 for x in sel);ext=max(sum(x[3]>0 for x in sel),sum(x[2]>0 for x in r['activity']))
  cpu=[x[1]for x in r['activity']]
  for i,z in enumerate(r['pages']):
   assert z['metrics']['coverage']==z['metrics']['total'] and not z['diff']
   same=[z0['verbatim']!=z1['verbatim']for z0,z1 in zip(a['pages'][i]['rows'],z['rows'])]
   assert [x['orig']for x in z['rows']]==[x['orig']for x in a['pages'][i]['rows']]
   name=['冷頁','英文','日文','長頁','小頁','小頁重譯'][i]
   out.append([l,name,*metrics(z),warn,ext,median(cpu),max(cpu),len(sel),sum(same)])
   three.append([l,name,*[median(metrics(x['pages'][i])[j]for x in first+[r])for j in (1,2,3,4)],int(not warn and not ext and bool(sel))])
 for x in out[1:]:
  if x[1] in ['日文','長頁']:print(*x)
 put('補測明細.tsv',out);put('補測敏感度.tsv',three)
 for f in(q/'logs').glob('quiet-*.tsv'):shutil.copyfile(f,R/f.name)
if __name__=='__main__':
 if 'run'in sys.argv:run()
 if 'report'in sys.argv:report()
