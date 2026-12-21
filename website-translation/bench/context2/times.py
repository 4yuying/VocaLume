"""Retain every run, even when another workload overlapped."""
from trial import *
from statistics import median
import csv
assert (R/'評分雜湊.txt').exists()
wd=Path(speedlink.read_text());f=R/'交錯紀錄';f.mkdir(exist_ok=True)
raw={};order=read(wd/'order.json')
labels={'vl':'原雙路','candidate':'語境二','sak':'Sakutto'}
names=['冷頁','英文','日文','長頁','小頁','小頁重譯']
dest=['cold','blind-three-1','blind-three-2','long','en','enCache']
def copy(n):
 if not (f/n).exists():shutil.copyfile(wd/n,f/n)
 assert sha(wd/n)==sha(f/n)
 return read(f/n)
def put(n,data):
 with (R/n).open('w',encoding='utf8',newline='') as h:csv.writer(h,delimiter='\t',lineterminator='\n').writerows(data)
for z in ['before.json','order.json','input.json']:copy(z)
assert read(f/'before.json')['frozen']==sha(bundle) and sha(dev)==sha(f/'input.json')
assert all(sha(wd/n)==v for n,v in read(bundle)['timing'].items())
rows=[['輪次','出場','組別','頁','首段暫譯','首段完整','首屏','整頁','覆蓋','總數','還原差異','段內多重譯文','原文變動','裁切','其他程序樣本','頁時段其他程序樣本','最早毫秒戳','App入口前文數']]
for i in range(3):
 for j,k in enumerate(order[i:]+order[:i]):
  name=str(i+1)+'-'+k
  a=copy(name+'.json')
  assert not a.get('error')and not a['errors']and set(a['network'])=={'https://example.invalid/fixture'}
  assert [p['name'] for p in a['pages']]==dest
  raw[i,k]=a
  if k!='sak':
   assert 'org.jtl.companion'in a['native']['started']and not a['requests']
   u=copy(name+'-usage.json')
   assert u==usage(a)
  else:assert a['backend']['backend']=='webgpu' and not a['backend']['gpuFallback']
  active=[a['clock']+t for t,c,n in a['activity']if n]
  for idx,p in enumerate(a['pages']):
   m=p['metrics'];times=[m.get(x) for x in ('preview','first','screen','full','coverage','total')]
   other=sum(p['start']-2500<=t<=p['start']+(m['full']or 0)+2500 for t in active)
   count=sum(x['page']==idx+1 and bool(x['kind'])for x in u)if k!='sak'else ''
   rows.append([i+1,j+1,labels[k],names[idx],*times,len(p['diff']),sum(x['lines']>1 for x in p['rows']),sum(x['source']!=x['orig']for x in p['rows']),sum(bool(x['clipped'])for x in p['rows']),len(active),other,p['start'],count])
put('交錯明細.tsv',rows)
assert len({r['ua'] for r in raw.values()})==1
for idx in range(len(dest)):
 assert len({tuple(x['orig']for x in a['pages'][idx]['rows'])for a in raw.values()})==1
summary=[['頁面','組別','首個暫譯','首個完整','首屏','整頁','首段最慢','整頁最慢','每輪完整','整頁三輪','起首三輪','外部程序樣本三輪']]
def fmt(x):return '/'.join(map(str,x))
for name in names:
 for k,v in labels.items():
  rr=[row for row in rows[1:]if row[2:4]==[v,name]]
  assert len(rr)==3
  col=lambda i:[row[i]for row in rr]
  summary.append([name,v,*[int(median(col(n)))if all(x!=None for x in col(n))else ''for n in [4,5,6,7]],max(col(5))if all(col(5))else '',max(col(7))if all(col(7))else '',fmt(col(8)),fmt(col(7)),fmt(col(5)),fmt(col(14))])
put('交錯中位數.tsv',summary)
for z in summary:print(*z)
print('還原/多重/原文變/裁切/干擾/同頁干擾', [sum(r[i]for r in rows[1:])for i in range(10,16)])
