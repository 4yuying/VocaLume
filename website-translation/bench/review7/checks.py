"""Portable cross-check of blinded scores, source deltas, timings and SHA256 files.
Requires Python 3.9 or later. No browser, model, account or network."""
from pathlib import Path
import sys,csv,json,hashlib,statistics
from verify_patch import verify,h
def table(p):
 with p.open(encoding='utf8',newline='')as file:return list(csv.reader(file,delimiter='\t'))
def read(path):return json.loads(path.read_text(encoding='utf8'))
def locked(P):
 freeze=P/'候選封存.json';f=read(freeze)
 source=P/'新文章.tsv';questions=P/'題目封存.json';anonymous=P/'匿名逐段.tsv'
 control=read(questions);assert control['freeze']==h(freeze) and control['material']==h(source)
 assert control['json']==h(P/'文章輸入.json')
 for path in [P/'開發選擇.md',P/'單獨修補.patch']:
  key=next(k for k in f['items'] if k.endswith('/'+P.name+'/'+path.name))
  assert h(path)==f['items'][key]
 proof=read(P/'盲評封存.json')
 assert proof['questions']==h(questions)and proof['anonymous']==h(anonymous)
 assert proof['key']==h(P/'解盲.json')and proof['inputs']==h(P/'盲測順序.json')
 seal=read(P/'評分封存.json')
 assert seal['anonymous']==h(P/'盲評封存.json') and seal['scores']==h(P/'匿名評分.tsv')and seal['count']==108
 assert f['time']<control['time']<proof['time']<seal['time']
 blind=table(anonymous)[1:];scores=table(P/'匿名評分.tsv')[1:];key=read(P/'解盲.json')
 selected=[x for x in table(P/'逐句對照.tsv')[1:]]
 assert len(blind)==len(scores)==len(key)==len(selected)==36
 roles=['v6',f['primary'],'sak'];actual={}
 for i,(v,s,k,a,src) in enumerate(zip(blind,scores,key,selected,table(source)[1:]),1):
  assert set(k)==set(roles) and v[0]==s[0]==a[0]==str(i)
  assert v[:5]==src[:2]+src[3:]==a[:5] and a[-1]==s[4] and s[4].strip()
  assert v[1]==('en'if i<=18 else'ja')
  seen={}
  for j,r in enumerate(roles):
   code=s[1+k.index(r)];value=v[5+k.index(r)]
   assert len(code)==3 and set(code)<=set('01') and a[8+j]==code and a[5+j]==value and value.strip()
   assert seen.setdefault(value,code)==code
   actual.setdefault((v[1],j),[]).append(code)
 published=table(P/'分數.tsv')[1:]
 for i,(id,codes) in enumerate(actual.items()):
  assert len(codes)==18
  sem=sum(int(c[0])+int(c[1])for c in codes);style=sum(int(c[2])for c in codes)
  reported=published[i]
  assert reported[0]==id[0] and list(map(int,reported[2:4]))==[sem,style]
  print(reported[0],reported[1],sem,style)
 print('108 blind scores verified')
def velocity(P):
 root=P/'測速'
 f=read(P/'候選封存.json')
 order=read(root/'封存順序.json')
 assert [v['role']for v in order]==sum(f['speed'],[]) and len(order)==16
 assert all(len(set(col))==4 for col in zip(*f['speed']))
 rows=table(root/'逐趟.tsv'); results=table(root/'中位數.tsv')
 assert len(rows)==17 and len(results)==len(rows[0])-3
 armnames={};times={};outcomes=set()
 for a,r in zip(order,rows[1:]):
  assert a['accepted'] and r[3]==a['label'] and int(r[0])==a['slot']and int(r[1])==a['seq']
  assert armnames.setdefault(a['role'],r[2])==r[2]
  times.setdefault(a['role'],[]).append(r[4:]);outcomes.add(a['label'])
 for k,name in armnames.items():
  col=results[0].index(name)
  for index,row in enumerate(results[1:]):
   assert rows[0][index+4]==row[0]and len(times[k])==4
   values=[x[index]for x in times[k]if x[index]!='']
   if values:assert len(values)==4 and statistics.median(map(float,values))==float(row[col])
   else:assert row[col]==''
 checks=table(root/'長頁與覆蓋.tsv')[1:]
 long=[x for x in checks if x[3]=='long']
 assert len(long)==16 and {v[2]for v in long}==outcomes and all(v[4:6]==['44','44']for v in long)
 assert all(v[4]==v[5]and not any(int(v[j])for j in [8,9,10,11])for v in checks)
 traces=table(root/'逐段時間.tsv')
 dom=traces[0].index('與 DOM 一致')
 entries=[x for x in traces[1:]if x[1]=='long']
 assert len(entries)==16*44
 for name in outcomes:
  records=[r for r in entries if r[0]==name]
  assert len({x[2]for x in records})==len(records)==44
  assert all(x[3].strip()and x[4].strip()and x[dom]=='True'and not x[4].strip().endswith('…')for x in records)
  assert max(int(x[5]) for x in records)==int(next(x[-1] for x in long if x[2]==name))
 print('16 timed sessions, 704 long-page positions and independent medians verified')
if __name__=='__main__':
 p=Path(sys.argv[1]).resolve()
 assert __debug__
 locked(p);velocity(p)
 if '--apply'in sys.argv[2:]:verify(p)
