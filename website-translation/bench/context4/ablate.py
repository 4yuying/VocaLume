"""Bounded supplementary test, same app and extension. Only change KV precision. Never used for primary medians."""
from stats import *
import signal
scope=q/'kv-only'
def deadline(signum,frame):
 raise TimeoutError('No idle slot')
old=t.idle
def idle(timing):
 signal.signal(signal.SIGALRM,deadline)
 signal.alarm(95)
 try:old(timing)
 finally:signal.alarm(0)
if __name__=='__main__':
 assert (q/'finished').exists()
 assert not scope.exists()
 check(clock)
 observer(scope)
 assert read(bundle)['timing']=={str(p.relative_to(scope)):sha(p)for p in [scope/'input.json',*scope.rglob('*.mjs')]}
 plan=['q8','candidate','candidate','q8']
 save(scope/'plan.json',dict(sequence=plan,ceiling=430,timeout=95,files=sha(bundle),script=sha(Path(__file__))))
 t.idle=idle
 try:
  for idx,arm in enumerate(plan,1):
   x=collect(scope,str(idx)+'-'+arm,arm,'timing')
   print(idx,arm,[(p['metrics']['first'],p['metrics']['full'],p['metrics']['coverage'])for p in x['pages']],flush=True)
 except TimeoutError:
  print('Stopped waiting for low load',flush=True)
 check(clock)
 backup(scope,'快取單因子原始')
 print('Recorded',flush=True)
