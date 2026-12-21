"""Checks only the local reports, with no need for the external model."""
from pathlib import Path
import csv,hashlib,json,re
D=Path(__file__).resolve().parents[2];R=D/'validation/語境三'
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
assert len(table('匿名.tsv'))==len(table('逐段解盲.tsv'))-1==36
assert len(table('分離明細.tsv'))==25
assert len(table('交錯明細.tsv'))==55
for r in table('交錯明細.tsv')[1:]:
 assert r[9]==r[10] and int(r[7])-int(r[5])==int(r[8])
 assert not any(int(r[i])for i in [11,12,14])
 if r[2]!='Sakutto':assert int(r[13])==0
for r in table('盲測版位.tsv')[1:]:
 assert int(r[9])==int(r[10])==10 and not any(int(r[i]) for i in (11,12,14))
for p in [R/'分離研究.md',R.parent/'語境三結果.md',D/'bench/context3/README.md']:
 for m in re.findall(r'\]\(([^)]+)\)',p.read_text()):
  if '://'not in m:assert (p.parent/m.split('#')[0]).exists(),m
for n in ['盲測原始','交錯原始','分離原始']:
 for f in (R/n).glob('*.json'):
  v=read(f)
  if isinstance(v,dict)and 'network' in v:
   assert set(v['network'])=={'https://example.invalid/fixture'}and not v.get('error')and not v['errors']
   if v['kind']=='sak':assert v['backend']['backend']=='webgpu' and not v['backend']['gpuFallback']
   else:assert 'org.jtl.companion'in v['native']['started']and not v['requests']
print('Verified frozen inputs, original masked grading, 8 development trials, 4 blinded groups, 9 timed runs and links.')
