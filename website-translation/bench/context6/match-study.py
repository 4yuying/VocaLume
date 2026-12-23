from lab import *
from variants import make
import runpy
from pilot import one
study=runpy.run_path(str(C/'wide-study.py'))
def create(name,mode=None):
 return make(name,'safe',schedule='leadall',width=3,protected=True,mode=mode or name)
def go(name):
 create(name)
 label='window-'+name
 done=B/'runs'/(label+'-ok')
 if not done.exists():
  a=run(label,name,app='window3',strict=False)
  print(study['check_width'](label),[(x['metrics']['first'],x['metrics']['full'])for x in a['pages'][1:4]],flush=True)
  done.write_text(name+' window3')
 study['report']()
if __name__=='__main__':
 if sys.argv[1]=='prepare':
  for n in sys.argv[2:]:create(n)
 elif sys.argv[1]=='dev':
  for n in sys.argv[2:]:
   for suffix in ['','-b']:one(n,n,'window3',suffix)
 else:
  check()
  for n in sys.argv[1:]:go(n)
