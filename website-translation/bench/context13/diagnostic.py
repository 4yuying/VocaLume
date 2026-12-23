"""Separate functional/diagnostic run. No production nor historical release gates are modified."""
import fresh,trial13
from final13 import *
from supplement import reps
import contextlib
def idle(n):
    hist=[]
    for _ in range(140):
        v=z.observe();hist.append(v)
        last=hist[-5:]
        # Preserve the pressure, no-other-inference, CPU, AC and swap safeguards.
        # Use the OS memory-pressure metric instead of a fixed file-cache requirement.
        if len(last)==5 and all(r[1]<300 and r[2]==1 and r[3]==0 and r[5]>10000 and r[9]>=55 and r[-1]==v[-1] for r in last) and run8.supply()=='交流電':
            return hist
        time.sleep(2)
    raise RuntimeError('System busy')
def main():
    verify()
    trial13.gate=fresh.gate=idle
    with (X/'logs/lane13-fresh-actual.log').open('x') as f,contextlib.redirect_stdout(f),contextlib.redirect_stderr(f):
        fresh.run()
    print('Anonymous sample is ready',flush=True)
    for t in 'AQ':launch('lane13-f3'+t,t)
    for j,order in enumerate(reps,1):
        for t in order:
            k=f'lane13-d{j}{t}'
            try:launch(k,t)
            except RuntimeError:
                if not (X/f'runs/{k}-load.json').exists():raise
                print('Failure recorded',k,flush=True)
                launch(k+'retry',t)
if __name__=='__main__':main()
