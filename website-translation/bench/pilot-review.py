"""Check coverage and differences of a browser-only experiment separately from shipping A/B."""
from pathlib import Path
import json,sys,re,os
os.chdir(Path(__file__).resolve().parents[1])
def load(n):return json.loads(Path('validation/'+n+'.json').read_text())
def index(d):return {p['name']:p for p in d['pages']}
s=index(load('S6'));v=index(load('V6'))
for name in sys.argv[1:]:
 d=load(name);p=index(d);runtime=d['pilot']
 print(name,'SDK',runtime['version'],'backend',runtime.get('backend'),'parallel',runtime.get('parallel'),'load',d['load'])
 print('requests',len(runtime['requests']),'errors',runtime['errors'][:5],d.get('error'),d.get('errors'),'network',sorted(set(d['network'])))
 assert runtime['backend']=='webgpu' and not runtime['errors'] and not d.get('error')
 assert set(d['network'])=={'https://example.invalid/fixture'}
 print('loader',runtime['ready']-runtime['started'])
 for k,row in p.items():
  if k in ('selection','busy'):
   print(k,row['ms'],row['html'],row['before']==row['restored']);continue
  if 'metrics' not in row:continue
  m=row['metrics'];print(k,m['coverage'],m['total'],m['first'],m['screen'],m['full'],'restore diff',len(row['diff']))
  assert [r['orig'] for r in row['rows']]==[r['orig'] for r in s[k]['rows']]==[r['orig'] for r in v[k]['rows']]
  if k.startswith('hold-') or k in ['cold','ja','en']:
   for j,r in enumerate(row['rows']):
    if r['value']!=v[k]['rows'][j]['value']:print(j,r['value'])
