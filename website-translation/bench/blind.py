"""Make the scoring packet once, with a private row-by-row key for later decoding."""
from pathlib import Path
import csv,json,secrets,sys
source,private,packet=map(Path,sys.argv[1:])
load=lambda path:json.loads(path.read_text())
inputs=load(source)
results={}
for engine in ['sak','vl']:
 d=load(private/(engine+'.json'))
 assert not d.get('error') and not d['errors'] and set(d['network'])=={'https://example.invalid/fixture'}
 if engine=='sak':assert d['backend']['backend']=='webgpu' and not d['backend']['gpuFallback']
 else:assert any('backend=metal' in m for _,m in d['phases'])
 results[engine]={p['name'][6:]:p for p in d['pages']}
lines=[['編號','原文','①','②']]
key={}
groups=[('ja',12),('en',2)] if packet.name=='姓名盲測.tsv' else [('ja',12),('en',12),('ko',2),('es',2)]
if packet.name=='文章盲測.tsv':
 books=inputs
 groups=[('en',8),('ja',8)]
 inputs={book['lang']:book['paras']for book in books}
 lines=[['id','source','①','②']]
 titles=[]
 for book in books:
  lang=book['lang']
  for engine in ['sak','vl']:
   p=results[engine][lang]
   assert len(p['rows'])==9
   title=p['rows'].pop(0)
   assert title['k']=='h1' and title['orig']==book['title']
   titles.append([lang,engine,title['orig'],title['value'],title['ms'],p['metrics']])
 with (private/'titles.json').open('x')as f:json.dump(titles,f,ensure_ascii=False,indent=2)
assert set(inputs)=={lang for lang,n in groups}
for lang,n in groups:
 assert len(inputs[lang])==n
 for i,text in enumerate(inputs[lang]):
  id=str(len(lines))
  order=['sak','vl']
  if secrets.randbelow(2):order.reverse()
  translations=[]
  for engine in order:
   p=results[engine][lang]
   assert len(p['rows'])==n
   row=p['rows'][i]
   if packet.name=='文章盲測.tsv':assert row['k']==id and row['orig']==text
   assert row['orig']==' '.join(text.split())
   translations.append(row['value'] or '（無譯文）')
  key[id]=order
  lines.append([id,text,*translations])
assert len(lines)==1+sum(n for lang,n in groups)
with (private/'key.json').open('x') as f:json.dump(key,f,indent=1)
with packet.open('x',newline='') as f:csv.writer(f,delimiter='\t',lineterminator='\n').writerows(lines)
