"""Create a one-time anonymous development table and check scores against the collected DOM."""
from pathlib import Path
import json,csv,hashlib,sys,secrets,statistics
def together(*tables):
 assert len(set(map(len,tables)))==1
 return zip(*tables)
D=Path(__file__).resolve().parents[2]
f=D/'validation/鄰段開發'
raw=(D/'bench/quality/nearby-dev.json').read_bytes()
assert hashlib.sha256(raw).hexdigest()==(f/'事前雜湊.txt').read_text().split()[0]
dev=json.loads(raw); log=json.loads((f/'核對.json').read_text())
labels=['baseline','heading','previous'];names=['雙路','標題','鄰段']
cases=[]
for book,obs in together(dev,log):
 assert book['title']==obs['title']
 for j,(s,*facts) in enumerate(book['items']):
  if j<3:continue
  assert len(facts)==2
  values=[obs['variants'][arm]['puts'][j]['raw']for arm in labels]
  cases.append([len(cases)+1,s,*facts,values])
assert len(cases)==24
key=f/'開發排列.json';blind=f/'開發打散.tsv'
if sys.argv[1]=='make':
 assert not key.exists()and not blind.exists()
 k=[secrets.SystemRandom().sample(range(3),3)for _ in cases]
 with key.open('x')as g:json.dump(k,g)
 with blind.open('x')as g:
  w=csv.writer(g,delimiter='\t',lineterminator='\n')
  for row,order in together(cases,k):
   assert all('\t'not in text and '\n'not in text for text in row[-1])
   w.writerow(row[:-1]+[row[-1][i]for i in order])
 sys.exit()
assert sys.argv[1]=='score'
orders=json.loads(key.read_text());scores=json.loads((f/'開發評分.json').read_text())
outputs=list(csv.reader(blind.open(),delimiter='\t'))
allrows=[]
for case,order,output,points in together(cases,orders,outputs,scores):
 assert sorted(order)==[0,1,2]
 assert [str(x)for x in case[:-1]]+[case[-1][i]for i in order]==output
 n,a,b,c,why=points;assert case[0]==n
 vals=[a,b,c]
 assert all(x in ('00','01','10','11')for x in vals)
 for i in range(3):
  if not output[i+4]:assert vals[i]=='00'
  for j in range(i):
   if output[i+4]==output[j+4]:assert vals[i]==vals[j]
 take=[vals[order.index(i)]for i in range(3)]
 allrows.append(case[:-1]+case[-1]+take+[why])
with (f/'語意逐段.tsv').open('w')as g:
 w=csv.writer(g,delimiter='\t',lineterminator='\n');w.writerow(['序號','原文','條件一','條件二',*names,*[a+'評分'for a in names],'判讀備註']);w.writerows(allrows)
for i,arm in enumerate(labels):
 totals=[];first=[];full=[]
 for p,obs in enumerate(log):
  v=obs['variants'][arm];m=v['metrics']
  assert v['restored']and m['coverage']==m['total']==10
  points=[r[7+i]for r in allrows[6*p:6*p+6]]
  totals+=points;first.append(m['first']);full.append(m['full'])
  print(names[i],p+1,sum(z.count('1')for z in points),points.count('11'),m['first'],m['screen'],m['full'],v['ids'],v['requests'])
 print('總分、全對、首段與整頁中位、整頁合計',sum(z.count('1')for z in totals),totals.count('11'),statistics.median(first),statistics.median(full),sum(full))
 for k in range(i):
  print('對照',names[k],[(r[0],r[7+k],r[7+i])for r in allrows if r[7+k]!=r[7+i]])
