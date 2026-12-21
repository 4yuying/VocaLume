"""Independent four-run sequence in the same CPU regime as the interleaved test, with a finite admission deadline."""
from stats import *
import signal
assert os.cpu_count()==10
control=q/'kv-only'
assert (q/'finished').exists() and not list(control.glob('*.log'))
scope=q/'kv-bg'
assert not scope.exists()
check(clock);observer(scope)
assert read(bundle)['timing']=={str(p.relative_to(scope)):sha(p)for p in [scope/'input.json',*scope.rglob('*.mjs')]}
plan=read(control/'plan.json')['sequence']
save(scope/'plan.json',dict(sequence=plan,ceiling=650,timeout=120,files=sha(bundle),script=sha(Path(__file__))))
def deadline(signum,frame):
 raise TimeoutError('No idle slot')
exec(inspect.getsource(t.idle).replace('430 if timing else 650','650 if timing else 650'),t.__dict__)
old=t.idle
def idle(timing):
 signal.signal(signal.SIGALRM,deadline)
 signal.alarm(120)
 try:old(timing)
 finally:signal.alarm(0)
t.idle=idle
try:
 for idx,arm in enumerate(plan,1):
  x=collect(scope,str(idx)+'-'+arm,arm,'timing')
  print(idx,arm,[(p['metrics']['first'],p['metrics']['full'],p['metrics']['coverage'])for p in x['pages']],flush=True)
except TimeoutError:
 print('Stopped waiting for stable admission',flush=True)
check(clock)
backup(scope,'快取單因子背景原始')
print('Recorded',flush=True)
