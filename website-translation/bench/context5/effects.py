"""Paired contrasts, all three other switches held fixed within each comparison."""
from stats import *
from separate import arms,folder
trial={};out=[['次','配置','頁',*fields,'分組','前文','模型確認','雙路步','標題組合','外部樣本','CPU中位','記憶體警告','程序重疊']]
samples=[list(map(int,l.split())) for f in (q/'logs').glob('pressure-*.tsv') for l in f.read_text().splitlines()[1:] if len(l.split())==6]
for idx,arm in enumerate(arms,1):
 f=folder/f'{idx}-{arm}.json'
 if not (folder/f'{idx}-{arm}-usage.json').exists():continue
 r=read(f);trial[arm]=r
 assert len(r['pages'])==6 and r['native']['started'] and not r['requests'] and not r['errors']
 a=audit(r);ev=t.usage(r)
 for j,p in enumerate(r['pages']):
  seen=[v for v in ev if v['page']==j+1]
  now=[s for s in samples if p['start']-2500<=s[0]*1000<=p['start']+p['metrics']['full']+2500]
  title=sum(str(z['kind']).startswith('topic')for z in seen)
  if j==1:assert bool(title)==(arm[2]=='1') and a[j][2]==8
  if j==2:assert a[j][0]==(9 if arm[1]=='1'else 3)
  out.append([idx,arm,p['name'],*metrics(p),*a[j],title,sum(z[2]>0 for z in r['activity']),median(z[1]for z in r['activity']),sum(v[1]!=1 for v in now),sum(v[3]>0 for v in now)])
for r in out[1:]:
 if r[2]=='long':print(r[1],*[x[6]for x in out if x[1]==r[1]][1:4],r[-4:])
if len(trial)!=8:sys.exit(0)
backup(folder,'分解原始');put('單項明細.tsv',out)
effects=[['因素','頁','指標','關閉或Q8中位','開啟或F16中位','其餘相同的四個配對差值','差值中位','更快次數','更慢次數']]
pairs=[['因素','頁','配對','同文','總數','不同DOM編號']]
for n,flag in enumerate(['F16','日文短段','英文標題']):
 for j,lang in enumerate(['冷頁','英文','日文','長頁','小頁','快取']):
  pair=[]
  for a in sorted(trial):
   if a[n]!='0':continue
   b=a[:n]+'1'+a[n+1:]
   x,y=[trial[k]['pages'][j] for k in (a,b)]
   assert [z['orig']for z in x['rows']]==[z['orig']for z in y['rows']]
   diff=[z['k']for z,w in zip(x['rows'],y['rows'])if z['verbatim']!=w['verbatim']]
   pairs.append([flag,lang,a+'→'+b,len(x['rows'])-len(diff),len(x['rows']),','.join(diff)])
   pair.append((metrics(x),metrics(y)))
  for i in range(1,5):
   d=[y[i]-x[i]for x,y in pair]
   effects.append([flag,lang,fields[i],median(x[i]for x,y in pair),median(y[i]for x,y in pair),'/'.join(map(str,d)),median(d),sum(v<0 for v in d),sum(v>0 for v in d)])
   if (lang in ['日文','長頁','英文']and i in(3,4))and (n==0 or n==1 and lang=='日文'or n==2 and lang=='英文'):print(*effects[-1])
put('單項配對.tsv',effects);put('單項同文.tsv',pairs)
