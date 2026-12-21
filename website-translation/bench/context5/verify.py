"""Checks only the local reports, with no need for the external model."""
from pathlib import Path
import csv,hashlib,json,re
D=Path(__file__).resolve().parents[2];R=D/'validation/語境五'
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def read(p):return json.loads(p.read_text())
def table(n):return list(csv.reader((R/n).open(),delimiter='\t'))
for file in ('事前雜湊.txt','評分封存.txt'):
 for line in (R/file).read_text().splitlines():
  h,n=line.split('  ',1);p=Path(n)
  if p.is_absolute():
   if 'blind' in p.parts:p=R/'盲測原始'/p.name
   else:p=D/Path(*p.parts[p.parts.index('網站翻譯')+1:])
  assert sha(D/p)==h,p
frozen=read(R/'凍結.json')
for n,h in frozen['hashes'].items():assert sha(D/n)==h,n
for n,h in read(R/'盲測原始/hashes.json').items():
 p=R/n if n in ['匿名.tsv','凍結.json']else R/'盲測原始'/n
 assert sha(p)==h,p
for m in [R/'盲測原始',R/'交錯原始']:
 before=read(m/'before.json')
 assert before['frozen']==sha(R/'凍結.json')and before['order']==sha(m/'order.json')
for row,g in zip(table('逐段解盲.tsv')[1:],read(R/'評分.json')):
 i=int(row[0])
 assert i==g['id']
 key=read(R/'逐列鍵.json')[i-1]
 assert key==row[4] and sorted(key)==list('absv')
 for j,k in enumerate(key):
  index='vbas'.index(k)
  assert table('匿名.tsv')[i-1][j+2]==row[5+index]
  assert g['score'][j]==row[9+index]and str(g['natural'][j])==row[13+index]
for start,lang in ((0,'英文'),(18,'日文')):
 for index,label in enumerate(['語境三','語境五','語境四','Sakutto']):
  raw=table('逐段解盲.tsv')[1+start:19+start]
  totals=next(t for t in table('分數.tsv') if t[:2]==[lang,label])
  assert sum(r[9+index].count('1')for r in raw)==int(totals[2])
  assert sum(r[9+index]=='11' for r in raw)==int(totals[4])
  assert sum(int(r[13+index])for r in raw)==int(totals[5])
assert len(table('匿名.tsv'))==len(table('逐段解盲.tsv'))-1==36
assert len(table('首段時序.tsv'))==25
assert len(table('交錯明細.tsv'))==55 and len(table('首屏拆分.tsv'))==55
assert len(table('單項配對.tsv'))==73 and len(table('單項明細.tsv'))==49
for r in table('交錯中位數.tsv')[1:]:
 for i in (9,10,11,12):
  assert len(r[i].split('/'))==3
  assert sorted(map(int,r[i].split('/')))[1]==int(r[i-6])
for v in ('contrast','candidate','sak'):
 for i in ('1','2','3'):
  f=read(R/'交錯原始'/(i+'-'+v+'.json'))
  assert len(f['pages'])==6 and all(p['metrics']['coverage']==p['metrics']['total'] for p in f['pages'])
  if v=='candidate':assert any('Model phase page-cache f16' in m for _,m in f['phases'])

for r in table('交錯明細.tsv')[1:]:
 assert r[9]==r[10] and int(r[7])-int(r[5])==int(r[8])
 assert not any(int(r[i])for i in [11,12,14])
 if r[2]!='Sakutto':assert int(r[13])==0
for r in table('盲測版位.tsv')[1:]:
 assert int(r[9])==int(r[10])==10 and not any(int(r[i]) for i in (11,12,14))
for p in [R.parent/'語境五結果.md',D/'bench/context5/README.md']:
 for m in re.findall(r'\]\(([^)]+)\)',p.read_text()):
  if '://'not in m:assert (p.parent/m.split('#')[0]).exists(),m
doc=(R.parent/'語境五結果.md').read_text()
for row in table('交錯中位數.tsv')[1:]:
 title={'冷頁':'冷日文','英文':'暖英文','日文':'暖日文','小頁':'英文小頁','小頁重譯':'同頁重譯'}.get(row[0],row[0])
 assert '|'+ '|'.join([title]+row[1:7]+row[8:9]) + '|' in doc
for n in ['盲測原始','交錯原始','分解原始','壓力補測原始']:
 for f in (R/n).glob('*.json'):
  v=read(f)
  if isinstance(v,dict)and 'network' in v:
   assert set(v['network'])=={'https://example.invalid/fixture'}and not v.get('error')and not v['errors']
   if v['kind']=='sak':assert v['backend']['backend']=='webgpu' and not v['backend']['gpuFallback']
   else:assert 'org.jtl.companion'in v['native']['started']and not v['requests']
assert len(table("分解負載.tsv"))==67
assert len(table("原生時間.tsv"))==17
assert len(read(R/"原生取消.json"))==6
assert len(table("單項同文.tsv"))==73
assert all(r[1] in ('語境三','語境四','語境五','Sakutto')for r in table("分數.tsv")[1:])
assert len(table("分數.tsv"))==29
assert len(table("原生區間.tsv"))==19
print("All checks passed: 36 blind rows, 144 translations, 11 factor runs, 9 timings, model identity and evidence hashes.")
for line in (R/'補測雜湊.txt').read_text().splitlines():
 h,n=line.split('  ',1)
 assert sha(D/n)==h
assert sha(R/'啟動中斷/1-candidate.json')==sha(R/'交錯原始/1-candidate.json')
assert len(read(R/'啟動中斷/1-sak.json')['pages'])==0
assert len(table('版位核對.tsv'))==89
for row in table('版位核對.tsv')[1:]:
 assert row[5]==row[6]and not any(int(row[i]) for i in [8,9,10])
assert len(table('補測明細.tsv'))==19
for row in table('補測明細.tsv')[1:]:
 assert row[7]==row[8] and not any(int(row[i])for i in [9,10,12,13,14])and int(row[17])>0
for x in table('補測敏感度.tsv')[1:]:
 assert x[-1]=='1'
 if x[1] in ['小頁','小頁重譯']:continue
 assert '／'.join([x[2],x[5],x[4]])in doc
for x in table('分數.tsv')[1:]:
 if x[0] not in ['英文','日文']:continue
 assert f'|{x[0][0]}|{x[1]}|{x[2]}/36|{x[4]}/18|{x[5]}/18|'in doc
for name in ('盲測報告.md','分解與實作.md'):
 for target in re.findall(r'\]\(([^)]+)\)',(R/name).read_text()):
  assert (R/target).exists(),target
print("Independent supplemental rotation, aborted setup, scores and links OK.")
