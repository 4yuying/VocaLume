"""Check original identity, structural completion and layout. Linguistic review is separate."""
from pathlib import Path
import json,re,sys,os
os.chdir(Path(__file__).resolve().parents[1])
def load(name):
 return json.loads(Path('validation/'+name+'.json').read_text())
def get(data,name):
 return next(p for p in data['pages'] if p['name']==name)
def check(report):
 assert not report.get('error') and not report['errors']
 assert set(report['network'])=={'https://example.invalid/fixture'}
 if report['kind']=='sak':
  assert report['settings'][1:5]==['zh-hant',True,'plamo-3-translate-0.8b-q4_k_m','in-browser']
  assert report['backend']['backend']=='webgpu' and not report['backend']['gpuFallback']
 else:
  assert any('backend=metal' in m for _,m in report['phases'])
for name in ['S3','V3']:
 report=load(name)
 check(report)
 for p in [q for q in report['pages'] if q['name']=='layout']:
  assert not p['diff'] and p['overflow'][0]==p['overflow'][1] and p['overflow'][2]=='Do not edit my draft.'
  bilingual,replace=p['rows'],p['replaced']
  if p['state'].get('display')=='replace':bilingual,replace=replace,bilingual
  assert len(replace)==len(bilingual)==13
  for r in bilingual+replace:
   assert r['value']!=r['orig'] and re.search('[一-鿿]',r['value']) and r['lines']<=1
   assert r['box'][0]>=-1 and r['box'][0]+r['box'][2]<=p['overflow'][1]+1
  assert all(r['lines']==0 for r in replace)
  links=dict(next(r['links'] for r in replace if r['k']=='link'))
  assert '規則' in links['#hall'] and '票' in links[None]
  clipped=[r['k'] for r in bilingual+replace if r['clipped']]
  print(name,p['overflow'][1],'行框超過裁切邊界',clipped)
  if name.startswith('V'):assert not clipped
  lines=[r for r in bilingual if r['lines']]
  assert all(r['source']==r['orig'] and 0<=r['gap']<24 for r in lines)
  print(name,p['overflow'][1],'雙語並列',len(lines),'/13','間距',min(r['gap'] for r in lines),max(r['gap'] for r in lines),'原位、連結、還原 OK')
for name in ['S3','V-ui']:
 report=load(name)
 check(report)
 p=get(report,'bubble')
 box=p['rect']
 bubble=next(r[2] for r in p['popup'] if r[1] in ['bubble','card selection'])
 gap=max(box['top']-bubble['bottom'],bubble['top']-box['bottom'])
 assert gap>=0 and 0<=bubble['left']<bubble['right']<=360 and 0<=bubble['top']<bubble['bottom']<=640
 spa=get(report,'spa')
 assert '免費入場' in spa['one'] and '免費入場' not in spa['two'] and '禁止飲食' in spa['two'] and '出口在右側' in spa['two']
 assert spa['restored']=='<p data-k="p0" data-bench="prose">会場では飲食できません。</p><p id="next">出口は右側です。</p>'
 end=get(report,'list')
 assert end['rowCount']==58 and end['restored'] and '16點' in end['result']
 print(name,'浮窗間距',gap,'SPA、清單末項與還原 OK')
toggle=get(load('V-ui'),'toggle')
assert not toggle['leaked'] and toggle['active'] and toggle['persisted'] and toggle['pageBlocked']['off']
assert all(r['error']=='TRANSLATION_DISABLED' for r in toggle['blocked'])
print('V-ui 雙分頁開關、重開 OK')
for i in sys.argv[1:]:
 a,b=[load(k+i) for k in 'SV']
 for doc,n in [('cold',2),('en',9),('ja',6),('enCache',9),('jaCache',6),('long',44)]:
  assert [r['orig'] for r in get(a,doc)['rows']]==[r['orig'] for r in get(b,doc)['rows']]
  for d in [a,b]:
   check(d)
   p=get(d,doc)
   assert p['metrics']['coverage']==p['metrics']['total']==n and not p['diff'] and p['state']['done']==p['state']['total']
   assert all(r['ms'] is not None and r['value'] != r['orig'] and not r['value'].endswith('…') and r['lines']<=1 for r in p['rows'])
   assert sum(r['visible'] for r in p['rows'])==(23 if doc=='long' else n)
 for doc in ['busy','selection']:
  p,q=get(a,doc),get(b,doc)
  assert p['before']==q['before']==p['restored']==q['restored']
  for r in [p,q]:
   assert r['ms']>0 and r['html'].startswith('Keep this. <em>') and r['html'].endswith('</em> Keep that.') and re.search('[一-鿿]',r['html'])
   if doc=='busy':assert r['other'].count('<sakutto-line')+r['other'].count('class="vlr-tr"')==4
 print(i,'同文、完成、還原、忙碌頁 4/4、選取格式、引擎與連線 OK')
