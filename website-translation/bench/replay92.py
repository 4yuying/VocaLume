import json,csv,sys,os
from pathlib import Path
os.chdir(Path(__file__).resolve().parents[1])
v=Path('validation')
def page(d,n):return next(p for p in d['pages'] if p['name']==n)
def load(n):return json.loads((v/(n+'.json')).read_text())
ref=load('V11')
prior=load('pack9-quotes')
tag=sys.argv[1]
current=load(tag)
assert not current.get('error') and not current['errors']
assert set(current['network'])=={'https://example.invalid/fixture'}
assert not current['requests'] and 'org.jtl.companion'in current['native']['started']
assert len([s for t,s in current['phases'] if 'Model loaded' in s and 'decoder=direct'in s])==1
expected={'hold':22,'blind':28,'fresh':12,'names':14,'quotes':16}
labels={'hold':'22 句','blind':'28 句盲測回放','fresh':'12 句','names':'14 句姓名回放','quotes':'16 句詞義與姓名'}
rows={k:[]for k in expected}
for p in current['pages']:
 group=p['name'].split('-')[0]
 baseline=prior if group in ['names','quotes'] else ref
 reference=page(baseline,p['name'])
 assert len(p['rows'])==len(reference['rows'])
 assert not p['diff'] and p['state']['failed']==0 and p['state']['done']==p['state']['total']
 for a,b in zip(p['rows'],reference['rows']):
  assert a['source']==a['orig']==b['orig']and a['k']==b['k']
  assert a['ms']!=None and a['value'] and a['orig']!=a['value'] and not a['value'].endswith('…')and a['lines']==1
  rows[group].append([labels[group],p['name'],a['k'],a['orig'],b['value'],a['value'],int(b['value']!=a['value'])])
output=tag+'-對照'
with open(v/(output+'.tsv'),'w')as f:
 w=csv.writer(f,delimiter='\t');w.writerow(['組別','語言/頁名','順序','來源','凍結譯文','本次譯文','差異'])
 for k,items in rows.items():
  assert len(items)==expected[k]
  w.writerows(items)
doc=['# 已知 92 句的實際直接連線回歸','',f'[完整譯文對照]({output}.tsv) · [逐頁紀錄]({tag}.json) · [先前 62 句](V11.json) · [建置 9 的 14 和 16 句](pack9-quotes.json)','','先前評分不變。這些例題皆已見過。本次核對原文逐字一致、完成、非暫譯、非照抄、每段僅一行譯文、還原和譯文變化。差異數不等於錯譯數。','','|組別|完稿|改變|','|---|---:|---:|']
for k,items in rows.items():
 doc.append(f'|{labels[k]}|{len(items)}/{expected[k]}|{sum(i[-1]for i in items)}|')
 for item in items:
  if item[-1]:print(item)
(v/(output+'.md')).write_text('\n'.join(doc)+'\n')
