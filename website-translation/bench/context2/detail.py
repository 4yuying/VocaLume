from trial import R,read
from pathlib import Path
import csv
def table(n):
 with (R/n).open()as f:return list(csv.reader(f,delimiter='\t'))[1:]
rows=table('解盲逐段.tsv')
events=table('前文送達.tsv')
assert len(events)==36 and [int(r[0])for r in events]==list(range(1,37))
seq=[r[4] for r in events];assert all(t in ['whole','last','']for t in seq)
assert [r[1:3]for r in table('分數.tsv')][:1]
raw=R/'原始紀錄'
candidate=read(raw/'candidate.json')
for i,p in enumerate(candidate['pages'],1):
 count=sum(1 for r in events if r[1]==str(i) and r[4])
 stop=candidate['pages'][i]['start'] if i<4 else 1e20
 used=[line for t,line in candidate['phases'] if p['start']<=t+candidate['clock']<stop and 'reference ' in line and ' true' in line]
 assert len(used)==count
print('篇／分層、前文、段數、三組依原雙路→語境二→Sakutto，各列語意/兩項皆對/自然')
out=[['組別','前文','段數','版本','語意','兩項皆對','自然','語意上升段','語意下降段','同譯文段數']]
for name,idx in [('樂團',range(9)),('果園',range(9,18)),('陶藝',range(18,27)),('鐵路',range(27,36)),('英文',range(18)),('日文',range(18,36)),('全部',range(36))]:
 for split in ('全體','有','無'):
  ns=[i for i in idx if split=='全體' or (bool(seq[i])==(split=='有'))]
  parts=[]
  for j,k in enumerate(['原雙路','語境二','Sakutto']):
   v=[rows[i]for i in ns]
   score=sum(x[j+8].count('1')for x in v)
   full=sum(x[j+8]=='11'for x in v)
   nat=sum(int(x[11+j])for x in v)
   changes={n:','.join(x[0]for x in v if (x[8+j].count('1')-x[8].count('1'))*n>0)for n in (1,-1)}
   out.append([name,split,len(ns),k,score,full,nat,changes[1],changes[-1],sum(x[5]==x[5+j]for x in v)])
   parts.append('/'.join(map(str,[score,full,nat])))
  if split=='全體'or name in ('英文','日文','全部'):print(name,split,len(ns),*parts)
with (R/'分篇與命中.tsv').open('w',encoding='utf8',newline='')as f:csv.writer(f,delimiter='\t',lineterminator='\n').writerows(out)
print('未觸發的譯文有差異', [r[0]for i,r in enumerate(rows)if not seq[i]and r[5]!=r[6]])
print('觸發的譯文相同', [r[0]for i,r in enumerate(rows)if seq[i]and r[5]==r[6]])
