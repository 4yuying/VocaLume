from lab import *
import json
clock=q/'continuation' if (q/'continuation').exists() else q/'clock'
from statistics import median
from collections import Counter
import csv,shutil
def put(file,rows):
 with (R/file).open('w',newline='',encoding='utf-8') as f:csv.writer(f,delimiter='\t',lineterminator='\n').writerows(rows)
def backup(folder,name):
 dest=R/name;dest.mkdir(exist_ok=True)
 for p in sorted(folder.glob('*.json')):
  if not(dest/p.name).exists():shutil.copyfile(p,dest/p.name)
  assert sha(p)==sha(dest/p.name)
def metrics(page):
 m=page['metrics']
 return [m.get('preview'),m['first'],m['screen'],m['full'],m['full']-m['first'] if m['full'] and m['first'] else None,m['coverage'],m['total'],len(page['diff']),sum(x['lines']>1 for x in page['rows']),sum(x['source']!=x['orig']for x in page['rows']),sum(bool(x['clipped'])for x in page['rows'])]
fields=['首段暫譯','首段完整','首屏','整頁','首段後','覆蓋','總數','還原差異','重複','原文改變','裁切']
def audit(r):
 parts=[];last=0
 for i,p in enumerate(r['pages']):
  if r['kind']=='sak':
   parts.append(['']*4);continue
  events=[z for z in t.usage(r) if z['page']==i+1]
  end=r['pages'][i+1]['start']if i+1<len(r['pages'])else 1e20
  phases=[z for time,z in r['phases']if p['start']<=r['clock']+time<end]
  yes=sum('reference 'in z and ' true'in z for z in phases)
  check=sum(bool(x['context'])for x in events)
  assert yes==check,(yes,check)
  shared=[int(m[1]) for z in phases for m in [re.search(r'native-timing \d+ (?:done|limit) \d+ (\d+) ',z)]if m]
  now=shared[-1]if shared else last
  parts.append([sum(x['group'] for x in events),check,yes,now-last])
  last=now
 return parts
def startup(r):
 def find(s):return next((int(z.split()[-1])for _,z in r['phases']if s in z),None)
 step=next((z.split('native-timing ')[-1].split()for _,z in r['phases']if 'native-timing 1 'in z),None)
 return [find('Model phase ready '),round(int(step[5])/1000,1) if step else None]
def timed():
 backup(clock,'交錯原始')
 raw={};out=[['輪','出場','組別','頁',*fields,'分組數','入口前文','模型前文','雙路步數','初始化','自檢毫秒','外部程序樣本','頁期間重疊樣本','毫秒戳']]
 labels={'contrast':'語境四','candidate':'語境五','sak':'Sakutto'}
 seq=read(clock/'order.json')
 names=['冷頁','英文','日文','長頁','小頁','小頁重譯']
 for i in range(3):
  for j,k in enumerate(seq[i:]+seq[:i]):
   pth=clock/f'{i+1}-{k}.json';r=read(pth);raw[i,k]=r
   assert not r.get('error')and not r['errors']and set(r['network'])=={'https://example.invalid/fixture'}
   a=audit(r);active=[r['clock']+z[0]for z in r['activity']if z[2]]
   assert [p['name']for p in r['pages']]==['cold','blind-three-1','blind-three-2','long','en','enCache']
   for index,p in enumerate(r['pages']):
    concurrent=sum(p['start']-2500<=z<=p['start']+(p['metrics']['full']or 0)+2500 for z in active)
    out.append([i+1,j+1,labels[k],names[index],*metrics(p),*a[index],*startup(r),len(active),concurrent,p['start']])
 assert len({r['ua']for r in raw.values()})==1
 for index in range(6):
  assert len({tuple(x['orig']for x in r['pages'][index]['rows'])for r in raw.values()})==1
 put('交錯明細.tsv',out)
 summary=[['頁面','版本',*fields[:5],'最慢完整','最慢整頁','各次首段','各次首屏','各次整頁','各次首段後','覆蓋','重疊取樣']]
 for name in names:
  for k in labels.values():
   rows=[x for x in out[1:]if x[2:4]==[k,name]]
   def vals(i):return [row[i]for row in rows]
   summary.append([name,k,*[median(vals(i))if None not in vals(i)else ''for i in range(4,9)],max(vals(5)),max(vals(7)),*['/'.join(map(str,vals(i)))for i in [5,6,7,8,9,22]]])
 put('交錯中位數.tsv',summary)
 print('還原、重複、原文、裁切、重疊',[sum(x[i]for x in out[1:])for i in (11,12,13,14,22)])
 for x in summary:print(*x)
if __name__=='__main__':timed()
