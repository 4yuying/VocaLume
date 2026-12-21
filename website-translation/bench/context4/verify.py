"""Checks only the local reports, with no need for the external model."""
from pathlib import Path
import csv,hashlib,json,re
D=Path(__file__).resolve().parents[2];R=D/'validation/語境四'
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
 for index,label in enumerate(['原雙路','語境四','語境三','Sakutto']):
  raw=table('逐段解盲.tsv')[1+start:19+start]
  totals=next(t for t in table('分數.tsv') if t[:2]==[lang,label])
  assert sum(r[9+index].count('1')for r in raw)==int(totals[2])
  assert sum(r[9+index]=='11' for r in raw)==int(totals[4])
  assert sum(int(r[13+index])for r in raw)==int(totals[5])
assert len(table('匿名.tsv'))==len(table('逐段解盲.tsv'))-1==36
assert len(table('首段時序.tsv'))==25
assert len(table('交錯明細.tsv'))==55 and len(table('首屏拆分.tsv'))==55
assert read(R/'中斷原始/order.json')==read(R/'交錯原始/order.json')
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
for p in [R.parent/'語境四結果.md',D/'bench/context4/README.md']:
 for m in re.findall(r'\]\(([^)]+)\)',p.read_text()):
  if '://'not in m:assert (p.parent/m.split('#')[0]).exists(),m
doc=(R.parent/'語境四結果.md').read_text()
for row in table('交錯中位數.tsv')[1:]:
 title={'冷頁':'冷日文','英文':'暖英文','日文':'暖日文','小頁':'英文小頁','小頁重譯':'同頁重譯'}.get(row[0],row[0])
 assert '|'+ '|'.join([title]+row[1:7]+row[8:9]) + '|' in doc
assert len(table('舊題回放.tsv'))==37
assert [int(x[0])for x in table('舊題回放.tsv')[1:] if x[-1]=='1' and x[4]=='1']==[6,15,16]
assert len(table('重複試驗輸出差異.tsv'))==1
assert sum(z[3]=='topic-last'for z in table('前文送達.tsv')[1:]if z[0]=='語境四')==12
for n in ['盲測原始','交錯原始','快取單因子背景原始','舊題回放','開發原始']:
 for f in (R/n).glob('*.json'):
  v=read(f)
  if isinstance(v,dict)and 'network' in v:
   assert set(v['network'])=={'https://example.invalid/fixture'}and not v.get('error')and not v['errors']
   if v['kind']=='sak':assert v['backend']['backend']=='webgpu' and not v['backend']['gpuFallback']
   else:assert 'org.jtl.companion'in v['native']['started']and not v['requests']
assert len(table('快取單因子.tsv'))==17
assert read(R/'快取補測狀態.json')['completed']
extra=R/'快取單因子背景原始'
assert sha(D/'bench/context4/kv-background.py')==read(extra/'plan.json')['script']
for name in ['1-q8','2-candidate','3-candidate','4-q8']:
 r=read(extra/(name+'.json'))
 assert all(p['metrics']['coverage']==p['metrics']['total']and not p['diff']for p in r['pages'])
 assert any('Model phase page-cache '+('q8' if 'q8'in name else 'f16')in s for _,s in r['phases'])
assert len(table('快取單因子.tsv'))==17
print('Verified frozen inputs, original masked grading, 4 blinded groups, 9 timed runs, 4 supplemental KV runs and links.')
