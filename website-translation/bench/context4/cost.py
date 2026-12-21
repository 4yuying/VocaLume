"""Estimate time with at least one active native request. Logs are asynchronous, not GPU counters."""
from stats import *
def cost(r,idx):
 p=r['pages'][idx];s=p['start'];m=p['metrics'];end=r['pages'][idx+1]['start'];offset=r['clock']-s;tasks=[]
 for t0,z in r['phases']:
  if 0<=t0+offset<end-s and 'native-timing ' in z:
   ident,done,calls,shared,lane,us,worst,diff,at,retry,changes=z.split('native-timing ')[1].split()
   if done!='done' or ident=='1':continue
   tail=t0+offset;tasks.append((tail-int(us)/1000,tail,int(calls),int(shared),int(retry),int(changes),float(diff),int(worst)/1000))
 def occupied(lo,hi):
  frontier=lo;active=0;gaps=[]
  for a,b,*_ in sorted(tasks):
   a=max(a,lo);b=min(b,hi)
   if b<=a:continue
   if a>frontier:gaps.append(a-frontier)
   active+=max(0,b-max(frontier,a));frontier=max(frontier,b)
  gaps.append(hi-frontier)
  return (round(active,1),round(hi-lo-active,1),round(max(gaps),1))
 base=[z.split('native-timing ')[1].split()for t0,z in r['phases']if 'native-timing 'in z and t0+offset<0]
 before=[int(base[-1][i])if base else 0 for i in (2,3)]
 return [m['first'],m['screen'],m['full'],len(tasks),tasks[-1][2]-before[0],tasks[-1][3]-before[1],*occupied(0,m['full']),*occupied(m['first'],m['full']),sum(t[4]for t in tasks),sum(t[5]for t in tasks),max(z[7]for z in tasks),min(z[6]for z in tasks),sum(len(z['verbatim'])for z in p['rows'])]
out=[['組','輪','頁','首段','首屏','全頁','原生任務','解碼步','雙路步','原生區間聯集','區間以外','最大空檔','首段後原生聯集','首段後區間以外','首段後最大空檔','複查','變更','最長單步','最小分差','輸出字數']]
for label,root,arm in [('前次原雙路',R.parent/'語境三/交錯原始','vl'),('前次語境三',R.parent/'語境三/交錯原始','candidate'),('開發 Q8',work,'q8'),('開發 F16',work,'candidate'),('語境三',clock,'contrast'),('語境四',clock,'candidate')]:
 for i in ([0]if root==work else [1,2,3]):
  f=root/((str(i)+'-' if i else '')+arm+'.json')
  if not f.exists():continue
  r=read(f)
  if len(r['pages'])!=6:continue
  for name,n in [('英文',1),('日文',2),('長頁',3)]:
   out.append([label,i,name,*cost(r,n)])
for name in ('英文','日文','長頁'):
 for label in dict.fromkeys(z[0]for z in out[1:]):
  rows=[x for x in out if x[0]==label and x[2]==name]
  print(name,label,*[round(median(r[j]for r in rows),1) for j in (3,5,7,8,9,10,11,15,16,17,19)])
put('原生區間.tsv',out)
