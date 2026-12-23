"""Short, independent English and Japanese development sets. Old/new client matrix."""
from lab import *
from native import install
from variants import make

def app():
 install('tsense','timing',original='usense')
 make('safe','safe',schedule='leadall')
def one(name,web,app,suffix,extra=None):
 key='dev-'+name+suffix;done=B/'runs'/(key+'-ok')
 if done.exists():return
 r=run(key,web,'dev',inputs=C/('development'+suffix+'.json'),strict=False,app=app,extra=extra)
 hits=sum('reference ja true' in m for t,m in r['phases'])
 print(key,hits,[p['metrics']['full'] for p in r['pages'][:3]],flush=True)
 done.write_text(web+' '+app)
def pilot(names):
 check()
 app()
 for name in names:
  web,desk,env={
   'safe':('safe','tsense',None),
   'safectrl':('safe','tjoint',None),
   'legacy':('base','tsense',None),
   'oldapp':('safe','base',None),
   'solo':('safe','tsense',{'VL_PAGE_PAIR':'0'}),
  }.get(name,(name,name,None))
  for suffix in ['','-b']:
   try:one(name,web,desk,suffix,env)
   except Exception as err:
    print('Retain run for review.',name,suffix,repr(err),flush=True)
    break
if __name__=='__main__':pilot(sys.argv[1:] or ['safe','safectrl','legacy','oldapp','solo'])
