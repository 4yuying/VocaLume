"""Cross-version stand-alone coverage. Neither desktop nor the legacy client is repackaged."""
from lab import *
from pilot import one
def matrix():
 check()
 for key,ext,app,extra in [
  ('oldapp','candidate','base',None),('legacy','base','window3',None),
  ('solo','candidate','window3',{'VL_PAGE_PAIR':'0'})
 ]:
  for suffix in ['','-b']:
   try:one(key,ext,app,suffix,extra)
   except Exception as e:print(key,repr(e),flush=True);break
if __name__=='__main__':matrix()
