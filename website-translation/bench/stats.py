"""Display all observations. Exclude no slow successful measurement by duration."""
from pathlib import Path
from statistics import median
import json,sys,os
os.chdir(Path(__file__).resolve().parents[1])
numbers=sys.argv[1:] or ['3','4','5']
def tests(run):
 report=json.loads(Path('validation/'+run+'.json').read_text())
 results={}
 for p in report['pages']:
  name=p['name']
  if name in ('selection','busy'):
   assert p['before']==p['restored'] and p['ms'] and p['html']!=p['before']
   results[name]=p['ms']
  if name not in ('cold','en','ja','enCache','jaCache','long'):continue
  m=p['metrics']
  if m['coverage']!=m['total'] or p['diff']:print('WARNING',run,name,m,len(p['diff']))
  for metric in ['preview','first','screen','body','full']:
   results[name+'.'+metric]=m.get(metric)
 print(run,'網路',set(report['network']),'其他推論程序',sum(1 for x in report.get('pressure',[]) if x[2]),'/',len(report.get('pressure',[])), '錯誤',report.get('error'),report.get('errors'))
 if run[0]=='S':
  assert report['backend']['backend']=='webgpu' and not report['backend']['gpuFallback']
 else:
  assert any('backend=metal' in phase[1] for phase in report['phases'])
 return results
allRuns={k:[tests(k+i) for i in numbers] for k in 'SV'}
for key in allRuns['S'][0]:
 parts=[[row.get(key) for row in allRuns[k]] for k in 'SV']
 if any(None in q for q in parts):print(key,parts,'不完整');continue
 s,v=[median(q) for q in parts]
 print(f'| {key} | {s:g} / {max(parts[0])} | {v:g} / {max(parts[1])} | {v-s:+g} |',parts)
