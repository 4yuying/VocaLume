from pathlib import Path
import os,sys,json
os.chdir(Path(__file__).resolve().parents[1])
def load(key):return json.load(open('validation/'+key+'.json'))
def page(d,k):return next(p for p in d['pages'] if p['name']==k)
v=load('V7');s=load('S7');q=load('V6');blind=load('blind/vl');fresh=load('V-across')
for key in sys.argv[1:]:
 d=load(key)
 assert not d.get('error') and not d['errors']
 assert set(d['network'])=={'https://example.invalid/fixture'}
 logs=[p[1] for p in d['phases'] if 'Model loaded' in p[1] or 'unavailable' in p[1]]
 print(key,d.get('app'),logs,'pressure',sum(x[2] for x in d['pressure']),len(d['pressure']))
 assert len(logs)==1 and 'decoder=direct' in logs[0]
 for name in ['cold','en','enCache','ja','jaCache','selection','busy','long','hold-en','hold-ja','hold-fr','hold-ko','hold-es','blind-ja','blind-en','blind-ko','blind-es','fresh-en','fresh-ja']:
  baseline=q if name.startswith('hold-') else blind if name.startswith('blind-') else fresh if name.startswith('fresh-') else v
  a,b=page(d,name),page(baseline,name)
  if 'metrics' in a:
   assert not a['diff'] and a['metrics']['coverage']==a['metrics']['total']==len(b['rows'])
   assert all(r['orig']==ref['orig'] for r,ref in zip(a['rows'],b['rows']))
   diffs=[(r['k'],ref['value'],r['value']) for r,ref in zip(a['rows'],b['rows']) if r['value']!=ref['value']]
   keys=['preview','first','screen','body','full']
   print(name,len(a['rows']),'differences',len(diffs),'direct',[a['metrics'].get(j) for j in keys],'original',[b['metrics'].get(j) for j in keys])
   assert a['state']['done']==a['state']['total'] and all(r['ms']!=None and r['value']!=r['orig'] and not r['value'].endswith('…') for r in a['rows'])
   if not name.endswith('Cache'):
    for entry in diffs:print(*entry)
  else:
   assert a['before']==a['restored']==b['before'] and a['html']!=a['restored']
   if name=='busy':assert a['other'].count('class="vlr-tr"')==4
   print(name,a['ms'],b['ms'],a['html']==b['html'],a['html'])
