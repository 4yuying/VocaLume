from lab import *
from variants import make
check()
for name in ('anchor','group','combined','small'):
 if name=='small':make(name,'combined',schedule='tiny')
 for tag in ['','-b']:
  key='dev-'+name+tag;done=B/'runs'/(key+'-ok')
  if done.exists():continue
  r=run(key,name,'dev',inputs=C/('development'+tag+'.json'),strict=False,app='base')
  hits=sum('reference ja true' in m for t,m in r['phases'])
  print(key,hits,[p['metrics']['full'] for p in r['pages'][:3]],flush=True)
  done.write_text(name)
