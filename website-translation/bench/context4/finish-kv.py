"""Resume the missing fourth slot after a failed idle wait, without replaying any trial."""
from stats import *
import signal
scope=q/'kv-bg'
plan=read(scope/'plan.json')
assert all((scope/f'{j}-{arm}.json').is_file() for j,arm in enumerate(plan['sequence'][:3],1))
assert not (scope/'4-q8.log').exists() and plan['sequence'][3]=='q8'
assert sha(C/'kv-background.py')==plan['script'] and plan['files']==sha(bundle)
assert sha(scope/'input.json')==read(bundle)['timing']['input.json']
check(clock)
exec(inspect.getsource(t.idle).replace('430 if timing else 650','650 if timing else 650'),t.__dict__)
old=t.idle
def deadline(signum,frame):
 raise TimeoutError('No quiet slot')
def idle(timing):
 signal.signal(signal.SIGALRM,deadline)
 signal.alarm(plan['timeout'])
 try:old(timing)
 finally:signal.alarm(0)
t.idle=idle
attempt=dict(firstGate430='timeout before trial 1',fourthGate650='timeout before trial 4',retryStart=time.time())
try:
 x=collect(scope,'4-q8','q8','timing')
 attempt['completed']=True
 print('Completed the fourth slot',flush=True)
except TimeoutError:
 attempt['completed']=False
 print('Fourth slot not launched. Existing trials unchanged.',flush=True)
attempt['end']=time.time()
save(R/'快取補測狀態.json',attempt)
check(clock)
backup(scope,'快取單因子背景原始')
