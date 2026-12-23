"""Development only. Texts: development d and e, and cedar, which is a development set from now on."""
import sys
from pathlib import Path
import pack10
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'context9'))
import dev9
from dev9 import *
SRC={'d':N/'development-d.json','e':N/'development-e.json','x':D/'validation/語境九/cedar/文章輸入.json'}
def rows(f):
 r=read(f);assert not r.get('error')and len(r['pages'])==4
 return [(v.get('source')or v.get('text'),v['value'])for p in r['pages']for v in p['rows'][1:]]
def good(label):
 l=X/f'runs/{label}-load.json';return l.exists()and read(l)['status']==0
def ref(code):
 if code=='x':return rows(X/'runs/cedar-blind-1-3-2.json')
 return [rows(X/f'runs/text8-{code}-sak-{b}.json')for b in (3,2,1)if good(f'text8-{code}-sak-{b}')][0]
if __name__=='__main__':
 run8.ready=lenient
 op,prefix,codes,tags=sys.argv[1:];tags=tags.split(',')
 for code in codes:
  for t in tags:
   label=f'{prefix}-{code}-{t}'
   if op=='run':
    for n in range(3):
     lab=label+(f'-{n}'if n else'')
     if good(lab):break
     if (X/f'runs/{lab}-load.json').exists()or(X/f'logs/{lab}.log').exists():continue
     try:launch(lab,t,'blind',source=SRC[code]);break
     except Exception as e:print('Stopped',lab,type(e).__name__,str(e)[:150],flush=True)
   lab=[l for l in [label,label+'-1',label+'-2']if good(l)]
   if not lab:print('MISSING',label);continue
   a,b=rows(X/f'runs/{lab[0]}.json'),ref(code);assert len(a)==len(b)
   print(code,t,'same',sum(x[1]==y[1]for x,y in zip(a,b)),'/',len(a))
   for i,(x,y)in enumerate(zip(a,b),1):
    if x[1]!=y[1]and t.endswith('-b'):print('  ',i,'\n     本',x[1],'\n     S ',y[1])
