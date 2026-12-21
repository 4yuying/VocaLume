import json,sys,collections,csv
from pathlib import Path
v=Path('validation')
dev=json.load(open('bench/quality/dev.json'))
out=collections.defaultdict(lambda:collections.defaultdict(str))
for kv in ('q8','f16'):
 for r in json.load(open(v/('context-dev-'+kv+'.json'))):
  out[r['n']][r['name']if kv=='q8'else kv]+=r['value']
with open(v/'語境開發逐段.tsv','w')as f:
 w=csv.writer(f,delimiter='\t')
 w.writerow(['id','lang','title','source','check1','check2','base','heading','auto','sentence','both','f16'])
 for i,t in out.items():
  assert list(t)==['base','heading','auto','sentence','both','f16']
  w.writerow([i,*dev[i-1],*t.values()])
  if not sys.argv[1:] or i in map(int,sys.argv[1:]):
   print(i)
   for val in dict.fromkeys(t.values()):print(''.join(k[0] for k in t if t[k]==val),val)
