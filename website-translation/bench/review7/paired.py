"""Recalculate paired results without consulting the model, browser or trial runner."""
from checks import table,read,locked,velocity
from pathlib import Path
import csv,sys,io,statistics
from collections import defaultdict

def put(p,rows):
 s=io.StringIO()
 csv.writer(s,delimiter='\t',lineterminator='\n').writerows(rows)
 p.parent.mkdir(exist_ok=True,parents=True)
 if p.exists():assert p.read_bytes()==s.getvalue().encode('utf-8'),p
 else:
  with p.open('xb') as f:f.write(s.getvalue().encode('utf-8'))

def points(s):return int(s[0])+int(s[1])
def idiom(s):return int(s[-1])
def outcomes(vals,ref,fn):
 deltas=[fn(v)-fn(w) for v,w in zip(vals,ref)]
 return [sum(n>0 for n in deltas),sum(n<0 for n in deltas),sum(n==0 for n in deltas),sum(deltas)]

def pairs(p):
 locked(p)
 items=table(p/'逐句對照.tsv')[1:]
 q=table(p/'新文章.tsv')[1:]
 labels=table(p/'分數.tsv')[1:4]
 sections=[('英文',0,18),('日文',18,36)]+[(q[i][2],i,i+9) for i in range(0,36,9)]
 per=[['項目','範圍','段數','組別','要點一','要點二','語意','自然度','兩要點正確','兩要點錯失']]
 wins=[['項目','範圍','段數','參照','研究版語意勝','負','同','分差','研究版自然勝','負','同','分差','譯文完全相同']]
 for title,a,b in sections:
  s=items[a:b];loc=f'{a+1}–{b}'
  for i,tag in enumerate(labels):
   v=[r[8+i] for r in s];f=[points(k)for k in v]
   per.append([title,loc,len(v),tag[1],sum(int(k[0])for k in v),sum(int(k[1])for k in v),sum(f),sum(map(idiom,v)),f.count(2),f.count(0)])
   if i==1:continue
   w=[r[9]for r in s]
   wins.append([title,loc,len(v),tag[1],*outcomes(w,v,points),*outcomes(w,v,idiom),sum(r[6]==r[5+i]for r in s)])
 dest=p/'比較'
 put(dest/'分篇.tsv',per);put(dest/'同段差異.tsv',wins)
 # An unavailable SHA match is unknown, never a verified absence of context.
 history=table(p/'逐段前文與位置.tsv')[1:]
 assert len(history)==108
 groups=defaultdict(list)
 for row in history:
  n=int(row[1])-1
  assert 0<=n<36 and row[2]==items[n][2]
  if n%9==0:continue
  groups[row[0],items[n][1]].append(row)
 counts=[['版本','語言','後續段數','送入前文','實際入模','實際無前文','無法對應','完整鄰段入模','節錄或主題入模','傳入同組','有詞庫','實際通道']]
 for (name,lang),rows in sorted(groups.items()):
  assert len(rows)==len({row[1]for row in rows})==16
  if not any(row[12]for row in rows):continue
  used=[r for r in rows if r[12]=='True']
  assert all(r[3]=='True' and r[16] for r in used)
  full=[r for r in used if r[4].isdigit()]
  assert all((int(r[1])-1)//9==(int(r[4])-1)//9 and int(r[4])<int(r[1]) for r in full)
  a=sum(r[12]=='False'for r in rows);b=sum(r[12]=='未對應'for r in rows)
  assert len(used)+a+b==16
  counts.append([name,lang,16,sum(r[3]=='True'for r in rows),len(used),a,b,len(full),len(used)-len(full),
                 sum(r[5]=='True'for r in rows),sum(r[6]=='True'for r in rows),','.join(sorted({r[13]for r in rows if r[13]}))])
 assert len(counts)==5
 put(dest/'前文驗證.tsv',counts)
 for r in per[1:7]+wins[1:5]+counts[1:]:print(*r)

def timings(p):
 velocity(p)
 d=p/'測速'
 runs=table(d/'逐趟.tsv');seq=read(d/'封存順序.json')
 info={(v['slot'],v['role']):row for v,row in zip(seq,runs[1:])}
 metrics=table(d/'中位數.tsv')
 out=[['項目','參照','第1輪差','第2輪差','第3輪差','第4輪差','逐輪差中位數','中位數之差','研究版較快','較慢','相同']]
 for j,line in enumerate(metrics[1:]):
  assert line[0]==runs[0][j+4]
  for k,i in [('v6',4),('q8',6),('sak',7)]:
   pairs=[(info[n,'f16'][j+4],info[n,k][j+4])for n in range(1,5)]
   if any(not a or not b for a,b in pairs):continue
   values=[int(a)-int(b) for a,b in pairs]
   delta=float(line[5])-float(line[i])
   if k in ('v6','sak'):assert float(line[8 if k=='v6'else 9])==delta
   out.append([line[0],metrics[0][i],*values,statistics.median(values),delta,sum(n<0 for n in values),sum(n>0 for n in values),values.count(0)])
 put(p/'比較/同輪時間差.tsv',out)
 print('Independent paired checks',len(out)-1)
if __name__=='__main__':
 assert __debug__
 p=Path(sys.argv[1]);pairs(p)
 if (p/'測速/封存順序.json').exists():timings(p)
