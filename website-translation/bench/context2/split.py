from pathlib import Path
from trial import R,D,V,read,sha
import csv,statistics,hashlib,datetime,zipfile,re
f=R/'交錯紀錄'; frozen=read(R/'凍結.json')['files']
B=D.parent/'介面設計/交付/建置10'
zipfile10=B/'VocaLume-Extension-4.7.1.zip'
if not zipfile10.exists():zipfile10=Path('/Volumes/Crucial X6/日文/VocaLume-4.7.1-介面整合版/本機交付/建置10/VocaLume-Extension-4.7.1.zip')
assert sha(zipfile10)=='915381ecad4c326f49cf92e73952f1ef172625186d369b9a0b30683c9049cf0b'
interface=read(V/'鄰段開發/三版介面.json')
def dump(n,rr):
 with (R/n).open('w',encoding='utf8',newline='')as h:csv.writer(h,delimiter='\t',lineterminator='\n').writerows(rr)
with zipfile.ZipFile(zipfile10) as z:
 ref={'extension/'+n:hashlib.sha256(z.read(n)).hexdigest() for n in z.namelist()if not n.endswith('/')}
assert len(ref)==298
for n,h in ref.items():assert sha(B/n)==h
for n,h in [('app.asar',interface['installed']['asar']),('bridge-scripts/bin/plamo-page',interface['installed']['native'])]:
 ref['VocaLume.app/Contents/Resources/'+n]=h
labels={'vl':'原雙路','candidate':'語境二','sak':'Sakutto'}
other={k:{n:h for a,n,h in frozen if a==k}for k in ['vl','candidate']}
changes=[['路徑','建置10','原雙路','語境二']]
for n,v in ref.items():
 a,b=(x[n]for x in other.values())
 if len({a,b,v})>1:changes.append([n,v,a,b])
print([r[0]for r in changes[1:]])
dump('和交付版的差異.tsv',changes)
runs=[['頁面','版本','輪','首段暫譯','首段完整','首屏','整頁','首段後至全部完成','前文成功','開始時間（台灣）','首正文識別','首正文為標題','是否首屏全頁重合','結束後原文還原差異','有效段數','程序取樣數','重疊取樣']]
med=statistics.median
md=[];init=[];samples=0;nc=0
for k,kind in enumerate(['冷頁','英文','日文','長頁','小頁','小頁重譯']):
 for arm,name in labels.items():
  group=[]
  for i in [1,2,3]:
   d=read(f/(str(i)+'-'+arm+'.json'));p=d['pages'][k]
   m=p['metrics']
   lead=next(x for x in p['rows']if x['prose']and x['visible'])
   assert m['first']==lead['ms'] and lead['k']!='h1' and m['coverage']==m['total']
   assert all(x['ms']is not None and x['value'] for x in p['rows'])
   assert not p['diff']
   hits=''
   if not k:
    samples+=len(d['activity'])
    nc+=sum(z[2]>0 for z in d['activity'])
    if arm!='sak':
     markers=[(t+d['clock']-p['start'],line)for t,line in d['phases']if 'Model phase ready' in line]
     init.append([i,name,*markers[0][:1],markers[0][1].split()[-1],m['first']])
   if arm=='candidate':
    end=d['pages'][k+1]['start'] if k<5 else 1e20
    hits=sum(p['start']<=d['clock']+t<end and bool(re.search('reference (en|ja) true',line)) for t,line in d['phases'])
   r=[kind,name,i,m['preview'],m['first'],m['screen'],m['full'],m['full']-m['first'],hits,datetime.datetime.fromtimestamp(p['start']/1000,datetime.timezone(datetime.timedelta(hours=8))).isoformat(),lead['k'],int(lead['k']=='h1'),int(all(x['visible'] for x in p['rows'])),len(p['diff']),m['total'],len(d['activity']),sum(z[2]>0 for z in d['activity'])]
   group.append(r);runs.append(r)
  def fmt(col):
   arr=[z[col]for z in group]
   return '、'.join(map(str,arr))+'（'+str(med(arr))+'）'
  if k in (1,2,3):
   line='|'+'|'.join([kind,name,fmt(4),fmt(5),fmt(6),fmt(7)])+'|'
   print(line);md.append(line)
   if arm=='candidate':print('命中',[x[8]for x in group])
dump('後續時間.tsv',runs)
dump('冷啟動時序.tsv',[['輪','版本','就緒距點擊','日誌初始化耗時','完整首段']]+init)
print('init',init,'samples',samples,'overlap',nc)
print('首正文識別',sorted({(row[0],row[10],row[12])for row in runs[1:]}))
